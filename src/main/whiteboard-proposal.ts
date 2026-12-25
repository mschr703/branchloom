import { randomUUID } from 'node:crypto';
import type { WhiteboardEdge, WhiteboardFreeLine, WhiteboardNode, WhiteboardNodeShape, WhiteboardSection } from '../shared/types';
import { proposedNode } from '../shared/whiteboard-card-places';
import { MAX_WHITEBOARD_CHANGES, WHITEBOARD_CHANGES_UNSUPPORTED, type WhiteboardChange } from '../shared/whiteboard-changes';
import { WHITEBOARD_COLUMN_PADDING, WHITEBOARD_MAX_POSITION, WHITEBOARD_SECTION_MAX_HEIGHT, whiteboardColumnNodeSize } from '../shared/whiteboard-geometry';
import { MAX_WHITEBOARD_DEPTH, whiteboardPath } from '../shared/whiteboard-levels';
import { BOARD_TILE, cardSpot, columnEnd, lineRect } from '../shared/whiteboard-places';
import { outerFirst } from './whiteboard-changes';

const SHAPES: readonly WhiteboardNodeShape[] = ['card', 'step', 'decision', 'terminator', 'document', 'data', 'note', 'text'];
const ACTIONS = ['move', 'edit', 'add', 'remove', 'connect', 'disconnect'] as const;
const TEXT = { type: ['string', 'null'] }, NUMBER = { type: ['number', 'null'] };
const GAP = 40;

/** Model output for edits. Structured output needs every key, so unused ones are null. */
export const proposalSchema = { type: 'array', items: { type: 'object', additionalProperties: false,
  required: ['action', 'box', 'title', 'text', 'shape', 'x', 'y', 'from', 'to', 'label'],
  properties: { action: { type: 'string', enum: ACTIONS }, box: TEXT, title: TEXT, text: TEXT,
    shape: { type: ['string', 'null'], enum: [...SHAPES, null] }, x: NUMBER, y: NUMBER, from: TEXT, to: TEXT, label: TEXT } } };

export const proposalGuide = [
  'Use `changes` only when the person asks you to change the canvas, and leave it empty for a question. It is a proposal: the person compares it on the canvas and decides. Never say that something was changed or saved.',
  'Actions: move {box, x, y}. edit {box, title or null, text or null, shape or null}, where null keeps the current value. add {box: a new ID N1, N2 and so on, title, text, shape, x, y}. remove {box}. connect {from, to, label}, which also renames an existing connection. disconnect {from, to}. Set every unused key to null.',
  'Coordinates are the top left corner in pixels, x to the right and y downwards. Each box lists its place as [x, y, width, height]. Keep boxes at least 40 pixels apart and keep the reading order of the plan.',
  'Boxes of a Kanban card can be moved and connected, but not edited or removed. A box with subBoard opens a board of its own that is not supplied here. It can be moved, renamed and connected, but not removed. Change only supplied boxes and at most 100 of them. Propose the smallest set that does what was asked.',
].join('\n');

/** The same for a whole level, where a new box can also be a whiteboard or go into one, into a column or into an area. */
export const levelProposalSchema = { type: 'array', items: { ...proposalSchema.items, required: [...proposalSchema.items.required, 'in'],
  properties: { ...proposalSchema.items.properties, in: TEXT, shape: { type: ['string', 'null'], enum: [...SHAPES, 'whiteboard', null] } } } };

/** The saved canvas a proposal was made for. Only selected boxes can be changed. */
export interface ProposalScope {
  nodes: readonly WhiteboardNode[]; edges: readonly WhiteboardEdge[]; sections: readonly WhiteboardSection[]; selected: readonly string[];
  /** The sub-board all of this lies on. New boxes join it. */
  boardId?: string | null;
  resolve(id: string): unknown; alias(id: string): string;
  /** Set where new boxes also go into columns, areas and other levels. What lies there can be connected to, but not changed. */
  inside?: { nodes: readonly WhiteboardNode[]; edges: readonly WhiteboardEdge[]; sections: readonly WhiteboardSection[]; lines?: readonly WhiteboardFreeLine[];
    /** Whether new whiteboards can be saved here. */ boards: boolean };
  /** Boxes whose text was too long to be supplied in full. It is not replaced by a shorter one. */
  cut?: ReadonlySet<string>;
  /** Approved team work can be connected to, but not changed. */
  fixed?(item: WhiteboardNode | WhiteboardEdge): boolean;
}
type Item = Record<string, unknown>;
type Update = Extract<WhiteboardChange, { kind: 'update-node' }>;
type NewBox = Extract<WhiteboardChange, { kind: 'create-node' }>;
type Rect = { x: number; y: number; width: number; height: number };

