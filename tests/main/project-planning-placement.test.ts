import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { listIdeas, saveIdea } from '../../src/main/ideas';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { PLANNING_CHANGED, projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { teamTrelloIdeas } from '../../src/main/team-trello-ideas';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import type { PlanningChange } from '../../src/shared/project-planning';
import { TEAM_ORDER_INVALID } from '../../src/shared/team-run-order';

const titles = ['Münze einwerfen', 'Limo ausgeben', 'Preis anzeigen'];

/** A column that is already in use, including an archived card between the others. */
function board(store: StudioStore, projectId: string, count = 200) {
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const cards = Array.from({ length: count }, (_, i) => store.createCard({ projectId, columnId, title: 'Vorhanden ' + i }));
  store.setCardArchived({ id: cards[5]!.id, archived: true });
  const rows = () => store.db.prepare(`SELECT id, title, content_revision AS revision, updated_at AS updated, archived_at AS archived
    FROM cards WHERE column_id=? ORDER BY position, created_at, id`).all(columnId) as { id: string; title: string }[];
  return { columnId, rows, existing: rows() };
}

function local() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-placement-'));
  const store = new StudioStore(join(root, 'local.sqlite'));
  const service = new ProjectPlanningService(store, {} as never);
  onTestFinished(() => { service.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ name: 'Automatenstadt', path: root }).id;
  for (const title of titles) saveIdea(store, { projectId, title, body: 'Text zu ' + title, turns: [], category: 'idea' });
  const read = () => projectPlanningData(store, projectId, { action: 'read', source: 'ideas' });
  return { store, service, projectId, read, id: (i: number) => read().cards.find(card => card.title === titles[i])!.id,
    ...board(store, projectId) };
}

it('puts the confirmed selection first without changing any existing card, and names the new cards in order', async () => {
  const { store, service, projectId, columnId, existing, rows, read, id } = local();
  const before = read();
  expect(before.placement).toBe(true);
  const chosen = [id(2), id(0)];
  const result = await service.handle({ projectId, source: 'ideas', action: 'transfer', digest: before.digest, columnId,
    ideaIds: chosen, confirmed: true, place: 'start' });
  const links = new Map(listIdeas(store, projectId).map(idea => [idea.id, idea.cardId]));
  expect(result.cardIds).toEqual(chosen.map(idea => links.get(idea)));
  expect(rows().slice(0, 2).map(row => row.title)).toEqual([titles[2], titles[0]]);
  // Moving back must not void a review or look like an edit.
  expect(rows().slice(2)).toEqual(existing);
  const last = read();
  const end = await service.handle({ projectId, source: 'ideas', action: 'transfer', digest: last.digest, columnId,
    ideaIds: [last.cards[0]!.id], confirmed: true, place: 'end' });
  expect(rows().at(-1)).toMatchObject({ id: end.cardIds![0], title: titles[1] });
  expect(rows()).toHaveLength(203);
});

it('accepts a place only with ideas and only as start or end', () => {
  const { store, projectId, columnId, existing, rows, read, id } = local();
  const change = { action: 'apply', source: 'ideas', digest: read().digest, columnId, reorder: true, confirmed: true,
    edits: [{ id: id(0), priority: 'none', after: [] }] } as const;
  for (const place of ['', 'middle', null, undefined, 3])
    expect(() => projectPlanningData(store, projectId, { ...change, place: place as never })).toThrow(TEAM_ORDER_INVALID);
  const { digest, cards, placement } = projectPlanningData(store, projectId, { action: 'read' });
  expect(placement).toBeUndefined();
  expect(() => projectPlanningData(store, projectId, { action: 'apply', digest, reorder: false, confirmed: true, place: 'start',
    edits: [{ id: cards[0]!.id, priority: 'high', after: [] }] } as never)).toThrow(TEAM_ORDER_INVALID);
  expect(rows()).toEqual(existing);
  // An older client does not expect the new field in the answer.
  expect(projectPlanningData(store, projectId, change).cardIds).toBeUndefined();
});

