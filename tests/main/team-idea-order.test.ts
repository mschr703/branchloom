import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { undoTeamTransfer, readTeamTransfer } from '../../src/main/team-idea-transfer';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { checkedTeamIdeaList, orderTeamIdea, teamIdeaList, teamTrelloIdeas } from '../../src/main/team-trello-ideas';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, setTeamProjectAccess } from '../../src/main/team-workspace';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_INVALID } from '../../src/shared/team-run-order';
import type { TeamTrelloItem } from '../../src/shared/team-trello';

const item = (index: number): TeamTrelloItem => ({ sourceId: (index + 10).toString(16).padStart(24, '0'), title: 'T' + index, listName: 'Roadmap', description: 'Text ' + index });

function fixture(count = 4) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-order-')), file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ path: root, name: 'Synthetic' }).id;
  const { workspaceId, credential, owner } = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  const invite = (role: 'viewer' | 'editor' | 'admin') => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, credential, workspaceId, role, projectId).secret, role);
  const collect = (...items: TeamTrelloItem[]) => teamTrelloIdeas(store, projectId, { action: 'collect', confirmed: true, items }, credential);
  const list = (token = credential) => teamIdeaList(store, projectId, token);
  const titles = (token = credential) => list(token).ideas.map(idea => idea.title);
  const id = (title: string) => list().ideas.find(idea => idea.title === title)!.id;
  const move = (title: string, target: string, after = false, token = credential) =>
    orderTeamIdea(store, projectId, { action: 'order', ideaId: id(title), targetId: id(target), after }, token);
  const planning = () => projectPlanningData(store, projectId, { action: 'read', source: 'ideas' }, credential);
  collect(...Array.from({ length: count }, (_, index) => item(index)));
  return { current: () => store, projectId, workspaceId, credential, ownerId: owner.id, invite, collect, list, titles, id, move, planning,
    restart: () => { store.close(); store = new StudioStore(file); } };
}

it('keeps one order for the whole team after a restart and leaves a reviewed plan valid', () => {
  const f = fixture(), before = f.list(), { digest } = f.planning();
  expect(f.move('T3', 'T0')).toEqual({ projectId: f.projectId, ordered: true });
  f.move('T0', 'T2', true);
  f.restart();
  expect(f.titles()).toEqual(['T3', 'T1', 'T2', 'T0']);
  expect(f.titles(f.invite('viewer').credential)).toEqual(['T3', 'T1', 'T2', 'T0']);
  // Only the place changes. Texts, dates and the planning state stay as they were.
  expect([...f.list().ideas].sort((a, b) => a.title.localeCompare(b.title))).toEqual(before.ideas);
  expect(f.planning().cards.map(card => card.title)).toEqual(['T3', 'T1', 'T2', 'T0']);
  expect(f.planning().digest).toBe(digest);
  // A later import continues at the end, exactly as without an order.
  f.collect(item(4), item(5));
  expect(f.titles()).toEqual(['T3', 'T1', 'T2', 'T0', 'T4', 'T5']);
  f.move('T5', 'T1');
  expect(f.titles()).toEqual(['T3', 'T5', 'T1', 'T2', 'T0', 'T4']);
});

it('puts an idea back at its place when its transfer is undone', () => {
  const f = fixture(), { current, projectId, credential } = f;
  f.move('T3', 'T1');
  const { digest, ideaColumns } = f.planning();
  projectPlanningData(current(), projectId, { action: 'apply', source: 'ideas', confirmed: true, reorder: true, digest, columnId: ideaColumns![0]!.id,
    edits: [{ id: f.id('T3'), priority: 'none', after: [] }] }, credential);
  expect(f.list().ideas.map(idea => [idea.title, idea.taken])).toEqual([['T0', false], ['T3', true], ['T1', false], ['T2', false]]);
  f.move('T2', 'T0');
  undoTeamTransfer(current(), projectId, { action: 'undo', confirmed: true, stamp: readTeamTransfer(current(), projectId, credential).transfer!.stamp }, credential);
  expect(f.list().ideas.map(idea => [idea.title, idea.taken])).toEqual([['T2', false], ['T0', false], ['T3', false], ['T1', false]]);
});

