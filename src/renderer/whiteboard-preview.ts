import type { WhiteboardFreeLine, WhiteboardSnapshot } from '../shared/types';
import { whiteboardColumnNodeSize } from '../shared/whiteboard-geometry';
import { whiteboardLevel } from '../shared/whiteboard-levels';

export const PREVIEW_WIDTH = 84;
export const PREVIEW_HEIGHT = 58;
const EDGE = 6;
/** A single small box must still look like one box on a sheet, not like a full page. */
const LARGEST = .13;
/** More than this cannot be told apart at this size. */
const SHOWN = 80;

type Whole = WhiteboardSnapshot & { lines?: readonly WhiteboardFreeLine[] };
type Area = { id: string; x: number; y: number; width: number; height: number };
export interface WhiteboardDrawing {
  boxes: Array<Area & { kind: 'box' | 'note' | 'board' }>;
  areas: Area[];
  lines: Array<{ id: string; x1: number; y1: number; x2: number; y2: number }>;
}

/** What lies directly in an inner whiteboard, small enough for its tile. */
export function whiteboardPreview(whole: Whole, boardId: string): WhiteboardDrawing {
  const level = whiteboardLevel(whole, boardId);
  const nodes = level.nodes.slice(0, SHOWN).map(node => ({ id: node.id, x: node.x, y: node.y, ...whiteboardColumnNodeSize(node),
    kind: node.subBoard ? 'board' as const : node.shape === 'note' || node.shape === 'text' ? 'note' as const : 'box' as const }));
  const sections = level.sections ?? [], drawn = level.lines ?? [];
  const xs = [...[...nodes, ...sections].flatMap(item => [item.x, item.x + item.width]), ...drawn.flatMap(line => [line.x1, line.x2])];
  const ys = [...[...nodes, ...sections].flatMap(item => [item.y, item.y + item.height]), ...drawn.flatMap(line => [line.y1, line.y2])];
  if (!xs.length) return { boxes: [], areas: [], lines: [] };
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  const [width, height] = [Math.max(...xs) - left, Math.max(...ys) - top];
  const scale = Math.min(LARGEST, (PREVIEW_WIDTH - 2 * EDGE) / Math.max(1, width), (PREVIEW_HEIGHT - 2 * EDGE) / Math.max(1, height));
  const x = (value: number) => (PREVIEW_WIDTH - width * scale) / 2 + (value - left) * scale;
  const y = (value: number) => (PREVIEW_HEIGHT - height * scale) / 2 + (value - top) * scale;
  const area = (item: Area): Area => ({ id: item.id, x: x(item.x), y: y(item.y), width: Math.max(2, item.width * scale), height: Math.max(2, item.height * scale) });
  const boxes = nodes.map(node => ({ ...area(node), kind: node.kind }));
  const middle = new Map(boxes.map(box => [box.id, { x: box.x + box.width / 2, y: box.y + box.height / 2 }]));
  return { boxes, areas: sections.map(area), lines: [
    ...level.edges.flatMap(edge => {
      const [from, to] = [middle.get(edge.sourceId), middle.get(edge.targetId)];
      return from && to ? [{ id: edge.id, x1: from.x, y1: from.y, x2: to.x, y2: to.y }] : [];
    }),
    ...drawn.map(line => ({ id: line.id, x1: x(line.x1), y1: y(line.y1), x2: x(line.x2), y2: y(line.y2) })),
  ] };
}
