import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { checkedTeamIdeaList, teamIdeaList, teamIdeaText, teamTrelloIdeas } from '../../src/main/team-trello-ideas';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember,
  setTeamProjectAccess } from '../../src/main/team-workspace';
import { TEAM_ORDER_DENIED, TEAM_ORDER_INVALID } from '../../src/shared/team-run-order';
import type { TeamTrelloItem } from '../../src/shared/team-trello';

const item = (index: number, extra: Partial<TeamTrelloItem> = {}): TeamTrelloItem => ({
  sourceId: (index + 10).toString(16).padStart(24, '0'), title: 'Topic ' + index, listName: 'Roadmap', description: 'Shared text ' + index, ...extra });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-ideas-'));
  const file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  const projectId = store.createProject({ path: root, name: 'Synthetic ideas' }).id;
  const todo = store.snapshot(projectId).columns[0]!.id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  const { workspaceId, credential } = owner;
  const invite = (role: 'viewer' | 'editor' | 'admin') => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, credential, workspaceId, role, projectId).secret, role);
  const collect = (...items: TeamTrelloItem[]) => teamTrelloIdeas(store, projectId, { action: 'collect', confirmed: true, items }, credential);
  const list = (token = credential) => teamIdeaList(store, projectId, token);
  const transfer = (...ids: string[]) => projectPlanningData(store, projectId, { action: 'apply', source: 'ideas', confirmed: true, reorder: true,
    digest: projectPlanningData(store, projectId, { action: 'read', source: 'ideas' }, credential).digest, columnId: todo,
    edits: ids.map(id => ({ id, priority: 'none' as const, after: [] })) }, credential);
  const restart = () => { store.close(); store = new StudioStore(file); };
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  return { db: () => store.db, current: () => store, projectId, credential, workspaceId, ownerId: owner.owner.id, invite, collect, list, transfer, restart };
}

it('shows titles and lists to every reader and descriptions only to those who plan', () => {
  const f = fixture();
  const long = 'First line\n\n' + 'Details of the round. '.repeat(40) + 'Last condition';
  f.collect(item(0, { description: long }), item(1, { listName: null, description: 'Short note' }), item(2, { description: '' }));
  const mine = f.list();
  expect(mine).toMatchObject({ projectId: f.projectId, texts: true });
  expect(mine.ideas.map(idea => [idea.title, idea.list, idea.taken])).toEqual([['Topic 0', 'Roadmap', false], ['Topic 1', null, false], ['Topic 2', 'Roadmap', false]]);
  expect(mine.ideas[0]).toMatchObject({ more: true, excerpt: expect.stringMatching(/^First line Details of the round\./) });
  expect(mine.ideas[0]!.excerpt!.length).toBeLessThanOrEqual(240);
  expect(mine.ideas[1]).toMatchObject({ excerpt: 'Short note' });
  expect(mine.ideas[1]).not.toHaveProperty('more');
  expect(mine.ideas[2]).not.toHaveProperty('excerpt');
  expect(teamIdeaText(f.current(), f.projectId, mine.ideas[0]!.id, f.credential)).toEqual({ id: mine.ideas[0]!.id, description: long });

  for (const role of ['viewer', 'editor'] as const) {
    const user = f.invite(role), seen = f.list(user.credential);
    expect(seen.texts).toBe(false);
    expect(seen.ideas).toEqual(mine.ideas.map(({ excerpt: _excerpt, more: _more, ...row }) => row));
    expect(JSON.stringify(seen)).not.toMatch(/First line|Short note|Last condition/);
    expect(() => teamIdeaText(f.current(), f.projectId, mine.ideas[0]!.id, user.credential)).toThrow(TEAM_ORDER_DENIED);
  }
  const admin = f.invite('admin');
  expect(f.list(admin.credential)).toEqual(mine);
  setTeamProjectAccess(f.db(), f.credential, f.projectId, admin.member.id, 'read');
  expect(f.list(admin.credential).texts).toBe(false);
  setTeamProjectAccess(f.db(), f.credential, f.projectId, admin.member.id, 'none');
  expect(() => f.list(admin.credential)).toThrow('not permitted');
  revokeTeamMember(f.db(), f.credential, admin.member.id);
  expect(() => f.list(admin.credential)).toThrow();
});

it('never sends a text or title that looks like access data, not even to the owner', () => {
  const f = fixture();
  f.collect(item(0), item(1));
  const [first, second] = f.list().ideas;
  f.db().prepare('UPDATE team_trello_ideas SET description=? WHERE id=?').run('draft '.repeat(400) + ' token: synthetic-data', first!.id);
  f.db().prepare('UPDATE team_trello_ideas SET title=?, list_name=? WHERE id=?').run('api_key=synthetic-value', 'password: synthetic', second!.id);
  const { ideas } = f.list();
  expect(ideas[0]).toMatchObject({ title: 'Topic 0', hidden: true });
  expect(ideas[0]).not.toHaveProperty('excerpt');
  expect(JSON.stringify(ideas)).not.toContain('synthetic');
  expect(() => teamIdeaText(f.current(), f.projectId, first!.id, f.credential)).toThrow(TEAM_ORDER_INVALID);
  expect(f.list(f.invite('viewer').credential).ideas[0]).not.toHaveProperty('hidden');
});

