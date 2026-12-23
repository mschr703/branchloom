import { MarkerType, type Edge, type Node } from '@xyflow/react';
import type { WhiteboardEdge, WhiteboardNode, WhiteboardSection } from '../shared/types';
import { columnHeight, proposedNode, proposedSection } from '../shared/whiteboard-card-places';
import { whiteboardPath } from '../shared/whiteboard-levels';
import { columnEnd } from '../shared/whiteboard-places';
import type { WhiteboardChange, WhiteboardEdgeValues, WhiteboardNodeValues } from '../shared/whiteboard-changes';
import { whiteboardColumnNodeSize } from '../shared/whiteboard-geometry';
import { whiteboardPorts } from './components/WhiteboardConnector';

export type ProposalBoard = { nodes: readonly WhiteboardNode[]; edges: readonly WhiteboardEdge[]; /** The open cards, where a new box can show one. */ cards?: { has(id: string): boolean };
  /** Set where new boxes also go into areas, columns and other levels. The nodes above are then those of the open level. */
  whole?: { nodes: readonly WhiteboardNode[]; sections?: readonly WhiteboardSection[] }; boardId?: string | null };
type Shown = Partial<WhiteboardNodeValues & WhiteboardEdgeValues>;
export type ProposalMark = 'move' | 'edit' | 'add' | 'remove';
export interface ProposalPart {
  key: string; group: ProposalMark | 'line'; title: string;
  boxes: string[];
  /** Parts this one cannot do without. */
  needs: string[];
  before?: Shown; after?: Shown;
  /** Connections that leave together with a box. */
  lines?: number;
  /** The new box shows a card that exists. */
  card?: true;
  /** Where the card goes. The empty title is the open canvas, and a place that is gone has none. */
  into?: { id: string; title: string | null; fresh?: true };
}

const GROUPS = ['move', 'edit', 'add', 'remove', 'line'];
const POSITION = ['x', 'y', 'width', 'height'];
const isPlace = (key: string) => POSITION.includes(key);
const only = (values: object, place: boolean): Shown => Object.fromEntries(Object.entries(values)
  .filter(([key]) => key !== 'kind' && key !== 'id' && key !== 'base' && isPlace(key) === place));
/** Whether it lies on the level the person sees. */
const visible = (change: { boardId?: string | null }, board: ProposalBoard) => !board.whole || (change.boardId ?? null) === (board.boardId ?? null);
/** A new box that is drawn, but whose size only the canvas can tell. */
export const drawnBox = (change: WhiteboardChange, board: ProposalBoard) => change.kind === 'create-node' && visible(change, board);
const removals = (changes: readonly WhiteboardChange[]) => new Set(changes.filter(change => change.kind === 'delete-node').map(change => change.id));

/** What a person can accept on its own. Anything whose box or connection is gone is left out. */
export function proposalParts(changes: readonly WhiteboardChange[], board: ProposalBoard, titleOf: (node: WhiteboardNode) => string): ProposalPart[] {
  const nodes = new Map(board.nodes.map(node => [node.id, node]));
  const edges = new Map(board.edges.map(edge => [edge.id, edge]));
  const added = new Map(changes.filter(change => change.kind === 'create-node').map(change => [change.id, change.title]));
  const removed = removals(changes);
  const title = (id: string) => { const node = nodes.get(id); return added.get(id) ?? (node && titleOf(node)); };
  const line = (key: string, sourceId: string, targetId: string, values: Pick<ProposalPart, 'before' | 'after'>): ProposalPart[] => {
    const [source, target] = [title(sourceId), title(targetId)];
    return source === undefined || target === undefined ? [] : [{ key, group: 'line', title: source + ' → ' + target, boxes: [sourceId, targetId],
      needs: [sourceId, targetId].filter(id => added.has(id)).map(id => 'add:' + id), ...values }];
  };
  const { whole } = board;
  const fresh = new Map(changes.filter(change => change.kind === 'create-section').map(change => [change.id, change]));
  function destination(change: Extract<WhiteboardChange, { kind: 'create-node' }>): Pick<ProposalPart, 'boxes' | 'into'> {
    if (!whole) return { boxes: [change.id] };
    const section = change.sectionId && (fresh.get(change.sectionId) ?? whole.sections?.find(item => item.id === change.sectionId));
    const path = whiteboardPath(whole.nodes, change.boardId), here = visible(change, board);
    const gone = (change.sectionId && !section) || (change.boardId && !path.length);
    // From another level the person sees the box that leads there, if there is one.
    const way = path.find(node => (node.boardId ?? null) === (board.boardId ?? null));
    return { boxes: here ? [change.id] : way ? [way.id] : [], into: { id: change.sectionId ?? change.boardId ?? '',
      title: gone ? null : [...here ? [] : path.map(titleOf), ...section ? [section.title] : []].join(' / '), ...(section && fresh.has(section.id) && { fresh: true as const }) } };
  }
  return changes.flatMap((change): ProposalPart[] => {
    const { id } = change;
    if (change.kind === 'create-section') return [];
    if (change.kind === 'create-node') return [{ key: 'add:' + id, group: 'add', title: change.title, ...destination(change), needs: [], after: { description: change.description ?? '' }, ...(change.cardId !== undefined && { card: true as const }) }];
    if (change.kind === 'create-edge') return line('connect:' + id, change.sourceId, change.targetId, { after: { label: change.label ?? '' } });
    if (change.kind === 'update-node') {
      const name = title(id);
      if (name === undefined) return [];
      const part = { title: name, boxes: [id], needs: [] };
      const [place, wording] = [only(change.base, true), only(change.base, false)];
      return [...(Object.keys(place).length ? [{ key: 'move:' + id, group: 'move' as const, ...part }] : []),
        ...(Object.keys(wording).length ? [{ key: 'edit:' + id, group: 'edit' as const, ...part, before: wording, after: only(change, false) }] : [])];
    }
    if (change.kind === 'delete-node') {
      const name = title(id);
      return name === undefined ? [] : [{ key: 'remove:' + id, group: 'remove', title: name, boxes: [id], needs: [],
        lines: board.edges.filter(edge => edge.sourceId === id || edge.targetId === id).length }];
    }
    const edge = edges.get(id);
    if (!edge || removed.has(edge.sourceId) || removed.has(edge.targetId)) return [];
    return change.kind === 'delete-edge' ? line('disconnect:' + id, edge.sourceId, edge.targetId, { before: { label: edge.label } })
      : line('rename:' + id, edge.sourceId, edge.targetId, { before: change.base, after: only(change, false) });
  }).sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group));
}

