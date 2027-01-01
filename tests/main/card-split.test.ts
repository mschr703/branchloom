import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';
import { cardSplitLinks, createCardSplit, previewCardSplit } from '../../src/main/card-split';
import { queueOutlook } from '../../src/main/queue-outlook';
import { cardRunGate, setCardRunDependencies } from '../../src/main/parallel-runs';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-split-'));
  roots.push(root);
  const file = join(root, 'studio.sqlite');
  const store = new StudioStore(file);
  const project = store.createProject({ name: 'Synthetic split', path: root });
  const column = store.snapshot(project.id).columns.find((item) => item.name === 'Planning')!;
  const parent = store.createCard({ projectId: project.id, columnId: column.id, title: 'Mobile navigation' });
  const items = [
    { title: 'Specify focus path', description: 'Tab order and Escape', dependsOnIndex: null },
    { title: 'Implement mobile menu', description: 'Use the focus path', dependsOnIndex: 0 },
  ];
  return { root, file, store, project, column, parent, items };
}

describe('card split with explicit preview', () => {
  it('previews without writes, commits relations atomically and survives restart', () => {
    const { file, store, project, column, parent, items } = fixture();
    const input = { cardId: parent.id, columnId: column.id, items };
    const before = store.snapshot(project.id).cards.length;
    const preview = previewCardSplit(store, input);
    expect(preview.items).toEqual(items);
    expect(store.snapshot(project.id).cards).toHaveLength(before);
    expect(cardSplitLinks(store, parent.id).children).toEqual([]);
    expect(() => createCardSplit(store, { ...input, token: preview.token, confirm: false })).toThrow('Bestätigung');
    expect(store.snapshot(project.id).cards).toHaveLength(before);
    const result = createCardSplit(store, { ...input, token: preview.token, confirm: true });
    expect(result.cards).toHaveLength(2);
    expect(result.links.children[1]).toMatchObject({ title: 'Implement mobile menu', dependsOnCardId: result.cards[0]!.id, dependsOnTitle: 'Specify focus path' });
    expect(cardSplitLinks(store, result.cards[1]!.id).parent).toMatchObject({ cardId: parent.id, title: parent.title });
    expect(() => previewCardSplit(store, input)).toThrow('bereits verknüpft');
    store.close();
    const reopened = new StudioStore(file);
    expect(cardSplitLinks(reopened, parent.id).children).toHaveLength(2);
    expect(reopened.snapshot(project.id).cards).toHaveLength(before + 2);
    reopened.close();
  });

  it('leaves the split card to its parts, so the queue never does the same work twice', () => {
    const { store, project, column, items } = fixture();
    const todo = store.snapshot(project.id).columns.find((item) => item.name === 'To Do')!;
    const parent = store.createCard({ projectId: project.id, columnId: todo.id, title: 'Greenhouse plan' });
    expect(store.queueCandidates(project.id).map((card) => card.title)).toEqual(['Greenhouse plan']);
    const input = { cardId: parent.id, columnId: column.id, items: items.map((item) => ({ ...item, dependsOnIndex: null })) };
    const { cards } = createCardSplit(store, { ...input, token: previewCardSplit(store, input).token, confirm: true });
    // The parts still lie in another column. The card they came from does not start in the meantime.
    expect(store.queueCandidates(project.id)).toEqual([]);
    for (const card of cards) store.moveCard({ id: card.id, columnId: todo.id });
    expect(new Set(store.queueCandidates(project.id).map((card) => card.title))).toEqual(new Set(items.map((item) => item.title)));
    expect(queueOutlook(store, project.id)).toMatchObject({ leftOut: 0, divided: [{ id: parent.id, title: 'Greenhouse plan' }] });
    for (const card of cards) store.setCardArchived({ id: card.id, archived: true });
    expect(store.queueCandidates(project.id).map((card) => card.title)).toEqual(['Greenhouse plan']);
    expect(queueOutlook(store, project.id).divided).toEqual([]);
    store.close();
  });

  it('rejects stale parent, changed plan, foreign/automatic columns and invalid dependencies', () => {
    const { store, project, column, parent, items } = fixture();
    const input = { cardId: parent.id, columnId: column.id, items };
    const preview = previewCardSplit(store, input);
    expect(() => createCardSplit(store, { ...input, items: [{ ...items[0]!, title: 'Other' }, items[1]!], token: preview.token, confirm: true })).toThrow('seit der Vorschau');
    store.updateCard({ id: parent.id, title: 'Changed parent' });
    expect(() => createCardSplit(store, { ...input, token: preview.token, confirm: true })).toThrow('seit der Vorschau');
    expect(store.snapshot(project.id).cards).toHaveLength(1);
    expect(() => previewCardSplit(store, { ...input, items: [{ ...items[0]!, dependsOnIndex: 1 }, items[1]!] })).toThrow('vorherigen');
    expect(() => previewCardSplit(store, { ...input, items: [items[0]!, { ...items[1]!, title: items[0]!.title.toUpperCase() }] })).toThrow('unterschiedliche');
    const otherPath = join(project.path, 'other'); mkdirSync(otherPath);
    const other = store.createProject({ name: 'Other project', path: otherPath });
    expect(() => previewCardSplit(store, { ...input, columnId: store.snapshot(other.id).columns[0]!.id })).toThrow('anderen Projekt');
    const auto = store.createColumn({ projectId: project.id, name: 'Auto', autoStart: true, agentId: store.agents()[0]!.id });
    expect(() => previewCardSplit(store, { ...input, columnId: auto.id })).toThrow('automatisch');
    store.setCardArchived({ id: parent.id, archived: true });
    expect(() => previewCardSplit(store, input)).toThrow('Archivierte');
    store.close();
  });

  it('guards the To-Do queue and rolls back all cards when a relation write fails', () => {
    const { store, project, column, parent, items } = fixture();
    const todo = store.snapshot(project.id).columns.find((item) => item.name === 'To Do')!;
    store.saveProjectQueue({ projectId: project.id, state: 'paused', templateWorkflowId: null, activeWorkflowId: null, pauseReason: 'Synthetic' });
    expect(() => previewCardSplit(store, { cardId: parent.id, columnId: todo.id, items })).toThrow('Warteschlange');
    store.saveProjectQueue({ projectId: project.id, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
    const input = { cardId: parent.id, columnId: column.id, items };
    const preview = previewCardSplit(store, input);
    const before = store.snapshot(project.id).cards.length;
    store.db.exec(`CREATE TRIGGER fail_card_split BEFORE INSERT ON card_splits BEGIN SELECT RAISE(ABORT, 'synthetic relation failure'); END`);
    expect(() => createCardSplit(store, { ...input, token: preview.token, confirm: true })).toThrow('synthetic relation failure');
    expect(store.snapshot(project.id).cards).toHaveLength(before);
    expect(cardSplitLinks(store, parent.id).children).toEqual([]);
    store.close();
  });

  it('requires a fresh split preview if a successor was attached in the meantime', () => {
    const { store, project, column, parent, items } = fixture();
    const successor = store.createCard({ projectId: project.id, columnId: column.id, title: 'Release notes' });
    const input = { cardId: parent.id, columnId: column.id, items };
    const { token } = previewCardSplit(store, input);
    setCardRunDependencies(store, { cardId: successor.id, prerequisiteCardIds: [parent.id] });
    expect(() => createCardSplit(store, { ...input, token, confirm: true })).toThrow('seit der Vorschau');
    expect(cardSplitLinks(store, parent.id).children).toHaveLength(0);
    expect(cardRunGate(store, successor.id).dependency?.prerequisiteCardId).toBe(parent.id);
    store.close();
  });

  it('keeps an existing workflow in charge of the original card', () => {
    const { store, project, column, parent, items } = fixture();
    const bind = (id: string) => store.createWorkflow({ projectId: project.id, name: 'Check the plan', cardIds: [id],
      steps: [{ id: 'check', columnId: column.id, agentId: store.agents()[0]!.id, requireApproval: true }] });
    const input = { cardId: parent.id, columnId: column.id, items };
    const { cards } = createCardSplit(store, { ...input, token: previewCardSplit(store, input).token, confirm: true });
    bind(parent.id);
    expect(cardRunGate(store, cards[0]!.id).blockers.join(' ')).toContain('eigenen Ablauf');
    expect(() => previewCardSplit(store, { ...input, items: items.map(item => ({ ...item, title: item.title + ' again' })) })).toThrow('eigenen Ablauf');
    expect(cardSplitLinks(store, parent.id).children).toHaveLength(2);
    store.close();
  });
});
