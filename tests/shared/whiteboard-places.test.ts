import { describe, expect, it } from 'vitest';
import type { WhiteboardNode, WhiteboardSection, WhiteboardSnapshot } from '../../src/shared/types';
import { BOARD_TILE, cardBoxHeight, cardSpot, newBoxSpot, type Rect } from '../../src/shared/whiteboard-places';
import { WHITEBOARD_COLUMN_GAP, WHITEBOARD_COLUMN_PADDING, WHITEBOARD_MAX_POSITION } from '../../src/shared/whiteboard-geometry';

let next = 0;
const box = (x: number, y: number, extra: Partial<WhiteboardNode> = {}) => ({ id: 'n' + ++next, projectId: 'p', title: 'Box', x, y, width: 288, height: 120, ...extra }) as WhiteboardNode;
const area = (extra: Partial<WhiteboardSection> = {}) => ({ id: 'area', projectId: 'p', title: 'Bereich', x: 1_000, y: 0, width: 700, height: 500, ...extra }) as WhiteboardSection;
const board = (nodes: WhiteboardNode[] = [], sections: WhiteboardSection[] = []): WhiteboardSnapshot => ({ nodes, sections, edges: [] });
const card = { title: 'Startseite prüfen' };
const rect = (spot: { x: number; y: number; width: number }): Rect => ({ x: spot.x, y: spot.y, width: spot.width, height: cardBoxHeight(card.title) });
const meet = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const placed = (spot: ReturnType<typeof cardSpot>) => box(spot.x, spot.y, { width: spot.width, height: null, title: card.title,
  sectionId: spot.sectionId, ...(spot.boardId && { boardId: spot.boardId }), reference: { kind: 'card', cardId: 'c' + next } });

describe('a place for a card on the whiteboard', () => {
  it('centres the card on the wanted point when there is room', () => {
    const spot = cardSpot(board(), card, { boardId: null, near: { x: 400, y: 300 } });
    expect(spot).toMatchObject({ x: 400 - 144, y: Math.round(300 - cardBoxHeight(card.title) / 2), width: 288 });
    expect(spot.sectionId).toBeUndefined();
    expect(spot.boardId).toBeUndefined();
  });

  it('never covers a box, a line or an area, also for many cards in a row', () => {
    const state = board([box(300, 200), box(0, 0)], [area()]);
    const lines = [{ x1: 250, y1: 500, x2: 600, y2: 520 }];
    for (let i = 0; i < 40; i++) {
      const spot = cardSpot({ ...state, lines: lines as never }, card, { boardId: null, near: { x: 400, y: 300 } });
      const taken: Rect[] = [...state.nodes.map(node => ({ x: node.x, y: node.y, width: node.width!, height: node.height ?? cardBoxHeight(node.title) })),
        area(), { x: 250, y: 500, width: 350, height: 20 }];
      expect(taken.filter(item => meet(item, rect(spot)))).toEqual([]);
      state.nodes.push(placed(spot));
    }
    // Close to the wanted point, not in one endless row.
    expect(Math.max(...state.nodes.map(node => Math.abs(node.x - 400)))).toBeLessThan(2_400);
  });

  it('fills an area from the top left and stays inside it', () => {
    const state = board([], [area()]);
    const spots = Array.from({ length: 4 }, () => {
      const spot = cardSpot(state, card, { boardId: null, sectionId: 'area' });
      state.nodes.push(placed(spot));
      return spot;
    });
    expect(spots.every(spot => spot.sectionId === 'area' && spot.x >= 1_000 && spot.x + spot.width <= 1_700
      && spot.y >= 40 && spot.y + cardBoxHeight(card.title) <= 500)).toBe(true);
    expect(new Set(spots.map(spot => spot.y)).size).toBe(2);
    expect(spots[0]!.y).toBe(spots[1]!.y);
  });

  it('puts the card beside a full area instead of on top of its boxes', () => {
    const full = area({ width: 340, height: 220 });
    const spot = cardSpot(board([box(1_018, 64, { sectionId: 'area', height: 140 })], [full]), card, { boardId: null, sectionId: 'area' });
    expect(spot.sectionId).toBeUndefined();
    expect(meet(rect(spot), full)).toBe(false);
    expect(Math.abs(spot.x - full.x)).toBeLessThan(800);
  });

  it('makes the box as narrow as a narrow area needs', () => {
    const spot = cardSpot(board([], [area({ width: 260 })]), card, { boardId: null, sectionId: 'area' });
    expect(spot).toMatchObject({ sectionId: 'area' });
    expect(spot.x + spot.width).toBeLessThanOrEqual(1_260);
  });

  it('uses the area or the column that lies under the wanted point', () => {
    expect(cardSpot(board([], [area()]), card, { boardId: null, near: { x: 1_300, y: 250 } }).sectionId).toBe('area');
    // The later one is drawn on top.
    const inner = area({ id: 'inner', x: 1_100, y: 100, width: 400, height: 300 });
    expect(cardSpot(board([], [area(), inner]), card, { boardId: null, near: { x: 1_300, y: 250 } }).sectionId).toBe('inner');
    const column = area({ id: 'column', layout: 'column', width: 372, height: 300 });
    const member = box(1_016, 52, { sectionId: 'column', height: 100 });
    expect(cardSpot(board([member], [column]), card, { boardId: null, near: { x: 1_100, y: 200 } }))
      .toMatchObject({ sectionId: 'column', x: 1_000 + WHITEBOARD_COLUMN_PADDING, y: 152 + WHITEBOARD_COLUMN_GAP, width: 372 - 2 * WHITEBOARD_COLUMN_PADDING });
  });

  it('passes over areas where only columns take cards in', () => {
    const near = { x: 1_100, y: 200 }, column = area({ id: 'column', layout: 'column', width: 372, height: 300 });
    expect(cardSpot(board([], [area()]), card, { boardId: null, near, columnsOnly: true }).sectionId).toBeUndefined();
    expect(cardSpot(board([], [column, area()]), card, { boardId: null, near, columnsOnly: true }).sectionId).toBe('column');
  });

  it('looks only at the level the card goes to', () => {
    const inside = box(40, 40, { boardId: 'sub' });
    const spot = cardSpot(board([box(-104, -66), inside]), card, { boardId: 'sub', near: { x: 400, y: 100 } });
    expect(spot).toMatchObject({ boardId: 'sub' });
    expect(meet(rect(spot), { x: 40, y: 40, width: 288, height: 120 })).toBe(false);
  });

  it('starts at the top left of a level when no point is wanted', () => {
    expect(cardSpot(board(), card, { boardId: 'sub' })).toMatchObject({ x: 40, y: 40, boardId: 'sub' });
    const spot = cardSpot(board([box(500, 700, { boardId: 'sub' })]), card, { boardId: 'sub' });
    expect(Math.abs(spot.x - 500) + Math.abs(spot.y - 700)).toBeLessThan(700);
  });

  it('stays within the coordinates the whiteboard can save', () => {
    const spot = cardSpot(board(), card, { boardId: null, near: { x: WHITEBOARD_MAX_POSITION + 50, y: -WHITEBOARD_MAX_POSITION - 50 } });
    expect(Math.abs(spot.x)).toBeLessThanOrEqual(WHITEBOARD_MAX_POSITION);
    expect(Math.abs(spot.y)).toBeLessThanOrEqual(WHITEBOARD_MAX_POSITION);
  });
});

