import { describe, expect, it } from 'vitest';
import type { WhiteboardNode, WhiteboardSection, WhiteboardSnapshot } from '../../src/shared/types';
import { cardPlaceChanges, MAX_SUGGESTED_CARDS, type CardPlaceGroup } from '../../src/shared/whiteboard-card-places';
import { MAX_WHITEBOARD_CHANGES, type WhiteboardChange } from '../../src/shared/whiteboard-changes';
import { cardBoxHeight, type Rect } from '../../src/shared/whiteboard-places';

const box = (id: string, x: number, y: number, extra: Partial<WhiteboardNode> = {}) => ({ id, projectId: 'p', title: id, description: '', x, y, width: 200, height: 100,
  shape: 'card', createdAt: '', updatedAt: '', ...extra }) as WhiteboardNode;
const area = (id: string, extra: Partial<WhiteboardSection> = {}) => ({ id, projectId: 'p', title: id, x: 0, y: 0, width: 700, height: 800, createdAt: '', updatedAt: '', ...extra }) as WhiteboardSection;
const column = (id: string, extra: Partial<WhiteboardSection> = {}) => area(id, { layout: 'column', width: 372, height: 180, ...extra });
const board = (nodes: WhiteboardNode[] = [], sections: WhiteboardSection[] = []): WhiteboardSnapshot => ({ nodes, edges: [], sections });
const waiting = (count: number) => new Map(Array.from({ length: count }, (_, i) => ['c' + i, { title: 'Karte ' + i }]));
const ids = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => 'c' + (from + i));
const fresh = (title: string, cardIds: string[]): CardPlaceGroup => ({ place: { kind: 'new', title }, reason: '', cardIds });
const into = (kind: 'section' | 'board', id: string, cardIds: string[]): CardPlaceGroup => ({ place: { kind, id }, reason: '', cardIds });
const areas = (changes: WhiteboardChange[]) => changes.filter(change => change.kind === 'create-section');
const boxes = (changes: WhiteboardChange[]) => changes.filter(change => change.kind === 'create-node');
const apart = (a: Rect, b: Rect) => a.x >= b.x + b.width || b.x >= a.x + a.width || a.y >= b.y + b.height || b.y >= a.y + a.height;

