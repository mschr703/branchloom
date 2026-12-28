import type { WhiteboardFreeLine, WhiteboardNode, WhiteboardSnapshot } from '../shared/types';
import { whiteboardLevel } from '../shared/whiteboard-levels';
import { scanModelContext } from './sensitive-content';
import { whiteboardPlace } from './whiteboard-proposal';

/** Characters for the open whiteboard and for everything inside of it. Many boxes share them, so each one gets shorter. */
const OPEN_ROOM = 20_000, INNER_ROOM = 12_000;
const LEAST = 40, MOST = 600, MOST_INSIDE = 240, MAX_LINKS = 300;

export type WholeWhiteboard = WhiteboardSnapshot & { lines?: readonly WhiteboardFreeLine[] };
export interface ViewedBox { title: string; text: string; /** The Kanban column of a linked card. */ card?: string | null }

export interface LevelViewOptions {
  whole: WholeWhiteboard; boardId: string | null;
  describe(node: WhiteboardNode): ViewedBox;
  /** Boxes that never leave this device. */
  kept?(node: WhiteboardNode): boolean;
  /** Nobody can put anything into an area of a team. */
  columnsOnly?: boolean;
}

const clip = (value: string, limit: number) => value.length <= limit ? value : value.slice(0, Math.max(0, limit - 1)).replace(/[\uD800-\uDBFF]$/, '') + '…';
const clean = (text: string) => !scanModelContext([{ field: '', text }]).length;

/** What an agent gets to see of one level: its boxes with their places, and below them what the inner whiteboards hold.
 * It never learns an ID of the project. The short names here lead back to them. */
export function whiteboardLevelView({ whole, boardId, describe, kept, columnsOnly }: LevelViewOptions) {
  const ids = new Map<string, string>(), names = new Map<string, string>(), cut = new Set<string>();
  let withheld = 0, left = 0, boxes = 0, areas = 0;
  const name = (short: string, id: string) => { ids.set(short, id); names.set(id, short); return short; };
  const open = whiteboardLevel(whole, boardId);

  function targets({ sections = [] }: WhiteboardSnapshot, places: boolean) {
    return sections.filter(section => clean(section.title)).map(section => ({
      ...((section.layout === 'column' || !columnsOnly) && { id: name('S' + ++areas, section.id) }), kind: section.layout === 'column' ? 'column' : 'area', title: section.title,
      ...(places && { at: [section.x, section.y, section.width, section.height].map(Math.round) }) }));
  }
  function rows(level: WhiteboardSnapshot, each: number, places: boolean) {
    const columns = new Set(level.sections?.filter(section => section.layout === 'column').map(section => section.id));
    return level.nodes.flatMap(node => {
      const { title, text, card } = describe(node);
      if (kept?.(node) || !clean(title + '\n' + text)) { withheld++; return []; }
      const heading = clip(title, Math.min(120, each)), room = each - heading.length;
      const excerpt = room > 12 ? clip(text, room) : '';
      if (excerpt !== text) cut.add(node.id);
      const { x, y, width, height } = whiteboardPlace(node);
      const section = node.sectionId ? names.get(node.sectionId) : undefined;
      return [{ id: name('B' + ++boxes, node.id), title: heading, ...(excerpt && { text: excerpt }), ...(node.planState === 'draft' && { draft: true }),
        ...(card && clean(card) && { card: clip(card, 60) }), ...(node.subBoard && { whiteboard: true }), ...(section && { in: section }),
        ...(places && !columns.has(node.sectionId ?? '') && { at: [x, y, width, height] }) }];
    });
  }
  const links = ({ edges }: WhiteboardSnapshot) => edges.flatMap(edge => {
    const [from, to] = [names.get(edge.sourceId), names.get(edge.targetId)];
    return from && to ? [[from, to, ...(clean(edge.label) && edge.label ? [clip(edge.label, 120)] : [])]] : [];
  }).slice(0, MAX_LINKS);
  const share = (room: number, count: number, most: number) => Math.max(LEAST, Math.min(most, Math.floor(room / Math.max(1, count))));

  const canvas = { areas: targets(open, true), boxes: rows(open, share(OPEN_ROOM, open.nodes.length, MOST), true), links: links(open) };

  // One level after the other, so that what lies closest to the open whiteboard goes first.
  const boards = open.nodes.filter(node => node.subBoard), levels: Array<{ node: WhiteboardNode; level: WhiteboardSnapshot }> = [];
  for (const node of boards) {
    const level = whiteboardLevel(whole, node.id);
    levels.push({ node, level });
    boards.push(...level.nodes.filter(item => item.subBoard && !boards.includes(item)));
  }
  let room = Math.floor(INNER_ROOM / LEAST);
  const each = share(INNER_ROOM, levels.reduce((sum, { level }) => sum + level.nodes.length, 0), MOST_INSIDE);
  const inner = levels.flatMap(({ node, level }) => {
    const id = names.get(node.id);
    // Its own box is not there, so nobody could say where this lies.
    if (!id) { left += level.nodes.length; return []; }
    const fitting = level.nodes.slice(0, room);
    left += level.nodes.length - fitting.length; room -= fitting.length;
    const found = targets(level, false);
    return [{ inside: id, title: clip(describe(node).title, 120), ...(found.length && { areas: found }), boxes: rows({ ...level, nodes: fitting }, each, false), links: links(level),
      ...(fitting.length < level.nodes.length && { more: level.nodes.length - fitting.length }) }];
  });

  return { canvas, inner, cut, withheld, left, open: open.nodes.filter(node => names.has(node.id)).map(node => node.id),
    resolve: (short: string) => ids.get(short), alias: (id: string) => names.get(id) ?? '?' };
}
