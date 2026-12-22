import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { setProjectRunPause } from '../../src/main/project-pause';
import { PLANNING_CHANGED, projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { checkedTeamTrelloResult, teamTrelloIdeas } from '../../src/main/team-trello-ideas';
import { applyTeamWhiteboardMutation } from '../../src/main/team-whiteboard';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember,
  setTeamProjectAccess } from '../../src/main/team-workspace';
import type { PlanningChange } from '../../src/shared/project-planning';
import type { TeamTrelloChange, TeamTrelloItem } from '../../src/shared/team-trello';
import { TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../../src/shared/team-run-order';

const item = (index: number, description = 'Full shared text'): TeamTrelloItem => ({
  sourceId: (index + 10).toString(16).padStart(24, '0'), title: 'Topic ' + index, listName: 'Roadmap', description,
});
const collect = (...items: TeamTrelloItem[]) => ({ action: 'collect', confirmed: true, items } as const);
const check = (...sourceIds: string[]) => ({ action: 'check', sourceIds } as const);
const read = { action: 'read', source: 'ideas' } as const;
const details = { ...read, includeDescriptions: true } as const;
const apply = (digest: string, columnId: string, ids: string[]) => ({
  action: 'apply', source: 'ideas', confirmed: true, reorder: true, digest, columnId,
  edits: ids.map((id, i) => ({ id, priority: 'urgent' as const, after: i ? [ids[i - 1]!] : [] })),
} as const);

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-trello-'));
  const file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  const projectId = store.createProject({ path: root, name: 'Synthetic Trello' }).id;
  const todo = store.snapshot(projectId).columns[0]!.id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  const { workspaceId, credential } = owner;
  const scope = { projectId, workspaceId, expectedMemberId: owner.owner.id };
  const invite = (role: 'viewer' | 'editor' | 'admin') => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, credential, workspaceId, role, projectId).secret, role);
  const importIdeas = (change: TeamTrelloChange, token = credential) => teamTrelloIdeas(store, projectId, change, token);
  const plan = (change: PlanningChange = read) => projectPlanningData(store, projectId, change, credential);
  const restart = () => { store.close(); store = new StudioStore(file); return store; };
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  return { store, todo, credential, owner, scope, projectId, invite, importIdeas, plan, restart };
}

it('keeps stable source IDs through a restart, mixed Whiteboard confirmation and repeat imports', () => {
  const { store, todo, credential, projectId, importIdeas, plan, restart } = fixture();
  const text = 'Start\n' + 'Long task details. '.repeat(300) + '\nLast acceptance condition';
  const a = item(0, text), b = item(1);
  expect(importIdeas(check(a.sourceId))).toEqual({ known: [], created: 0, skipped: 0 });
  expect(importIdeas(collect(a, b))).toEqual({ known: [], created: 2, skipped: 0 });
  expect(store.db.prepare('SELECT 1 FROM whiteboard_nodes').get()).toBeUndefined();
  expect(store.db.prepare('SELECT 1 FROM cards').get()).toBeUndefined();
  const idea = applyTeamWhiteboardMutation(store, { credential, projectId, mutationId: randomUUID(),
    operation: { kind: 'create-node', title: 'Shared draft', description: 'Shared note', x: 0, y: 0 } }).node!;
  const before = plan();
  const { db } = restart();
  expect(plan()).toEqual(before);
  expect(before.cards.every(c => !('description' in c) && !('descriptionTruncated' in c))).toBe(true);
  const full = plan(details);
  expect(full.digest).toBe(before.digest);
  expect(full.cards.find(c => c.id === idea.id)?.description).toBe('Shared note');
  const first = full.cards.find(c => c.title === a.title)!;
  expect(first).toMatchObject({ column: 'Roadmap', columnId: 'ideas', descriptionTruncated: true });
  expect(first.description).toMatch(/^Start\n.*\n\[…\]\n.*\nLast acceptance condition$/);
  expect(first.description!.length).toBeLessThanOrEqual(1600);
  const command = apply(before.digest, todo, [first.id, idea.id]);
  const result = plan(command);
  expect(result.created).toBe(2);
  expect(result.excluded.completed).toBe(2);
  expect(result.cards.map(c => c.title)).toEqual([b.title]);
  expect(() => plan(command)).toThrow(PLANNING_CHANGED);
  const rows = db.prepare('SELECT id, title, description, priority FROM cards ORDER BY position').all() as { id: string }[];
  expect(rows[0]).toMatchObject({ title: a.title, description: text, priority: 'urgent' });
  expect(rows[1]).toMatchObject({ title: 'Shared draft', description: 'Shared note' });
  expect(db.prepare('SELECT child_card_id, prerequisite_card_id FROM card_run_dependencies').get()).toEqual({
    child_card_id: rows[1]!.id, prerequisite_card_id: rows[0]!.id,
  });
  expect(db.prepare('SELECT card_id FROM trello_imports WHERE source_id=?').pluck().get(a.sourceId)).toBe(rows[0]!.id);
  expect(importIdeas(collect({ ...a, title: 'New title', sourceId: a.sourceId.toUpperCase() }, b))).toEqual({
    known: [a.sourceId, b.sourceId], created: 0, skipped: 2,
  });
  db.prepare('DELETE FROM cards WHERE id=?').run(rows[0]!.id);
  expect(importIdeas(collect(a)).created).toBe(0);
  expect(plan().cards.map(c => c.title)).toEqual([b.title]);
  expect(db.prepare('SELECT 1 FROM sessions').get()).toBeUndefined();
});