describe('places for waiting cards', () => {
  it('makes a column for every new topic, one beside the other, and stacks its cards', () => {
    const changes = cardPlaceChanges([fresh('Bezahlen', ['c0', 'c1']), fresh('Konto', ['c2'])], board(), null, waiting(3));
    const [pay, account] = areas(changes);
    expect(pay).toMatchObject({ title: 'Bezahlen', x: 40, y: 40, layout: 'column' });
    expect(account).toMatchObject({ title: 'Konto', x: 40 + 372 + 40, y: 40, layout: 'column' });
    expect(boxes(changes)).toMatchObject([
      { cardId: 'c0', title: 'Karte 0', x: 56, y: 92, width: 340, sectionId: pay!.id },
      { cardId: 'c1', title: 'Karte 1', x: 56, y: 92 + 110 + 12, width: 340, sectionId: pay!.id },
      { cardId: 'c2', title: 'Karte 2', sectionId: account!.id },
    ]);
    // The set is saved in this order, so an area is there before its boxes.
    expect(changes.findIndex(change => change.id === pay!.id)).toBeLessThan(changes.findIndex(change => 'cardId' in change && change.cardId === 'c0'));
  });

  it('puts new topics to the right of what is there, on the level the person sees', () => {
    const inside = board([box('shop', 0, 0, { subBoard: true }), box('note', 100, -200, { boardId: 'shop' }), box('far', 9_000, 0)]);
    const changes = cardPlaceChanges([fresh('Versand', ['c0'])], inside, 'shop', waiting(1));
    expect(areas(changes)).toMatchObject([{ x: 100 + 200 + 40, y: -200, boardId: 'shop' }]);
    expect(boxes(changes)).toMatchObject([{ boardId: 'shop' }]);
  });

  it('uses columns, areas and sub-boards that exist', () => {
    const whole = board([box('member', 1_016, 52, { sectionId: 'column' }), box('shop', 3_000, 0, { subBoard: true })],
      [column('column', { x: 1_000 }), area('area', { x: 2_000 }), column('inner', { boardId: 'shop' })]);
    const changes = cardPlaceChanges([into('board', 'shop', ['c0']), into('section', 'area', ['c1', 'c2']), into('section', 'column', ['c3']), into('section', 'inner', ['c4'])], whole, null, waiting(5));
    expect(areas(changes)).toEqual([]);
    const placed = new Map(boxes(changes).map(change => [change.cardId, change]));
    expect(placed.get('c0')).toMatchObject({ boardId: 'shop' });
    expect(placed.get('c0')!.sectionId).toBeUndefined();
    expect(placed.get('c1')).toMatchObject({ sectionId: 'area', x: 2_018 });
    expect(placed.get('c2')).toMatchObject({ sectionId: 'area' });
    expect(placed.get('c3')).toMatchObject({ sectionId: 'column', y: 52 + 100 + 12 });
    expect(placed.get('c4')).toMatchObject({ sectionId: 'inner', boardId: 'shop' });
  });

  it('continues in another column when one is full', () => {
    const changes = cardPlaceChanges([fresh('Bezahlen', ids(0, 20))], board(), null, waiting(20));
    expect(areas(changes).map(change => change.title)).toEqual(['Bezahlen', 'Bezahlen (2)']);
    const [first, second] = areas(changes).map(({ id }) => boxes(changes).filter(change => change.sectionId === id).length);
    expect([first, second]).toEqual([14, 6]);
    const full = board(Array.from({ length: 14 }, (_, i) => box('b' + i, 16, 52 + i * 122, { sectionId: 'old', height: null })), [column('old', { title: 'Konto', height: 1_764 }), column('next', { title: 'Konto (2)', x: 500 })]);
    expect(cardPlaceChanges([into('section', 'old', ['c0'])], full, null, waiting(1))).toMatchObject([{ kind: 'create-node', sectionId: 'next' }]);
  });

  it('continues beside an area without room, so its cards stay together under its name', () => {
    const changes = cardPlaceChanges([into('section', 'Konto', ids(0, 5))], board([box('note', 20, 80, { sectionId: 'Konto' })], [area('Konto', { width: 360, height: 420 })]), null, waiting(5));
    const [more] = areas(changes);
    expect(more).toMatchObject({ title: 'Konto (2)', x: 360 + 40, y: 0, layout: 'column' });
    expect(boxes(changes).map(change => change.sectionId)).toEqual(['Konto', ...Array(4).fill(more!.id)]);
    // An area on another level continues there.
    expect(areas(cardPlaceChanges([into('section', 'in', ids(0, 2))], board([box('shop', 0, 0, { subBoard: true })], [area('in', { width: 320, height: 240, boardId: 'shop' })]), null, waiting(2))))
      .toMatchObject([{ title: 'in (2)', boardId: 'shop' }]);
  });

  it('fills the column it continued in before it starts another one', () => {
    const many = (id: string, n: number, x: number) => Array.from({ length: n }, (_, i) => box(id + i, x + 16, 52 + i * 122, { sectionId: id, height: null }));
    const whole = board([...many('Phase 1', 14, 0), ...many('Phase 1 (2)', 13, 400), ...many('Phase 2', 1, 800)],
      [column('Phase 1', { height: 1_764 }), column('Phase 1 (2)', { x: 400, height: 1_642 }), column('Phase 2', { x: 800 }), column('Phase 1 (3)', { boardId: 'shop' })]);
    const changes = cardPlaceChanges([into('section', 'Phase 1', ids(0, 3))], whole, null, waiting(3));
    // Another phase is another topic, and another level is another place.
    expect(areas(changes).map(change => change.title)).toEqual(['Phase 1 (4)']);
    expect(boxes(changes).map(change => change.sectionId)).toEqual(['Phase 1 (2)', areas(changes)[0]!.id, areas(changes)[0]!.id]);
  });

  it('leaves room for columns that grow in the same step, and for free lines', () => {
    const whole = { ...board([box('shop', 0, 0, { subBoard: true })], [column('inner', { boardId: 'shop' })]), lines: [{ x1: 900, y1: -80, x2: 100, y2: 0, boardId: 'shop' }] as never };
    const changes = cardPlaceChanges([into('board', 'shop', ids(0, 12)), into('section', 'inner', ids(12, 24)), fresh('Versand', ['c24'])], whole, 'shop', waiting(25));
    const loose = boxes(changes).filter(change => !change.sectionId).map(change => ({ x: change.x, y: change.y, width: change.width!, height: cardBoxHeight(change.title) }));
    expect(loose).toHaveLength(12);
    const inner = { x: 0, y: 0, width: 372, height: 52 + 12 * 122 - 12 + 16 };
    expect(loose.every(rect => apart(rect, inner))).toBe(true);
    expect(areas(changes)).toMatchObject([{ x: 900 + 40, y: -80 }]);
  });

  it('shortens a title to what a box can hold', () => {
    expect(boxes(cardPlaceChanges([fresh('Konto', ['long'])], board(), null, new Map([['long', { title: ' ' + 'x'.repeat(130) }]])))[0]!.title).toBe('x'.repeat(120));
  });

  it('covers nothing, also for as many cards as one suggestion can hold', () => {
    const whole = board([box('note', 0, 1_300, { height: 400 }), box('shop', 0, 900, { subBoard: true })], [area('area', { width: 340, height: 400 }), column('column', { x: 400 })]);
    const changes = cardPlaceChanges([into('section', 'area', ids(0, 10)), into('board', 'shop', ids(10, 20)), into('section', 'column', ids(20, 40)), fresh('Neu', ids(40, 80))],
      whole, null, waiting(MAX_SUGGESTED_CARDS));
    expect(boxes(changes)).toHaveLength(MAX_SUGGESTED_CARDS);
    const drawn = boxes(changes).map(change => ({ at: change.boardId ?? null, inside: change.sectionId, x: change.x, y: change.y, width: change.width!, height: change.sectionId && change.sectionId !== 'area' ? 110 : cardBoxHeight(change.title) }));
    for (const [i, item] of drawn.entries()) {
      for (const other of drawn.slice(i + 1)) if (other.at === item.at) expect(apart(item, other)).toBe(true);
      if (!item.at) expect(apart(item, { x: 0, y: 1_300, width: 200, height: 400 })).toBe(true);
      // A box that found no room in its area lies beside every other area.
      if (!item.at && !item.inside) for (const section of [...whole.sections!, ...areas(changes)]) expect(apart(item, { width: 372, height: 1_764, ...section })).toBe(true);
    }
  });

  it('leaves out cards and places that are gone, and topics without a card', () => {
    const changes = cardPlaceChanges([into('section', 'gone', ['c0']), into('board', 'box', ['c0']), fresh('Leer', ['old']), fresh('Konto', ['c1', 'c1', 'old']), fresh('Doppelt', ['c1'])],
      board([box('box', 0, 0)]), null, waiting(2));
    expect(areas(changes).map(change => change.title)).toEqual(['Konto']);
    expect(boxes(changes).map(change => change.cardId)).toEqual(['c1']);
  });

  it('stays within what can be saved at once', () => {
    const full = (n: number) => Array.from({ length: n ? 14 : 13 }, (_, i) => box(`b${n}-${i}`, n * 400 + 16, 52 + i * 122, { sectionId: 's' + n, height: null }));
    const sections = Array.from({ length: 60 }, (_, n) => column('s' + n, { x: n * 400, height: 1_764 }));
    const changes = cardPlaceChanges(sections.map((section, i) => into('section', section.id, ['c' + i])), board(sections.flatMap((_, n) => full(n)), sections), null, waiting(60));
    // One box needs no column, 49 bring one along. The next pair would be one change too many.
    expect(changes).toHaveLength(MAX_WHITEBOARD_CHANGES - 1);
    for (const section of areas(changes)) expect(boxes(changes).some(change => change.sectionId === section.id)).toBe(true);
  });
});
