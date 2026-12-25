import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_WHITEBOARD_DEPTH, whiteboardInside } from '../../src/shared/whiteboard-levels';
import { StudioStore } from '../../src/main/store';
import { snapshotTeamPlan } from '../../src/main/team-plan-snapshot';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { confirmWhiteboardEdgeDependency, createWhiteboardEdge, createWhiteboardNode, createWhiteboardSection, deleteWhiteboardNode,
  previewWhiteboardEdgeDependency, previewWhiteboardTaskPromotion, updateWhiteboardNode, whiteboardSnapshot } from '../../src/main/whiteboard';
import { syncWhiteboardCards } from '../../src/main/whiteboard-board-map';
import { applyWhiteboardChanges } from '../../src/main/whiteboard-changes';
import { WhiteboardHistory } from '../../src/main/whiteboard-history';
import { createWhiteboardImage, whiteboardImageDataUrl } from '../../src/main/whiteboard-images';
import { createWhiteboardFreeLine, whiteboardFreeLines } from '../../src/main/whiteboard-lines';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/r3sAAAAASUVORK5CYII=', 'base64');
const roots: string[] = [];
const stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-levels-'));
  roots.push(root);
  const file = join(root, 'studio.sqlite');
  const store = new StudioStore(file);
  stores.push(store);
  mkdirSync(join(root, 'project'));
  const projectId = store.createProject({ name: 'Beispielprojekt', path: join(root, 'project') }).id;
  const add = (title: string, extra: object = {}) =>
    createWhiteboardNode(store, { projectId, title, x: 20, y: 30, planState: 'draft', ...extra });
  const open = (title: string, boardId: string | null = null) => createWhiteboardNode(store, { projectId, title, x: 0, y: 0, subBoard: true, boardId });
  return { root, file, store, projectId, add, open, board: () => whiteboardSnapshot(store, projectId) };
}

