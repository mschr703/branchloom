import type { TeamWhiteboardMutationResult, TeamWhiteboardNode, TeamWhiteboardOperation, TeamWhiteboardSnapshot } from './team-whiteboard';
import { MAX_WHITEBOARD_CHANGES, MAX_WHITEBOARD_CHANGES_BYTES, type WhiteboardChange, type WhiteboardEdgeValues,
  type WhiteboardNodeValues } from './whiteboard-changes';
import { whiteboardInside } from './whiteboard-levels';

/** The place in a column is remembered as the box above, because the host sets the coordinates there. */
type NodeState = Partial<WhiteboardNodeValues> & { sectionId?: string | null; above?: string | null; boardId?: string | null; subBoard?: boolean;
  /** A box that shows a card. Its words belong to the card and can change at any time. */ cardId?: string };
type EdgeState = Partial<WhiteboardEdgeValues> & { sourceId?: string; targetId?: string };
type ColumnState = { title?: string; x?: number; y?: number };
type Part<T> = { id: string; before: T | null; after: T | null };

/** One own edit of a shared Whiteboard with the values on both sides of it. */
export interface TeamWhiteboardStep {
  nodes: Part<NodeState>[]; edges: Part<EdgeState>[]; column?: Part<ColumnState>; typed?: string;
  /** A move between levels, a removed sub-board or a set with new columns. Only the host can restore it, by the mutation ID. `items` are what it was about. */
  command?: { id: string; items: string[] };
}
export type TeamStepDirection = 'undo' | 'redo';
/** Lives in the open window only. The host knows nothing about it and checks every step like any other edit. */
export interface TeamSteps { undo: readonly (TeamWhiteboardStep & { at: number })[]; redo: readonly (TeamWhiteboardStep & { at: number })[] }

export const NO_TEAM_STEPS: TeamSteps = { undo: [], redo: [] };
const MAX_STEPS = 50;
const TYPING_PAUSE_MS = 2_000;
const NODE = ['title', 'description', 'x', 'y', 'width', 'height', 'shape'] as const;
const EDGE = ['label', 'lineStyle', 'endMarker'] as const;

const pick = <T extends object, K extends keyof T>(value: T, keys: readonly K[]) =>
  Object.fromEntries(keys.filter(key => value[key] !== undefined).map(key => [key, value[key]])) as Partial<Pick<T, K>>;
const members = (board: TeamWhiteboardSnapshot, sectionId: string, except: string) => board.nodes
  .filter(node => node.sectionId === sectionId && node.id !== except)
  .sort((a, b) => a.y - b.y || (a.id < b.id ? -1 : 1));
const above = (board: TeamWhiteboardSnapshot, node: Pick<TeamWhiteboardNode, 'id' | 'sectionId' | 'y'>) =>
  node.sectionId ? members(board, node.sectionId, node.id).filter(item => item.y < node.y).at(-1)?.id ?? null : null;
const cardOf = ({ reference }: TeamWhiteboardNode) => reference?.kind === 'card' ? reference.cardId : undefined;
const isColumn = (board: TeamWhiteboardSnapshot, id: string) => board.sections?.some(item => item.id === id && item.layout === 'column');

function nodeState(board: TeamWhiteboardSnapshot, node: TeamWhiteboardNode): NodeState {
  return { ...pick(node, NODE), sectionId: node.sectionId ?? null, above: above(board, node), boardId: node.boardId ?? null,
    ...(node.subBoard && { subBoard: true }) };
}

/** Lists, pictures and links hold more than an edit on the shared Whiteboard can bring back. */
function restorable(board: TeamWhiteboardSnapshot, node: TeamWhiteboardNode): boolean {
  return (node.contentKind ?? 'plain') === 'plain' && !node.checklistItems?.length && !node.materialUrl && !node.reference
    && !node.sourceIdeaId && !node.localAttachment && (!node.sectionId || !!isColumn(board, node.sectionId));
}

function edited<T extends object>(id: string, before: T, after: T): Part<T>[] {
  const keys = (Object.keys(after) as Array<keyof T>).filter(key => !Object.is(before[key] ?? null, after[key] ?? null));
  return keys.length ? [{ id, before: pick(before, keys) as T, after: pick(after, keys) as T }] : [];
}