const refuse = () => new Error(WHITEBOARD_CHANGES_UNSUPPORTED);
export const whiteboardPlace = (node: Parameters<typeof whiteboardColumnNodeSize>[0] & { x: number; y: number }): Rect =>
  ({ x: Math.round(node.x), y: Math.round(node.y), ...whiteboardColumnNodeSize(node) });

function wording(value: unknown, max: number, empty = false): string {
  if (typeof value !== 'string' || value.length > max || value.includes('\0') || (!empty && !value.trim())) throw refuse();
  return value.trim();
}

function coordinate(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > WHITEBOARD_MAX_POSITION) throw refuse();
  return Math.round(value);
}

/** The first place at or below the wanted one that touches no other box. */
function freePlace(wanted: Rect, taken: readonly Rect[]): Rect {
  const hits = (place: Rect) => taken.filter(item => place.x < item.x + item.width && item.x < place.x + place.width
    && place.y < item.y + item.height && item.y < place.y + place.height);
  let place = wanted;
  for (let found = hits(place); found.length; found = hits(place))
    place = { ...place, y: Math.max(...found.map(item => item.y + item.height)) + GAP };
  return place;
}

/** Where each new box goes. One whiteboard in the other is a circle, and too many of them are a maze. */
function newPlaces(items: readonly Item[], added: ReadonlyMap<string, string>, scope: ProposalScope, inside: NonNullable<ProposalScope['inside']>) {
  const boards = new Map(items.filter(item => item.shape === 'whiteboard').map(item => [item.box as string, item]));
  if (boards.size && !inside.boards) throw refuse();
  const places = new Map<string, { boardId: string | null; sectionId?: string; board: boolean; depth: number }>();
  const place = (item: Item, around: readonly unknown[] = []): { depth: number } => {
    const id = added.get(item.box as string)!, ready = places.get(id);
    if (ready) return ready;
    if (around.includes(item.box)) throw refuse();
    const board = boards.has(item.box as string);
    const where = (): { boardId: string | null; sectionId?: string; depth: number } => {
      const level = (boardId: string | null) => ({ boardId, depth: whiteboardPath(inside.nodes, boardId).length });
      if (item.in == null) return level(scope.boardId ?? null);
      if (typeof item.in !== 'string') throw refuse();
      const outer = boards.get(item.in);
      if (outer) return { boardId: added.get(item.in)!, depth: place(outer, [...around, item.box]).depth + 1 };
      const found = scope.resolve(item.in);
      const section = inside.sections.find(entry => entry.id === found);
      if (section) return { ...level(section.boardId ?? null), sectionId: section.id };
      if (!inside.nodes.some(node => node.id === found && node.subBoard)) throw refuse();
      return level(found as string);
    };
    const found = { ...where(), board };
    if (board && found.depth >= MAX_WHITEBOARD_DEPTH) throw refuse();
    places.set(id, found);
    return found;
  };
  items.forEach(item => place(item));
  return places;
}

/** About what a box covers once its text is in it. The canvas shows three lines of a description. */
function drawnSize(node: WhiteboardNode): { width: number; height: number } {
  const { width, height } = whiteboardColumnNodeSize(node);
  if (node.subBoard) return { width: node.width ?? BOARD_TILE.width, height: node.height ?? BOARD_TILE.height };
  if (node.height || (node.contentKind ?? 'plain') !== 'plain') return { width, height };
  const letters = Math.max(12, Math.floor((width - 36) / 7.5));
  return { width, height: Math.max(height, 56 + Math.ceil(node.title.length / letters) * 22 + Math.min(3, Math.ceil(node.description.length / letters)) * 19) };
}

