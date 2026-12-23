import type { WhiteboardEdge, WhiteboardFreeLine, WhiteboardSnapshot } from './types';
import { whiteboardColumnNodeSize } from './whiteboard-geometry';
import { MAX_WHITEBOARD_DEPTH, whiteboardLevel, whiteboardPath } from './whiteboard-levels';

type WholeBoard = WhiteboardSnapshot & { lines?: readonly WhiteboardFreeLine[] };

export interface WhiteboardMoveItems {
  /** Marked boxes, areas and drawn lines. All of them lie on one level. */
  nodeIds: string[]; sectionIds?: string[]; lineIds?: string[];
  /** A sub-board beside the marked items, or the level above them. */
  boardId: string | null;
  /** The name of a sub-board that is made for them, under the id above. */
  newBoard?: string;
}
export interface WhiteboardMoveInput extends WhiteboardMoveItems { projectId: string; /** What the person saw, from whiteboardMoveKey. */ expected: string }

/** A connection from a moved box to one that stays. It then leads to the sub-board instead of the box in it. */
export type JoinedConnection = Pick<WhiteboardEdge, 'id' | 'sourceId' | 'targetId' | 'label'> & { from: WhiteboardEdge[] };
export interface WhiteboardMovePlan {
  /** The level the items leave. */
  from: string | null;
  nodeIds: string[]; sectionIds: string[]; lineIds: string[];
  /** How far everything moves on the canvas. */
  dx: number; dy: number;
  /** Where a new sub-board goes. */
  x: number; y: number;
  /** Connections between moved boxes. They come along as they are. */
  kept: number;
  joined: JoinedConnection[];
  /** Connections to the very sub-board the box moves into. */
  removed: WhiteboardEdge[];
  /** A confirmed start order or a card made from a connection. A person decides about these on their own. */
  blocked: WhiteboardEdge[];
}
/** Why nothing can move: nothing marked, something gone, several levels, a board into itself, a place that is not beside, too deep. */
export type WhiteboardMoveRefusal = 'empty' | 'missing' | 'levels' | 'itself' | 'place' | 'depth';

const MAX_LABEL = 120;
const ROOM = 48;
type Box = { x: number; y: number; width: number; height: number };
const boxOf = (item: Parameters<typeof whiteboardColumnNodeSize>[0] & { x: number; y: number }): Box => {
  const { width, height } = whiteboardColumnNodeSize(item);
  // A box grows with its text, up to three lines of it.
  return { x: item.x, y: item.y, width, height: item.height ?? Math.max(150, height) };
};
const lineBox = (line: WhiteboardFreeLine): Box => ({ x: Math.min(line.x1, line.x2), y: Math.min(line.y1, line.y2),
  width: Math.abs(line.x1 - line.x2), height: Math.abs(line.y1 - line.y2) });
const around = (boxes: readonly Box[]): Box => {
  const x = Math.min(...boxes.map(box => box.x)), y = Math.min(...boxes.map(box => box.y));
  return { x, y, width: Math.max(...boxes.map(box => box.x + box.width)) - x, height: Math.max(...boxes.map(box => box.y + box.height)) - y };
};