/** Null when the edit cannot be taken back. Earlier steps must not skip past it. */
export function teamWhiteboardStep(operation: TeamWhiteboardOperation, board: TeamWhiteboardSnapshot,
  result: TeamWhiteboardMutationResult, mutationId: string): TeamWhiteboardStep | null {
  const step: TeamWhiteboardStep = { nodes: [], edges: [] };
  const node = (id: string) => board.nodes.find(item => item.id === id);
  const edge = (id: string) => board.edges.find(item => item.id === id);
  const removeNode = (id: string): boolean => {
    const box = node(id);
    if (!box || !restorable(board, box)) return false;
    step.nodes.push({ id, before: nodeState(board, box), after: null });
    return true;
  };
  const removeEdge = (id: string): boolean => {
    const line = edge(id);
    if (!line || line.cardId || line.runDependency) return false;
    step.edges.push({ id, before: pick(line, [...EDGE, 'sourceId', 'targetId']), after: null });
    return true;
  };
  switch (operation.kind) {
    case 'create-node': {
      if (!result.node) return null;
      const place = operation.sectionId ? { above: members(board, operation.sectionId, result.node.id).at(-1)?.id ?? null } : { above: null };
      step.nodes.push({ id: result.node.id, before: null, after: { ...nodeState(board, result.node), ...place } });
      break;
    }
    case 'update-node': {
      const old = node(operation.id);
      if (!old || !result.node) return null;
      const keys = NODE.filter(key => operation[key] !== undefined);
      step.nodes = edited<NodeState>(operation.id, { ...pick(old, keys), ...operation.base }, pick(result.node, keys));
      if (keys.every(key => key === 'title' || key === 'description')) step.typed = operation.id;
      break;
    }
    case 'delete-node':
      if (!removeNode(operation.id) || board.edges.some(line =>
        (line.sourceId === operation.id || line.targetId === operation.id) && !removeEdge(line.id))) return null;
      break;
    case 'place-node': {
      const old = node(operation.id);
      if (!old || !result.node || (old.sectionId && !isColumn(board, old.sectionId))) return null;
      const place = (state: NodeState) => pick(state, ['sectionId', 'above', 'x', 'y']);
      // The host inserts before the first box at or below this height.
      step.nodes.push({ id: operation.id, before: place(nodeState(board, old)),
        after: { ...place(nodeState(board, result.node)), above: above(board, { ...operation, id: operation.id }) } });
      break;
    }
    case 'create-edge':
      if (!result.edge) return null;
      step.edges.push({ id: result.edge.id, before: null, after: pick(result.edge, [...EDGE, 'sourceId', 'targetId']) });
      break;
    case 'update-edge': {
      const old = edge(operation.id);
      if (!old || !result.edge) return null;
      const keys = EDGE.filter(key => operation[key] !== undefined);
      step.edges = edited<EdgeState>(operation.id, pick(old, keys), pick(result.edge, keys));
      break;
    }
    case 'delete-edge':
      if (!removeEdge(operation.id)) return null;
      break;
    case 'change-set':
      if (operation.changes.some(change => change.kind === 'create-section')) {
        step.command = { id: mutationId, items: operation.changes.map(change => change.id) };
        break;
      }
      for (const change of operation.changes) {
        if (change.kind === 'delete-node' ? !removeNode(change.id) : change.kind === 'delete-edge' && !removeEdge(change.id)) return null;
        if (change.kind === 'create-node') step.nodes.push({ id: change.id, before: null,
          after: { ...pick(change, NODE), title: change.title.trim(), description: change.description?.trim() ?? '',
            sectionId: change.sectionId ?? null, boardId: change.boardId ?? null, ...(change.cardId && { cardId: change.cardId }) } });
        else if (change.kind === 'create-edge') step.edges.push({ id: change.id, before: null, after: pick(change, [...EDGE, 'sourceId', 'targetId']) });
        else if (change.kind === 'update-node') step.nodes.push(...edited<NodeState>(change.id, change.base, { ...pick(change, NODE),
          ...(change.title !== undefined && { title: change.title.trim() }), ...(change.description !== undefined && { description: change.description.trim() }) }));
        else if (change.kind === 'update-edge') step.edges.push(...edited<EdgeState>(change.id, change.base, pick(change, EDGE)));
      }
      break;
    case 'create-column':
      if (!result.section) return null;
      step.column = { id: result.section.id, before: null, after: pick(result.section, ['title', 'x', 'y']) };
      break;
    case 'update-column': {
      const old = board.sections?.find(item => item.id === operation.id);
      if (!old || !result.section) return null;
      [step.column] = edited<ColumnState>(operation.id, pick(old, ['title', 'x', 'y']), pick(result.section, ['title', 'x', 'y']));
      break;
    }
    case 'hide-cards': break;
    case 'delete-board':
      step.command = { id: mutationId, items: [operation.id] };
      break;
    case 'move-items':
      step.command = { id: mutationId, items: [...operation.nodeIds, ...operation.sectionIds ?? [], ...operation.lineIds ?? []] };
      break;
    default: return null;
  }
  const parts = step.nodes.length + step.edges.length;
  // Both directions name each value once or twice, and each part a little more than it does here.
  return parts > MAX_WHITEBOARD_CHANGES || new TextEncoder().encode(JSON.stringify(step)).length + 100 * parts > MAX_WHITEBOARD_CHANGES_BYTES
    ? null : step;
}