/** The set without the parts a person turned off, or that went away since. Whatever depends on them goes too. */
export function chosenChanges(changes: readonly WhiteboardChange[], off: ReadonlySet<string>, board: ProposalBoard): WhiteboardChange[] {
  const nodes = new Set(board.nodes.map(node => node.id));
  const edges = new Map(board.edges.map(edge => [edge.id, edge]));
  const removed = removals(changes);
  const leaving = new Set([...removed].filter(id => nodes.has(id) && !off.has('remove:' + id)));
  const boxes = changes.filter(change => change.kind === 'create-node' && !off.has('add:' + change.id));
  const added = new Set(boxes.map(change => change.id)), used = new Set(boxes.map(change => change.kind === 'create-node' && change.sectionId));
  return changes.flatMap((change): WhiteboardChange[] => {
    const { id } = change;
    const keep = (kept: boolean) => kept ? [change] : [];
    if (change.kind === 'update-node') {
      if (!nodes.has(id)) return [];
      const kept = (key: string) => !off.has((isPlace(key) ? 'move:' : 'edit:') + id);
      const fields = Object.entries(change).filter(([key]) => key === 'kind' || key === 'id' || (key !== 'base' && kept(key)));
      const base = Object.fromEntries(Object.entries(change.base).filter(([key]) => kept(key)));
      return Object.keys(base).length ? [{ ...Object.fromEntries(fields), base } as WhiteboardChange] : [];
    }
    if (change.kind === 'create-node') return keep(added.has(id));
    // Nobody asked for an empty column.
    if (change.kind === 'create-section') return keep(used.has(id));
    if (change.kind === 'delete-node') return keep(leaving.has(id));
    if (change.kind === 'create-edge') return keep([change.sourceId, change.targetId].every(end => added.has(end) || nodes.has(end)) && !off.has('connect:' + id));
    const edge = edges.get(id);
    if (!edge) return [];
    if (change.kind === 'update-edge') return keep(!off.has('rename:' + id));
    const ends = [edge.sourceId, edge.targetId];
    return keep(ends.some(end => removed.has(end)) ? ends.some(end => leaving.has(end)) : !off.has('disconnect:' + id));
  });
}