it('validates every item before writing, rejects hostile fields before connecting and only accepts a subset of requested IDs', async () => {
  const { scope, plan, importIdeas } = fixture();
  const a = item(1), b = item(2);
  let connections = 0;
  const client = new TeamRemoteClient({ get: async () => { connections++; throw Error('unexpected'); } } as never, {} as never);
  const malformed = [
    { ...check(a.sourceId), body: 'private' }, check(a.sourceId, a.sourceId.toUpperCase()),
    { ...collect(a), confirmed: false }, { ...collect(a), token: 'private' },
    collect(a, a), collect(a, { ...b, sourceId: 'wrong' }), collect(a, { ...b, listName: 'X'.repeat(161) }),
    collect(a, { ...b, title: 'X'.repeat(161) }), collect(a, { ...b, description: 'X'.repeat(30_001) }),
    collect(a, { ...b, description: 'x'.repeat(7000) + ' password: secret-example' }),
    collect(a, { ...b, listName: 'api_key=synthetic' }), collect(a, { ...b, title: 'Topic\nName' }),
    collect(a, { ...b, title: 'Bearer private-value' }), collect(a, { ...b, title: '  ' }),
    { ...collect(a), items: [{ ...a, members: [] }] },
  ];
  for (const command of malformed) {
    expect(() => importIdeas(command as never)).toThrow(TEAM_ORDER_INVALID);
    await expect(client.teamTrelloIdeas(scope, command as never)).rejects.toThrow(TEAM_ORDER_INVALID);
  }
  expect(connections).toBe(0);
  expect(plan().cards).toEqual([]);
  for (const response of [{ known: [b.sourceId], created: 0, skipped: 1 }, { known: [], created: 1, skipped: 0 },
    { known: [], created: 0, skipped: 0, text: 'extra' }])
    expect(() => checkedTeamTrelloResult(response, check(a.sourceId))).toThrow(TEAM_ORDER_INVALID);
});

it('checks authority, project pause, duplicate card imports and changes between planning and confirmation', () => {
  const { store, todo, credential, projectId, invite, importIdeas, plan } = fixture();
  const a = item(0), b = item(1), c = item(2);
  const admin = invite('admin');
  for (const role of ['viewer', 'editor'] as const) {
    const user = invite(role);
    expect(() => importIdeas(check(a.sourceId), user.credential)).toThrow('not permitted');
    expect(() => importIdeas(collect(a), user.credential)).toThrow('not permitted');
  }
  const prior = store.createCard({ title: 'Already imported', projectId, columnId: todo });
  store.db.prepare('INSERT INTO trello_imports VALUES (?,?,?,?)').run(projectId, a.sourceId, prior.id, 'earlier');
  expect(importIdeas(collect(a, b), admin.credential)).toEqual({ known: [a.sourceId], created: 1, skipped: 1 });
  expect(store.db.prepare('SELECT actor_id FROM team_trello_ideas').pluck().get()).toBe(admin.member.id);
  const before = plan();
  setTeamProjectAccess(store.db, credential, projectId, admin.member.id, 'read');
  expect(() => importIdeas(collect(c), admin.credential)).toThrow('not permitted');
  revokeTeamMember(store.db, credential, admin.member.id);
  expect(() => importIdeas(check(b.sourceId), admin.credential)).toThrow();
  setProjectRunPause(store, { projectId, paused: true });
  expect(() => importIdeas(collect(c))).toThrow(TEAM_ORDER_LOCKED);
  setProjectRunPause(store, { projectId, paused: false });
  const secret = 'draft '.repeat(320) + ' token: synthetic-data';
  store.db.prepare('UPDATE team_trello_ideas SET description=? WHERE source_id=?').run(secret, b.sourceId);
  const next = plan(details);
  expect(next.cards[0]?.descriptionTruncated).toBe(true);
  expect(next.cards[0]?.description).toBeUndefined();
  expect(() => plan(apply(before.digest, todo, [before.cards[0]!.id]))).toThrow(PLANNING_CHANGED);
  expect(store.db.prepare('SELECT COUNT(*) FROM cards').pluck().get()).toBe(1);
});

