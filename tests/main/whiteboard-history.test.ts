import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { acceptWhiteboardNodeDraft, createCardFromWhiteboardEdge, createWhiteboardEdge, createWhiteboardNode, createWhiteboardSection,
  deleteWhiteboardEdge, deleteWhiteboardNode, deleteWhiteboardSection, updateWhiteboardEdge, updateWhiteboardNode,
  updateWhiteboardSection, whiteboardSnapshot } from '../../src/main/whiteboard';
import { createWhiteboardImage, replaceWhiteboardImage, whiteboardImageDataUrl } from '../../src/main/whiteboard-images';
import { createWhiteboardFreeLine, deleteWhiteboardFreeLine, whiteboardFreeLines } from '../../src/main/whiteboard-lines';
import { MAX_WHITEBOARD_STEPS, WhiteboardHistory } from '../../src/main/whiteboard-history';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/r3sAAAAASUVORK5CYII=', 'base64');
const roots: string[] = [];
const stores: StudioStore[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-history-'));
  roots.push(root);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  stores.push(store);
  const projectId = store.createProject({ name: 'Synthetic history', path: root }).id;
  const steps = new WhiteboardHistory(store);
  const move = (direction: 'undo' | 'redo') => (id: string) => { steps.step({ projectId: id, direction }); return steps.state(id); };
  const history = { record: steps.record.bind(steps), settle: steps.settle.bind(steps), state: steps.state.bind(steps), undo: move('undo'), redo: move('redo') };
  const board = () => whiteboardSnapshot(store, projectId);
  const add = (title: string, extra: object = {}) =>
    history.record(projectId, () => createWhiteboardNode(store, { projectId, title, x: 20, y: 30, planState: 'draft', ...extra }));
  /** Versions move on with every change. Everything the user can see must match. */
  const visible = () => JSON.parse(JSON.stringify({ ...board(), lines: whiteboardFreeLines(store, projectId) },
    (key, value: unknown) => key === 'updatedAt' ? undefined : value)) as unknown;
  return { store, projectId, history, board, add, visible };
}