it('leads a transferred idea to its card and keeps it marked after a restart, an archive and a removal', () => {
  const f = fixture();
  f.collect(item(0), item(1), item(2));
  const [a, b] = f.list().ideas;
  f.transfer(a!.id, b!.id);
  const created = ['Topic 0', 'Topic 1'].map(title => f.db().prepare('SELECT id FROM cards WHERE title=?').pluck().get(title));
  f.restart();
  expect(f.list().ideas.map(idea => [idea.taken, idea.cardId])).toEqual([[true, created[0]], [true, created[1]], [false, undefined]]);
  expect(f.list(f.invite('viewer').credential).ideas[0]).toMatchObject({ taken: true, cardId: created[0] });
  f.db().prepare('UPDATE cards SET archived_at=? WHERE id=?').run(new Date().toISOString(), created[0]);
  f.db().prepare('DELETE FROM cards WHERE id=?').run(created[1]);
  expect(f.list().ideas.map(idea => [idea.taken, idea.cardId])).toEqual([[true, undefined], [true, undefined], [false, undefined]]);
});

it('reads over the network with a confirmed member and treats an older team server as unsupported', async () => {
  const f = fixture();
  f.collect(...Array.from({ length: 3000 }, (_, index) => item(index, { description: 'Task ' + index + ' ' + 'ä'.repeat(1200) })));
  const viewer = f.invite('viewer');
  const server = new TeamCoordinatorHttp(f.current());
  const url = await server.start();
  try {
    const remote = (memberId: string, credential: string) => ({ scope: { workspaceId: f.workspaceId, projectId: f.projectId, expectedMemberId: memberId },
      client: new TeamRemoteClient({ get: async () => ({ coordinatorUrl: url, memberId, credential }) } as never, {} as never) });
    const owner = remote(f.ownerId, f.credential), reader = remote(viewer.member.id, viewer.credential);
    const all = await owner.client.teamIdeas(owner.scope);
    expect(all).toEqual(f.list());
    expect((await owner.client.teamIdeaText({ ...owner.scope, ideaId: all!.ideas[7]!.id })).description).toBe('Task 7 ' + 'ä'.repeat(1200));
    const limited = await reader.client.teamIdeas(reader.scope);
    expect(limited).toMatchObject({ texts: false });
    expect(limited!.ideas).toHaveLength(3000);
    await expect(reader.client.teamIdeaText({ ...reader.scope, ideaId: all!.ideas[7]!.id })).rejects.toThrow();
    await expect(owner.client.teamIdeas({ ...owner.scope, expectedMemberId: viewer.member.id })).rejects.toThrow();
    await expect(owner.client.teamIdeaText({ ...owner.scope, ideaId: 'x/../board' })).rejects.toThrow(TEAM_ORDER_INVALID);
    const get = (path: string, token = f.credential) => fetch(url + '/v1/projects/' + f.projectId + '/trello-ideas' + path, { headers: { authorization: 'Bearer ' + token } });
    expect((await get('?all=1')).status).toBeGreaterThanOrEqual(400);
    expect((await get('/' + f.projectId)).status).toBeGreaterThanOrEqual(400);
    expect((await get('/' + all!.ideas[7]!.id, viewer.credential)).status).toBe(403);
    expect((await get('', 'wrong')).status).toBe(401);

    // An older team server does not name the capability. Nothing else is requested.
    const asked: string[] = [];
    const older = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: url, memberId: f.ownerId, credential: f.credential }) } as never, {} as never,
      async (target, init) => {
        asked.push(new URL(String(target)).pathname);
        const response = await fetch(target, init);
        if (asked.at(-1) !== '/v1/workspace') return response;
        const { protocolCapabilities, ...rest } = await response.json() as { protocolCapabilities: Record<string, number> };
        return Response.json({ ...rest, protocolCapabilities: { ...protocolCapabilities, ideaList: undefined } });
      });
    expect(await older.teamIdeas(owner.scope)).toBeUndefined();
    expect(asked).toContain('/v1/workspace');
    expect(asked.some(path => path.includes('trello-ideas'))).toBe(false);
  } finally { await server.close(); }
}, 60_000);

it('accepts only a complete answer for the requested project', () => {
  const f = fixture();
  f.collect(item(0));
  const good = f.list(), row = good.ideas[0]!;
  expect(checkedTeamIdeaList({ ...good, later: 1, ideas: [{ ...row, later: 1 }] }, f.projectId)).toEqual(good);
  for (const wrong of [null, { ...good, projectId: f.workspaceId }, { ...good, ideas: [row, row] }, { ...good, ideas: [{ ...row, title: 7 }] },
    { ...good, ideas: [{ ...row, cardId: 'other' }] }, { ...good, texts: false }, { ...good, ideas: [{ ...row, taken: 'no' }] }])
    expect(() => checkedTeamIdeaList(wrong, f.projectId)).toThrow(TEAM_ORDER_INVALID);
});
