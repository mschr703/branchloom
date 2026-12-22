import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { columnPurposes } from '../../src/main/column-plan';
import { StudioStore } from '../../src/main/store';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { COLUMN_PLAN_REFUSED, type ColumnPlan, type ColumnPlanEntry } from '../../src/shared/column-plan';
import type { Column } from '../../src/shared/types';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const close of cleanups.splice(0)) await close(); });

function local() {
  const root = mkdtempSync(join(tmpdir(), 'column-plan-'));
  const file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  cleanups.push(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const projectId = store.createProject({ name: 'Board', path: root }).id;
  const entry = (item: Column): ColumnPlanEntry => ({ id: item.id, name: item.name, purpose: item.purpose ?? '',
    symbol: item.symbol ?? 'default', tint: item.tint ?? 'default' });
  const plan = (change: (columns: ColumnPlanEntry[]) => ColumnPlanEntry[] = columns => columns): ColumnPlan => {
    const snapshot = store.snapshot(projectId);
    return { projectId, workspaceId: snapshot.team?.workspaceId ?? null, expectedOrder: snapshot.columnOrderRevision!,
      columns: change(snapshot.columns.map(entry)) };
  };
  return { root, projectId, plan, entry, get store() { return store; }, columns: () => store.snapshot(projectId).columns,
    names: () => store.snapshot(projectId).columns.map(item => item.name),
    restart: () => { store.close(); store = new StudioStore(file); } };
}

it('applies name, purpose, symbol, color, order and a new column at once and keeps them after a restart', () => {
  const f = local(), before = f.columns(), agent = f.store.agents().find(item => item.kind === 'codex')!.id;
  const kept = f.store.updateColumn({ id: before[1]!.id, agentId: agent, autoStart: true, model: 'private', effort: 'high' });
  const card = f.store.createCard({ projectId: f.projectId, columnId: before[1]!.id, title: 'Vending machine' });
  const input = f.plan(([first, second, ...rest]) => [{ ...second!, name: 'Building', purpose: 'One person builds one card.', symbol: 'code', tint: 'blue' },
    first!, { id: null, name: 'Waiting', purpose: '', symbol: 'wait', tint: 'default' }, ...rest]);
  const receipt = f.store.applyColumnPlan(input);
  expect(receipt.columnOrderRevision).toBe(f.store.snapshot(f.projectId).columnOrderRevision);
  expect(receipt.columnOrderRevision).not.toBe(input.expectedOrder);
  f.restart();
  expect(f.names().slice(0, 4)).toEqual(['Building', before[0]!.name, 'Waiting', before[2]!.name]);
  expect(f.columns()[0]).toEqual({ ...kept, position: 0, name: 'Building', purpose: 'One person builds one card.', symbol: 'code', tint: 'blue' });
  expect(f.columns()[2]).toMatchObject({ symbol: 'wait', autoStart: false, agentId: null });
  expect(f.store.card(card.id).columnId).toBe(kept.id);
  expect(f.store.snapshot(f.projectId).sessions).toEqual([]);
  expect(columnPurposes(f.store.db, f.projectId)).toEqual([{ id: kept.id, name: 'Building', purpose: 'One person builds one card.' }]);
});

it('changes nothing when nothing differs and swaps two names in one step', () => {
  const f = local(), [first, second] = f.columns();
  const same = f.plan();
  expect(f.store.applyColumnPlan(same)).toEqual({ columnOrderRevision: same.expectedOrder });
  f.store.applyColumnPlan(f.plan(([a, b, ...rest]) => [{ ...a!, name: b!.name }, { ...b!, name: a!.name }, ...rest]));
  expect(f.names().slice(0, 2)).toEqual([second!.name, first!.name]);
  expect(f.columns().slice(0, 2).map(item => item.id)).toEqual([first!.id, second!.id]);
});

it('refuses the whole plan when the board changed, a column is missing or a name is taken', () => {
  const f = local(), stale = f.plan(([a, ...rest]) => [{ ...a!, purpose: 'Old idea' }, ...rest]);
  f.store.updateColumn({ id: f.columns()[2]!.id, tint: 'sand' });
  const before = f.columns();
  expect(() => f.store.applyColumnPlan(stale)).toThrow(COLUMN_PLAN_REFUSED.changed);
  expect(() => f.store.applyColumnPlan(f.plan(columns => columns.slice(1)))).toThrow(COLUMN_PLAN_REFUSED.changed);
  expect(() => f.store.applyColumnPlan(f.plan(columns => columns.with(0, { ...columns[0]!, id: randomUUID() })))).toThrow(COLUMN_PLAN_REFUSED.changed);
  expect(() => f.store.applyColumnPlan({ ...f.plan(([a, b, ...rest]) => [b!, a!, ...rest]), workspaceId: randomUUID() })).toThrow(COLUMN_PLAN_REFUSED.changed);
  expect(() => f.store.applyColumnPlan(f.plan(([a, b, ...rest]) => [{ ...a!, tint: 'coral' }, { ...b!, name: a!.name.toUpperCase() }, ...rest])))
    .toThrow(COLUMN_PLAN_REFUSED.name);
  expect(() => f.store.applyColumnPlan(f.plan(columns => [...columns, { id: null, name: 'x'.repeat(81), purpose: '', symbol: 'default', tint: 'default' }])))
    .toThrow(COLUMN_PLAN_REFUSED.name);
  expect(f.columns()).toEqual(before);
});

it('keeps the order and the first column while the queue runs, but still takes a purpose', () => {
  const f = local(), first = f.columns()[0]!;
  const queue = (state: string) => f.store.db.prepare(`INSERT INTO project_queues (project_id,state,updated_at) VALUES (?,?,?)
    ON CONFLICT(project_id) DO UPDATE SET state=excluded.state`).run(f.projectId, state, new Date().toISOString());
  queue('running');
  expect(() => f.store.applyColumnPlan(f.plan(([a, b, ...rest]) => [b!, a!, ...rest]))).toThrow(COLUMN_PLAN_REFUSED.queue);
  queue('paused');
  expect(first.name).toBe('To Do');
  expect(() => f.store.applyColumnPlan(f.plan(([a, ...rest]) => [{ ...a!, name: 'Inbox' }, ...rest]))).toThrow(COLUMN_PLAN_REFUSED.queue);
  f.store.applyColumnPlan(f.plan(([a, ...rest]) => [{ ...a!, purpose: 'Next tasks' }, ...rest]));
  expect(f.columns()[0]).toMatchObject({ name: 'To Do', purpose: 'Next tasks' });
});

it.each([['symbol', { symbol: 'rocket' }], ['purpose', { purpose: 'a'.repeat(161) }], ['line break', { purpose: 'a\nb' }],
  ['launch settings', { autoStart: true }], ['empty name', { name: '' }]])('rejects an invalid %s', (_, extra) => {
  const f = local();
  expect(() => f.store.applyColumnPlan(f.plan(([a, ...rest]) => [{ ...a!, ...extra } as ColumnPlanEntry, ...rest]))).toThrow('Invalid request body');
});

it('carries purpose and symbol through a project package', () => {
  const f = local();
  f.store.applyColumnPlan(f.plan(([a, ...rest]) => [{ ...a!, purpose: 'Next tasks', symbol: 'inbox' }, ...rest]));
  const path = join(f.root, 'copy');
  mkdirSync(path);
  const copy = f.store.importProjectPackage({ name: 'Copy', path, json: JSON.stringify(f.store.exportProjectPackage(f.projectId)) });
  expect(f.store.snapshot(copy.id).columns[0]).toMatchObject({ name: 'To Do', purpose: 'Next tasks', symbol: 'inbox' });
});

async function team() {
  const f = local(), launch = vi.fn(() => ({ id: randomUUID() }));
  const server = new TeamCoordinatorHttp(f.store, launch);
  cleanups.unshift(() => server.close());
  const owner = createTeamWorkspace(f.store.db, { projectId: f.projectId, workspaceName: 'Team', ownerName: 'Owner' });
  const base = await server.start();
  const secure = { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (value: string) => Buffer.from(value),
    decryptStringAsync: async (value: Buffer) => ({ result: value.toString(), shouldReEncrypt: false }) };
  const connections = new TeamConnectionStore(f.root, secure);
  await connections.save({ workspaceId: owner.workspaceId, memberId: owner.owner.id, displayName: 'Owner', role: 'owner',
    coordinatorUrl: base, credential: owner.credential });
  const remote = new TeamRemoteClient(connections, new TeamJoinAttemptStore(f.root, secure));
  const scope = { projectId: f.projectId, workspaceId: owner.workspaceId, expectedMemberId: owner.owner.id };
  const teamPlan = async (change: (columns: ColumnPlanEntry[]) => ColumnPlanEntry[]) => {
    const board = await remote.board(scope);
    return { ...scope, expectedOrder: board.columnOrderRevision!, columns: change(board.columns.map(item => ({ id: item.id, name: item.name,
      purpose: item.purpose ?? '', symbol: item.symbol ?? 'default', tint: item.tint! }))) };
  };
  const post = (body: unknown, credential = owner.credential, suffix = '') =>
    fetch(`${base}/v1/projects/${f.projectId}/board/columns/plan${suffix}`, { method: 'POST',
      headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const join = (role: 'admin' | 'editor' | 'viewer') => acceptTeamMemberInvite(f.store.db,
    createTeamMemberInvite(f.store.db, owner.credential, owner.workspaceId, role).secret, role);
  return { ...f, f, launch, owner, remote, scope, teamPlan, post, join };
}

it('shares purpose and symbol with everyone in the project and lets only owner and admin apply a plan', async () => {
  const t = await team(), viewer = t.join('viewer'), editor = t.join('editor'), admin = t.join('admin');
  setTeamCapabilityGrant(t.f.store.db, t.owner.credential, t.projectId, editor.member.id, 'manage_task', true);
  const input = await t.teamPlan(([a, b, ...rest]) => [b!, { ...a!, purpose: 'Next tasks', symbol: 'inbox' }, ...rest]);
  for (const user of [viewer, editor])
    expect((await t.post({ ...input, expectedMemberId: user.member.id }, user.credential)).status).toBe(403);
  expect((await t.post(input, admin.credential)).status).toBe(403);
  const before = (await t.remote.board(t.scope));
  expect(before).toMatchObject({ supportsColumnPlan: true });
  expect(before.columns[0]).not.toHaveProperty('purpose');
  const receipt = await t.remote.applyColumnPlan(input);
  const after = await t.remote.board(t.scope);
  expect(after.columnOrderRevision).toBe(receipt.columnOrderRevision);
  expect(after.columns[1]).toMatchObject({ name: 'To Do', purpose: 'Next tasks', symbol: 'inbox' });
  // A repeated or outdated plan never overwrites what somebody else decided.
  await expect(t.remote.applyColumnPlan(input)).rejects.toThrow('Team data changed. Reload before retrying.');
  await expect(t.remote.applyColumnPlan({ ...input, expectedMemberId: randomUUID() })).rejects.toThrow(/not permitted/);
  expect(t.launch).not.toHaveBeenCalled();
});

it('never writes a hidden name back and never shares protected text', async () => {
  const t = await team(), secret = 'api_key=' + 'sk-' + 'a1B2c3D4'.repeat(5);
  const [first, second] = t.columns();
  t.f.store.updateColumn({ id: second!.id, name: secret });
  t.f.store.applyColumnPlan(t.plan(([a, ...rest]) => [{ ...a!, purpose: secret }, ...rest]));
  const shown = await t.remote.board(t.scope);
  expect(JSON.stringify(shown)).not.toContain('a1B2c3D4');
  await t.remote.applyColumnPlan(await t.teamPlan(([a, ...rest]) => [{ ...a!, tint: 'blue' }, ...rest]));
  expect(t.columns()[0]).toMatchObject({ id: first!.id, purpose: secret, tint: 'blue' });
  expect(t.columns()[1]).toMatchObject({ id: second!.id, name: secret });
  t.f.store.updateColumn({ id: t.columns()[2]!.id, name: secret + 'x' });
  await t.remote.applyColumnPlan(await t.teamPlan(([a, b, c, ...rest]) => [a!, b!, { ...c!, symbol: 'wait' }, ...rest]));
  expect(t.columns()[2]).toMatchObject({ name: secret + 'x', symbol: 'wait' });
  const leak = await t.teamPlan(([a, b, c, ...rest]) => [a!, b!, { ...c!, purpose: secret }, ...rest]);
  await expect(t.remote.applyColumnPlan(leak)).rejects.toThrow('HTTP 400');
  expect((await t.post(leak)).status).toBe(400);
});

it('names a pending required review and keeps the column as it is', async () => {
  const t = await team(), doing = t.columns()[1]!;
  const card = t.f.store.createCard({ projectId: t.projectId, columnId: doing.id, title: 'Vending machine' });
  t.f.store.db.prepare(`INSERT INTO board_reviews (id, project_id, card_id, role, required, instruction) VALUES (?, ?, ?, 'code', 1, '')`)
    .run(randomUUID(), t.projectId, card.id);
  await expect(t.remote.applyColumnPlan(await t.teamPlan(([a, b, ...rest]) => [a!, { ...b!, name: 'Fertig' }, ...rest]))).rejects.toThrow(/Pflichtprüfung/);
  expect(t.columns()[1]!.name).toBe(doing.name);
});

it('rejects foreign projects, query strings and plans beyond the limits', async () => {
  const t = await team(), input = await t.teamPlan(columns => columns);
  expect((await t.post({ ...input, projectId: randomUUID() })).status).toBe(400);
  expect((await t.post(input, t.owner.credential, '?x=1')).status).toBe(400);
  expect((await t.post({ ...input, columns: input.columns.map(item => ({ ...item, purpose: 'a'.repeat(161) })) })).status).toBe(400);
  expect((await t.post({ ...input, columns: [] })).status).toBe(400);
  expect((await t.post({ ...input, columns: Array.from({ length: 51 }, (_, index) => ({ id: null, name: `Column ${index}`, purpose: '',
    symbol: 'default', tint: 'default' })) })).status).toBe(400);
  expect((await t.post(input)).status).toBe(200);
});