/** What happens when these items change their level. The preview and the save use the same answer. */
export function whiteboardMovePlan(whole: WholeBoard, items: WhiteboardMoveItems): WhiteboardMovePlan | WhiteboardMoveRefusal {
  const nodes = new Map(whole.nodes.map(node => [node.id, node]));
  const sections = new Map((whole.sections ?? []).map(section => [section.id, section]));
  const lines = new Map((whole.lines ?? []).map(line => [line.id, line]));
  const moved = new Set(items.nodeIds), areas = new Set(items.sectionIds), drawn = new Set(items.lineIds);
  if ([...moved].some(id => !nodes.has(id)) || [...areas].some(id => !sections.has(id)) || [...drawn].some(id => !lines.has(id))) return 'missing';
  for (const node of whole.nodes) if (node.sectionId && areas.has(node.sectionId)) moved.add(node.id);
  const marked = [...[...moved].map(id => nodes.get(id)!), ...[...areas].map(id => sections.get(id)!), ...[...drawn].map(id => lines.get(id)!)];
  if (!marked.length) return 'empty';
  const from = marked[0]!.boardId ?? null, to = items.boardId;
  if (marked.some(item => (item.boardId ?? null) !== from)) return 'levels';
  if (to !== null && moved.has(to)) return 'itself';

  const fresh = items.newBoard !== undefined;
  const into = to !== null && (fresh ? !nodes.has(to) : Boolean(nodes.get(to)?.subBoard) && (nodes.get(to)!.boardId ?? null) === from);
  const out = !fresh && from !== null && (nodes.get(from)?.boardId ?? null) === to;
  if (!into && !out) return 'place';
  const height = (id: string): number => 1 + Math.max(0, ...whole.nodes.filter(node => node.subBoard && node.boardId === id).map(node => height(node.id)));
  const deepest = Math.max(0, ...[...moved].filter(id => nodes.get(id)!.subBoard).map(height));
  if ((into ? whiteboardPath(whole.nodes, from).length + 1 : whiteboardPath(whole.nodes, to).length) + deepest > MAX_WHITEBOARD_DEPTH) return 'depth';

  // An area comes along once nothing would be left in it.
  for (const [id] of sections) {
    const members = whole.nodes.filter(node => node.sectionId === id);
    if (members.length && members.every(node => moved.has(node.id))) areas.add(id);
  }
  const boxes = [...[...moved].map(id => boxOf(nodes.get(id)!)), ...[...areas].map(id => sections.get(id)!)];
  if (boxes.length > 1) {
    const { x, y, width, height } = around(boxes);
    const within = (px: number, py: number) => px >= x && px <= x + width && py >= y && py <= y + height;
    for (const line of lines.values()) if ((line.boardId ?? null) === from && within(line.x1, line.y1) && within(line.x2, line.y2)) drawn.add(line.id);
  }
  const group = around([...boxes, ...[...drawn].map(id => lineBox(lines.get(id)!))]);

  // The arrangement stays. Only the place of the whole group may change, so that it covers nothing.
  const level = whiteboardLevel(whole, to);
  const taken = fresh ? [] : [...level.nodes.map(boxOf), ...level.sections ?? [], ...[...lines.values()].filter(line => (line.boardId ?? null) === to).map(lineBox)];
  const place = { x: group.x, y: group.y };
  if (into && taken.length) { const held = around(taken); place.x = held.x; place.y = held.y + held.height + ROOM; }
  if (out) {
    const door = boxOf(nodes.get(from!)!);
    place.x = door.x; place.y = door.y + door.height + ROOM;
    for (;;) {
      const hit = taken.filter(box => box.x < place.x + group.width && box.x + box.width > place.x
        && box.y < place.y + group.height + ROOM && box.y + box.height + ROOM > place.y);
      if (!hit.length) break;
      place.y = Math.max(...hit.map(box => box.y + box.height)) + ROOM;
    }
  }

  // The box that stands for the sub-board on the upper one of both levels.
  const door = into ? to! : from!;
  const plan: WhiteboardMovePlan = { from, nodeIds: [...moved].sort(), sectionIds: [...areas].sort(), lineIds: [...drawn].sort(),
    dx: Math.round(place.x - group.x), dy: Math.round(place.y - group.y), x: group.x, y: group.y, kept: 0, joined: [], removed: [], blocked: [] };
  const pairs = new Map<string, JoinedConnection>();
  for (const edge of whole.edges) {
    const source = moved.has(edge.sourceId), target = moved.has(edge.targetId);
    if (source && target) { plan.kept++; continue; }
    if (!source && !target) continue;
    const other = nodes.get(source ? edge.targetId : edge.sourceId);
    // An app without levels may have joined two of them. That connection is not made worse here.
    if (!other || (other.boardId ?? null) !== from) continue;
    if (edge.runDependency || edge.cardId) { plan.blocked.push(edge); continue; }
    // The end inside the sub-board is replaced: the moved one on the way in, the one that stays on the way out.
    const [sourceId, targetId] = source === into ? [door, edge.targetId] : [edge.sourceId, door];
    if (sourceId === targetId) { plan.removed.push(edge); continue; }
    const key = sourceId + ' ' + targetId;
    const present = whole.edges.find(item => item.sourceId === sourceId && item.targetId === targetId);
    const pair = pairs.get(key) ?? { id: (present ?? edge).id, sourceId, targetId, label: present?.label ?? '', from: [] };
    const words = [pair.label, edge.label.trim()].filter(Boolean);
    if (!pair.label.split(' · ').includes(edge.label.trim()) && words.join(' · ').length <= MAX_LABEL) pair.label = words.join(' · ');
    pair.from.push(edge);
    pairs.set(key, pair);
  }
  plan.joined = [...pairs.values()];
  return plan;
}

/** Short enough to travel with the command. It only has to notice a change, so it needs no protection against one made on purpose. */
function fingerprint(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return [a, b].map(half => (half >>> 0).toString(16).padStart(8, '0')).join('');
}

/** What the person saw, for comparing it with what would be saved. The place on the canvas is not part of it. */
export function whiteboardMoveKey({ nodeIds, sectionIds, lineIds, kept, joined, removed, blocked }: WhiteboardMovePlan): string {
  const ids = (edges: readonly WhiteboardEdge[]) => edges.map(edge => edge.id).sort();
  return fingerprint(JSON.stringify([nodeIds, sectionIds, lineIds, kept, joined.map(({ sourceId, targetId, label, from }) => [sourceId, targetId, label, ids(from)]).sort(),
    ids(removed), ids(blocked)]));
}
