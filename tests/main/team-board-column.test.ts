import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { checkedBoard, TeamRemoteClient } from '../../src/main/team-remote-client';
import { teamBoardSnapshot } from '../../src/main/team-board';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace,
  setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';
import { checkedColumnChange, checkedColumnReceipt, TEAM_COLUMN_CONFLICT, type TeamColumnChange } from '../../src/shared/team-board-column';
import { checkedColumnOrderReceipt } from '../../src/shared/team-board-column';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from('sealed:' + value),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(7), shouldReEncrypt: false }),
};
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of cleanups.splice(0)) await close(); });

async function fixture(guard?: (id: string, revision?: string) => boolean) {
  const root = mkdtempSync(join(tmpdir(), 'shared-column-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const launch = vi.fn(() => ({ id: randomUUID() }));
  const server = new TeamCoordinatorHttp(store, launch, Date.now, undefined, null, false, guard);
  cleanups.push(async () => { await server.close(); store.close(); rmSync(root, { recursive: true, force: true }); });
  const projectId = store.createProject({ name: 'Board', path: root }).id;
  const columns = store.snapshot(projectId).columns;
  const columnId = columns[0]!.id;
  const owner = createTeamWorkspace(store.db, { projectId, workspaceName: 'Team', ownerName: 'Owner' });
  const workspaceId = owner.workspaceId;
  const base = await server.start();
  const connections = new TeamConnectionStore(root, secure);
  await connections.save({ workspaceId, memberId: owner.owner.id, displayName: 'Owner', role: 'owner',
    coordinatorUrl: base, credential: owner.credential });
  const remote = new TeamRemoteClient(connections, new TeamJoinAttemptStore(root, secure));
  const scope = { projectId, workspaceId, expectedMemberId: owner.owner.id };
  const change: TeamColumnChange = { ...scope, columnId, expectedRevision: 0, name: 'Ready', tint: 'coral' };
  const joinTeam = (role: 'admin' | 'editor' | 'viewer') => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, workspaceId, role).secret, role);
  const post = (body: unknown, credential = owner.credential, suffix = '', extra: Record<string, string> = {}) =>
    fetch(`${base}/v1/projects/${projectId}/board/columns${suffix}`, { method: 'POST',
      headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(body) });
  return { store, columns, owner, launch, scope, remote, change, joinTeam, post, base };
}

/** What everybody may read about a column without rules of its own. */
const plain = { start: 'none', access: 'profile', next: 'project', nextColumnId: null };

it('round-trips an owner edit through the coordinator without exposing launch settings or changing guest boards', async () => {
  const { store, scope, remote, change, launch } = await fixture();
  const original = store.column(change.columnId);
  const view = await remote.board(scope);
  expect(view.supportsColumnSettings).toBe(true);
  expect(view.columns[0]).toEqual({ id: original.id, name: original.name, startsAgent: false, tint: 'default', revision: 0, rules: plain });
  const saved = await remote.changeBoardColumn(change);
  expect(saved).toEqual({ columnId: original.id, name: 'Ready', tint: 'coral', revision: 1 });
  expect((await remote.board(scope)).columns[0]).toEqual({ id: original.id, name: 'Ready', startsAgent: false, tint: 'coral', revision: 1, rules: plain });
  expect(store.column(original.id)).toEqual({ ...original, name: 'Ready', tint: 'coral' });
  expect(teamBoardSnapshot(store, scope.projectId).columns[0]).toEqual({ id: original.id, name: 'Ready', startsAgent: false });
  await expect(remote.changeBoardColumn(change)).rejects.toThrow(TEAM_COLUMN_CONFLICT);
  await expect(remote.changeBoardColumn({ ...change, expectedMemberId: randomUUID() })).rejects.toThrow(/not permitted/);
  expect(launch).not.toHaveBeenCalled();
});