it('lets only those order who may release plans and says so in the list', () => {
  const f = fixture(), admin = f.invite('admin');
  expect(f.list().arrange).toBe(true);
  for (const role of ['viewer', 'editor'] as const) {
    const user = f.invite(role);
    expect(f.list(user.credential)).not.toHaveProperty('arrange');
    expect(() => f.move('T3', 'T0', false, user.credential)).toThrow();
  }
  f.move('T3', 'T0', false, admin.credential);
  setTeamProjectAccess(f.current().db, f.credential, f.projectId, admin.member.id, 'read');
  expect(f.list(admin.credential)).not.toHaveProperty('arrange');
  expect(() => f.move('T3', 'T2', true, admin.credential)).toThrow(/permitted|denied|Zugriff/i);
  expect(f.titles()).toEqual(['T3', 'T0', 'T1', 'T2']);
});

it('refuses a missing or foreign idea and unclear requests without a change', () => {
  const f = fixture(), [a, b] = f.list().ideas.map(idea => idea.id) as [string, string];
  const send = (change: unknown) => () => orderTeamIdea(f.current(), f.projectId, change, f.credential);
  const good = { action: 'order', ideaId: a, targetId: b, after: true };
  for (const change of [null, [], { ...good, after: 'yes' }, { ...good, targetId: a }, { ...good, ideaId: 'x' }, { ...good, extra: 1 }, { ...good, action: 'collect' }])
    expect(send(change)).toThrow(TEAM_ORDER_INVALID);
  expect(send({ ...good, targetId: f.projectId })).toThrow(TEAM_ORDER_CHANGED);
  expect(send({ ...good, ideaId: f.workspaceId })).toThrow(TEAM_ORDER_CHANGED);
  expect(f.titles()).toEqual(['T0', 'T1', 'T2', 'T3']);
  expect(f.current().db.prepare('SELECT count(*) FROM team_trello_ideas WHERE position IS NOT NULL').pluck().get()).toBe(0);
});

it('orders over the network and offers nothing where an older team server cannot do it', async () => {
  const f = fixture(), viewer = f.invite('viewer'), server = new TeamCoordinatorHttp(f.current());
  const url = await server.start();
  try {
    const remote = (memberId: string, credential: string, transport?: typeof fetch) => {
      const client = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: url, memberId, credential }) } as never, {} as never, transport);
      const scope = { workspaceId: f.workspaceId, projectId: f.projectId, expectedMemberId: memberId };
      return { list: () => client.teamIdeas(scope), move: (ideaId: string, targetId: string, after: boolean) => client.orderTeamIdea({ ...scope, ideaId, targetId, after }) };
    };
    const owner = remote(f.ownerId, f.credential), reader = remote(viewer.member.id, viewer.credential);
    const all = (await owner.list())!, [first, , , last] = all.ideas;
    expect(all.arrange).toBe(true);
    await owner.move(last!.id, first!.id, false);
    expect((await reader.list())!.ideas.map(idea => idea.title)).toEqual(['T3', 'T0', 'T1', 'T2']);
    await expect(reader.move(first!.id, last!.id, false)).rejects.toThrow();
    await expect(owner.move(first!.id, f.projectId, false)).rejects.toThrow();
    await expect(owner.move(first!.id, 'x/../board', false)).rejects.toThrow(TEAM_ORDER_INVALID);
    expect(f.titles()).toEqual(['T3', 'T0', 'T1', 'T2']);
  } finally { await server.close(); }
  // An older team server does not name the right. The view then offers no order.
  const { arrange: _arrange, ...older } = f.list();
  expect(checkedTeamIdeaList(older, f.projectId)).not.toHaveProperty('arrange');
  expect(() => checkedTeamIdeaList({ ...older, arrange: 'yes' }, f.projectId)).toThrow(TEAM_ORDER_INVALID);
});

it('adds the place to an existing database once and stays quick with a full collection', () => {
  const f = fixture(1);
  f.current().db.exec('ALTER TABLE team_trello_ideas DROP COLUMN position');
  f.restart(); f.restart();
  f.collect(...Array.from({ length: 2999 }, (_, index) => item(index + 1)));
  const { ideas } = f.list(), started = performance.now();
  orderTeamIdea(f.current(), f.projectId, { action: 'order', ideaId: ideas[2999]!.id, targetId: ideas[0]!.id, after: false }, f.credential);
  expect(performance.now() - started).toBeLessThan(2_000);
  expect(f.titles().slice(0, 3)).toEqual(['T2999', 'T0', 'T1']);
});
