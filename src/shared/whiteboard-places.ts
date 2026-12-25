import type { WhiteboardFreeLine, WhiteboardNode, WhiteboardSection, WhiteboardSnapshot } from './types';
import { WHITEBOARD_COLUMN_GAP, WHITEBOARD_COLUMN_PADDING, WHITEBOARD_COLUMN_TOP, WHITEBOARD_MAX_POSITION, whiteboardColumnNodeSize } from './whiteboard-geometry';
import { whiteboardLevel } from './whiteboard-levels';

export interface Rect { x: number; y: number; width: number; height: number }
export interface Size { width: number; height: number }
export interface CardSpot { x: number; y: number; width: number; sectionId?: string; boardId?: string }

export const CARD_BOX_WIDTH = 288;
export const CARD_BOX_GAP = 32;
/** How large the tile of an inner whiteboard is drawn. */
export const BOARD_TILE: Size = { width: 264, height: 116 };
/** From the edge of an area to its boxes. The title of the area is above them. */
const AREA_SIDE = 18, AREA_TOP = 64;
/** An empty level starts here. */
const START = 40;
/** How far a free place is looked for, in half boxes to every side. */
const REACH = 24;

/** Room for the linked title, the column and the draft label. The actual height stays automatic. */
export const cardBoxHeight = (title: string) => 112 + Math.min(20, Math.ceil(title.length / 22)) * 20;

export function columnMembers(nodes: readonly WhiteboardNode[], id: string, except?: string) {
  return nodes.filter(item => item.sectionId === id && item.id !== except).sort((a, b) => a.y - b.y);
}

export function columnEnd(board: Pick<WhiteboardSnapshot, 'nodes'>, section: WhiteboardSection) {
  const last = columnMembers(board.nodes, section.id).at(-1);
  return { x: section.x + WHITEBOARD_COLUMN_PADDING, y: last
    ? last.y + whiteboardColumnNodeSize(last).height + WHITEBOARD_COLUMN_GAP : section.y + WHITEBOARD_COLUMN_TOP };
}

/** What a box covers. One without a saved height grows with its text, so it gets some more room. */
export function boxRect(node: WhiteboardNode): Rect {
  if (node.subBoard) return { x: node.x, y: node.y, width: node.width ?? BOARD_TILE.width, height: node.height ?? BOARD_TILE.height };
  const size = whiteboardColumnNodeSize(node);
  return { x: node.x, y: node.y, width: size.width,
    height: node.height ?? (node.reference?.kind === 'card' ? cardBoxHeight(node.title) : Math.max(240, size.height)) };
}

export const lineRect = (line: Pick<WhiteboardFreeLine, 'x1' | 'y1' | 'x2' | 'y2'>): Rect => ({ x: Math.min(line.x1, line.x2), y: Math.min(line.y1, line.y2),
  width: Math.abs(line.x1 - line.x2), height: Math.abs(line.y1 - line.y2) });

const near = (a: Rect, b: Rect, gap: number) => a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
const within = ({ x, y }: { x: number; y: number }, area: Rect) => x >= area.x && x <= area.x + area.width && y >= area.y && y <= area.y + area.height;
const saved = (value: number) => Math.max(-WHITEBOARD_MAX_POSITION, Math.min(WHITEBOARD_MAX_POSITION, Math.round(value)));

/** Steps around the wanted place, the closest first. To the right and down comes before the other sides. */
const steps = Array.from({ length: (2 * REACH + 1) ** 2 }, (_, i) => ({ across: i % (2 * REACH + 1) - REACH, down: Math.floor(i / (2 * REACH + 1)) - REACH }))
  .map(step => ({ ...step, away: Math.hypot(step.across * (CARD_BOX_WIDTH + CARD_BOX_GAP), step.down * 164) + (step.across < 0 ? 1 : 0) + (step.down < 0 ? 2 : 0) }))
  .sort((a, b) => a.away - b.away);