it('rolls back both draft imports and mixed promotions on late database failures', () => {
  const { store, todo, importIdeas, plan } = fixture();
  const { db } = store;
  db.exec("CREATE TRIGGER test_stop BEFORE INSERT ON team_trello_ideas WHEN NEW.title='Topic 2' BEGIN SELECT RAISE(ABORT,'rollback'); END");
  expect(() => importIdeas(collect(item(1), item(2)))).toThrow('rollback');
  expect(plan().cards).toHaveLength(0);
  importIdeas(collect(item(1), item(3)));
  const preview = plan();
  db.exec("CREATE TRIGGER test_edge BEFORE INSERT ON card_run_dependencies BEGIN SELECT RAISE(ABORT,'rollback'); END");
  expect(() => plan(apply(preview.digest, todo, preview.cards.map(c => c.id)))).toThrow('rollback');
  expect(plan()).toEqual(preview);
  expect(db.prepare('SELECT 1 FROM cards').get()).toBeUndefined();
  expect(db.prepare('SELECT 1 FROM trello_imports').get()).toBeUndefined();
});

it('requires a current hosted project revision both before and after the upload', async () => {
  const { store, projectId, credential, plan } = fixture();
  let valid = 1;
  const server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, false,
    (id, revision) => id === projectId && (!revision || (revision === 'current' && valid-- > 0)));
  try {
    const url = await server.start() + '/v1/projects/' + projectId + '/trello-ideas';
    const post = (revision?: string) => fetch(url, { method: 'POST', body: JSON.stringify(collect(item(1))),
      headers: { authorization: 'Bearer ' + credential, 'content-type': 'application/json',
        ...(revision && { 'x-branchloom-project-revision': revision }) } });
    expect((await post()).status).toBe(403);
    expect((await post('current')).status).toBe(403);
    expect(plan().cards).toEqual([]);
    valid = 2;
    expect((await post('current')).status).toBe(200);
    expect(plan().cards).toHaveLength(1);
  } finally { await server.close(); }
});

it('loads 5,000 shared drafts beyond the Whiteboard limit over HTTP and keeps descriptions opt-in', async () => {
  const { store, scope, credential, todo } = fixture();
  const server = new TeamCoordinatorHttp(store);
  try {
    const coordinatorUrl = await server.start();
    const account = { coordinatorUrl, memberId: scope.expectedMemberId, credential };
    const remote = new TeamRemoteClient({ get: async () => account } as never, {} as never);
    const post = (change: TeamTrelloChange) => remote.teamTrelloIdeas(scope, change);
    const items = Array.from({ length: 5000 }, (_, i) => item(i, i + ' - ' + 'Tasks. '.repeat(200)));
    const command = collect(...items);
    expect(Buffer.byteLength(JSON.stringify(command))).toBeGreaterThan(7 * 1024 * 1024);
    expect(await post(command)).toEqual({ known: [], created: 5000, skipped: 0 });
    expect((await post(check(...items.map(i => i.sourceId)))).known).toEqual(items.map(i => i.sourceId));
    await expect(post(collect(item(5001)))).rejects.toThrow();
    const compact = await remote.projectPlanning(scope, read);
    expect(compact.cards).toHaveLength(5000);
    expect(compact.cards.some(c => c.description)).toBe(false);
    const full = await remote.projectPlanning(scope, details);
    expect(full.digest).toBe(compact.digest);
    expect(full.cards.at(-1)?.description).toBe(items.at(-1)!.description.trim());
    expect(store.db.prepare('SELECT 1 FROM whiteboard_nodes').get()).toBeUndefined();
    expect(store.db.prepare('SELECT 1 FROM cards').get()).toBeUndefined();
    const ids = compact.cards.map(c => c.id);
    const result = await remote.projectPlanning(scope, apply(full.digest, todo, ids));
    expect(result).toMatchObject({ created: 5000, cards: [], excluded: { completed: 5000 } });
    expect(store.db.prepare('SELECT COUNT(*) FROM card_run_dependencies').pluck().get()).toBe(4999);
    expect(store.db.prepare('SELECT 1 FROM team_agent_launches').get()).toBeUndefined();
    expect(store.db.prepare('SELECT 1 FROM whiteboard_nodes').get()).toBeUndefined();
  } finally { await server.close(); }
}, 90_000);