/** Whether the set can still be saved on this board. Every place that saves it makes the same comparison. */
export function fitsBoard(changes: readonly WhiteboardChange[], board: ProposalBoard): boolean {
  const nodes = new Map(board.nodes.map(node => [node.id, node]));
  const edges = new Map(board.edges.map(edge => [edge.id, edge]));
  const deleted = new Set(changes.filter(change => change.kind === 'delete-node' || change.kind === 'delete-edge').map(change => change.id));
  const added = new Set(changes.filter(change => change.kind === 'create-node').map(change => change.id));
  const present = (id: string) => added.has(id) || (nodes.has(id) && !deleted.has(id));
  const { whole } = board;
  const levels = new Map([...whole?.sections ?? [], ...changes.filter(change => change.kind === 'create-section')].map(item => [item.id, item.boardId ?? null]));
  const onLevel = ({ boardId }: { boardId?: string | null }) => !whole || !boardId || whole.nodes.some(node => node.id === boardId && node.subBoard);
  return changes.every(change => {
    if (change.kind === 'create-section') return onLevel(change) && !whole?.sections?.some(item => item.id === change.id);
    if (change.kind === 'create-node') return !nodes.has(change.id) && onLevel(change)
      && (!whole || !change.sectionId || levels.get(change.sectionId) === (change.boardId ?? null))
      && (change.cardId === undefined || (board.cards?.has(change.cardId) ?? true)
        // A card that waits for its place has no box on any level.
        && !(whole ?? board).nodes.some(({ reference, boardId }) => reference?.kind === 'card' && reference.cardId === change.cardId && (whole || (boardId ?? null) === (change.boardId ?? null))));
    if (change.kind === 'create-edge') return present(change.sourceId) && present(change.targetId)
      && ![...edges.values()].some(edge => !deleted.has(edge.id) && edge.sourceId === change.sourceId && edge.targetId === change.targetId);
    const item = change.kind === 'update-node' || change.kind === 'delete-node' ? nodes.get(change.id) : edges.get(change.id);
    if (!item) return false;
    if ('base' in change) return Object.entries(change.base).every(([key, value]) => Object.is(item[key as keyof typeof item] ?? null, value));
    return item.updatedAt === change.expectedUpdatedAt
      && !(change.kind === 'delete-node' && [...edges.values()].some(edge => !deleted.has(edge.id) && (edge.sourceId === change.id || edge.targetId === change.id)));
  });
}

function ProposedContent({ title, description }: { title: string; description: string }) {
  return <div className="wb-node-content"><strong>{title}</strong>{description && <span className="wb-node-description">{description}</span>}</div>;
}

export type ProposedLook = (values: Pick<WhiteboardNodeValues, 'title' | 'description' | 'shape'> & { cardId?: string; inColumn?: boolean }) => Pick<Node, 'type' | 'className' | 'data'>;
export type DrawAreas = (sections: WhiteboardSection[], nodes: WhiteboardNode[]) => Node[];
const ownLook: ProposedLook = ({ title, description, shape, inColumn }) => ({ className: 'wb-node wb-node-note wb-shape-' + shape + (inColumn ? ' wb-column-member' : ''),
  data: { label: <ProposedContent title={title} description={description} /> } });

/** New boxes and the areas around them on the open level. A column closes up around the cards that are left. */
function proposedPlaces(changes: readonly WhiteboardChange[], board: ProposalBoard) {
  const boxes = changes.filter(change => change.kind === 'create-node').filter(change => visible(change, board));
  if (!board.whole) return { added: boxes, areas: [], columns: new Map<string, boolean>() };
  const fresh = changes.filter(change => change.kind === 'create-section').filter(change => visible(change, board)).map(change => proposedSection(change, ''));
  const sections = new Map([...board.whole.sections ?? [], ...fresh].map(section => [section.id, section]));
  const nodes = [...board.nodes];
  const added = boxes.map(change => {
    const section = sections.get(change.sectionId ?? '');
    const placed = section?.layout === 'column' ? { ...change, ...columnEnd({ nodes }, section) } : change;
    nodes.push(proposedNode(placed, ''));
    return placed;
  });
  const areas = [...new Set(added.map(change => change.sectionId))].flatMap(id => {
    const section = sections.get(id ?? '');
    return section ? [{ section: section.layout === 'column' ? { ...section, height: columnHeight(section, nodes) } : section, fresh: fresh.includes(section) }] : [];
  });
  return { added, areas, /** Whether each of them is new. */ columns: new Map(areas.filter(({ section }) => section.layout === 'column').map(({ section, fresh }) => [section.id, fresh])) };
}