/** Gives every new box a free place on its own level, one after the other. */
function settle(changes: readonly WhiteboardChange[], inside: NonNullable<ProposalScope['inside']>): void {
  const board = { ...inside, nodes: [...inside.nodes], edges: [], sections: [...inside.sections] };
  for (const change of changes) if (change.kind === 'create-node') {
    const level = (item: { boardId?: string | null }) => (item.boardId ?? null) === (change.boardId ?? null);
    const section = board.sections.find(item => item.id === change.sectionId);
    const spot = section && inSection(change, section, board);
    if (spot) Object.assign(change, spot);
    else {
      delete change.sectionId;
      const rects = [...board.nodes.filter(level).map(node => ({ x: Math.round(node.x), y: Math.round(node.y), ...drawnSize(node) })), ...board.sections.filter(level), ...(inside.lines ?? []).filter(level).map(lineRect)];
      change.y = coordinate(freePlace({ x: change.x, y: change.y, ...drawnSize(proposedNode(change, '')) }, rects).y);
    }
    board.nodes.push(proposedNode(change, ''));
  }
}

/** A column puts a box below its last one, an area where it has room. Nothing when it is full. */
function inSection(change: NewBox, section: WhiteboardSection, board: Parameters<typeof cardSpot>[0]): Pick<NewBox, 'x' | 'y' | 'width'> | null {
  if (section.layout === 'column') {
    const end = columnEnd(board, section);
    return end.y + drawnSize(proposedNode(change, '')).height + WHITEBOARD_COLUMN_PADDING - section.y > WHITEBOARD_SECTION_MAX_HEIGHT ? null
      : { ...end, width: section.width - 2 * WHITEBOARD_COLUMN_PADDING };
  }
  const { x, y, width, sectionId } = cardSpot(board, change, { boardId: section.boardId ?? null, sectionId: section.id });
  return sectionId ? { x, y, width } : null;
}

