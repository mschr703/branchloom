import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';
import { createCardFromWhiteboardEdge, createWhiteboardEdge, createWhiteboardNode, createWhiteboardSection, deleteWhiteboardNode,
  updateWhiteboardEdge, updateWhiteboardNode, whiteboardSnapshot } from '../../src/main/whiteboard';
import { applyWhiteboardChanges } from '../../src/main/whiteboard-changes';
import { WhiteboardHistory } from '../../src/main/whiteboard-history';
import { MAX_WHITEBOARD_CHANGES, WHITEBOARD_CHANGES_CONFLICT, WHITEBOARD_CHANGES_UNSUPPORTED,
  type WhiteboardChange } from '../../src/shared/whiteboard-changes';

const roots: string[] = [];
const stores: StudioStore[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-changes-'));
  roots.push(root);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  stores.push(store);
  const projectId = store.createProject({ name: 'Synthetic changes', path: root }).id;
  const add = (title: string, extra: object = {}) =>
    createWhiteboardNode(store, { projectId, title, x: 20, y: 30, planState: 'draft', ...extra });
  const connect = (sourceId: string, targetId: string, extra: object = {}) =>
    createWhiteboardEdge(store, { projectId, sourceId, targetId, planState: 'draft', ...extra });
  const board = () => whiteboardSnapshot(store, projectId);
  const places = () => Object.fromEntries(board().nodes.map(({ id, x, y }) => [id, [x, y]]));
  const apply = (...changes: WhiteboardChange[]) => applyWhiteboardChanges(store, { projectId, changes });
  return { store, projectId, add, connect, board, places, apply };
}