/** The canvas as it would look afterwards. A moved box leaves an outline where it is now. */
export function previewProposal<N extends Node>(flow: { nodes: N[]; edges: Edge[] }, changes: readonly WhiteboardChange[], board: ProposalBoard,
  marks: Record<ProposalMark, string> & { card?: string }, sizes: ReadonlyMap<string, { width: number; height: number }>, look = ownLook, drawAreas?: DrawAreas): { nodes: Array<N | Node>; edges: Edge[] } {
  const by = new Map(changes.map(change => [change.id, change]));
  const saved = new Map(board.nodes.map(node => [node.id, node]));
  const { added, areas, columns } = proposedPlaces(changes, board);
  const connected = changes.filter(change => change.kind === 'create-edge').filter(change => [change.sourceId, change.targetId]
    .every(id => saved.has(id) || added.some(node => node.id === id)));
  const ports = whiteboardPorts([...board.nodes.map(node => ({ ...node, ...by.get(node.id) })), ...added],
    [...board.edges.filter(edge => by.get(edge.id)?.kind !== 'delete-edge'), ...connected]);
  const still = { draggable: false, connectable: false, selectable: false, focusable: false };
  const tag = (...kinds: ProposalMark[]) => ({ '--wb-proposed': JSON.stringify(kinds.map(kind => marks[kind]).join(' · ')) });
  const mark = (className: string | undefined, ...kinds: ProposalMark[]) => [className, 'wb-proposed', ...kinds.map(kind => 'wb-proposed-' + kind)].filter(Boolean).join(' ');
  const outlines: Node[] = [];
  const drawn = new Map(drawAreas?.(areas.map(({ section }) => section), [...board.nodes, ...added.map(change => proposedNode(change, ''))]).map(node => [node.id, node]));
  const frames = areas.flatMap(({ section, fresh }): Node[] => {
    const frame = drawn.get('whiteboard-section:' + section.id);
    if (!frame || !fresh) return [];
    drawn.delete(frame.id);
    return [{ ...frame, ...still, className: mark(frame.className, 'add'), style: { ...frame.style, ...tag('add') }, measured: { width: section.width, height: section.height } }];
  });
  const nodes = flow.nodes.map(node => {
    const area = drawn.get(node.id);
    if (area) return { ...node, style: area.style, data: area.data, ...(area.measured && { width: area.width, height: area.height, measured: area.measured }), draggable: false };
    const change = by.get(node.id);
    const source = saved.get(node.id);
    const plain = { ...node, ...ports.get(node.id), draggable: false };
    if (!source || (change?.kind !== 'update-node' && change?.kind !== 'delete-node')) return plain;
    const kinds: ProposalMark[] = change.kind === 'delete-node' ? ['remove'] : [
      ...(Object.keys(change.base).some(isPlace) ? ['move' as const] : []), ...(Object.keys(change.base).some(key => !isPlace(key)) ? ['edit' as const] : [])];
    const next = { ...plain, className: mark(node.className, ...kinds), style: { ...node.style, ...tag(...kinds) } };
    if (change.kind === 'delete-node') return next;
    if (kinds.includes('move')) {
      const auto = whiteboardColumnNodeSize(source);
      const size = { width: node.measured?.width ?? auto.width, height: node.measured?.height ?? auto.height };
      // The canvas hides a box until its size is known, and nobody keeps the measured size of an outline.
      outlines.push({ id: 'proposal-from:' + node.id, ...still, position: node.position, className: 'wb-node wb-proposed-from', data: { label: null },
        style: size, measured: size, zIndex: -1 });
    }
    return { ...next, position: { x: change.x ?? node.position.x, y: change.y ?? node.position.y },
      ...(kinds.includes('edit') && { data: { ...node.data, ...look({ title: source.title, description: source.description, shape: source.shape, ...only(change, false) }).data } }) };
  });
  const edges = flow.edges.map((edge): Edge => {
    const change = by.get(edge.id);
    if (change?.kind === 'delete-edge') return { ...edge, className: edge.className + ' wb-proposed-edge-remove' };
    return change?.kind === 'update-edge' ? { ...edge, label: change.label || edge.label, className: edge.className + ' wb-proposed-edge' } : edge;
  });
  // Areas come first and lie below everything else.
  const first = nodes.filter(node => node.type === 'whiteboardSection').length;
  return {
    nodes: [...outlines, ...nodes.slice(0, first), ...frames, ...nodes.slice(first), ...added.map((change): Node => {
      const inColumn = columns.has(change.sectionId ?? ''), fresh = columns.get(change.sectionId ?? '');
      const box = look({ title: change.title, description: (change.cardId === undefined ? change.description : marks.card) ?? '', shape: change.shape ?? 'card', cardId: change.cardId, inColumn });
      return { id: change.id, ...still, ...ports.get(change.id), position: { x: change.x, y: change.y }, measured: sizes.get(change.id), ...box,
        // A new column is marked once, not again on every box in it.
        className: inColumn && fresh ? box.className : mark(box.className, 'add'),
        style: { ...(inColumn ? whiteboardColumnNodeSize(change) : board.whole && change.width ? { width: change.width } : {}), ...(!(inColumn && fresh) && tag('add')) } as Node['style'] };
    })],
    edges: [...edges, ...connected.map((change): Edge => ({ id: change.id, source: change.sourceId, target: change.targetId, label: change.label || undefined,
      type: 'boxLine', className: 'wb-edge wb-proposed-edge', selectable: false, focusable: false,
      markerEnd: change.endMarker === 'arrow' ? { type: MarkerType.ArrowClosed, width: 16, height: 16, color: 'var(--accent)' } : undefined }))],
  };
}
