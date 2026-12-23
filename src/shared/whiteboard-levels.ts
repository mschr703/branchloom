import type { WhiteboardFreeLine, WhiteboardNode, WhiteboardSnapshot } from './types';

/** Deeper than this, nobody finds the way back by looking at the path. */
export const MAX_WHITEBOARD_DEPTH = 8;

type Placed = { boardId?: string | null };
type WholeBoard = WhiteboardSnapshot & { lines?: readonly WhiteboardFreeLine[] };

/** What lies on one level. Null is the main board. Both ends of a connection are always on the same level. */
export function whiteboardLevel<T extends WholeBoard>(whole: T, boardId: string | null): T {
  const here = (item: Placed) => (item.boardId ?? null) === boardId;
  const nodes = whole.nodes.filter(here);
  const ids = new Set(nodes.map(node => node.id));
  return { ...whole, nodes, edges: whole.edges.filter(edge => ids.has(edge.sourceId)),
    ...(whole.sections && { sections: whole.sections.filter(here) }), ...(whole.lines && { lines: whole.lines.filter(here) }) };
}

/** The sub-boards from the main board down to this one. Empty for the main board and for a board that is gone. */
export function whiteboardPath(nodes: readonly WhiteboardNode[], boardId: string | null | undefined): WhiteboardNode[] {
  const boards = new Map(nodes.filter(node => node.subBoard).map(node => [node.id, node]));
  const path: WhiteboardNode[] = [];
  for (let at = boards.get(boardId ?? ''); at && !path.includes(at); at = boards.get(at.boardId ?? '')) path.unshift(at);
  return path;
}

/** Everything a sub-board holds, through all its levels. The person sees these numbers before it is removed. */
export function whiteboardInside(whole: WholeBoard, boardId: string) {
  const boards = new Set([boardId]);
  // A sub-board added on the way brings its own contents with it.
  for (const id of boards) for (const node of whole.nodes) if (node.subBoard && node.boardId === id) boards.add(node.id);
  const inside = (item: Placed) => item.boardId != null && boards.has(item.boardId);
  const nodes = whole.nodes.filter(inside);
  const ids = new Set(nodes.map(node => node.id));
  const sections = (whole.sections ?? []).filter(inside).length;
  const connections = whole.edges.filter(edge => ids.has(edge.sourceId)).length;
  const lines = (whole.lines ?? []).filter(inside).length;
  const here = (item: Placed) => item.boardId === boardId;
  return { ids, /** What the person sees after opening it. */ direct: [...whole.nodes, ...whole.sections ?? [], ...whole.lines ?? []].filter(here).length,
    boxes: nodes.length - (boards.size - 1), boards: boards.size - 1, sections, connections, lines,
    total: nodes.length + sections + connections + lines };
}