describe('several Whiteboard edits saved as one', () => {
  it('keeps new boxes in the order they were given, also when they are saved within one moment', () => {
    vi.useFakeTimers({ now: new Date('2026-12-01T10:00:00Z') });
    const { store, projectId, add, board } = fixture();
    const history = new WhiteboardHistory(store);
    add('Vorher');
    const titles = Array.from({ length: 12 }, (_, i) => 'Schritt ' + (i + 1));
    history.record(projectId, () => applyWhiteboardChanges(store, { projectId, changes: titles.map((title, i): WhiteboardChange =>
      ({ kind: 'create-node', id: randomUUID(), title, x: i * 260, y: 0 })) }));
    add('Danach');
    const order = ['Vorher', ...titles, 'Danach'];
    expect(board().nodes.map(node => node.title)).toEqual(order);
    history.step({ projectId, direction: 'undo' });
    history.step({ projectId, direction: 'redo' });
    expect(board().nodes.map(node => node.title)).toEqual(order);
  });

  it('moves, rewrites, adds, removes and connects boxes in any order', () => {
    const { add, connect, board, apply } = fixture();
    const slot = add('Einwurf'), price = add('Preis', { x: 300 }), old = add('Alt', { x: 600 });
    const line = connect(slot.id, price.id, { label: 'dann' }), loose = connect(price.id, old.id);
    const output = randomUUID(), next = randomUUID();
    apply(
      { kind: 'create-edge', id: next, sourceId: price.id, targetId: output, label: 'Ware' },
      { kind: 'create-node', id: output, title: 'Ausgabe', description: 'Klappe', x: 300, y: 400, shape: 'step' },
      { kind: 'delete-node', id: old.id, expectedUpdatedAt: old.updatedAt },
      { kind: 'delete-edge', id: loose.id, expectedUpdatedAt: loose.updatedAt },
      { kind: 'update-node', id: price.id, base: { x: 300, y: 30, title: 'Preis' }, x: 20, y: 200, title: 'Preis prüfen' },
      { kind: 'update-edge', id: line.id, base: { label: 'dann', endMarker: 'none' }, label: 'Münze liegt', endMarker: 'arrow' },
    );
    const saved = [slot.id, price.id, output].map(id => board().nodes.find(node => node.id === id)!);
    expect(board().nodes).toHaveLength(3);
    expect(saved.map(({ id, title, x, y, shape, planState }) => ({ id, title, x, y, shape, planState }))).toEqual([
      { id: slot.id, title: 'Einwurf', x: 20, y: 30, shape: 'card', planState: 'draft' },
      { id: price.id, title: 'Preis prüfen', x: 20, y: 200, shape: 'card', planState: 'draft' },
      { id: output, title: 'Ausgabe', x: 300, y: 400, shape: 'step', planState: 'draft' },
    ]);
    expect(board().edges).toHaveLength(2);
    expect(board().edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: line.id, label: 'Münze liegt', endMarker: 'arrow' }),
      expect.objectContaining({ id: next, sourceId: price.id, targetId: output, label: 'Ware', planState: 'draft' })]));
  });

  it('keeps everything as it was when one edit no longer fits', () => {
    const { store, projectId, add, connect, board, apply } = fixture();
    const first = add('Erste'), second = add('Zweite');
    const line = connect(first.id, second.id);
    updateWhiteboardNode(store, { projectId, id: second.id, title: 'Zweite, neu' });
    updateWhiteboardEdge(store, { projectId, id: line.id, label: 'neu' });
    const before = JSON.stringify(board());
    const move: WhiteboardChange = { kind: 'update-node', id: first.id, base: { x: 20, y: 30 }, x: 500, y: 500 };
    const stale: WhiteboardChange[] = [
      { kind: 'update-node', id: second.id, base: { title: 'Zweite' }, title: 'Andere' },
      { kind: 'delete-node', id: second.id, expectedUpdatedAt: second.updatedAt },
      { kind: 'update-edge', id: line.id, base: { label: '' }, label: 'alt' },
      { kind: 'delete-edge', id: line.id, expectedUpdatedAt: line.updatedAt },
      { kind: 'update-node', id: randomUUID(), base: { x: 0 }, x: 1 },
      { kind: 'delete-edge', id: randomUUID(), expectedUpdatedAt: line.updatedAt },
      { kind: 'create-node', id: second.id, title: 'Doppelt', x: 0, y: 0 },
      { kind: 'create-edge', id: randomUUID(), sourceId: first.id, targetId: second.id },
      { kind: 'create-edge', id: randomUUID(), sourceId: first.id, targetId: randomUUID() },
    ];
    for (const change of stale) {
      expect(() => apply(move, change), change.kind).toThrow(WHITEBOARD_CHANGES_CONFLICT);
      expect(JSON.stringify(board())).toBe(before);
    }
  });

  it('leaves later edits by someone else to other fields alone', () => {
    const { store, projectId, add, board, apply } = fixture();
    const box = add('Preis');
    updateWhiteboardNode(store, { projectId, id: box.id, description: 'Drei Euro' });
    apply({ kind: 'update-node', id: box.id, base: { x: 20, y: 30 }, x: 80, y: 90 });
    expect(board().nodes).toMatchObject([{ title: 'Preis', description: 'Drei Euro', x: 80, y: 90 }]);
  });

  it('does not take a connection along that the edits do not name', () => {
    const { add, connect, board, apply } = fixture();
    const first = add('Erste'), second = add('Zweite');
    const line = connect(first.id, second.id);
    const remove: WhiteboardChange = { kind: 'delete-node', id: second.id, expectedUpdatedAt: second.updatedAt };
    expect(() => apply(remove)).toThrow(WHITEBOARD_CHANGES_CONFLICT);
    apply(remove, { kind: 'delete-edge', id: line.id, expectedUpdatedAt: line.updatedAt });
    expect(board()).toMatchObject({ nodes: [{ id: first.id }], edges: [] });
  });

  it('refuses edits that belong to the card, a column or an explicit confirmation', () => {
    const { store, projectId, add, connect, board, apply } = fixture();
    const columnId = store.snapshot(projectId).columns[0]!.id;
    const card = store.createCard({ projectId, columnId, title: 'Automat bauen' });
    const linked = add('Automat', { reference: { kind: 'card', cardId: card.id } });
    const section = createWhiteboardSection(store, { projectId, title: 'Ablauf', x: 900, y: 0, layout: 'column' });
    const inside = add('In der Spalte', { sectionId: section.id });
    const first = add('Erste', { planState: 'accepted' }), second = add('Zweite', { planState: 'accepted' });
    const line = connect(first.id, second.id, { planState: 'accepted' });
    createCardFromWhiteboardEdge(store, { projectId, edgeId: line.id, columnId, title: 'Verbindung', description: '' });
    const before = JSON.stringify(board());
    for (const change of [
      { kind: 'update-node', id: linked.id, base: { title: 'Automat bauen' }, title: 'Anders' },
      { kind: 'update-node', id: linked.id, base: { description: '' }, description: 'Anders' },
      { kind: 'delete-node', id: linked.id, expectedUpdatedAt: linked.updatedAt },
      { kind: 'update-node', id: inside.id, base: { x: inside.x }, x: 0 },
      { kind: 'delete-edge', id: line.id, expectedUpdatedAt: line.updatedAt },
      { kind: 'update-edge', id: line.id, base: { label: '' }, label: 'Anders' },
    ] as WhiteboardChange[]) expect(() => apply(change), JSON.stringify(change)).toThrow(WHITEBOARD_CHANGES_UNSUPPORTED);
    expect(JSON.stringify(board())).toBe(before);
    const place = board().nodes.find(node => node.id === linked.id)!;
    apply({ kind: 'update-node', id: linked.id, base: { x: place.x, y: place.y }, x: 640, y: 20 });
    expect(board().nodes.find(node => node.id === linked.id)).toMatchObject({ x: 640, y: 20, title: 'Automat bauen',
      reference: { kind: 'card', cardId: card.id } });
    expect(store.card(card.id)).toMatchObject({ title: 'Automat bauen', columnId });
  });

  it('accepts only well-formed sets', () => {
    const { add, apply, projectId, store, board } = fixture();
    const box = add('Preis');
    const move = { kind: 'update-node', id: box.id, base: { x: 20 }, x: 60 };
    for (const changes of [undefined, [], [null], [move, move], [{ ...move, base: { x: 20, y: 30 } }], [{ ...move, base: {} }],
      [{ ...move, sectionId: null, base: { x: 20, sectionId: null } }], [{ kind: 'update-node', id: box.id, base: {} }],
      [{ kind: 'create-node', id: 'N1', title: 'Neu', x: 0, y: 0 }], [{ kind: 'promote', id: box.id }],
      [{ kind: 'create-node', id: randomUUID(), title: 'Neu', x: 0, y: 0, reference: { kind: 'folder', path: 'src' } }],
      [{ kind: 'create-node', id: randomUUID(), title: 'Neu', x: 0, y: 0, planState: 'accepted' }],
      [{ kind: 'delete-node', id: box.id }],
      Array.from({ length: MAX_WHITEBOARD_CHANGES + 1 }, () => ({ kind: 'create-node', id: randomUUID(), title: 'Neu', x: 0, y: 0 })),
    ]) expect(() => applyWhiteboardChanges(store, { projectId, changes: changes as WhiteboardChange[] }), JSON.stringify(changes)?.slice(0, 120))
      .toThrow(WHITEBOARD_CHANGES_UNSUPPORTED);
    expect(() => apply({ kind: 'update-node', id: box.id, base: { title: 'Preis' }, title: '' })).toThrow();
    expect(() => apply({ kind: 'update-node', id: box.id, base: { x: 20 }, x: Number.NaN })).toThrow();
    expect(board().nodes).toMatchObject([{ title: 'Preis', x: 20 }]);
  });

  it('does not reach boxes of another project', () => {
    const { store, add, apply, board } = fixture();
    const root = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-changes-'));
    roots.push(root);
    const other = store.createProject({ name: 'Other', path: root }).id;
    const foreign = createWhiteboardNode(store, { projectId: other, title: 'Fremd', x: 0, y: 0 });
    const own = add('Eigene');
    for (const change of [
      { kind: 'update-node', id: foreign.id, base: { x: 0 }, x: 9 },
      { kind: 'delete-node', id: foreign.id, expectedUpdatedAt: foreign.updatedAt },
      { kind: 'create-edge', id: randomUUID(), sourceId: own.id, targetId: foreign.id },
      { kind: 'create-node', id: foreign.id, title: 'Übernommen', x: 0, y: 0 },
    ] as WhiteboardChange[]) expect(() => apply(change), change.kind).toThrow(WHITEBOARD_CHANGES_CONFLICT);
    expect(whiteboardSnapshot(store, other).nodes).toMatchObject([{ title: 'Fremd', x: 0 }]);
    expect(board().nodes).toHaveLength(1);
  });

  it.each([3, 20, 60])('takes back %i boxes with a single undo', count => {
    const { store, projectId, add, board, places, apply } = fixture();
    const boxes = Array.from({ length: count }, (_, i) => add('Box ' + i, { x: i * 30 }));
    const steps = new WhiteboardHistory(store);
    const before = places();
    steps.record(projectId, () => apply(...boxes.map((box, i): WhiteboardChange =>
      ({ kind: 'update-node', id: box.id, base: { x: box.x, y: box.y }, x: 0, y: i * 140 }))));
    expect(places()).toEqual(Object.fromEntries(boxes.map((box, i) => [box.id, [0, i * 140]])));
    steps.step({ projectId, direction: 'undo' });
    expect(places()).toEqual(before);
    expect(steps.state(projectId)).toEqual({ undo: false, redo: true });
    steps.step({ projectId, direction: 'redo' });
    deleteWhiteboardNode(store, { projectId, id: boxes[0]!.id });
    expect(board().nodes).toHaveLength(count - 1);
  });

  describe('a box for a card that exists', () => {
    function withCard() {
      const f = fixture(), columnId = f.store.snapshot(f.projectId).columns[0]!.id;
      const card = f.store.createCard({ projectId: f.projectId, columnId, title: 'Automat bauen', description: 'Am Bahnhof.' });
      const box = (extra: object = {}): WhiteboardChange => ({ kind: 'create-node', id: randomUUID(), title: 'Anderer Titel', x: 0, y: 200, cardId: card.id, ...extra });
      return { ...f, columnId, card, box };
    }

    it('shows the card itself, can be connected in the same set and leaves with one undo', () => {
      const { store, projectId, card, box, add, board } = withCard();
      const history = new WhiteboardHistory(store), slot = add('Einwurf'), linked = box(), saved = store.card(card.id);
      history.record(projectId, () => applyWhiteboardChanges(store, { projectId, changes: [linked, { kind: 'create-edge', id: randomUUID(), sourceId: slot.id, targetId: linked.id }] }));
      expect(board().nodes.find(node => node.id === linked.id)).toMatchObject({ title: 'Automat bauen', description: '', reference: { kind: 'card', cardId: card.id }, planState: 'draft' });
      expect(board().edges).toMatchObject([{ sourceId: slot.id, targetId: linked.id }]);
      expect(store.card(card.id)).toEqual(saved);
      history.step({ projectId, direction: 'undo' });
      expect(board()).toMatchObject({ nodes: [{ id: slot.id }], edges: [] });
      expect(store.card(card.id)).toEqual(saved);
    });

    it('saves nothing when the card is gone, archived, elsewhere or already there', () => {
      const { store, projectId, columnId, card, box, add, board, apply } = withCard();
      const elsewhere = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-other-'));
      roots.push(elsewhere);
      const other = store.createProject({ name: 'Other', path: elsewhere }).id;
      const foreign = store.createCard({ projectId: other, columnId: store.snapshot(other).columns[0]!.id, title: 'Fremd' });
      const old = store.createCard({ projectId, columnId, title: 'Alt' });
      store.setCardArchived({ id: old.id, archived: true });
      for (const cardId of [randomUUID(), foreign.id, old.id]) {
        expect(() => apply({ kind: 'create-node', id: randomUUID(), title: 'Neu', x: 0, y: 0 }, box({ cardId }))).toThrow(WHITEBOARD_CHANGES_CONFLICT);
        expect(board().nodes).toEqual([]);
      }
      expect(() => apply(box(), box())).toThrow(WHITEBOARD_CHANGES_CONFLICT);
      add('Automat', { reference: { kind: 'card', cardId: card.id } });
      expect(() => apply(box())).toThrow(WHITEBOARD_CHANGES_CONFLICT);
      expect(board().nodes).toHaveLength(1);
      // The overview and a board inside it can both show the card.
      const inside = add('Bahnhof', { subBoard: true, planState: undefined });
      apply(box({ boardId: inside.id }));
      expect(board().nodes).toHaveLength(3);
      expect(() => apply(box({ boardId: inside.id }))).toThrow(WHITEBOARD_CHANGES_CONFLICT);
    });

    it('can place the card in a column, also inside a sub-board', () => {
      const { store, projectId, box, add, board, apply } = withCard();
      const inside = add('Bahnhof', { subBoard: true, planState: undefined });
      const column = (boardId: string | null) => createWhiteboardSection(store, { projectId, title: 'Ablauf', x: 900, y: 0, layout: 'column', boardId });
      const main = column(null), deep = column(inside.id);
      apply(box({ sectionId: main.id }), box({ sectionId: deep.id, boardId: inside.id }));
      expect(board().nodes.filter(node => node.reference).map(node => [node.boardId ?? null, node.sectionId])).toEqual([[null, main.id], [inside.id, deep.id]]);
    });

    it('comes with a new column in one step', () => {
      const { store, projectId, columnId, card, box, add, board } = withCard();
      const history = new WhiteboardHistory(store), second = store.createCard({ projectId, columnId, title: 'Später' });
      const inside = add('Shop', { subBoard: true, planState: undefined });
      const column = { kind: 'create-section' as const, id: randomUUID(), title: 'Bezahlen', x: 900, y: 40, layout: 'column' as const, boardId: inside.id };
      const member = (cardId: string, y: number) => box({ cardId, sectionId: column.id, boardId: inside.id, y });
      // The order of the edits does not matter.
      history.record(projectId, () => applyWhiteboardChanges(store, { projectId, changes: [member(card.id, 92), member(second.id, 214), column] }));
      expect(board().sections).toMatchObject([{ id: column.id, title: 'Bezahlen', x: 900, y: 40, width: 372, height: 52 + 110 + 12 + 110 + 16, layout: 'column', boardId: inside.id }]);
      expect(board().nodes.filter(node => node.sectionId === column.id)).toMatchObject([{ title: 'Automat bauen', y: 92 }, { title: 'Später', y: 214 }]);
      history.step({ projectId, direction: 'undo' });
      expect(board()).toMatchObject({ nodes: [{ id: inside.id }], sections: [] });
      history.step({ projectId, direction: 'redo' });
      expect(board().nodes.filter(node => node.sectionId === column.id)).toHaveLength(2);
    });

    it('leaves no empty column behind when a card no longer fits, and needs every place it names', () => {
      const { store, projectId, box, add, board, apply } = withCard();
      const column = (extra: object = {}) => ({ kind: 'create-section', id: randomUUID(), title: 'Bezahlen', x: 0, y: 0, layout: 'column', ...extra }) as WhiteboardChange;
      expect(() => apply(column(), box({ cardId: randomUUID() }))).toThrow(WHITEBOARD_CHANGES_CONFLICT);
      expect(() => apply(box({ sectionId: randomUUID() }))).toThrow(WHITEBOARD_CHANGES_CONFLICT);
      expect(() => apply(column({ boardId: add('Kein Board').id }))).toThrow(WHITEBOARD_CHANGES_CONFLICT);
      const saved = createWhiteboardSection(store, { projectId, title: 'Konto', x: 0, y: 0 });
      expect(() => apply(column({ id: saved.id }))).toThrow(WHITEBOARD_CHANGES_CONFLICT);
      for (const extra of [{ layout: undefined }, { layout: 'grid' }, { width: 900 }, { title: undefined }]) expect(() => apply(column(extra))).toThrow(WHITEBOARD_CHANGES_UNSUPPORTED);
      expect(board().sections).toEqual([saved]);
    });

    it('takes no text that nobody could change there, and only a real card ID', () => {
      const { box, board, apply } = withCard();
      for (const extra of [{ description: 'Text' }, { cardId: null }, { cardId: '' }, { cardId: 7 }]) expect(() => apply(box(extra))).toThrow(WHITEBOARD_CHANGES_UNSUPPORTED);
      expect(board().nodes).toEqual([]);
    });

    it('is only removed by a set that names its card', () => {
      const { store, card, box, board, apply } = withCard();
      apply(box());
      const [{ id, updatedAt }] = board().nodes as unknown as [{ id: string; updatedAt: string }];
      const remove = (cardId?: string): WhiteboardChange => ({ kind: 'delete-node', id, expectedUpdatedAt: updatedAt, ...(cardId && { cardId }) });
      expect(() => apply(remove())).toThrow(WHITEBOARD_CHANGES_UNSUPPORTED);
      expect(() => apply(remove(randomUUID()))).toThrow(WHITEBOARD_CHANGES_CONFLICT);
      apply(remove(card.id));
      expect(board().nodes).toEqual([]);
      expect(store.card(card.id).title).toBe('Automat bauen');
    });
  });

  it('makes a new inner whiteboard together with its boxes and takes all of it back in one step', () => {
    const { store, projectId, add, board } = fixture();
    const history = new WhiteboardHistory(store);
    add('Vorher');
    const [shop, till, first, second] = Array.from({ length: 4 }, () => randomUUID()) as [string, string, string, string];
    // What lies inside may be named before the whiteboard it goes into.
    history.record(projectId, () => applyWhiteboardChanges(store, { projectId, changes: [
      { kind: 'create-node', id: first, title: 'Startseite', x: 40, y: 40, boardId: till },
      { kind: 'create-node', id: second, title: 'Bezahlen', x: 340, y: 40, boardId: till },
      { kind: 'create-node', id: till, title: 'Kasse', x: 40, y: 40, boardId: shop, subBoard: true },
      { kind: 'create-node', id: shop, title: 'Laden', x: 600, y: 0, subBoard: true },
      { kind: 'create-edge', id: randomUUID(), sourceId: first, targetId: second, endMarker: 'arrow' },
    ] }));
    const saved = new Map(board().nodes.map(node => [node.id, node]));
    // A whiteboard is only a place, its boxes are what somebody approves.
    expect(saved.get(shop)).toMatchObject({ title: 'Laden', subBoard: true, planState: 'accepted' });
    expect(saved.get(till)).toMatchObject({ boardId: shop, subBoard: true });
    expect(saved.get(first)).toMatchObject({ boardId: till, planState: 'draft' });
    expect(board().edges).toHaveLength(1);
    history.step({ projectId, direction: 'undo' });
    expect(board().nodes.map(node => node.title)).toEqual(['Vorher']);
    expect(board().edges).toEqual([]);
  });

  it('refuses an inner whiteboard that is something else as well, or that lies in itself', () => {
    const { store, projectId, board, apply } = fixture();
    const [id, other] = [randomUUID(), randomUUID()];
    const base = { kind: 'create-node' as const, id, title: 'Laden', x: 0, y: 0, subBoard: true as const };
    const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Karte' });
    for (const change of [{ ...base, subBoard: false }, { ...base, cardId: card.id }, { ...base, shape: 'note' }])
      expect(() => apply(change as unknown as WhiteboardChange), JSON.stringify(change)).toThrow(WHITEBOARD_CHANGES_UNSUPPORTED);
    expect(() => apply({ ...base, boardId: id })).toThrow(WHITEBOARD_CHANGES_CONFLICT);
    expect(() => apply({ ...base, boardId: other }, { ...base, id: other, boardId: id })).toThrow(WHITEBOARD_CHANGES_CONFLICT);
    // Nothing lies in a box that is not a whiteboard.
    expect(() => apply({ kind: 'create-node', id, title: 'Box', x: 0, y: 0 }, { kind: 'create-node', id: other, title: 'Darin', x: 0, y: 0, boardId: id })).toThrow(WHITEBOARD_CHANGES_CONFLICT);
    expect(board().nodes).toEqual([]);
  });
});