describe('a place for a new box on the whiteboard', () => {
  const tile = (x = 400 - BOARD_TILE.width / 2, y = 300 - BOARD_TILE.height / 2) => ({ x, y, ...BOARD_TILE });
  const near = { x: 400, y: 300 };
  const at = (spot: { x: number; y: number }) => ({ ...tile(), ...spot });

  it('leaves the box where it is wanted while nothing lies there', () => {
    expect(newBoxSpot(board([box(600, 300)]), tile(), { boardId: null, near })).toBe(null);
    // Boxes of another level are not in the way.
    expect(newBoxSpot(board([box(300, 250, { boardId: 'sub' })]), tile(), { boardId: null, near })).toBe(null);
  });

  it('goes to the closest free place instead of on top of a box, again and again', () => {
    const state = board([box(280, 250), box(-60, 250)], [area({ x: 0, y: 700 })]), lines = [{ x1: 620, y1: 200, x2: 900, y2: 420 }];
    for (let i = 0; i < 20; i++) {
      const spot = newBoxSpot({ ...state, lines: lines as never }, tile(), { boardId: null, near })!;
      const taken: Rect[] = [...state.nodes.map(node => ({ x: node.x, y: node.y, width: node.width!, height: node.height! })), area({ x: 0, y: 700 }), { x: 620, y: 200, width: 280, height: 220 }];
      expect(taken.filter(item => meet(item, at(spot)))).toEqual([]);
      if (!i) expect(Math.hypot(spot.x - tile().x, spot.y - tile().y)).toBeLessThan(260);
      state.nodes.push(box(spot.x, spot.y, BOARD_TILE));
    }
  });

  it('counts the size a box has on the canvas, not only the saved one', () => {
    const long = box(300, -340, { width: null, height: null }), state = board([long]);
    expect(newBoxSpot(state, tile(), { boardId: null, near })).toBe(null);
    const sizes = new Map([[long.id, { width: 260, height: 620 }]]);
    const spot = newBoxSpot(state, tile(), { boardId: null, near, sizes })!;
    expect(meet(at(spot), { x: 300, y: -340, width: 260, height: 620 })).toBe(false);
  });

  it('knows how large an inner whiteboard is before the canvas has measured it', () => {
    const inner = box(tile().x - 250, tile().y, { width: null, height: null, subBoard: true });
    // It is wider than a plain box and does not grow with a text.
    expect(newBoxSpot(board([inner]), tile(), { boardId: null, near })).not.toBe(null);
    expect(newBoxSpot(board([{ ...inner, x: tile().x, y: tile().y - 140 }]), tile(), { boardId: null, near })).toBe(null);
  });

  it('stays in the area it is meant for, and goes beside it once that is full', () => {
    const wanted = tile(1_018, 64), into = { boardId: null, sectionId: 'area' };
    const state = board([box(1_018, 64, { sectionId: 'area', width: 264, height: 116 })], [area()]);
    const spot = newBoxSpot(state, wanted, into)!;
    expect(spot.sectionId).toBe('area');
    expect(meet(at(spot), { x: 1_018, y: 64, width: 264, height: 116 })).toBe(false);
    expect(spot.x + BOARD_TILE.width).toBeLessThanOrEqual(1_700);
    const full = area({ width: 340, height: 220 });
    const beside = newBoxSpot(board(state.nodes, [full]), wanted, into)!;
    expect(beside.sectionId).toBeUndefined();
    expect(meet(at(beside), full)).toBe(false);
  });
});