describe('undo on the local Whiteboard', () => {
  it('takes back and restores a new, a moved and a removed box', () => {
    const { store, projectId, history, board, add } = fixture();
    expect(history.state(projectId)).toEqual({ undo: false, redo: false });
    const box = add('Einwurf');
    history.record(projectId, () => updateWhiteboardNode(store, { projectId, id: box.id, x: 300, y: 200 }));
    history.record(projectId, () => deleteWhiteboardNode(store, { projectId, id: box.id }));
    expect(board().nodes).toEqual([]);

    expect(history.undo(projectId)).toEqual({ undo: true, redo: true });
    expect(board().nodes).toMatchObject([{ id: box.id, title: 'Einwurf', x: 300, y: 200, createdAt: box.createdAt }]);
    history.undo(projectId);
    expect(board().nodes).toMatchObject([{ id: box.id, x: 20, y: 30 }]);
    expect(history.undo(projectId)).toEqual({ undo: false, redo: true });
    expect(board().nodes).toEqual([]);

    history.redo(projectId);
    history.redo(projectId);
    expect(board().nodes).toMatchObject([{ id: box.id, x: 300, y: 200 }]);
    expect(history.redo(projectId)).toEqual({ undo: true, redo: false });
    expect(board().nodes).toEqual([]);
  });

  it('brings a removed box back with its lines, picture and section', () => {
    const { store, projectId, history, add, visible } = fixture();
    const section = history.record(projectId, () => createWhiteboardSection(store, { projectId, title: 'Bilder', x: 0, y: 0, layout: 'column' }));
    const picture = history.record(projectId, () => createWhiteboardImage(store, { projectId, title: 'Skizze', x: 0, y: 0, sectionId: section.id, png }));
    const below = add('Darunter', { sectionId: section.id });
    history.record(projectId, () => createWhiteboardEdge(store, { projectId, sourceId: picture.id, targetId: below.id, label: 'zeigt', planState: 'draft' }));
    const before = visible();
    history.record(projectId, () => deleteWhiteboardNode(store, { projectId, id: picture.id }), [picture.id]);
    expect(visible()).not.toEqual(before);
    history.undo(projectId);
    expect(visible()).toEqual(before);
    expect(whiteboardImageDataUrl(store, { projectId, nodeId: picture.id })).toBe('data:image/png;base64,' + png.toString('base64'));
  });

  it('puts the earlier picture back after a replacement', () => {
    const { store, projectId, history, board } = fixture();
    const other = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const picture = history.record(projectId, () => createWhiteboardImage(store, { projectId, title: 'Skizze', x: 0, y: 0, png }));
    const shown = () => whiteboardImageDataUrl(store, { projectId, nodeId: picture.id });
    const first = shown();
    history.record(projectId, () => replaceWhiteboardImage(store, { projectId, nodeId: picture.id, expectedUpdatedAt: picture.updatedAt, png: other }), [picture.id]);
    const second = shown(); const version = board().nodes[0]!.updatedAt;
    expect(second).not.toBe(first);
    history.undo(projectId);
    expect(shown()).toBe(first);
    // The canvas loads a picture again only for a new version of its box.
    expect(board().nodes[0]!.updatedAt > version).toBe(true);
    history.redo(projectId);
    expect(shown()).toBe(second);
  });

  it('puts the members back when a removed section returns', () => {
    const { store, projectId, history, add, visible } = fixture();
    const section = history.record(projectId, () => createWhiteboardSection(store, { projectId, title: 'Bereich', x: 0, y: 0 }));
    add('Eins', { sectionId: section.id }); add('Zwei', { sectionId: section.id });
    const placed = visible();
    history.record(projectId, () => updateWhiteboardSection(store, { projectId, id: section.id, x: 90, y: 40 }));
    const moved = visible();
    history.record(projectId, () => deleteWhiteboardSection(store, { projectId, id: section.id }));
    history.undo(projectId);
    expect(visible()).toEqual(moved);
    history.undo(projectId);
    expect(visible()).toEqual(placed);
  });

  it('covers connections and free lines', () => {
    const { store, projectId, history, add, visible } = fixture();
    const a = add('A'); const b = add('B', { x: 400 });
    const edge = history.record(projectId, () => createWhiteboardEdge(store, { projectId, sourceId: a.id, targetId: b.id, planState: 'draft' }));
    const plain = visible();
    history.record(projectId, () => updateWhiteboardEdge(store, { projectId, id: edge.id, label: 'dann', lineStyle: 'dashed' }));
    const line = history.record(projectId, () => createWhiteboardFreeLine(store, { projectId, x1: 0, y1: 0, x2: 90, y2: 0 }));
    const all = visible();
    history.record(projectId, () => deleteWhiteboardFreeLine(store, { projectId, id: line.id, expectedUpdatedAt: line.updatedAt }));
    history.record(projectId, () => deleteWhiteboardEdge(store, { projectId, id: edge.id }));
    history.undo(projectId); history.undo(projectId);
    expect(visible()).toEqual(all);
    history.undo(projectId); history.undo(projectId);
    expect(visible()).toEqual(plain);
  });

  it('gives a restored box a new version so that an older draft cannot overwrite it', () => {
    const { store, projectId, history, board, add } = fixture();
    const box = add('Einwurf');
    const edited = history.record(projectId, () => updateWhiteboardNode(store, { projectId, id: box.id, title: 'Münzeinwurf' }));
    history.undo(projectId);
    expect(board().nodes[0]).toMatchObject({ title: 'Einwurf' });
    for (const expectedUpdatedAt of [box.updatedAt, edited.updatedAt])
      expect(() => updateWhiteboardNode(store, { projectId, id: box.id, title: 'Alt', expectedUpdatedAt })).toThrow('geändert');
  });

  it('counts several changes in one call as a single step', () => {
    const { store, projectId, history, board, add } = fixture();
    const box = add('Alt');
    history.record(projectId, () => {
      const fresh = createWhiteboardNode(store, { projectId, title: 'Neu', x: 400, y: 30, planState: 'draft' });
      updateWhiteboardNode(store, { projectId, id: box.id, x: 60 });
      createWhiteboardEdge(store, { projectId, sourceId: box.id, targetId: fresh.id, planState: 'draft' });
    });
    expect(board()).toMatchObject({ nodes: [{ x: 60 }, { title: 'Neu' }], edges: [{}] });
    history.undo(projectId);
    expect(board()).toMatchObject({ nodes: [{ title: 'Alt', x: 20 }], edges: [] });
  });

  it('joins a flow of typing into one step but keeps separate moves', () => {
    vi.useFakeTimers({ now: new Date('2026-12-01T10:00:00Z') });
    const { store, projectId, history, board, add } = fixture();
    const box = add('Einwurf');
    const change = (input: object, wait: number) => { vi.advanceTimersByTime(wait);
      history.record(projectId, () => updateWhiteboardNode(store, { projectId, id: box.id, ...input })); };
    change({ description: 'Mü' }, 5_000); change({ description: 'Münze' }, 900); change({ description: 'Münzen prüfen' }, 900);
    change({ description: 'Münzen prüfen und zählen' }, 5_000);
    change({ x: 100 }, 100); change({ x: 200 }, 100);
    history.undo(projectId); expect(board().nodes[0]?.x).toBe(100);
    history.undo(projectId); expect(board().nodes[0]?.x).toBe(20);
    history.undo(projectId); expect(board().nodes[0]?.description).toBe('Münzen prüfen');
    history.undo(projectId); expect(board().nodes[0]?.description).toBe('');
  });

  it('changes nothing when the box was edited elsewhere in the meantime', () => {
    const { store, projectId, history, add, visible } = fixture();
    const box = add('Einwurf'); add('Preis');
    history.record(projectId, () => {
      createWhiteboardNode(store, { projectId, title: 'Dritte', x: 0, y: 0, planState: 'draft' });
      updateWhiteboardNode(store, { projectId, id: box.id, x: 500 });
    });
    updateWhiteboardNode(store, { projectId, id: box.id, title: 'Von woanders' });
    const before = visible();
    expect(() => history.undo(projectId)).toThrow('inzwischen geändert');
    expect(visible()).toEqual(before);
    expect(history.state(projectId)).toEqual({ undo: false, redo: false });
  });

  it('does not remove a new box that has been connected from elsewhere', () => {
    const { store, projectId, history, add, visible } = fixture();
    const old = createWhiteboardNode(store, { projectId, title: 'Alt', x: 0, y: 0, planState: 'draft' });
    const box = add('Neu');
    createWhiteboardEdge(store, { projectId, sourceId: old.id, targetId: box.id, planState: 'draft' });
    const before = visible();
    expect(() => history.undo(projectId)).toThrow('inzwischen geändert');
    expect(visible()).toEqual(before);
  });

  it('records nothing for a rejected or empty change and forgets redo after a new one', () => {
    const { store, projectId, history, board, add } = fixture();
    const box = add('Einwurf'); add('Preis');
    history.undo(projectId);
    expect(() => history.record(projectId, () => updateWhiteboardNode(store, { projectId, id: box.id, title: '' }))).toThrow();
    history.record(projectId, () => undefined);
    expect(history.state(projectId)).toEqual({ undo: true, redo: true });
    history.record(projectId, () => updateWhiteboardNode(store, { projectId, id: box.id, x: 70 }));
    expect(history.state(projectId)).toEqual({ undo: true, redo: false });
    expect(history.redo(projectId)).toEqual({ undo: true, redo: false });
    expect(board().nodes).toHaveLength(1);
  });

  it('takes an approval back but never repeats it on its own', () => {
    const { store, projectId, history, board, add } = fixture();
    const box = add('Einwurf');
    history.record(projectId, () => acceptWhiteboardNodeDraft(store, { projectId, nodeId: box.id, expectedUpdatedAt: box.updatedAt }));
    expect(history.undo(projectId)).toEqual({ undo: true, redo: false });
    expect(board().nodes[0]?.planState).toBe('draft');
  });

  it('starts over after a step that reaches the board and later keeps that card with its connection', () => {
    const { store, projectId, history, board, add } = fixture();
    const a = add('A', { planState: 'accepted' }); const b = add('B', { x: 400, planState: 'accepted' });
    const edge = history.record(projectId, () => createWhiteboardEdge(store, { projectId, sourceId: a.id, targetId: b.id }));
    const columnId = store.snapshot(projectId).columns.find(column => !column.autoStart)!.id;
    const card = history.settle(projectId, () => createCardFromWhiteboardEdge(store, { projectId, edgeId: edge.id, columnId, title: 'Verbinden', description: '' }));
    expect(history.state(projectId)).toEqual({ undo: false, redo: false });
    history.record(projectId, () => deleteWhiteboardNode(store, { projectId, id: a.id }));
    expect(board().edges).toEqual([]);
    history.undo(projectId);
    expect(board().edges).toMatchObject([{ id: edge.id, cardId: card.id }]);
  });

  it('restores a box whose card was deleted without the lost link', () => {
    const { store, projectId, history, board } = fixture();
    const columnId = store.snapshot(projectId).columns.find(column => !column.autoStart)!.id;
    const card = store.createCard({ projectId, columnId, title: 'Prüfen' });
    const box = history.record(projectId, () => createWhiteboardNode(store, { projectId, title: 'Prüfen', x: 0, y: 0, planState: 'draft', reference: { kind: 'card', cardId: card.id } }));
    history.record(projectId, () => deleteWhiteboardNode(store, { projectId, id: box.id }));
    store.db.prepare('DELETE FROM cards WHERE id = ?').run(card.id);
    history.undo(projectId);
    expect(board().nodes).toMatchObject([{ id: box.id, title: 'Prüfen', reference: null }]);
  });

  it('keeps the shared Whiteboard and other projects out of it', () => {
    const { store, projectId, history, board, add } = fixture();
    const otherRoot = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-history-other-')); roots.push(otherRoot);
    const other = store.createProject({ name: 'Other', path: otherRoot }).id;
    add('Einwurf');
    expect(history.state(other)).toEqual({ undo: false, redo: false });
    createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId, ownerName: 'Owner' });
    expect(history.state(projectId)).toBeUndefined();
    add('Preis');
    expect(history.undo(projectId)).toBeUndefined();
    expect(board().nodes).toHaveLength(2);
  });

  it('keeps a bounded number of steps', () => {
    const { projectId, history, board, add } = fixture();
    for (let index = 0; index < MAX_WHITEBOARD_STEPS + 5; index++) add('Box ' + index);
    let steps = 0;
    while (history.state(projectId)?.undo) { history.undo(projectId); steps++; }
    expect(steps).toBe(MAX_WHITEBOARD_STEPS);
    expect(board().nodes).toHaveLength(5);
  });
});