/** The edit that leads to the other side of a step, or null when that part of the Whiteboard has changed since. */
export function teamStepOperation(step: TeamWhiteboardStep, direction: TeamStepDirection, board: TeamWhiteboardSnapshot): TeamWhiteboardOperation | null {
  const sides = <T>(part: Part<T>) => direction === 'undo' ? [part.after, part.before] as const : [part.before, part.after] as const;
  const fits = <T extends object>(current: T, expected: object) =>
    Object.entries(expected).every(([key, value]) => Object.is(current[key as keyof T] ?? null, value ?? null));
  const height = (state: NodeState, id: string): number => {
    if (!state.sectionId || state.above === undefined) return state.y ?? 0;
    const stack = members(board, state.sectionId, id);
    const upper = state.above === null ? null : stack.find(item => item.id === state.above);
    return upper ? upper.y + 1 : upper === null && stack[0] ? stack[0].y : state.y ?? 0;
  };
  if (step.command) return { kind: 'take-back', id: step.command.id };
  if (step.column) {
    const { id } = step.column, [from, to] = sides(step.column);
    const current = board.sections?.find(item => item.id === id && item.layout === 'column');
    if (!from || !current || !fits(current, from)) return null;
    if (to) return { kind: 'update-column', id, expectedUpdatedAt: current.updatedAt, ...to };
    return board.nodes.some(node => node.sectionId === id) ? null : { kind: 'delete-column', id, expectedUpdatedAt: current.updatedAt };
  }
  const changes: WhiteboardChange[] = [];
  for (const part of step.nodes) {
    const { id } = part, [from, to] = sides(part);
    const current = board.nodes.find(node => node.id === id);
    if (!from) {
      if (current || !to || to.subBoard || (to.sectionId && !isColumn(board, to.sectionId))
        || (to.boardId && !board.nodes.some(node => node.id === to.boardId && node.subBoard))
        || (to.cardId && board.nodes.some(node => cardOf(node) === to.cardId && (node.boardId ?? null) === (to.boardId ?? null)))) return null;
      const { sectionId, boardId, above: _, subBoard: __, ...values } = to;
      changes.push({ kind: 'create-node', id, title: '', x: 0, ...values, y: height(to, id), ...(sectionId && { sectionId }), ...(boardId && { boardId }) });
      continue;
    }
    if (!current || (current.planState !== 'draft' && !current.subBoard) || current.localAttachment) return null;
    // Inside a column only the order is a person's choice.
    const { x, y, above: upper, cardId, ...own } = from;
    if (cardId && cardOf(current) !== cardId) return null;
    const { title: _, description: __, ...rest } = own, state = cardId ? rest : own;
    const expected = !from.sectionId ? { ...state, x, y } : state;
    if (!fits(current, Object.fromEntries(Object.entries(expected).filter(([, value]) => value !== undefined)))
      || (from.sectionId && upper !== undefined && above(board, current) !== upper)) return null;
    if (!to && current.subBoard) {
      // By now it may hold the work of others or be part of it.
      const used = whiteboardInside(board, id).total > 0 || board.edges.some(edge => edge.sourceId === id || edge.targetId === id);
      return used ? null : { kind: 'delete-board', id, expectedRevision: current.revision, contents: 0 };
    }
    if (!to) changes.push({ kind: 'delete-node', id, expectedUpdatedAt: current.updatedAt, ...(cardId && { cardId }) });
    else if (to.sectionId !== undefined) {
      if (to.sectionId && !isColumn(board, to.sectionId)) return null;
      return { kind: 'place-node', id, expectedRevision: current.revision, expectedBoardRevision: board.revision,
        sectionId: to.sectionId, x: to.x ?? current.x, y: height(to, id) };
    } else changes.push({ kind: 'update-node', id, base: from as Partial<WhiteboardNodeValues>, ...to as Partial<WhiteboardNodeValues> });
  }
  const gone = new Set(changes.filter(change => change.kind === 'delete-node').map(change => change.id));
  for (const part of step.edges) {
    const { id } = part, [from, to] = sides(part);
    const current = board.edges.find(edge => edge.id === id);
    if (!from) {
      if (current || !to?.sourceId || !to.targetId || [to.sourceId, to.targetId].some(end => gone.has(end) ||
        !board.nodes.some(node => node.id === end) && !changes.some(change => change.kind === 'create-node' && change.id === end))) return null;
      changes.push({ kind: 'create-edge', id, ...to, sourceId: to.sourceId, targetId: to.targetId });
      continue;
    }
    if (!current || current.planState !== 'draft' || current.cardId || current.runDependency || !fits(current, from)) return null;
    changes.push(to ? { kind: 'update-edge', id, base: from as Partial<WhiteboardEdgeValues>, ...to as Partial<WhiteboardEdgeValues> }
      : { kind: 'delete-edge', id, expectedUpdatedAt: current.updatedAt });
  }
  // A connection that somebody drew since belongs to them and keeps its box.
  if (board.edges.some(edge => (gone.has(edge.sourceId) || gone.has(edge.targetId)) && !step.edges.some(part => part.id === edge.id))) return null;
  return changes.length ? { kind: 'change-set', changes } : null;
}