it('rechecks the admin role and project permission, including grants, after reading the board', async () => {
  const { store, owner, joinTeam, post, change, remote, scope } = await fixture();
  for (const role of ['viewer', 'editor'] as const) {
    const user = joinTeam(role);
    if (role === 'editor') setTeamCapabilityGrant(store.db, owner.credential, change.projectId, user.member.id, 'manage_task', true);
    expect((await post({ ...change, expectedMemberId: user.member.id }, user.credential)).status).toBe(403);
  }
  const admin = joinTeam('admin');
  const command = { ...change, expectedMemberId: admin.member.id };
  expect((await post(change, admin.credential)).status).toBe(403);
  expect((await post({ ...command, workspaceId: randomUUID() }, admin.credential)).status).toBe(403);
  setTeamProjectAccess(store.db, owner.credential, change.projectId, admin.member.id, 'read');
  expect((await post(command, admin.credential)).status).toBe(403);
  setTeamProjectAccess(store.db, owner.credential, change.projectId, admin.member.id, 'edit');
  expect((await post(command, admin.credential)).status).toBe(200);
  expect((await remote.board(scope)).columns[0]).toMatchObject({ name: 'Ready', tint: 'coral', revision: 1 });
});

it('rejects duplicate names and stale previews after local edits, even if the original name was restored', async () => {
  const { store, post, change, columns, remote, scope } = await fixture();
  const original = store.column(change.columnId);
  expect((await post({ ...change, name: columns[1]!.name })).status).toBe(409);
  expect(store.column(original.id)).toEqual(original);
  store.updateColumn({ id: original.id, name: 'In progress now' });
  store.updateColumn({ id: original.id, name: original.name });
  expect((await post(change)).status).toBe(409);
  expect((await remote.board(scope)).columns[0]).toMatchObject({ name: original.name, revision: 2, tint: 'default' });
  const edited = await remote.changeBoardColumn({ ...scope, columnId: original.id, expectedRevision: 2, tint: 'blue' });
  expect(edited).toEqual({ columnId: original.id, name: original.name, revision: 3, tint: 'blue' });
  expect((await post({ ...change, expectedRevision: 2 })).status).toBe(409);
});

it('preserves local automation and queue locks and never starts the configured agent', async () => {
  const { store, scope, change, remote, launch } = await fixture();
  const agentId = store.agents().find(agent => agent.kind === 'codex')!.id;
  const configured = store.updateColumn({ id: change.columnId, agentId, autoStart: true, model: 'private-model', effort: 'high' });
  const board = await remote.board(scope);
  // Program, model and level only. The profile behind them stays on the host.
  expect(board.columns[0]).toEqual({ id: change.columnId, name: 'To Do', startsAgent: true, tint: 'default', revision: 1,
    agent: { kind: 'codex', model: 'private-model', effort: 'high' }, rules: { ...plain, start: 'auto' } });
  await expect(remote.changeBoardColumn(change)).rejects.toThrow(TEAM_COLUMN_CONFLICT);
  store.db.prepare("INSERT INTO project_queues (project_id,state,updated_at) VALUES (?,'running',?) ON CONFLICT(project_id) DO UPDATE SET state='running'")
    .run(scope.projectId, new Date().toISOString());
  await expect(remote.changeBoardColumn({ ...change, expectedRevision: 1 })).rejects.toThrow(TEAM_COLUMN_CONFLICT);
  expect(store.column(change.columnId)).toEqual(configured);
  store.db.prepare("UPDATE project_queues SET state='off' WHERE project_id=?").run(scope.projectId);
  await remote.changeBoardColumn({ ...change, expectedRevision: 1 });
  expect(store.column(change.columnId)).toEqual({ ...configured, name: 'Ready', tint: 'coral' });
  expect(launch).not.toHaveBeenCalled();
  expect(store.db.prepare('SELECT * FROM team_agent_launches').all()).toHaveLength(0);
});

