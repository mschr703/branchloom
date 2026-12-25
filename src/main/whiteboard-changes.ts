import { MAX_WHITEBOARD_CHANGES, WHITEBOARD_CHANGES_CONFLICT, WHITEBOARD_CHANGES_UNSUPPORTED, type WhiteboardChange } from '../shared/whiteboard-changes';
import type { WhiteboardNode } from '../shared/types';
import type { StudioStore } from './store';
import { createWhiteboardEdge, createWhiteboardNode, createWhiteboardSection, deleteWhiteboardEdge, deleteWhiteboardNode, updateWhiteboardEdge,
  updateWhiteboardNode, whiteboardSnapshot, type ColumnWrite } from './whiteboard';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NODE = ['title', 'description', 'x', 'y', 'width', 'height', 'shape'] as const;
const EDGE = ['label', 'lineStyle', 'endMarker'] as const;
const FIELDS: Record<WhiteboardChange['kind'], { required: readonly string[]; optional?: readonly string[]; edits?: readonly string[] }> = {
  // Connections go first, so a pair can be joined again and a box can leave within the same set.
  'delete-edge': { required: ['expectedUpdatedAt'] },
  'delete-node': { required: ['expectedUpdatedAt'], optional: ['cardId'] },
  'update-node': { required: ['base'], edits: NODE },
  'create-section': { required: ['title', 'x', 'y', 'layout'], optional: ['boardId'] },
  'create-node': { required: ['title', 'x', 'y'], optional: [...NODE, 'sectionId', 'boardId', 'cardId', 'subBoard'] },
  'update-edge': { required: ['base'], edits: EDGE },
  'create-edge': { required: ['sourceId', 'targetId'], optional: EDGE },
};
const ORDER = Object.keys(FIELDS);

/** Extra limits of the place that saves the set, checked before an existing object is touched. */
export interface WhiteboardChangeRules { node?(id: string): void; edge?(id: string): void; section?(id: string): void; write?: ColumnWrite }

const unsupported = () => new Error(WHITEBOARD_CHANGES_UNSUPPORTED);
const conflict = () => new Error(WHITEBOARD_CHANGES_CONFLICT);
const cardOf = ({ reference }: WhiteboardNode) => reference?.kind === 'card' ? reference.cardId : undefined;
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export function checkedWhiteboardChanges(value: unknown): WhiteboardChange[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_WHITEBOARD_CHANGES) throw unsupported();
  const seen = new Set<string>();
  for (const change of value as unknown[]) {
    if (!isRecord(change) || typeof change.kind !== 'string' || !Object.hasOwn(FIELDS, change.kind)) throw unsupported();
    const { required, optional = [], edits = [] } = FIELDS[change.kind as WhiteboardChange['kind']];
    if (typeof change.id !== 'string' || !UUID.test(change.id) || seen.has(change.id)
      || required.some(key => change[key] === undefined)
      || Object.keys(change).some(key => !['kind', 'id', ...required, ...optional, ...edits].includes(key))
      // A card brings its own text, and nobody could change another one there.
      || (change.kind === 'create-section' && change.layout !== 'column')
      || (change.cardId !== undefined && (typeof change.cardId !== 'string' || !change.cardId || !!change.description))
      || (change.subBoard !== undefined && (change.subBoard !== true || change.cardId !== undefined || (change.shape ?? 'card') !== 'card'))) throw unsupported();
    seen.add(change.id);
    if (!edits.length) continue;
    const changed = edits.filter(key => Object.hasOwn(change, key));
    if (!isRecord(change.base) || !changed.length || Object.keys(change.base).length !== changed.length
      || changed.some(key => !Object.hasOwn(change.base as object, key))) throw unsupported();
  }
  return outerFirst([...value as WhiteboardChange[]].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)));
}

/** A new whiteboard goes before everything that lies in it. Apart from that the order stays. */
export function outerFirst(steps: WhiteboardChange[]): WhiteboardChange[] {
  const boards = new Map(steps.flatMap(step => step.kind === 'create-node' && step.subBoard ? [[step.id, step] as const] : []));
  if (!boards.size) return steps;
  const seen = new Set<WhiteboardChange>(), ordered: WhiteboardChange[] = [];
  const add = (step: WhiteboardChange) => {
    // Boards that lie in each other end here and are refused when they are saved.
    if (seen.has(step)) return;
    seen.add(step);
    const outer = 'boardId' in step && step.boardId ? boards.get(step.boardId) : undefined;
    if (outer) add(outer);
    ordered.push(step);
  };
  steps.forEach(add);
  return ordered;
}

