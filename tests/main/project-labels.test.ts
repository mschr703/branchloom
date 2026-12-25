import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { shareProjectLabels } from '../../src/main/project-labels';
import { StudioStore } from '../../src/main/store';
import { PROJECT_LABEL_LIMIT, PROJECT_LABEL_REFUSED, type ProjectLabel } from '../../src/shared/project-labels';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const close of cleanups.splice(0)) close(); });

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'project-labels-'));
  const file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  cleanups.push(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const projectId = store.createProject({ name: 'Board', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const labels = () => store.snapshot(projectId).projectLabels!;
  const label = (name: string): ProjectLabel => labels().find(item => item.name === name)!;
  const folder = () => { const path = join(root, randomUUID()); mkdirSync(path); return path; };
  return { folder, projectId, get store() { return store; }, labels, label,
    card: (title: string, names: string[] = []) => store.createCard({ projectId, columnId, title, labels: names }),
    names: (id: string) => store.card(id).labels,
    add: (name: string, color: ProjectLabel['color'] = 'default') => store.saveProjectLabel({ projectId, id: null, name, color, revision: null }),
    change: (item: ProjectLabel, change: Partial<Pick<ProjectLabel, 'name' | 'color'>>) =>
      store.saveProjectLabel({ projectId, id: item.id, name: item.name, color: item.color, revision: item.revision, ...change }),
    remove: (item: ProjectLabel, cards = item.cards) => store.deleteProjectLabel({ projectId, id: item.id, revision: item.revision, cards }),
    restart: () => { store.close(); store = new StudioStore(file); } };
}

it('knows every label used on a card, once per name, with a lasting ID and the number of cards', () => {
  const f = setup();
  const first = f.card('Vending machine', ['Bug', 'Design']);
  f.card('Ticket booth', ['bug']);
  f.store.setCardArchived({ id: first.id, archived: true });
  expect(f.labels().map(item => [item.name, item.color, item.cards, item.stored])).toEqual([['Bug', 'default', 2, 1], ['Design', 'default', 1, 1]]);
  const before = f.labels().map(item => item.id);
  f.restart();
  expect(f.labels().map(item => item.id)).toEqual(before);
});

it('takes over labels of a project that existed before', () => {
  const f = setup();
  f.card('Vending machine', ['Bug']);
  f.store.db.exec('DROP TABLE project_labels');
  f.restart();
  expect(f.labels().map(item => [item.name, item.cards])).toEqual([['Bug', 1]]);
});

it('creates a label with a color before any card uses it and refuses the same name in another spelling', () => {
  const f = setup(), made = f.add(' Ship ', 'green');
  expect(made).toMatchObject({ name: 'Ship', color: 'green', cards: 0, stored: 0 });
  expect(() => f.add('ship')).toThrow(PROJECT_LABEL_REFUSED.taken);
  for (const name of ['', 'a,b', 'x'.repeat(33), 'a\nb']) expect(() => f.add(name)).toThrow('Labels müssen');
  expect(() => f.add('Red', 'crimson' as never)).toThrow(PROJECT_LABEL_REFUSED.invalid);
  expect(f.labels()).toEqual([made]);
});

it('keeps every assignment and the ID when a label is renamed, also on archived cards', () => {
  const f = setup();
  const cards = [f.card('Vending machine', ['Design', 'Bug', 'Shop']), f.card('Ticket booth', ['bug']), f.card('Bench', ['Shop'])];
  f.store.setCardArchived({ id: cards[1]!.id, archived: true });
  const before = f.label('Bug'), updated = f.store.card(cards[0]!.id).updatedAt;
  const after = f.change(before, { name: 'Fehler', color: 'red' });
  expect(after).toMatchObject({ id: before.id, name: 'Fehler', color: 'red', cards: 2, stored: 1, revision: before.revision + 1 });
  expect(cards.map(card => f.names(card.id))).toEqual([['Design', 'Fehler', 'Shop'], ['Fehler'], ['Shop']]);
  // The task itself was not worked on.
  expect(f.store.card(cards[0]!.id).updatedAt).toBe(updated);
  f.restart();
  expect(f.label('Fehler').id).toBe(before.id);
});

it('refuses a rename onto another label and a change to an outdated version without touching a card', () => {
  const f = setup(), card = f.card('Vending machine', ['Bug', 'Shop']);
  const bug = f.label('Bug');
  expect(() => f.change(bug, { name: 'SHOP' })).toThrow(PROJECT_LABEL_REFUSED.taken);
  f.change(bug, { color: 'red' });
  expect(() => f.change(bug, { name: 'Fehler' })).toThrow(PROJECT_LABEL_REFUSED.changed);
  expect(() => f.remove(bug)).toThrow(PROJECT_LABEL_REFUSED.changed);
  expect(f.names(card.id)).toEqual(['Bug', 'Shop']);
});

it('deletes only the assignment, and only for the number of cards that was confirmed', () => {
  const f = setup(), card = f.card('Vending machine', ['Bug', 'Shop']);
  const seen = f.label('Bug');
  f.card('Ticket booth', ['Bug']);
  expect(() => f.remove(seen)).toThrow(PROJECT_LABEL_REFUSED.changed);
  expect(f.remove(f.label('Bug'))).toBe(2);
  expect(f.names(card.id)).toEqual(['Shop']);
  expect(f.store.snapshot(f.projectId).cards).toHaveLength(2);
  expect(f.labels().map(item => item.name)).toEqual(['Shop']);
});

it('assigns and removes several labels on several cards at once', () => {
  const f = setup(), one = f.card('Vending machine', ['Bug']), two = f.card('Ticket booth', ['Bug', 'Shop']);
  const ship = f.add('Ship', 'green');
  const changed = f.store.bulkUpdateCards({ projectId: f.projectId, cardIds: [one.id, two.id], action: 'labels', add: [ship.id, f.label('Shop').id], remove: [f.label('Bug').id] });
  expect(changed.map(card => card.labels)).toEqual([['Ship', 'Shop'], ['Shop', 'Ship']]);
  expect(f.labels().map(item => [item.name, item.cards])).toEqual([['Bug', 0], ['Ship', 2], ['Shop', 2]]);
});

it('changes no card when one of them has no room left or a label is gone', () => {
  const f = setup(), full = f.card('Full', Array.from({ length: 12 }, (_, index) => 'L' + index)), free = f.card('Free');
  const ship = f.add('Ship');
  const assign = (add: string[]) => f.store.bulkUpdateCards({ projectId: f.projectId, cardIds: [free.id, full.id], action: 'labels', add, remove: [] });
  expect(() => assign([ship.id])).toThrow(PROJECT_LABEL_REFUSED.full);
  expect(() => assign([randomUUID()])).toThrow(PROJECT_LABEL_REFUSED.changed);
  expect(f.names(free.id)).toEqual([]);
  expect(f.names(full.id)).toHaveLength(12);
});

it('does not reach into another project', () => {
  const f = setup(), card = f.card('Vending machine', ['Bug']);
  const other = f.store.createProject({ name: 'Other', path: f.folder() }).id;
  const bug = f.label('Bug');
  expect(f.store.snapshot(other).projectLabels).toEqual([]);
  expect(() => f.store.saveProjectLabel({ projectId: other, id: bug.id, name: 'Taken over', color: 'red', revision: bug.revision })).toThrow(PROJECT_LABEL_REFUSED.changed);
  expect(() => f.store.deleteProjectLabel({ projectId: other, id: bug.id, revision: bug.revision, cards: 1 })).toThrow(PROJECT_LABEL_REFUSED.changed);
  expect(f.names(card.id)).toEqual(['Bug']);
});

it('limits how many labels a project can list', () => {
  const f = setup();
  for (let index = 0; index < PROJECT_LABEL_LIMIT; index++) f.add('Label ' + index);
  expect(() => f.add('One more')).toThrow(PROJECT_LABEL_REFUSED.limit);
  // A card always keeps the name it was given, for example by an import.
  expect(f.names(f.card('Imported', ['One more']).id)).toEqual(['One more']);
});

it('carries names and colors in the project package', () => {
  const f = setup();
  f.card('Vending machine', ['Bug']);
  f.change(f.label('Bug'), { color: 'red' });
  f.add('Unused', 'blue');
  const copy = f.store.importProjectPackage({ name: 'Copy', path: f.folder(), json: JSON.stringify(f.store.exportProjectPackage(f.projectId)) });
  const labels = f.store.snapshot(copy.id).projectLabels!;
  expect(labels.map(item => [item.name, item.color, item.cards])).toEqual([['Bug', 'red', 1], ['Unused', 'blue', 0]]);
  expect(labels[0]!.id).not.toBe(f.label('Bug').id);
});

it('lists the labels of an imported project for everyone, except for names nobody may share', () => {
  const f = setup(), kept = f.add('Ship', 'green');
  shareProjectLabels(f.store.db, f.projectId, [{ name: 'Stage', color: 'red' }, { name: 'stage', color: 'blue' }, { name: 'password=geheim1234', color: 'pink' }, { name: 'ship', color: 'lilac' }]);
  expect(f.labels().map(item => [item.name, item.color, item.shared])).toEqual([['Ship', 'green', true], ['Stage', 'red', true]]);
  expect(f.label('Ship').id).toBe(kept.id);
  const more = Array.from({ length: PROJECT_LABEL_LIMIT }, (_, index) => ({ name: `Zone ${index}`, color: 'default' as const }));
  shareProjectLabels(f.store.db, f.projectId, more);
  expect(f.labels()).toHaveLength(PROJECT_LABEL_LIMIT);
  expect(f.labels().every(item => item.shared)).toBe(true);
});