export function rememberTeamStep(steps: TeamSteps, step: TeamWhiteboardStep | null, at: number): TeamSteps {
  if (!step) return NO_TEAM_STEPS;
  if (!step.nodes.length && !step.edges.length && !step.column && !step.command) return steps;
  const last = steps.undo.at(-1), typed = step.nodes[0];
  if (step.typed && typed && last?.nodes.length === 1 && !last.edges.length && at - last.at < TYPING_PAUSE_MS
    && last.nodes[0]!.id === step.typed && (last.typed || !last.nodes[0]!.before)) {
    const [box] = last.nodes as [Part<NodeState>];
    const joined = { ...last, at, nodes: [{ id: box.id, before: box.before && { ...typed.before, ...box.before }, after: { ...box.after, ...typed.after } }] };
    return { undo: [...steps.undo.slice(0, -1), joined], redo: [] };
  }
  return { undo: [...steps.undo, { ...step, at }].slice(-MAX_STEPS), redo: [] };
}

/** `operation` is what the step was taken with, under this mutation ID. */
export function tookTeamStep(steps: TeamSteps, direction: TeamStepDirection, operation: TeamWhiteboardOperation, mutationId: string): TeamSteps {
  const step = steps[direction].at(-1);
  if (!step) return steps;
  const rest = steps[direction].slice(0, -1);
  // What the host restores as a whole, it also takes away again as a whole.
  const next = operation.kind === 'take-back' || operation.kind === 'delete-board'
    ? { at: step.at, nodes: [], edges: [], command: { id: mutationId, items: step.command?.items ?? step.nodes.map(part => part.id) } } : step;
  // The host gives a new column a new identity, so an undone one cannot return for the steps after it.
  if (direction === 'undo') return { undo: rest, redo: step.column && !step.column.before ? [] : [...steps.redo, next] };
  return { undo: [...steps.undo, next], redo: rest };
}
