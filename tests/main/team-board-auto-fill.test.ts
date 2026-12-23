import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace, addTeamProject, acceptTeamMemberInvite, createTeamMemberInvite,
  setTeamCapabilityGrant, revokeTeamMember } from '../../src/main/team-workspace';
import { applyTeamWhiteboardMutation, readTeamWhiteboard, flushTeamBoardAutoFill, previewTeamWhiteboardPromotion,
  acceptTeamWhiteboardPromotion } from '../../src/main/team-whiteboard';
import { reconcileTeamBoardCards } from '../../src/main/team-whiteboard-auto-fill';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-auto-fill-'));
  const file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  const createProject = (name: string) => {
    const path = join(root, name);
    mkdirSync(path);
    return store.createProject({ name, path }).id;
  };
  const id = createProject('Example');
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Sample', projectId: id, ownerName: 'Owner' });
  const invite = (role: 'editor' | 'viewer' | 'admin') => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, role, id).secret, role);
  const send = (operation: unknown, credential = owner.credential, mutationId = randomUUID()) =>
    applyTeamWhiteboardMutation(store, { projectId: id, credential, operation, mutationId });
  const state = () => readTeamWhiteboard(store, { projectId: id, credential: owner.credential });
  const card = (title: string, projectId = id) => store.createCard({
    title, projectId, columnId: store.snapshot(projectId).columns[0]!.id,
  });
  const tick = (writable = (_: string) => true) => flushTeamBoardAutoFill(store, { writable });
  const restart = () => { store.close(); store = new StudioStore(file); };
  onTestFinished(() => { if (store.db.open) store.close(); rmSync(root, { recursive: true, force: true }); });
  return { get store() { return store; }, owner, id, invite, send, state, card, tick, restart, createProject };
}

const setting = (enabled = true, expectedVersion = 0) => ({ kind: 'set-board-auto-fill', enabled, expectedVersion });

it('keeps auto-fill off until a project admin opts in and rejects stale versions, extra fields and replay after revocation', () => {
  const { store, owner, id, invite, send, state, card, tick } = setup();
  const viewer = invite('viewer'), editor = invite('editor'), admin = invite('admin');
  card('Existing');
  tick();
  expect(state()).toMatchObject({ boardAutoFill: { enabled: false, version: 0 }, nodes: [] });
  setTeamCapabilityGrant(store.db, owner.credential, id, editor.member.id, 'accept_plan', true);
  for (const actor of [editor, viewer]) expect(() => send(setting(), actor.credential)).toThrow();
  for (const operation of [{ ...setting(), enabled: 1 }, { ...setting(), scope: 'all' }, setting(true, -1),
    setting(true, 1.5), setting(true, Number.MAX_SAFE_INTEGER)]) expect(() => send(operation)).toThrow();
  const key = randomUUID();
  const initial = send(setting(), admin.credential, key);
  expect(send(setting(), admin.credential, key)).toEqual({ ...initial, repeated: true });
  expect(() => send(setting(false))).toThrow(/changed/);
  expect(() => send(setting(false, 1), admin.credential, key)).toThrow();
  revokeTeamMember(store.db, owner.credential, admin.member.id);
  expect(() => send(setting(), admin.credential, key)).toThrow();
  expect(state().boardAutoFill).toEqual({ enabled: true, version: 1 });
  send(setting(false, 1));
  tick();
  expect(state()).toMatchObject({ nodes: [], boardAutoFill: { enabled: false, version: 2 } });
});

it('persists pending work over a restart, scopes by project, skips archives, preserves geometry and stops before a queued addition', () => {
  const f = setup();
  const other = f.createProject('Other');
  addTeamProject(f.store.db, f.owner.credential, other);
  const existing = f.card('Existing'), archived = f.card('Hidden');
  f.card('Private to other project', other);
  f.store.setCardArchived({ id: archived.id, archived: true });
  f.send({ kind: 'create-node', shape: 'note', title: 'Leave here', x: -300, y: 58 });
  const note = f.state().nodes[0];
  f.send(setting());
  f.restart();
  const before = f.state().revision;
  f.tick(() => false);
  f.tick(() => { throw Error('Readiness unavailable'); });
  expect(f.state().nodes).toEqual([note]);
  f.tick();
  expect(f.state()).toMatchObject({ revision: before + 1, nodes: expect.arrayContaining([note]) });
  expect(f.state().nodes.filter(n => n.reference).map(n => n.reference)).toEqual([{ kind: 'card', cardId: existing.id }]);
  const after = f.state();
  f.tick();
  expect(f.state()).toEqual(after);
  f.store.setCardArchived({ id: archived.id, archived: false });
  f.tick();
  expect(f.state().nodes).toHaveLength(3);
  f.card('Leave unlinked');
  f.send(setting(false, 1));
  f.restart(); f.tick();
  expect(f.state().nodes).toHaveLength(3);
  expect(f.store.snapshot(f.id).sessions).toHaveLength(0);
});

