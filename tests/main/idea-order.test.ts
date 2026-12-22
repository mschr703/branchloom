import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { orderIdea } from '../../src/main/idea-order';
import { splitIdea } from '../../src/main/idea-split';
import { listIdeas, saveIdea } from '../../src/main/ideas';
import { heldIdeas, rememberHeld } from '../../src/main/project-planning-held';
import { projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { acceptTrelloIdeas, previewTrelloIdeas } from '../../src/main/trello-ideas';
import { compareIdeas } from '../../src/shared/ideas';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-idea-order-')), file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const project = (name: string) => store.createProject({ name, path: mkdtempSync(join(root, 'p-')) }).id;
  const projectId = project('Synthetic');
  const add = (title: string, project = projectId) => saveIdea(store, { projectId: project, title, body: '', category: 'idea', turns: [] }).id;
  const own = () => listIdeas(store, projectId).sort(compareIdeas('own')).map(idea => idea.title);
  const planning = () => projectPlanningData(store, projectId, { action: 'read', source: 'ideas' });
  return { current: () => store, projectId, project, add, own, planning, restart: () => { store.close(); store = new StudioStore(file); } };
}
const wait = () => new Promise(resolve => setTimeout(resolve, 3));

it('keeps an own order after a restart without touching the notes or the planning state', async () => {
  const f = fixture(), ids: Record<string, string> = {};
  for (const title of ['A', 'B', 'C', 'D']) { ids[title] = f.add(title); await wait(); }
  const before = listIdeas(f.current(), f.projectId), { digest, cards } = f.planning();
  expect(before.map(idea => idea.title)).toEqual(['D', 'C', 'B', 'A']);
  expect(before.some(idea => 'position' in idea)).toBe(false);
  expect(cards.map(card => card.title)).toEqual(['A', 'B', 'C', 'D']);

  // Starts from what the list shows: D C B A.
  orderIdea(f.current(), { projectId: f.projectId, ideaId: ids.A!, targetId: ids.D!, after: false });
  orderIdea(f.current(), { projectId: f.projectId, ideaId: ids.C!, targetId: ids.B!, after: true });
  f.restart();
  expect(f.own()).toEqual(['A', 'D', 'B', 'C']);
  const after = listIdeas(f.current(), f.projectId);
  expect(after.map(({ position, ...idea }) => idea)).toEqual(before);
  // The planning dialog and with it a manual transfer follow the same order. No earlier review becomes stale.
  expect(f.planning().cards.map(card => card.title)).toEqual(['A', 'D', 'B', 'C']);
  expect(f.planning().digest).toBe(digest);

  // A new note is not lost at the end. It waits at the top until it gets its place.
  const late = f.add('E');
  expect(f.own()).toEqual(['E', 'A', 'D', 'B', 'C']);
  expect(f.planning().cards.map(card => card.title)).toEqual(['E', 'A', 'D', 'B', 'C']);
  orderIdea(f.current(), { projectId: f.projectId, ideaId: late, targetId: ids.C!, after: true });
  expect(f.own()).toEqual(['A', 'D', 'B', 'C', 'E']);
});

it('refuses a missing or foreign note and changes nothing', () => {
  const f = fixture(), a = f.add('A'), b = f.add('B'), foreign = f.add('X', f.project('Other'));
  for (const input of [{ ideaId: a, targetId: a }, { ideaId: a, targetId: foreign }, { ideaId: foreign, targetId: a }, { ideaId: a, targetId: 'missing' }, { ideaId: a, targetId: b, after: 'yes' }])
    expect(() => orderIdea(f.current(), { projectId: f.projectId, after: false, ...input } as never)).toThrow();
  expect(listIdeas(f.current(), f.projectId).some(idea => 'position' in idea)).toBe(false);
});

it('shows labels, topic, type and priority that are already known', () => {
  const f = fixture(), list = 'c'.repeat(24);
  const card = (key: string, name: string, labels: string[]) => ({ id: key.repeat(24), idList: list, name, desc: 'Text.', closed: false, labels: labels.map((label, i) => ({ id: String(i).repeat(24), name: label })) });
  const json = JSON.stringify({ name: 'Synthetic', lists: [{ id: list, name: 'Welt' }], cards: [card('a', 'Brücke bauen', ['Bug', 'Später']), card('b', 'Spielkonzept', [])] });
  const preview = previewTrelloIdeas(f.current(), { projectId: f.projectId, json });
  const { created } = acceptTrelloIdeas(f.current(), { projectId: f.projectId, json, fingerprint: preview.fingerprint, sourceIds: ['a'.repeat(24), 'b'.repeat(24)], category: 'backlog' });
  const idea = (title: string) => listIdeas(f.current(), f.projectId).find(item => item.title === title)!;
  expect(idea('Brücke bauen').labels).toBe('Bug, Später');
  expect(idea('Brücke bauen')).not.toHaveProperty('review');
  // A title alone never decides. It only asks for a look, exactly like the planning dialog.
  expect(idea('Spielkonzept')).toMatchObject({ review: { kind: 'unclear' } });
  expect(idea('Spielkonzept')).not.toHaveProperty('labels');

  const scope = { projectId: f.projectId, source: 'ideas' as const };
  rememberHeld(f.current(), scope, f.planning(), [{ id: created[0]!.id, kind: 'task', timing: 'later', priority: 'high', area: 'Welt und Inseln' },
    { id: created[1]!.id, kind: 'reference', timing: 'later', priority: 'none' }]);
  expect(idea('Brücke bauen').review).toEqual({ kind: 'task', priority: 'high', area: 'Welt und Inseln' });
  expect(idea('Spielkonzept').review).toEqual({ kind: 'reference' });
  const mixed = saveIdea(f.current(), { projectId: f.projectId, title: 'Mixed', body: 'A. B.', category: 'idea', turns: [] });
  splitIdea(f.current(), { projectId: f.projectId, ideaId: mixed.id, expectedUpdatedAt: mixed.updatedAt, confirmed: true, task: { title: 'Do', body: 'B.' }, rule: { title: 'Rule', body: 'A.' } });
  expect(idea('Rule').review).toEqual({ kind: 'concept' });
  expect(heldIdeas(f.current(), scope, f.planning())?.changed).toBe(true);

  // The collection still opens when the saved classification cannot be read, for example after a newer app version.
  f.current().db.prepare("UPDATE settings SET value_json='{\"rows\":[{\"id\":\"x\",\"kind\":\"later\"}]}' WHERE key LIKE 'held-ideas/%'").run();
  expect(idea('Brücke bauen')).not.toHaveProperty('review');
  expect(idea('Rule').review).toEqual({ kind: 'concept' });
});
