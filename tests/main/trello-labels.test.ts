import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
const stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const id = (digit: string) => digit.repeat(24);
const bug = id('1'), otherBug = id('2'), sound = id('3'), unused = id('4');
const json = (extra: object = {}) => JSON.stringify({
  id: id('a'), name: 'Beispielboard', lists: [{ id: id('b'), name: 'Offen' }],
  labels: [{ id: bug, name: 'Bug', color: 'red_dark' }, { id: otherBug, name: 'bug', color: 'sky' },
    { id: sound, name: 'Ton', color: 'purple' }, { id: unused, name: 'Unbenutzt', color: 'black' }],
  cards: [{ id: id('c'), idList: id('b'), name: 'Preis zeigen', desc: '', idLabels: [bug, sound] },
    { id: id('d'), idList: id('b'), name: 'Münze prüfen', desc: '', idLabels: [otherBug] }],
  ...extra,
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-trello-labels-'));
  roots.push(root);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  stores.push(store);
  const projectId = store.createProject({ name: 'Beispiel', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const accept = (labelNames?: Record<string, string>, source = json()) => store.acceptTrelloImport({ projectId, columnId, json: source,
    fingerprint: store.previewTrelloImport({ projectId, json: source }).fingerprint, sourceIds: [id('c'), id('d')], ...(labelNames ? { labelNames } : {}) });
  const labels = () => store.snapshot(projectId).projectLabels!.map(({ name, color, cards }) => ({ name, color, cards }));
  const onCards = () => store.snapshot(projectId).cards.map(card => [card.title, card.labels]);
  return { store, projectId, columnId, accept, labels, onCards };
}

describe('Trello labels in the preview', () => {
  it('names every used label with its color and the project label of the same name', () => {
    const { store, projectId } = fixture();
    store.saveProjectLabel({ projectId, id: null, name: 'BUG', color: 'orange', revision: null });
    const preview = store.previewTrelloImport({ projectId, json: json() });
    expect(preview.labels).toEqual([
      { id: bug, name: 'Bug', color: 'red', match: { name: 'BUG', color: 'orange' } },
      { id: sound, name: 'Ton', color: 'lilac', match: null },
      { id: otherBug, name: 'bug', color: 'blue', match: { name: 'BUG', color: 'orange' } },
    ]);
    expect(preview.cards.map(card => card.labelIds)).toEqual([[bug, sound], [otherBug]]);
    expect(store.snapshot(projectId).projectLabels).toHaveLength(1);
  });

  it('reads labels that only stand on a card and leaves unknown colors out', () => {
    const { store, projectId } = fixture();
    const preview = store.previewTrelloImport({ projectId, json: json({ labels: undefined, cards: [
      { id: id('c'), idList: id('b'), name: 'Preis zeigen', desc: '', labels: [{ id: bug, name: 'Bug', color: 'lime_light' }, { name: 'Ohne ID', color: 'neon' }] },
    ] }) });
    expect(preview.labels).toEqual([
      { id: bug, name: 'Bug', color: 'green', match: null }, { id: 'name:ohne id', name: 'Ohne ID', color: 'default', match: null },
    ]);
  });
});

describe('Trello labels on import', () => {
  it('merges the ones that were confirmed and keeps name and color of the project', () => {
    const { store, projectId, accept, labels, onCards } = fixture();
    store.saveProjectLabel({ projectId, id: null, name: 'BUG', color: 'orange', revision: null });
    accept({ [bug]: 'Bug', [otherBug]: 'bug' });
    expect(onCards()).toEqual([['Preis zeigen', ['BUG', 'Ton']], ['Münze prüfen', ['BUG']]]);
    expect(labels()).toEqual([{ name: 'BUG', color: 'orange', cards: 2 }, { name: 'Ton', color: 'lilac', cards: 1 }]);
  });

  it('keeps a same-named label apart under its own name', () => {
    const { store, projectId, accept, labels, onCards } = fixture();
    store.saveProjectLabel({ projectId, id: null, name: 'BUG', color: 'orange', revision: null });
    accept({ [bug]: 'Bug', [otherBug]: 'Bug (Trello)' });
    expect(onCards()).toEqual([['Preis zeigen', ['BUG', 'Ton']], ['Münze prüfen', ['Bug (Trello)']]]);
    expect(labels()).toEqual([{ name: 'BUG', color: 'orange', cards: 1 }, { name: 'Bug (Trello)', color: 'blue', cards: 1 }, { name: 'Ton', color: 'lilac', cards: 1 }]);
  });

  it('imports nothing when a same-named label was not confirmed', () => {
    const { store, projectId, accept, onCards } = fixture();
    expect(() => accept({})).toThrow('PROJECT_LABEL_CHANGED');
    store.saveProjectLabel({ projectId, id: null, name: 'Ton', color: 'green', revision: null });
    expect(() => accept({ [otherBug]: 'bug' })).toThrow('PROJECT_LABEL_CHANGED');
    expect(onCards()).toEqual([]);
    accept({ [otherBug]: 'bug', [sound]: 'Ton' });
    expect(onCards()).toHaveLength(2);
  });

  it('refuses another name that is already taken, unknown labels and invalid names', () => {
    const { store, projectId, accept, onCards } = fixture();
    store.saveProjectLabel({ projectId, id: null, name: 'Licht', color: 'green', revision: null });
    expect(() => accept({ [otherBug]: 'licht' })).toThrow('PROJECT_LABEL_TAKEN');
    expect(() => accept({ [otherBug]: 'Ton' })).toThrow('PROJECT_LABEL_TAKEN');
    expect(() => accept({ [otherBug]: 'bug', [id('9')]: 'Neu' })).toThrow('PROJECT_LABEL_INVALID');
    expect(() => accept({ [otherBug]: 'a,b' })).toThrow('ohne Komma');
    expect(onCards()).toEqual([]);
    expect(store.snapshot(projectId).projectLabels).toHaveLength(1);
  });

  it('still merges by name for an import without a label choice', () => {
    const { accept, labels, onCards } = fixture();
    accept();
    expect(onCards()).toEqual([['Preis zeigen', ['Bug', 'Ton']], ['Münze prüfen', ['Bug']]]);
    expect(labels()).toEqual([{ name: 'Bug', color: 'red', cards: 2 }, { name: 'Ton', color: 'lilac', cards: 1 }]);
  });
});