function freePlace(wanted: Rect, taken: readonly Rect[]) {
  for (const { across, down } of steps) {
    const place = { ...wanted, x: wanted.x + across * (wanted.width + CARD_BOX_GAP) / 2, y: wanted.y + down * (wanted.height + CARD_BOX_GAP) / 2 };
    if (!taken.some(item => near(place, item, CARD_BOX_GAP / 2))) return place;
  }
  return { ...wanted, y: Math.max(...taken.map(item => item.y + item.height)) + CARD_BOX_GAP };
}

/** Row by row from the top left. Nothing if the area has no room left. */
function placeInside(area: Rect, size: Size, taken: readonly Rect[]) {
  const right = area.x + area.width - AREA_SIDE, bottom = area.y + area.height - AREA_SIDE;
  for (let y = area.y + AREA_TOP; y + size.height <= bottom; y += CARD_BOX_GAP / 2)
    for (let x = area.x + AREA_SIDE; x + size.width <= right; x += CARD_BOX_GAP / 2)
      if (!taken.some(item => near({ x, y, ...size }, item, CARD_BOX_GAP / 2))) return { x, y };
  return null;
}

type Board = Pick<WhiteboardSnapshot, 'nodes' | 'edges' | 'sections'> & { lines?: readonly WhiteboardFreeLine[] };
interface Target {
  boardId: string | null; sectionId?: string | null; near?: { x: number; y: number };
  /** Nobody can put anything into an area of a team. */ columnsOnly?: boolean;
  /** What the canvas has measured. Text makes a box taller than the board knows. */ sizes?: ReadonlyMap<string, Size>;
}
const covered = (nodes: readonly WhiteboardNode[], { sizes }: Target) => nodes.map(node => ({ ...boxRect(node), ...sizes?.get(node.id) }));

/** Where a box finds room without covering anything. An area or a column under the wanted point takes it in. */
function boxSpot(whole: Board, size: Size, target: Target): CardSpot {
  const level = whiteboardLevel(whole, target.boardId);
  const sections = level.sections ?? [];
  const onLevel = target.boardId ? { boardId: target.boardId } : {};
  const section = target.sectionId ? sections.find(item => item.id === target.sectionId)
    : target.near && [...sections].reverse().find(item => within(target.near!, item) && (!target.columnsOnly || item.layout === 'column'));
  if (section?.layout === 'column') return { ...columnEnd(level, section), width: section.width - 2 * WHITEBOARD_COLUMN_PADDING, sectionId: section.id, ...onLevel };
  const boxes = covered(level.nodes, target);
  if (section) {
    const width = Math.min(size.width, section.width - 2 * AREA_SIDE);
    const place = placeInside(section, { width, height: size.height }, boxes);
    if (place) return { x: saved(place.x), y: saved(place.y), width, sectionId: section.id, ...onLevel };
  }
  const taken = [...boxes, ...sections, ...(level.lines ?? []).map(lineRect)];
  const first = section ? { x: section.x + section.width + CARD_BOX_GAP, y: section.y }
    : target.near ? { x: target.near.x - size.width / 2, y: target.near.y - size.height / 2 }
      : taken.length ? { x: Math.min(...taken.map(item => item.x)), y: Math.min(...taken.map(item => item.y)) } : { x: START, y: START };
  const place = freePlace({ ...first, ...size }, taken);
  return { x: saved(place.x), y: saved(place.y), width: size.width, ...onLevel };
}

export const cardSpot = (whole: Board, card: { title: string }, target: Target): CardSpot =>
  boxSpot(whole, { width: CARD_BOX_WIDTH, height: cardBoxHeight(card.title) }, target);

/** Another place for a new box that would come to lie on one that is there. Nothing if the wanted place is free. */
export function newBoxSpot(whole: Board, wanted: Rect, target: Target): CardSpot | null {
  const { width, height } = wanted;
  const here = covered(whiteboardLevel(whole, target.boardId).nodes, target);
  return here.some(item => near(wanted, item, CARD_BOX_GAP / 2)) ? boxSpot(whole, { width, height }, target) : null;
}
