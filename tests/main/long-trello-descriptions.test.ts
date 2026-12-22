import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { discussIdea, listIdeas } from '../../src/main/ideas';
import { projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { snapshotTeamPlan } from '../../src/main/team-plan-snapshot';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamTrelloIdeas, OLD_TEAM_SERVER_TEXT, previewTeamTrelloIdeas } from '../../src/main/team-trello-import';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { acceptTrelloIdeas, compareTrelloIdea, previewTrelloIdeas } from '../../src/main/trello-ideas';

const id = (n: number) => n.toString(16).padStart(24, '0');
/** Trello itself accepts descriptions up to 16,384 characters. */
const long = (n: number) => ('Regel ' + n + '\n' + 'Boote bleiben nachts am Steg. '.repeat(600)).slice(0, 16_360) + '\nLetzter Satz ' + n;
const total = 320, archived = 40;
const cards = Array.from({ length: total }, (_, i) => ({ id: id(i + 100), idList: id(1 + (i < 200 ? 0 : i % 10)), closed: i >= total - archived,
  name: 'Karte ' + i, desc: i % 100 === 7 ? long(i) : 'Beschreibung ' + i, labels: [{ name: 'Label ' + i % 6 }] }));
const json = JSON.stringify({ name: 'Bootsverleih', lists: Array.from({ length: 10 }, (_, i) => ({ id: id(i + 1), name: 'Liste ' + i })), cards });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-long-'));
  const file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ name: 'Bootsverleih', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  return { store, projectId, columnId, restart: () => { store.close(); store = new StudioStore(file); return store; } };
}

it('keeps complete long descriptions from a large board through collection, restart and transfer', async () => {
  const { store: first, projectId, columnId, restart } = fixture();
  const preview = previewTrelloIdeas(first, { projectId, json });
  expect(preview.cards.filter(card => !card.eligible)).toEqual([]);
  const sourceIds = preview.cards.filter(card => !card.archived).map(card => card.sourceId);
  const { created } = acceptTrelloIdeas(first, { projectId, json, fingerprint: preview.fingerprint, sourceIds, category: 'backlog' });
  expect(created).toHaveLength(total - archived);
  const store = restart();
  const note = listIdeas(store, projectId).find(idea => idea.title === 'Karte 107')!;
  expect(note.body).toBe(long(107) + '\n\nTrello-Liste: Liste 0\nTrello-Labels: Label 5');
  expect(compareTrelloIdea(store, { projectId, json, sourceId: id(207) })).toMatchObject({ sourceChange: 'same', localChange: 'same', eligible: true });
  const read = projectPlanningData(store, projectId, { action: 'read', source: 'ideas' });
  const result = projectPlanningData(store, projectId, { action: 'apply', source: 'ideas', confirmed: true, reorder: true, columnId,
    digest: read.digest, edits: [{ id: note.id, priority: 'none', after: [] }] });
  expect(result.cards).toHaveLength(total - archived - 1);
  expect(store.snapshot(projectId).cards.map(card => card.description)).toEqual([note.body]);
  // Sharing the project later must not fail on a long note.
  expect(snapshotTeamPlan(store, projectId).plan.ideas.find(idea => idea.title === 'Karte 207')?.body).toContain('Letzter Satz 207');
  await expect(discussIdea(store, { projectId, title: note.title, body: note.body, category: 'backlog',
    turns: [{ role: 'user', text: 'Was fehlt?' }] })).rejects.toThrow('Workflow-Agenten');
}, 30_000);

it('shares complete long descriptions with the team and names an outdated team server', async () => {
  const { store, projectId, columnId } = fixture();
  const owner = createTeamWorkspace(store.db, { projectId, workspaceName: 'Team', ownerName: 'Owner' });
  const server = new TeamCoordinatorHttp(store);
  onTestFinished(() => server.close());
  const coordinatorUrl = await server.start();
  const remote = new TeamRemoteClient({ get: async () => ({ coordinatorUrl, memberId: owner.owner.id, credential: owner.credential }) } as never, {} as never);
  const scope = { workspaceId: owner.workspaceId, projectId, expectedMemberId: owner.owner.id, json };
  const preview = await previewTeamTrelloIdeas(remote, scope);
  expect(preview.cards.filter(card => !card.eligible)).toEqual([]);
  const input = { ...scope, fingerprint: preview.fingerprint, sourceIds: [id(107), id(108)], confirmed: true as const };
  const outdated = new TeamRemoteClient({ get: async () => ({ coordinatorUrl, memberId: owner.owner.id, credential: owner.credential }) } as never,
    {} as never, async () => new Response('{}', { status: 400 }));
  await expect(acceptTeamTrelloIdeas(outdated, input)).rejects.toThrow(OLD_TEAM_SERVER_TEXT);
  await expect(acceptTeamTrelloIdeas(outdated, { ...input, sourceIds: [id(108)] })).rejects.toThrow('HTTP 400');
  expect(await acceptTeamTrelloIdeas(remote, input)).toEqual({ created: 2, skipped: 0 });
  const plan = (change: Parameters<typeof projectPlanningData>[2]) => projectPlanningData(store, projectId, change, owner.credential);
  const read = plan({ action: 'read', source: 'ideas' });
  plan({ action: 'apply', source: 'ideas', confirmed: true, reorder: true, columnId, digest: read.digest,
    edits: read.cards.map(card => ({ id: card.id, priority: 'none', after: [] })) });
  expect(store.snapshot(projectId).cards.map(card => card.description)).toEqual([long(7), 'Beschreibung 8']);
}, 30_000);