describe('levels of the Whiteboard', () => {
  it('keeps an older Whiteboard as the main board, also for an app that does not know levels', () => {
    const { file, store, projectId, add } = fixture();
    const old = add('Einwurf');
    store.close();
    const db = new Database(file);
    // A database as the version before levels left it.
    for (const table of ['whiteboard_nodes', 'whiteboard_sections', 'whiteboard_free_lines']) db.exec(`ALTER TABLE ${table} DROP COLUMN board_id`);
    db.exec('ALTER TABLE whiteboard_nodes DROP COLUMN is_board');
    db.close();

    const again = new StudioStore(file);
    stores.push(again);
    expect(whiteboardSnapshot(again, projectId).nodes).toEqual([old]);
    const inner = createWhiteboardNode(again, { projectId, title: 'Automat', x: 0, y: 0, subBoard: true });
    const box = createWhiteboardNode(again, { projectId, title: 'Münzfach', x: 0, y: 0, boardId: inner.id });
    // The older app names only the columns it knows. Its save must not lift the box out of its level.
    again.db.prepare("UPDATE whiteboard_nodes SET title = 'Münzfach neu', x = 5, content_kind = 'plain', shape = 'card' WHERE id = ?").run(box.id);
    again.db.prepare("UPDATE whiteboard_nodes SET title = 'Automat neu', content_kind = 'plain', shape = 'card' WHERE id = ?").run(inner.id);
    expect(whiteboardSnapshot(again, projectId).nodes).toMatchObject([{ id: old.id }, { id: inner.id, title: 'Automat neu', subBoard: true },
      { id: box.id, title: 'Münzfach neu', boardId: inner.id }]);
    // It also removes a box without looking inside. The contents then lie on the main board instead of being lost.
    again.db.prepare('DELETE FROM whiteboard_nodes WHERE id = ?').run(inner.id);
    const [, left] = whiteboardSnapshot(again, projectId).nodes;
    expect(left).toMatchObject({ id: box.id });
    expect(left).not.toHaveProperty('boardId');
  });

  it('places boxes, areas and lines on the level they were made on', () => {
    const { store, projectId, add, open, board } = fixture();
    const inner = open('Automat');
    expect(inner).toMatchObject({ title: 'Automat', subBoard: true, planState: 'accepted', shape: 'card' });
    expect(inner).not.toHaveProperty('boardId');
    const area = createWhiteboardSection(store, { projectId, title: 'Einwurf', x: 0, y: 0, boardId: inner.id });
    const box = add('Münzfach', { boardId: inner.id, sectionId: area.id });
    const picture = createWhiteboardImage(store, { projectId, title: 'Skizze', x: 0, y: 0, png, boardId: inner.id });
    const line = createWhiteboardFreeLine(store, { projectId, x1: 0, y1: 0, x2: 100, y2: 0, boardId: inner.id });
    expect(board().nodes.map(node => [node.title, node.boardId])).toEqual([['Automat', undefined], ['Münzfach', inner.id], ['Skizze', inner.id]]);
    expect(area.boardId).toBe(inner.id);
    expect(picture.boardId).toBe(inner.id);
    expect(line.boardId).toBe(inner.id);
    expect(whiteboardFreeLines(store, projectId)).toEqual([line]);
    // Saving a box again leaves it where it is.
    expect(updateWhiteboardNode(store, { projectId, id: box.id, title: 'Münzen', x: 40 })).toMatchObject({ boardId: inner.id, sectionId: area.id });
  });

  it('refuses a level that is not a sub-board of this project', () => {
    const { root, store, projectId, add, open } = fixture();
    const plain = add('Einwurf');
    mkdirSync(join(root, 'other'));
    const other = store.createProject({ name: 'Zweites Beispiel', path: join(root, 'other') }).id;
    const foreign = createWhiteboardNode(store, { projectId: other, title: 'Fremd', x: 0, y: 0, subBoard: true });
    for (const boardId of [plain.id, foreign.id, 'missing', 7 as never]) {
      expect(() => add('Box', { boardId })).toThrow('Dieses Whiteboard gibt es in diesem Projekt nicht.');
      expect(() => createWhiteboardSection(store, { projectId, title: 'Bereich', x: 0, y: 0, boardId })).toThrow('Dieses Whiteboard gibt es in diesem Projekt nicht.');
      expect(() => createWhiteboardFreeLine(store, { projectId, x1: 0, y1: 0, x2: 100, y2: 0, boardId })).toThrow('Dieses Whiteboard gibt es in diesem Projekt nicht.');
      expect(() => createWhiteboardImage(store, { projectId, title: 'Bild', x: 0, y: 0, png, boardId })).toThrow('Dieses Whiteboard gibt es in diesem Projekt nicht.');
    }
    let level: string | null = null;
    for (let depth = 0; depth < MAX_WHITEBOARD_DEPTH; depth++) level = open('Ebene ' + depth, level).id;
    expect(() => open('Zu tief', level)).toThrow('Whiteboards lassen sich höchstens ' + MAX_WHITEBOARD_DEPTH + ' Ebenen tief anlegen.');
    // Ordinary boxes still fit on the last level.
    expect(add('Notiz', { boardId: level }).boardId).toBe(level);
  });

  it('joins only boxes and areas of one level', () => {
    const { store, projectId, add, open } = fixture();
    const inner = open('Automat');
    const outside = add('Stadt'), inside = add('Münzfach', { boardId: inner.id });
    const area = createWhiteboardSection(store, { projectId, title: 'Bereich', x: 0, y: 0 });
    const across = 'Verbindungen und Bereiche bleiben auf einer Ebene des Whiteboards.';
    expect(() => createWhiteboardEdge(store, { projectId, sourceId: outside.id, targetId: inside.id, planState: 'draft' })).toThrow(across);
    expect(() => createWhiteboardEdge(store, { projectId, sourceId: inner.id, targetId: inside.id, planState: 'draft' })).toThrow(across);
    expect(() => updateWhiteboardNode(store, { projectId, id: inside.id, sectionId: area.id })).toThrow(across);
    expect(() => add('Neu', { boardId: inner.id, sectionId: area.id })).toThrow(across);
    // The sub-board itself is an ordinary neighbour on its own level.
    expect(createWhiteboardEdge(store, { projectId, sourceId: outside.id, targetId: inner.id, planState: 'draft' })).toMatchObject({ targetId: inner.id });
  });

  it('keeps a sub-board a place and never turns it into a task', () => {
    const { store, projectId, open } = fixture();
    const inner = open('Automat');
    const fixed = 'Ein inneres Whiteboard hat nur Titel und Beschreibung.';
    for (const extra of [{ contentKind: 'checklist', checklistItems: [], shape: 'note' }, { materialUrl: 'https://example.com' }, { reference: { kind: 'folder', path: '.' } }, { shape: 'decision' }] as const) {
      expect(() => updateWhiteboardNode(store, { projectId, id: inner.id, ...extra } as never)).toThrow(fixed);
      expect(() => createWhiteboardNode(store, { projectId, title: 'Neu', x: 0, y: 0, subBoard: true, ...extra } as never)).toThrow(fixed);
    }
    // A new name needs no second approval, because nobody works from the box itself.
    expect(updateWhiteboardNode(store, { projectId, id: inner.id, title: 'Fahrkartenautomat', description: 'Alles rund um den Kauf' }))
      .toMatchObject({ title: 'Fahrkartenautomat', planState: 'accepted', subBoard: true });
    const column = store.snapshot(projectId).columns[0]!;
    expect(() => previewWhiteboardTaskPromotion(store, { projectId, nodeId: inner.id, columnId: column.id })).toThrow('Ein inneres Whiteboard kann keine Karte werden.');
  });

  it('removes a filled sub-board only with the number of contents the person saw, and brings everything back', () => {
    const { store, projectId, add, open, board } = fixture();
    const steps = new WhiteboardHistory(store);
    const inner = open('Automat'), deeper = open('Technik', inner.id);
    const area = createWhiteboardSection(store, { projectId, title: 'Einwurf', x: 0, y: 0, boardId: inner.id });
    const left = add('Münzfach', { boardId: inner.id, sectionId: area.id }), right = add('Ausgabe', { boardId: inner.id });
    createWhiteboardEdge(store, { projectId, sourceId: left.id, targetId: right.id, planState: 'draft' });
    createWhiteboardFreeLine(store, { projectId, x1: 0, y1: 0, x2: 100, y2: 0, boardId: deeper.id });
    const picture = createWhiteboardImage(store, { projectId, title: 'Skizze', x: 0, y: 0, png, boardId: deeper.id });
    const outside = add('Stadt');
    createWhiteboardEdge(store, { projectId, sourceId: outside.id, targetId: inner.id, planState: 'draft' });
    const visible = () => JSON.parse(JSON.stringify({ ...board(), lines: whiteboardFreeLines(store, projectId) },
      (key, value: unknown) => key === 'updatedAt' ? undefined : value)) as unknown;
    const before = visible();
    const inside = whiteboardInside({ ...board(), lines: whiteboardFreeLines(store, projectId) }, inner.id);
    expect(inside).toMatchObject({ boxes: 3, boards: 1, sections: 1, connections: 1, lines: 1, total: 7 });
    const remove = (contents?: number) => steps.record(projectId, () => deleteWhiteboardNode(store, { projectId, id: inner.id, contents }), [inner.id]);

    expect(() => remove()).toThrow('In diesem Whiteboard liegen 7 Elemente. Prüfe es noch einmal, bevor du es entfernst.');
    expect(() => remove(6)).toThrow('In diesem Whiteboard liegen 7 Elemente.');
    expect(visible()).toEqual(before);
    remove(inside.total);
    expect(board()).toMatchObject({ nodes: [{ id: outside.id }], edges: [], sections: [] });
    expect(whiteboardFreeLines(store, projectId)).toEqual([]);
    expect(store.db.prepare('SELECT COUNT(*) AS count FROM whiteboard_images').get()).toEqual({ count: 0 });

    steps.step({ projectId, direction: 'undo' });
    expect(visible()).toEqual(before);
    expect(whiteboardImageDataUrl(store, { projectId, nodeId: picture.id })).toContain('data:image/png;base64,');
    steps.step({ projectId, direction: 'redo' });
    expect(board().nodes).toMatchObject([{ id: outside.id }]);
    steps.step({ projectId, direction: 'undo' });
    expect(visible()).toEqual(before);
  });

  it('keeps a sub-board that holds a confirmed start order', () => {
    const { store, projectId, open, board } = fixture();
    const inner = open('Automat');
    const [first, next] = ['Einwurf', 'Ausgabe'].map(title => {
      const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title, description: '' });
      return createWhiteboardNode(store, { projectId, title, x: 0, y: 0, boardId: inner.id, reference: { kind: 'card', cardId: card.id } });
    });
    const edge = createWhiteboardEdge(store, { projectId, sourceId: first!.id, targetId: next!.id });
    const preview = previewWhiteboardEdgeDependency(store, { projectId, edgeId: edge.id, direction: 'source-before-target' });
    confirmWhiteboardEdgeDependency(store, { projectId, edgeId: edge.id, direction: 'source-before-target', previewToken: preview.previewToken });
    expect(() => deleteWhiteboardNode(store, { projectId, id: inner.id, contents: 3 })).toThrow('Bestätigte Whiteboard-Abhängigkeit');
    expect(board().nodes).toHaveLength(3);
  });

  it('saves a set of edits on one level and leaves sub-boards to the person', () => {
    const { store, projectId, add, open, board } = fixture();
    const inner = open('Automat');
    const box = add('Münzfach', { boardId: inner.id });
    const [node, edge] = [crypto.randomUUID(), crypto.randomUUID()];
    applyWhiteboardChanges(store, { projectId, changes: [
      { kind: 'create-node', id: node, title: 'Ausgabe', x: 300, y: 0, boardId: inner.id },
      { kind: 'create-edge', id: edge, sourceId: box.id, targetId: node }] });
    expect(board().nodes.at(-1)).toMatchObject({ id: node, boardId: inner.id });
    expect(board().edges).toMatchObject([{ id: edge }]);
    const before = board();
    // One edit on the wrong level refuses the whole set.
    expect(() => applyWhiteboardChanges(store, { projectId, changes: [
      { kind: 'create-node', id: crypto.randomUUID(), title: 'Allein', x: 0, y: 0 },
      { kind: 'create-node', id: crypto.randomUUID(), title: 'Verirrt', x: 0, y: 0, boardId: box.id }] })).toThrow();
    expect(() => applyWhiteboardChanges(store, { projectId, changes: [{ kind: 'delete-node', id: inner.id, expectedUpdatedAt: inner.updatedAt }] })).toThrow('One of these edits is not possible');
    expect(board()).toEqual(before);
  });

  it('places board cards on the main board and ignores what lies in a sub-board', () => {
    const { store, projectId, open, board } = fixture();
    const inner = open('Automat');
    createWhiteboardNode(store, { projectId, title: 'Groß', x: 0, y: 0, width: 900, height: 700, boardId: inner.id });
    store.db.prepare('UPDATE whiteboard_nodes SET x = 5000 WHERE id = ?').run(inner.id);
    const column = store.snapshot(projectId).columns[0]!;
    const [placed, free] = ['Einwurf', 'Ausgabe'].map(title => store.createCard({ projectId, columnId: column.id, title, description: '' }));
    // A card inside a sub-board is already on the Whiteboard and is not placed twice.
    createWhiteboardNode(store, { projectId, title: 'Einwurf', x: 0, y: 0, boardId: inner.id, reference: { kind: 'card', cardId: placed!.id } });
    expect(syncWhiteboardCards(store, { projectId, cardIds: [placed!.id, free!.id] })).toEqual({ added: 1 });
    const added = board().nodes.at(-1)!;
    expect(added).toMatchObject({ x: 0, y: 0, reference: { cardId: free!.id } });
    expect(added).not.toHaveProperty('boardId');
  });

  it('does not share a project with sub-boards as one flat board', () => {
    const { store, projectId, add, open } = fixture();
    add('Stadt');
    expect(snapshotTeamPlan(store, projectId).plan.nodes).toHaveLength(1);
    open('Automat');
    expect(() => snapshotTeamPlan(store, projectId)).toThrow('PLAN_SUBBOARDS');
  });

  it('offers no sub-boards in a team project yet', () => {
    const { store, projectId } = fixture();
    createTeamWorkspace(store.db, { workspaceName: 'Beispielteam', projectId, ownerName: 'Synthetic Owner' });
    expect(() => createWhiteboardNode(store, { projectId, title: 'Automat', x: 0, y: 0, subBoard: true }))
      .toThrow('nur in lokalen Projekten');
  });
});