async function team(options: { old?: boolean; answer?: (body: Record<string, unknown>) => void } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-placement-'));
  const host = new StudioStore(join(root, 'host.sqlite')), device = new StudioStore(join(root, 'device.sqlite'));
  const server = new TeamCoordinatorHttp(host);
  const projectId = host.createProject({ name: 'Automatenstadt', path: root }).id;
  const used = board(host, projectId);
  const { workspaceId, credential, owner } = createTeamWorkspace(host.db, { projectId, workspaceName: 'Team', ownerName: 'Owner' });
  teamTrelloIdeas(host, projectId, { action: 'collect', confirmed: true, items: titles.map((title, i) => ({ title,
    sourceId: (i + 100).toString(16).padStart(24, '0'), description: 'Text zu ' + title, listName: 'Ideen' })) }, credential);
  const coordinatorUrl = await server.start();
  const sent: string[] = [];
  const remote = new TeamRemoteClient({ get: async () => ({ coordinatorUrl, memberId: owner.id, credential }) } as never, {} as never,
    async (input, init) => {
      const applies = String(init?.body ?? '').includes('"action":"apply"');
      if (applies) sent.push(String(init!.body));
      const response = await fetch(input, init);
      const workspace = options.old && String(input).endsWith('/v1/workspace');
      if (!workspace && !(applies && options.answer)) return response;
      const body = await response.json() as Record<string, unknown>;
      if (workspace) {
        expect(body.protocolCapabilities).toMatchObject({ ideaPlacement: 1 });
        delete body.protocolCapabilities;
      } else options.answer!(body);
      return Response.json(body);
    });
  const service = new ProjectPlanningService(device, remote);
  onTestFinished(async () => {
    service.dispose();
    await server.close();
    host.close(); device.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const access = { projectId, workspaceId, expectedMemberId: owner.id };
  return { ...used, host, service, remote, sent, access,
    scope: { projectId, source: 'ideas' as const, team: { workspaceId, expectedMemberId: owner.id } } };
}

it('places shared ideas first on the team board in one step', async () => {
  const { service, scope, columnId, existing, rows } = await team();
  const before = await service.handle({ ...scope, action: 'read' });
  expect(before.placement).toBe(true);
  const ids = [1, 0].map(i => before.cards.find(card => card.title === titles[i])!.id);
  const result = await service.handle({ ...scope, action: 'transfer', digest: before.digest, columnId, ideaIds: ids, confirmed: true, place: 'start' });
  expect(rows().slice(0, 2)).toMatchObject([{ id: result.cardIds![0], title: titles[1] }, { id: result.cardIds![1], title: titles[0] }]);
  expect(rows().slice(2)).toEqual(existing);
}, 20_000);

it('keeps appending with an older coordinator and never sends it a place', async () => {
  const { service, remote, scope, access, columnId, existing, rows, sent } = await team({ old: true });
  const before = await service.handle({ ...scope, action: 'read' });
  expect(before.placement).toBeUndefined();
  const id = before.cards[0]!.id;
  const change: PlanningChange = { action: 'apply', source: 'ideas', digest: before.digest, columnId, reorder: true, confirmed: true,
    edits: [{ id, priority: 'none', after: [] }], place: 'start' };
  await expect(remote.projectPlanning(access, change)).rejects.toThrow(PLANNING_CHANGED);
  const request = { ...scope, action: 'transfer', digest: before.digest, columnId, ideaIds: [id], confirmed: true } as const;
  await expect(service.handle({ ...request, place: 'start' })).rejects.toThrow();
  expect(sent).toEqual([]);
  const result = await service.handle(request);
  expect(result).toMatchObject({ status: 'applied', applied: 1 });
  expect(result.cardIds).toBeUndefined();
  expect(rows().slice(0, 200)).toEqual(existing);
}, 20_000);

it('rejects an answer that does not name exactly one new card per confirmed idea', async () => {
  for (const cardIds of [undefined, [], ['x'], ['a', 'b']]) {
    const { remote, access, columnId } = await team({ answer: body => { if (cardIds) body.cardIds = cardIds; else delete body.cardIds; } });
    const { digest, cards } = await remote.projectPlanning(access, { action: 'read', source: 'ideas' });
    await expect(remote.projectPlanning(access, { action: 'apply', source: 'ideas', digest, columnId, reorder: true, confirmed: true,
      edits: [{ id: cards[0]!.id, priority: 'none', after: [] }], place: 'end' })).rejects.toThrow(TEAM_ORDER_INVALID);
  }
}, 20_000);