/** Saves a set of edits as a whole. If one of them no longer fits, none is saved. */
export function applyWhiteboardChanges(store: StudioStore, input: { projectId: string; changes: unknown }, rules: WhiteboardChangeRules = {}): void {
  const { projectId } = input;
  const changes = checkedWhiteboardChanges(input.changes);
  store.db.transaction(() => {
    const board = whiteboardSnapshot(store, projectId);
    const nodes = new Map(board.nodes.map(node => [node.id, node]));
    const edges = new Map(board.edges.map(edge => [edge.id, edge]));
    const sections = new Set(board.sections?.map(section => section.id));
    const columns = new Set(board.sections?.filter(section => section.layout === 'column').map(section => section.id));
    const existing = <T extends { updatedAt: string }>(items: Map<string, T>, change: WhiteboardChange): T => {
      const item = items.get(change.id);
      if (!item || ('expectedUpdatedAt' in change && item.updatedAt !== change.expectedUpdatedAt)
        || ('base' in change && Object.entries(change.base).some(([key, value]) => !Object.is(item[key as keyof T] ?? null, value)))) throw conflict();
      return item;
    };
    for (const change of changes) {
      if (change.kind === 'create-section') {
        if (store.db.prepare('SELECT 1 FROM whiteboard_sections WHERE id = ?').get(change.id) || (change.boardId && !nodes.get(change.boardId)?.subBoard)) throw conflict();
        const { kind: _, id, ...values } = change;
        sections.add(createWhiteboardSection(store, { projectId, ...values }, rules.write ? 'team' : 'local', id).id);
      } else if (change.kind === 'create-node') {
        if (store.db.prepare('SELECT 1 FROM whiteboard_nodes WHERE id = ?').get(change.id)) throw conflict();
        // The sub-board the box was meant for is gone.
        if (change.boardId && !nodes.get(change.boardId)?.subBoard) throw conflict();
        if (change.sectionId) {
          rules.section?.(change.sectionId);
          if (!sections.has(change.sectionId)) throw conflict();
        }
        const { kind: _, id, cardId, ...values } = change;
        // By now it may be archived, or someone has placed it on this level.
        if (cardId !== undefined && (!store.db.prepare('SELECT 1 FROM cards WHERE id = ? AND project_id = ? AND archived_at IS NULL').get(cardId, projectId)
          || [...nodes.values()].some(node => cardOf(node) === cardId && (node.boardId ?? null) === (change.boardId ?? null)))) throw conflict();
        nodes.set(id, createWhiteboardNode(store, { projectId, ...values, ...(cardId !== undefined && { reference: { kind: 'card', cardId } }), planState: 'draft' }, rules.write, id));
      } else if (change.kind === 'create-edge') {
        const pair = [change.sourceId, change.targetId];
        if (pair[0] === pair[1]) throw unsupported();
        if (pair.some(id => !nodes.has(id)) || store.db.prepare('SELECT 1 FROM whiteboard_edges WHERE id = ? OR (project_id = ? AND source_id = ? AND target_id = ?)')
          .get(change.id, projectId, ...pair)) throw conflict();
        const { kind: _, id, ...values } = change;
        createWhiteboardEdge(store, { projectId, ...values, planState: 'draft' }, id);
      } else if (change.kind === 'update-node' || change.kind === 'delete-node') {
        const node = existing(nodes, change);
        rules.node?.(change.id);
        const linked = cardOf(node) !== undefined;
        if (change.kind === 'delete-node') {
          if (change.cardId !== undefined && change.cardId !== cardOf(node)) throw conflict();
          // A card keeps its box until a person takes it off the canvas, so the set has to name it. A sub-board stays with everything in it.
          if ((linked && change.cardId === undefined) || node.subBoard) throw unsupported();
          if ([...edges.values()].some(edge => edge.sourceId === change.id || edge.targetId === change.id)) throw conflict();
          deleteWhiteboardNode(store, { projectId, id: change.id }, rules.write);
          nodes.delete(change.id);
        } else {
          if (linked && ['title', 'description', 'shape'].some(key => Object.hasOwn(change, key))) throw unsupported();
          if (node.sectionId && columns.has(node.sectionId) && ('x' in change || 'y' in change)) throw unsupported();
          const { kind: _, base: __, ...values } = change;
          updateWhiteboardNode(store, { projectId, ...values }, rules.write);
        }
      } else {
        const edge = existing(edges, change);
        rules.edge?.(change.id);
        // A confirmed start order and a card made from a connection need their own look.
        if (edge.runDependency || edge.cardId) throw unsupported();
        if (change.kind === 'delete-edge') {
          deleteWhiteboardEdge(store, { projectId, id: change.id });
          edges.delete(change.id);
        } else {
          const { kind: _, base: __, ...values } = change;
          updateWhiteboardEdge(store, { projectId, ...values });
        }
      }
    }
  }).immediate();
}