it('keeps older boards readable and requires complete settings from an upgraded coordinator', async () => {
  const { scope, remote, change } = await fixture();
  const view = await remote.board(scope);
  const basic = { id: change.columnId, name: 'Planning', startsAgent: false };
  const old = checkedBoard({ ...view, supportsColumnSettings: undefined, columns: [basic] });
  expect(old.supportsColumnSettings).toBeUndefined();
  expect(old.columns).toEqual([basic]);
  for (const extra of [{ tint: 'blue' }, { revision: 0 }, { tint: 'custom', revision: 0 }, { tint: 'blue', revision: -1 }])
    expect(() => checkedBoard({ ...view, columns: [{ ...basic, ...extra }] })).toThrow('invalid team board');
});

it('rejects unmatched IDs, query strings, encodings, oversized bodies and private launch settings', async () => {
  const { store, change, post, owner } = await fixture();
  const before = store.column(change.columnId);
  expect((await post({ ...change, projectId: randomUUID() })).status).toBe(400);
  expect((await post({ ...change, columnId: randomUUID() })).status).toBe(409);
  expect((await post(change, owner.credential, '?x=1')).status).toBe(400);
  expect((await post(change, owner.credential, '', { 'Content-Encoding': 'identity' })).status).toBe(400);
  expect((await post({ ...change, name: 'a'.repeat(2200) })).status).toBe(400);
  for (const extra of [{ autoStart: true }, { agentId: randomUUID() }, { model: 'private' }, { position: 0 },
    { tint: 'red' }, { expectedRevision: -1 }, { name: ' ' }, { name: 'a'.repeat(81) }, { name: 'a\nb' },
    { name: ['', 'home', randomUUID(), 'private'].join('/') }]) {
    expect((await post({ ...change, ...extra })).status).toBe(400);
  }
  expect(store.column(change.columnId)).toEqual(before);
});

it('reorders only columns with a fresh owner request and no card move or launch', async () => {
  const { columns, store, remote, scope, launch, post } = await fixture();
  const columnId = columns[0]!.id, targetColumnId = columns[2]!.id;
  const card = store.createCard({ projectId: scope.projectId, columnId, title: 'Untouched' });
  const view = await remote.board(scope);
  const request = { ...scope, columnId, targetColumnId, expectedOrder: view.columnOrderRevision! };
  expect(request.expectedOrder).toMatch(/^[a-f0-9]{64}$/);
  expect(checkedBoard({ ...view, columnOrderRevision: 'unsupported' }).columnOrderRevision).toBeUndefined();
  const receipt = await remote.reorderBoardColumn(request);
  const after = await remote.board(scope);
  expect(receipt).toEqual({ columnId, targetColumnId, columnOrderRevision: after.columnOrderRevision });
  expect(after.columns.map(c => c.id)).toEqual([columns[1]!.id, targetColumnId, columnId, ...columns.slice(3).map(c => c.id)]);
  expect((await post(request)).status).toBe(409);
  expect(store.card(card.id)).toEqual(card);
  expect(launch).not.toHaveBeenCalled();
  for (const patch of [{ columnId: targetColumnId }, { targetColumnId: columnId }, { columnOrderRevision: request.expectedOrder },
    { columnOrderRevision: 'invalid' }, { ok: true }]) expect(() => checkedColumnOrderReceipt({ ...receipt, ...patch }, request)).toThrow();
});