/** Checks model output against the saved canvas. One impossible edit refuses the whole proposal. */
export function readProposal(value: unknown, scope: ProposalScope, previous: readonly WhiteboardChange[] = []): WhiteboardChange[] {
  if (!Array.isArray(value) || value.length > MAX_WHITEBOARD_CHANGES) throw refuse();
  const nodes = new Map(scope.nodes.map(node => [node.id, node]));
  const selected = new Set(scope.selected);
  const columns = new Set(scope.sections.filter(section => section.layout === 'column').map(section => section.id));
  // New boxes keep their identity while the person refines the same proposal.
  const known = new Map(previous.filter(change => change.kind === 'create-node').map((change, i) => ['N' + (i + 1), change.id]));
  const added = new Map<string, string>();
  const updates = new Map<string, Update>();
  const removed = new Set<string>(), moved = new Set<string>(), edited = new Set<string>(), joined = new Set<string>();
  const changes: WhiteboardChange[] = [];
  const once = (seen: Set<string>, id: string) => { if (seen.has(id)) throw refuse(); seen.add(id); };
  const box = (id: unknown): WhiteboardNode => {
    const found = typeof id === 'string' ? scope.resolve(id) : undefined;
    const node = typeof found === 'string' && selected.has(found) ? nodes.get(found) : undefined;
    if (!node) throw refuse();
    return node;
  };
  const open = <T extends WhiteboardNode | WhiteboardEdge>(item: T): T => { if (scope.fixed?.(item)) throw refuse(); return item; };
  const update = (node: WhiteboardNode, values: Partial<WhiteboardNode>) => {
    const changed = Object.entries(values).filter(([key, next]) => !Object.is(node[key as keyof WhiteboardNode], next));
    if (!changed.length) return;
    let change = updates.get(node.id);
    if (!change) { change = { kind: 'update-node', id: node.id, base: {} }; updates.set(node.id, change); changes.push(change); }
    Object.assign(change, Object.fromEntries(changed));
    Object.assign(change.base, Object.fromEntries(changed.map(([key]) => [key, node[key as keyof WhiteboardNode]])));
  };
  const items = value.map((item: unknown): Item => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !ACTIONS.some(action => action === (item as Item).action)) throw refuse();
    return item as Item;
  });
  for (const item of items.filter(entry => entry.action === 'add')) {
    if (typeof item.box !== 'string' || !/^N[1-9]\d{0,2}$/.test(item.box) || added.has(item.box)) throw refuse();
    added.set(item.box, known.get(item.box) ?? randomUUID());
  }
  const { inside } = scope;
  const places = inside && newPlaces(items.filter(entry => entry.action === 'add'), added, scope, inside);
  const savedEdges = inside?.edges ?? scope.edges;
  const everywhere = inside && new Map(inside.nodes.map(node => [node.id, node.boardId ?? null]));
  const levelOf = (id: string) => places?.get(id)?.boardId ?? everywhere?.get(id) ?? null;
  const end = (id: unknown): string => {
    if (typeof id === 'string' && added.has(id)) return added.get(id)!;
    const found = typeof id === 'string' && everywhere ? scope.resolve(id) : undefined;
    return typeof found === 'string' && everywhere!.has(found) ? found : box(id).id;
  };
  const disconnect = (edge: WhiteboardEdge | undefined) => {
    if (!edge || edge.runDependency || edge.cardId) throw refuse();
    open(edge);
    if (!changes.some(change => change.id === edge.id)) changes.push({ kind: 'delete-edge', id: edge.id, expectedUpdatedAt: edge.updatedAt });
  };
  for (const item of items) {
    if (item.action === 'move') {
      const node = open(box(item.box));
      once(moved, node.id);
      if (node.sectionId && columns.has(node.sectionId)) { if (inside) continue; throw refuse(); }
      update(node, { x: coordinate(item.x), y: coordinate(item.y) });
    } else if (item.action === 'edit') {
      const node = open(box(item.box));
      once(edited, node.id);
      // Pictures, task lists and sub-boards have their own fixed form.
      const fixed = node.subBoard || (node.contentKind !== undefined && node.contentKind !== 'plain');
      if (node.reference?.kind === 'card' || (item.shape != null && (fixed ? item.shape !== node.shape : !SHAPES.some(shape => shape === item.shape)))) throw refuse();
      update(node, { ...(item.title != null && { title: wording(item.title, 120) }),
        ...(item.text != null && !scope.cut?.has(node.id) && { description: wording(item.text, 2_000, true) }),
        ...(item.shape != null && { shape: item.shape as WhiteboardNodeShape }) });
    } else if (item.action === 'add') {
      const id = added.get(item.box as string)!, place = places?.get(id), board = place?.board;
      if (!board && item.shape != null && !SHAPES.some(shape => shape === item.shape)) throw refuse();
      const boardId = place ? place.boardId : scope.boardId;
      // Away from the open level a place is only a wish.
      const at = (wanted: unknown) => coordinate(place && typeof wanted !== 'number' ? 40 : wanted);
      changes.push({ kind: 'create-node', id, title: wording(item.title, 120),
        description: wording(item.text ?? '', 2_000, true), x: at(item.x), y: at(item.y), shape: board ? 'card' : (item.shape ?? 'card') as WhiteboardNodeShape,
        ...(board && { subBoard: true as const }), ...(place?.sectionId && { sectionId: place.sectionId }), ...(boardId && { boardId }) });
    } else if (item.action === 'remove') {
      const node = open(box(item.box));
      once(removed, node.id);
      if (node.reference?.kind === 'card' || node.subBoard) throw refuse();
      for (const edge of scope.edges) if (edge.sourceId === node.id || edge.targetId === node.id) disconnect(edge);
      changes.push({ kind: 'delete-node', id: node.id, expectedUpdatedAt: node.updatedAt });
    } else if (item.action === 'disconnect') {
      const [sourceId, targetId] = [box(item.from).id, box(item.to).id];
      disconnect(scope.edges.find(edge => edge.sourceId === sourceId && edge.targetId === targetId));
    }
  }
  for (const item of items.filter(entry => entry.action === 'connect')) {
    const [sourceId, targetId] = [end(item.from), end(item.to)];
    const label = wording(item.label ?? '', 120, true);
    const saved = savedEdges.find(edge => edge.sourceId === sourceId && edge.targetId === targetId);
    if (inside && levelOf(sourceId) !== levelOf(targetId)) continue;
    if (sourceId === targetId || removed.has(sourceId) || removed.has(targetId) || saved?.runDependency || saved?.cardId || joined.has(sourceId + targetId)) throw refuse();
    joined.add(sourceId + targetId);
    // Taking a connection away and drawing it again only renames it.
    const again = changes.findIndex(change => change.id === saved?.id);
    if (again >= 0) changes.splice(again, 1);
    if (!saved) changes.push({ kind: 'create-edge', id: randomUUID(), sourceId, targetId, label, endMarker: 'arrow' });
    else if (saved.label !== label) changes.push({ kind: 'update-edge', id: open(saved).id, base: { label: saved.label }, label });
  }
  if (changes.length > MAX_WHITEBOARD_CHANGES || [...updates.keys()].some(id => removed.has(id))) throw refuse();
  if (inside) {
    settle(changes, { ...inside, nodes: inside.nodes.filter(node => !removed.has(node.id)).map(node => ({ ...node, ...updates.get(node.id) as Partial<WhiteboardNode> })) });
    return outerFirst(changes);
  }
  const taken = scope.nodes.filter(node => !removed.has(node.id)).map(node => whiteboardPlace({ ...node, ...updates.get(node.id) }));
  for (const change of changes) if (change.kind === 'create-node') {
    const place = freePlace(whiteboardPlace(change), taken);
    change.y = coordinate(place.y);
    taken.push(place);
  }
  return changes;
}

