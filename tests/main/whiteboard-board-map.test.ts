import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { createWhiteboardNode, createWhiteboardSection, updateWhiteboardNode, whiteboardSnapshot } from '../../src/main/whiteboard';
import { savedWhiteboardProjectContext } from '../../src/main/whiteboard-card-context';
import { syncWhiteboardCards } from '../../src/main/whiteboard-board-map';
import { createWhiteboardFreeLine } from '../../src/main/whiteboard-lines';
import { MAX_WHITEBOARD_NODES } from '../../src/shared/whiteboard-board-map';
import { WHITEBOARD_MAX_POSITION } from '../../src/shared/whiteboard-geometry';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-map-'));
  const path = join(root, 'project');
  mkdirSync(path);
  const file = join(root, 'store.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const projectId = store.createProject({ name: 'Local board', path }).id;
  const columns = store.snapshot(projectId).columns;
  const create = (title: string, index = 0) => store.createCard({ projectId, title, columnId: columns[index]!.id });
  return {
    store, root, projectId, columns, create,
    reopen() { store.close(); store = new StudioStore(file); },
    sync: (...cardIds: string[]) => syncWhiteboardCards(store, { projectId, cardIds }),
    board: () => whiteboardSnapshot(store, projectId),
  };
}

describe('local Board to Whiteboard projection', () => {
  it('creates only missing drafts, respects Board order and leaves approvals, cards and positions intact on reopen', () => {
    const { store, create, projectId, columns, sync, board, reopen } = fixture();
    const manual = create('Review');
    const first = create('Review');
    const second = create('Second');
    const third = create('Long title '.repeat(16), 1);
    const archived = create('Archived');
    const excluded = create('Outside preview');
    store.setCardArchived({ id: archived.id, archived: true });
    store.setCardCompleted({ id: second.id, completed: true });
    const existing = createWhiteboardNode(store, { projectId, title: 'Review', x: -840, y: 170,
      reference: { kind: 'card', cardId: manual.id }, planState: 'accepted', description: 'Existing plan' });
    const before = store.snapshot(projectId);
    const context = savedWhiteboardProjectContext(store, projectId);
    const ids = [third.id, second.id, first.id, archived.id, manual.id, second.id];
    expect(sync(...ids)).toEqual({ added: 3 });
    expect(sync(...ids)).toEqual({ added: 0 });
    expect(store.snapshot(projectId)).toEqual(before);
    expect(savedWhiteboardProjectContext(store, projectId)).toEqual(context);
    const linked = (id: string) => board().nodes.find(item => item.reference?.kind === 'card' && item.reference.cardId === id);
    expect(board().nodes).toHaveLength(4);
    expect(linked(excluded.id)).toBeUndefined();
    expect(linked(archived.id)).toBeUndefined();
    expect(linked(manual.id)).toEqual(existing);
    expect(linked(first.id)).toMatchObject({ title: first.title, planState: 'draft', description: '' });
    expect(linked(second.id)!.x).toBe(linked(first.id)!.x);
    expect(linked(second.id)!.y).toBeGreaterThan(linked(first.id)!.y);
    expect(linked(third.id)!.x).toBeGreaterThan(linked(first.id)!.x);
    expect(linked(third.id)!.title).toBe(third.title);
    const moved = updateWhiteboardNode(store, { projectId, id: linked(first.id)!.id, x: -132, y: 742, description: 'My notes' });
    store.updateCard({ id: first.id, title: 'Renamed' });
    store.moveCard({ id: first.id, columnId: columns[1]!.id });
    store.setCardArchived({ id: first.id, archived: true });
    reopen();
    expect(sync(...ids, excluded.id)).toEqual({ added: 1 });
    expect(linked(first.id)).toMatchObject({ id: moved.id, title: 'Renamed', x: -132, y: 742, description: 'My notes',
      linkedTask: { archived: true, columnId: columns[1]!.id } });
    expect(board().nodes).toHaveLength(5);
  });

  it('places cards clear of existing boxes, sections and sketch lines', () => {
    const { store, create, projectId, sync, board } = fixture();
    createWhiteboardSection(store, { projectId, x: 0, y: 0, title: 'Notes', height: 300 });
    createWhiteboardNode(store, { projectId, x: 10, y: 330, width: 240, height: 200, title: 'Sketch' });
    createWhiteboardFreeLine(store, { projectId, x1: 0, y1: 570, x2: 300, y2: 575 });
    const task = create('Map');
    sync(task.id);
    expect(board().nodes.find(node => node.reference?.kind === 'card')!.y).toBeGreaterThan(575);
    expect(board().sections).toHaveLength(1);
  });

  it('rejects mixed projects, oversized requests and shared destinations before writing', () => {
    const { store, root, projectId, create, sync, board } = fixture();
    const first = create('Local');
    const path = join(root, 'other');
    mkdirSync(path);
    const other = store.createProject({ name: 'Other', path });
    const foreign = store.createCard({ projectId: other.id, columnId: store.snapshot(other.id).columns[0]!.id, title: 'Foreign' });
    expect(() => sync(first.id, foreign.id)).toThrow('Projekt');
    expect(() => sync(...Array(MAX_WHITEBOARD_NODES + 1).fill(first.id))).toThrow('Kartenauswahl');
    expect(() => sync('')).toThrow('Kartenauswahl');
    createTeamWorkspace(store.db, { workspaceName: 'Shared', ownerName: 'Owner', projectId });
    expect(() => sync(first.id)).toThrow('lokalen Projekten');
    expect(board().nodes).toEqual([]);
  });

  it('fills a single long column to the node limit and can repeat without exceeding the canvas', () => {
    const { store, create, sync, board } = fixture();
    const ids = store.db.transaction(() => Array.from({ length: MAX_WHITEBOARD_NODES },
      (_, index) => create('Review '.repeat(17) + index).id))();
    expect(sync(...ids)).toEqual({ added: MAX_WHITEBOARD_NODES });
    const nodes = board().nodes;
    expect(nodes.every(node => Math.abs(node.x) <= WHITEBOARD_MAX_POSITION && Math.abs(node.y) <= WHITEBOARD_MAX_POSITION)).toBe(true);
    expect(new Set(nodes.map(node => [node.x, node.y].join(','))).size).toBe(MAX_WHITEBOARD_NODES);
    expect(sync(...ids)).toEqual({ added: 0 });
    expect(() => sync(create('Over limit').id)).toThrow('Maximal');
    expect(board().nodes).toEqual(nodes);
  });

  it('rolls back every draft if a later insertion fails and allows a clean retry', () => {
    const { store, create, sync, board } = fixture();
    const first = create('First');
    const second = create('Second');
    store.db.exec(`CREATE TRIGGER reject_second BEFORE INSERT ON whiteboard_nodes WHEN NEW.title = 'Second'
      BEGIN SELECT RAISE(ABORT, 'Synthetic failure'); END`);
    expect(() => sync(first.id, second.id)).toThrow('Synthetic failure');
    expect(board().nodes).toEqual([]);
    store.db.exec('DROP TRIGGER reject_second');
    expect(sync(first.id, second.id)).toEqual({ added: 2 });
  });
});