it('checks shared order rights, exact body, queue state and stale previews independently of name edits', async () => {
  const { store, scope, remote, columns, post, owner, joinTeam } = await fixture();
  const request = { ...scope, columnId: columns[1]!.id, targetColumnId: columns[0]!.id,
    expectedOrder: (await remote.board(scope)).columnOrderRevision! };
  for (const extra of [{ name: 'Other' }, { targetColumnId: request.columnId }, { expectedOrder: 'bad' }, { autoStart: true }])
    expect((await post({ ...request, ...extra })).status).toBe(400);
  const editor = joinTeam('editor');
  setTeamCapabilityGrant(store.db, owner.credential, scope.projectId, editor.member.id, 'manage_task', true);
  expect((await post({ ...request, expectedMemberId: editor.member.id }, editor.credential)).status).toBe(403);
  const admin = joinTeam('admin');
  const adminRequest = { ...request, expectedMemberId: admin.member.id };
  expect((await post(request, admin.credential)).status).toBe(403);
  setTeamProjectAccess(store.db, owner.credential, scope.projectId, admin.member.id, 'read');
  expect((await post(adminRequest, admin.credential)).status).toBe(403);
  setTeamProjectAccess(store.db, owner.credential, scope.projectId, admin.member.id, 'edit');
  store.db.prepare("INSERT INTO project_queues (project_id,state,updated_at) VALUES (?,'running',?) ON CONFLICT(project_id) DO UPDATE SET state='running'")
    .run(scope.projectId, new Date().toISOString());
  expect((await post(adminRequest, admin.credential)).status).toBe(409);
  store.db.prepare("UPDATE project_queues SET state='off' WHERE project_id=?").run(scope.projectId);
  store.updateColumn({ id: request.columnId, name: 'Other' });
  expect((await post(adminRequest, admin.credential)).status).toBe(409);
  expect((await post({ ...adminRequest, expectedOrder: (await remote.board(scope)).columnOrderRevision }, admin.credential)).status).toBe(200);
});

it('enforces the hosted revision before and after the order body', async () => {
  const guard = vi.fn((_id: string, _revision?: string) => true);
  const { scope, remote, columns, post, owner, store } = await fixture(guard);
  const input = { ...scope, columnId: columns[0]!.id, targetColumnId: columns[1]!.id,
    expectedOrder: (await remote.board(scope)).columnOrderRevision! };
  expect((await post(input)).status).toBe(403);
  guard.mockClear().mockReturnValueOnce(true).mockReturnValueOnce(false);
  expect((await post(input, owner.credential, '', { 'x-branchloom-project-revision': 'v1' })).status).toBe(403);
  expect(guard.mock.calls).toEqual([[scope.projectId, 'v1'], [scope.projectId, 'v1']]);
  expect(store.snapshot(scope.projectId).columns).toEqual(columns);
});

it('requires a current hosted project revision both before and after the body', async () => {
  const guard = vi.fn((_id: string, _revision?: string) => true);
  const { change, post, owner, store } = await fixture(guard);
  const before = store.column(change.columnId);
  expect((await post(change)).status).toBe(403);
  guard.mockClear().mockReturnValueOnce(true).mockReturnValueOnce(false);
  expect((await post(change, owner.credential, '', { 'x-branchloom-project-revision': 'v1' })).status).toBe(403);
  expect(guard.mock.calls).toEqual([[change.projectId, 'v1'], [change.projectId, 'v1']]);
  expect(store.column(change.columnId)).toEqual(before);
});

it('requires exact change and receipt fields and checks the requested identity, edit and revision', () => {
  const scope = { projectId: randomUUID(), workspaceId: randomUUID(), expectedMemberId: randomUUID(),
    columnId: randomUUID(), expectedRevision: 4 };
  const command = checkedColumnChange({ ...scope, name: 'Review', tint: 'blue' });
  for (const extra of [{}, { name: undefined }, { tint: 'purple' }, { name: ' Review' },
    { expectedRevision: Number.MAX_SAFE_INTEGER, name: 'Review' }, { tint: 'blue', agentId: null }])
    expect(() => checkedColumnChange({ ...scope, ...extra })).toThrow();
  const result = { columnId: scope.columnId, revision: 5, name: 'Review', tint: 'blue' };
  expect(checkedColumnReceipt(result, command)).toEqual(result);
  for (const extra of [{ columnId: randomUUID() }, { revision: 4 }, { name: 'Other' }, { tint: 'sand' }, { model: 'private' }])
    expect(() => checkedColumnReceipt({ ...result, ...extra }, command)).toThrow();
});