/** The current proposal in the model's own terms, so a follow-up can correct it. */
export function describeProposal(changes: readonly WhiteboardChange[], scope: ProposalScope): Array<Record<string, unknown>> {
  const added = changes.filter(change => change.kind === 'create-node');
  const name = (id: string) => { const i = added.findIndex(change => change.id === id); return i < 0 ? scope.alias(id) : 'N' + (i + 1); };
  const removed = new Set(changes.filter(change => change.kind === 'delete-node').map(change => change.id));
  return changes.flatMap((change): Array<Record<string, unknown>> => {
    if (change.kind === 'create-node') return [{ action: 'add', box: name(change.id), title: change.title, text: change.description ?? '',
      shape: change.subBoard ? 'whiteboard' : change.shape ?? 'card', x: change.x, y: change.y,
      ...(scope.inside && { in: change.sectionId ? scope.alias(change.sectionId) : (change.boardId ?? null) === (scope.boardId ?? null) ? null : name(change.boardId!) }) }];
    if (change.kind === 'create-section') return [];
    if (change.kind === 'delete-node') return [{ action: 'remove', box: name(change.id) }];
    if (change.kind === 'create-edge') return [{ action: 'connect', from: name(change.sourceId), to: name(change.targetId), label: change.label ?? '' }];
    if (change.kind === 'update-node') {
      const node = scope.nodes.find(item => item.id === change.id);
      const { title, description, shape } = change;
      return [...('x' in change || 'y' in change ? [{ action: 'move', box: name(change.id), x: change.x ?? node?.x, y: change.y ?? node?.y }] : []),
        ...([title, description, shape].some(entry => entry !== undefined) ? [{ action: 'edit', box: name(change.id),
          title: title ?? null, text: description ?? null, shape: shape ?? null }] : [])];
    }
    const edge = scope.edges.find(item => item.id === change.id);
    // Connections that leave with their box follow from the removal.
    if (!edge || removed.has(edge.sourceId) || removed.has(edge.targetId)) return [];
    const ends = { from: name(edge.sourceId), to: name(edge.targetId) };
    return [change.kind === 'delete-edge' ? { action: 'disconnect', ...ends } : { action: 'connect', ...ends, label: change.label ?? edge.label }];
  });
}