it('does not duplicate a manual import or a promotion created in the same interval', () => {
  const { store, id, owner, send, state, card, tick } = setup();
  send(setting());
  const first = card('One');
  send({ kind: 'sync-board-cards', cardIds: [first.id] });
  const box = send({ kind: 'create-node', shape: 'step', title: 'Two', x: 150, y: -30 }).node!;
  const args = { credential: owner.credential, projectId: id, nodeId: box.id, targetColumnId: first.columnId };
  const preview = previewTeamWhiteboardPromotion(store, args);
  acceptTeamWhiteboardPromotion(store, { ...args, previewToken: preview.previewToken, mutationId: randomUUID() });
  const before = state();
  tick();
  expect(state()).toEqual(before);
  expect(state().nodes).toHaveLength(2);
  expect(state().nodes.find(n => n.id === box.id)?.planState).toBe('accepted');
});

it('rolls back partial placement and reports a safe status on a failed projection, then allows a retry', () => {
  const { store, send, state, card, tick } = setup();
  send(setting());
  card('One'); card('Two');
  const validate = vi.fn(() => { throw Error('Private error'); });
  reconcileTeamBoardCards(store, { writable: () => true }, validate);
  expect(validate).toHaveBeenCalledOnce();
  expect(state()).toMatchObject({ boardAutoFill: { enabled: true, blocked: 'error' }, nodes: [] });
  tick();
  expect(state().nodes).toHaveLength(0);
  send(setting(false, 1)); send(setting(true, 2)); tick();
  expect(state().nodes).toHaveLength(2);
  expect(state().boardAutoFill).toEqual({ enabled: true, version: 3 });
});

it('uses the live coordinator timer without a subscriber or a whiteboard read and does not run after shutdown', async () => {
  const { store, id, send, card } = setup();
  send(setting());
  const server = new TeamCoordinatorHttp(store);
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const count = () => (store.db.prepare('SELECT count(*) AS n FROM whiteboard_nodes WHERE project_id=?').get(id) as { n: number }).n;
  try {
    await server.start();
    card('No active client');
    expect(count()).toBe(0);
    vi.advanceTimersByTime(5_001);
    expect(count()).toBe(1);
    await server.close();
    card('Stopped');
    vi.advanceTimersByTime(10_000);
    expect(count()).toBe(1);
  } finally { vi.useRealTimers(); await server.close(); }
});

it('backs off on a full canvas and resumes after space is freed without removing existing boxes', () => {
  const { store, send, state, id, card, tick } = setup();
  const insert = store.db.prepare(`INSERT INTO whiteboard_nodes
    (id, project_id, title, description, x, y, plan_state, created_at, updated_at)
    VALUES (?, ?, 'Draft', '', 0, 0, 'draft', ?, ?)`);
  const stamp = new Date().toISOString();
  const ids = Array.from({ length: 500 }, () => randomUUID());
  store.db.transaction(() => ids.forEach(box => insert.run(box, id, stamp, stamp)))();
  send(setting());
  const missing = card('Wait for room');
  tick();
  const blocked = state();
  expect(blocked.boardAutoFill).toEqual({ enabled: true, version: 1, blocked: 'capacity' });
  expect(blocked.nodes).toHaveLength(500);
  tick();
  expect(state().revision).toBe(blocked.revision);
  send({ kind: 'delete-node', id: ids[0], expectedRevision: 0 });
  tick();
  const recovered = state();
  expect(recovered.boardAutoFill).toEqual({ enabled: true, version: 1 });
  expect(recovered.nodes).toHaveLength(500);
  expect(recovered.nodes.filter(node => node.reference?.kind === 'card' && node.reference.cardId === missing.id)).toHaveLength(1);
});

it('places every open card of a board with more than 200 and keeps going with the next one', () => {
  const { store, send, state, id, tick } = setup();
  const columnId = store.snapshot(id).columns[0]!.id;
  const add = (from: number, to: number) => store.db.transaction(() => {
    for (let index = from; index < to; index++) store.createCard({ title: 'Card ' + index, projectId: id, columnId });
  })();
  add(0, 275);
  send(setting());
  tick();
  const first = state();
  expect(first.boardAutoFill).toEqual({ enabled: true, version: 1 });
  expect(new Set(first.nodes.map(item => item.linkedTask!.cardId)).size).toBe(275);
  add(275, 276);
  tick();
  expect(state().nodes).toHaveLength(276);
  expect(state().nodes.slice(0, 275)).toEqual(first.nodes);
  // Part of a board would look like all of it, so the host waits for room instead.
  add(276, 520);
  tick();
  expect(state().nodes).toHaveLength(276);
  expect(state().boardAutoFill).toEqual({ enabled: true, version: 1, blocked: 'capacity' });
}, 20_000);
