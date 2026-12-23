import { describe, expect, it } from 'vitest';
import { sketchBoxIds, sketchChanges } from '../../src/renderer/chat-sketch-layout';
import type { ChatSketch } from '../../src/shared/chat-sketch';
import { MAX_WHITEBOARD_CHANGES } from '../../src/shared/whiteboard-changes';
import { whiteboardColumnNodeSize } from '../../src/shared/whiteboard-geometry';

const sketch = (count: number, ...lines: [number, number][]): ChatSketch => ({ boxes: Array.from({ length: count }, (_, i) => ({ title: 'B' + i, text: '', shape: 'step' })),
  lines: lines.map(([from, to]) => ({ from, to, label: '' })) });
const empty = { nodes: [], sections: [] };
function placed(drawing: ChatSketch, board: Parameters<typeof sketchChanges>[1] = empty) {
  const changes = sketchChanges({ title: 'Plan', body: 'Warum', sketch: drawing }, board);
  const nodes = changes.flatMap(change => change.kind === 'create-node' ? [change] : []);
  return { changes, heading: nodes[0]!, boxes: nodes.slice(1), edges: changes.flatMap(change => change.kind === 'create-edge' ? [change] : []) };
}
const overlaps = (nodes: { x: number; y: number }[]) => nodes.some((a, i) => nodes.some((b, j) => j > i && Math.abs(a.x - b.x) < whiteboardColumnNodeSize({}).width + 40
  && Math.abs(a.y - b.y) < whiteboardColumnNodeSize({}).height + 40));

/** Lines whose straight way from box to box runs through a box that has nothing to do with it. */
function crossed({ boxes, edges }: ReturnType<typeof placed>) {
  const { width, height } = whiteboardColumnNodeSize({});
  const middle = (id: string) => { const box = boxes.find(item => item.id === id)!; return { x: box.x + width / 2, y: box.y + height / 2 }; };
  return edges.filter(edge => {
    const from = middle(edge.sourceId), to = middle(edge.targetId);
    return boxes.some(box => box.id !== edge.sourceId && box.id !== edge.targetId && Array.from({ length: 201 }, (_, i) => i / 200)
      .some(part => Math.abs(from.x + (to.x - from.x) * part - box.x - width / 2) < width / 2 && Math.abs(from.y + (to.y - from.y) * part - box.y - height / 2) < height / 2));
  }).length;
}

describe('placing a sketch from the chat', () => {
  it.each([
    ['a way back past a decision', sketch(6, [0, 1], [1, 2], [2, 3], [2, 4], [3, 5], [4, 1])],
    ['a shortcut past two steps', sketch(4, [0, 1], [1, 2], [2, 3], [0, 3])],
    ['a circle', sketch(4, [0, 1], [1, 2], [2, 3], [3, 0])],
    ['two ways back', sketch(6, [0, 1], [1, 2], [2, 3], [3, 4], [4, 1], [5, 2], [3, 5])],
  ])('leads no line through another box in %s', (_name, drawing) => {
    const result = placed(drawing);
    expect(crossed(result)).toBe(0);
    expect(overlaps(result.boxes)).toBe(false);
  });

  it('puts the title above the boxes and connects them with arrows', () => {
    const { heading, boxes, edges } = placed(sketch(3, [0, 1], [1, 2]));
    expect(heading).toMatchObject({ title: 'Plan', description: 'Warum', shape: 'text', x: 40, y: 40 });
    expect(boxes.every(box => box.y > heading.y)).toBe(true);
    expect(edges.map(({ sourceId, targetId, endMarker }) => [sourceId, targetId, endMarker])).toEqual([[boxes[0]!.id, boxes[1]!.id, 'arrow'], [boxes[1]!.id, boxes[2]!.id, 'arrow']]);
    expect(new Set([heading, ...boxes, ...edges].map(item => item.id)).size).toBe(6);
  });

  it('follows the lines, places alternatives side by side and ignores a line that leads back', () => {
    const { boxes } = placed(sketch(5, [0, 1], [1, 2], [1, 3], [2, 4], [3, 4], [4, 0]));
    const along = boxes[4]!.x !== boxes[0]!.x && boxes[4]!.y === boxes[0]!.y ? 'x' as const : 'y' as const, beside = along === 'x' ? 'y' : 'x';
    const [start, choice, yes, no, end] = boxes.map(box => box[along]);
    expect([start! < choice!, choice! < yes!, yes === no, no! < end!]).toEqual([true, true, true, true]);
    expect(boxes[2]![beside]).not.toBe(boxes[3]![beside]);
  });

  it('moves only what is in the way, and keeps the left edge under the title', () => {
    // Only the last three boxes have to do with the shortcut from the fourth to the sixth.
    const chain = placed(sketch(6, [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [3, 5]));
    const lanes = chain.boxes.map(box => box.x);
    expect(crossed(chain)).toBe(0);
    expect(new Set(lanes.slice(0, 3)).size).toBe(1);
    expect(lanes.filter(lane => lane !== lanes[0])).toHaveLength(1);
    const back = placed(sketch(6, [0, 1], [1, 2], [2, 3], [2, 4], [3, 5], [4, 1]));
    for (const { boxes, heading } of [chain, back]) expect(Math.min(...boxes.map(box => box.x))).toBe(heading.x);
  });

  it('stacks many alternatives instead of drawing one very wide row', () => {
    const { boxes } = placed(sketch(12, ...Array.from({ length: 11 }, (_, i): [number, number] => [0, i + 1])));
    expect(new Set(boxes.slice(1).map(box => box.x)).size).toBe(1);
    expect(boxes[1]!.x).toBeGreaterThan(boxes[0]!.x);
  });

  it('puts a shared step in the middle of its alternatives when no line leads back', () => {
    const { boxes } = placed(sketch(5, [0, 1], [1, 2], [1, 3], [2, 4], [3, 4]));
    const beside = boxes[2]!.y === boxes[3]!.y ? 'x' as const : 'y' as const;
    for (const shared of [0, 1, 4]) expect(boxes[shared]![beside]).toBe((boxes[2]![beside] + boxes[3]![beside]) / 2);
  });

  it.each([['a long chain', sketch(12, ...Array.from({ length: 11 }, (_, i): [number, number] => [i, i + 1]))], ['many alternatives', sketch(12, ...Array.from({ length: 11 }, (_, i): [number, number] => [0, i + 1]))],
    ['loose notes', sketch(9)], ['a mix', sketch(9, [0, 1], [1, 2], [5, 6])], ['a circle', sketch(4, [0, 1], [1, 2], [2, 3], [3, 0])]])('keeps %s readable without overlaps', (_name, drawing) => {
    const { boxes, changes } = placed(drawing);
    expect(boxes).toHaveLength(drawing.boxes.length);
    expect(overlaps(boxes)).toBe(false);
    const width = Math.max(...boxes.map(box => box.x)) - Math.min(...boxes.map(box => box.x)), height = Math.max(...boxes.map(box => box.y)) - Math.min(...boxes.map(box => box.y));
    expect(Math.max(width / 1.6, height)).toBeLessThan(2_700);
    expect(changes.length).toBeLessThanOrEqual(MAX_WHITEBOARD_CHANGES);
  });

  it('starts below everything that is already on the whiteboard', () => {
    const { heading, boxes } = placed(sketch(2, [0, 1]), { nodes: [{ x: -300, y: 100, width: null, height: 500 }], sections: [{ x: 0, y: 200, width: 400, height: 900 }] });
    expect(heading.x).toBe(-300);
    expect(heading.y).toBeGreaterThanOrEqual(1_100 + 40);
    expect(Math.min(...boxes.map(box => box.y))).toBeGreaterThan(heading.y);
  });

  it('gives the drawing below one answer the same boxes each time, and every other one new boxes', () => {
    const request = { title: 'Plan', body: '', sketch: sketch(3, [0, 1]) }, replyId = '11111111-2222-4333-8444-ffffffffffff';
    const ids = (from?: string) => sketchChanges({ ...request, replyId: from }, empty).flatMap(change => change.kind === 'create-node' ? [change.id] : []);
    expect(ids(replyId)).toEqual(['000000000000', '000000000001', '000000000002', '000000000003'].map(end => replyId.slice(0, -12) + end));
    expect(ids(replyId)).toEqual(ids(replyId));
    expect(sketchBoxIds({ ...request, replyId })).toEqual(ids(replyId));
    expect(ids(replyId.replace('1', '2')).some(id => ids(replyId).includes(id))).toBe(false);
    expect(ids().some(id => ids().includes(id))).toBe(false);
    expect(sketchBoxIds(request)).toEqual([]);
  });
});

describe('boxes that stand for cards', () => {
  const drawing: ChatSketch = { boxes: [{ title: 'Start', text: '', shape: 'step' }, { title: 'Alter Titel', text: 'Doppelt', shape: 'card', cardId: 'slot' }, { title: 'Ende', text: 'Kurz.', shape: 'step' }],
    lines: [{ from: 0, to: 1, label: '' }, { from: 1, to: 2, label: 'dann' }] };
  const cards = new Map([['slot', 'Münzschlitz bauen'], ['long', 'x'.repeat(150)]]);
  const card = (cardId: string, extra: object = {}) => ({ id: 'box-' + cardId, x: 900, y: 40, width: null, height: null, reference: { kind: 'card' as const, cardId }, ...extra });
  const change = (sketch: ChatSketch, nodes: Parameters<typeof sketchChanges>[1]['nodes'] = [], open: ReadonlyMap<string, string> | undefined = cards, edges: { sourceId: string; targetId: string }[] = []) => {
    const changes = sketchChanges({ title: 'Plan', body: '', sketch }, { nodes, edges }, open);
    return { changes, boxes: changes.flatMap(item => item.kind === 'create-node' ? [item] : []), edges: changes.flatMap(item => item.kind === 'create-edge' ? [item] : []) };
  };

  it('places the card itself, under the title it has now', () => {
    const { boxes, edges } = change(drawing);
    expect(boxes.map(({ title, description, shape, cardId }) => [title, description, shape, cardId])).toEqual([['Plan', '', 'text', undefined], ['Start', '', 'step', undefined], ['Münzschlitz bauen', '', 'card', 'slot'], ['Ende', 'Kurz.', 'step', undefined]]);
    expect(edges.map(edge => [edge.sourceId, edge.targetId])).toEqual([[boxes[1]!.id, boxes[2]!.id], [boxes[2]!.id, boxes[3]!.id]]);
    expect(change({ ...drawing, boxes: drawing.boxes.map(item => ({ ...item, ...(item.cardId && { cardId: 'long' }) })) }).boxes[2]!.title).toHaveLength(120);
  });

  it('leads the lines to the box that a card already has, and orders the new ones as if it stood between them', () => {
    const { boxes, edges } = change(drawing, [card('slot')]);
    expect(boxes.map(box => box.title)).toEqual(['Plan', 'Start', 'Ende']);
    expect(edges.map(edge => [edge.sourceId, edge.targetId, edge.label])).toEqual([[boxes[1]!.id, 'box-slot', ''], ['box-slot', boxes[2]!.id, 'dann']]);
    const [, start, end] = boxes;
    expect([end!.x - start!.x, end!.y - start!.y].filter(Boolean)).toEqual([expect.any(Number)]);
    expect(Math.max(end!.x - start!.x, end!.y - start!.y)).toBeLessThan(400);
  });

  it('shows the card again where its only box lies inside another board', () => {
    expect(change(drawing, [card('slot', { boardId: 'inside', y: 5_000 })]).boxes.map(box => box.cardId)).toContain('slot');
    // What lies deeper takes no room up here.
    expect(change(drawing, [card('slot', { boardId: 'inside', y: 5_000 })]).boxes[0]!.y).toBe(40);
  });

  it.each([['a card that is archived or gone', new Map<string, string>()], ['a team server that cannot place cards', undefined]])('draws an ordinary box for %s', (_name, open) => {
    const { boxes } = change(drawing, [], open ?? new Map());
    expect(boxes[2]).toMatchObject({ title: 'Alter Titel' });
    expect(boxes[2]).not.toHaveProperty('cardId');
    // A box that is there can be connected anyway.
    expect(change(drawing, [card('slot')], open).edges[0]!.targetId).toBe('box-slot');
  });

  it('proposes only lines between cards that all have a box, and nothing when those are drawn too', () => {
    const both: ChatSketch = { boxes: [{ title: 'A', text: '', shape: 'card', cardId: 'slot' }, { title: 'B', text: '', shape: 'card', cardId: 'long' }], lines: [{ from: 0, to: 1, label: '' }, { from: 1, to: 0, label: '' }] };
    const nodes = [card('slot'), card('long')], line = { sourceId: 'box-slot', targetId: 'box-long' };
    expect(change(both, nodes).changes.map(item => item.kind)).toEqual(['create-edge', 'create-edge']);
    expect(change(both, nodes, cards, [line]).edges).toMatchObject([{ sourceId: 'box-long', targetId: 'box-slot' }]);
    expect(change(both, nodes, cards, [line, { sourceId: 'box-long', targetId: 'box-slot' }]).changes).toEqual([]);
  });

  it('makes room only for lines that are drawn between the new boxes', () => {
    const step = (title: string) => ({ title, text: '', shape: 'step' as const });
    // Start also leads to the end through the card, which stands elsewhere. No line runs through the middle.
    const { boxes: [, ...row] } = change({ boxes: [step('Start'), step('Mitte'), step('Ende'), { title: 'Karte', text: '', shape: 'card', cardId: 'slot' }],
      lines: [{ from: 0, to: 1, label: '' }, { from: 1, to: 2, label: '' }, { from: 0, to: 3, label: '' }, { from: 3, to: 2, label: '' }] }, [card('slot')]);
    expect(row.map(box => box.title)).toEqual(['Start', 'Mitte', 'Ende']);
    expect(Math.min(new Set(row.map(box => box.x)).size, new Set(row.map(box => box.y)).size)).toBe(1);
  });

  describe('beside boxes that are saved', () => {
    const { width, height } = whiteboardColumnNodeSize({});
    const steps = (count: number, ...lines: [number, number][]): ChatSketch => ({ boxes: [{ title: 'Karte', text: '', shape: 'card', cardId: 'slot' }, ...Array.from({ length: count }, (_, i) => ({ title: 'B' + i, text: '', shape: 'step' as const }))],
      lines: lines.map(([from, to]) => ({ from, to, label: '' })) });
    const at = (id: string, x: number, y: number) => ({ id, x, y, width: null, height: null });
    const column = [at('a', 0, 0), card('slot', { x: 0, y: 200 }), at('b', 0, 400), at('c', 0, 600)], row = [card('slot', { x: 0, y: 0 }), at('a', 340, 0), at('b', 680, 0), at('c', 1_020, 0)];
    const drawn = (saved: Parameters<typeof sketchChanges>[1]['nodes'], drawing: ChatSketch) => {
      const { boxes, edges } = change(drawing, saved), all = [...boxes, ...saved.map(item => ({ ...item, id: item.id! }))], middle = new Map(all.map(box => [box.id, { x: box.x + width / 2, y: box.y + height / 2 }]));
      const through = edges.flatMap(edge => { const from = middle.get(edge.sourceId)!, to = middle.get(edge.targetId)!; return all.filter(box => box.id !== edge.sourceId && box.id !== edge.targetId && Array.from({ length: 401 }, (_, i) => i / 400)
        .some(part => Math.abs(from.x + (to.x - from.x) * part - middle.get(box.id)!.x) < width / 2 && Math.abs(from.y + (to.y - from.y) * part - middle.get(box.id)!.y) < height / 2)).map(box => box.id); });
      return { through, overlapping: overlaps(all), boxes };
    };

    it.each([
      ['a card in the middle of a column', column, steps(2, [1, 2], [2, 0])],
      ['the first card of a column', [card('slot', { x: 0, y: 0 }), at('a', 0, 200), at('b', 0, 400)], steps(3, [0, 1], [1, 2], [1, 3])],
      ['the last card of a column', [at('a', 0, 0), at('b', 0, 200), card('slot', { x: 0, y: 400 })], steps(2, [0, 1], [1, 2])],
      ['the first card of a row', row, steps(2, [0, 1], [1, 2])],
      ['a card between others', [...column, at('d', 340, 0), at('e', 340, 400)], steps(1, [1, 0])],
      ['a card in a loose heap', [card('slot', { x: 425, y: 200 }), at('a', 255, 0), at('b', 85, 200), at('c', 425, 600)], steps(3, [3, 1], [3, 0], [0, 2])],
      ['a card past one that stands a little lower', [card('slot', { x: 580, y: 350 }), at('a', 0, 400), at('b', 870, 300)], steps(2, [0, 2])],
    ])('leads no line through another box to %s', (_name, saved, drawing) => {
      expect(drawn(saved, drawing)).toMatchObject({ through: [], overlapping: false });
    });

    it('hands over nothing but what the whiteboard takes', () => {
      const { boxes } = drawn(column, steps(2, [1, 2], [2, 0]));
      expect(boxes[0]!.x).toBeGreaterThan(222);
      expect(new Set(boxes.flatMap(box => Object.keys(box)))).toEqual(new Set(['kind', 'id', 'title', 'description', 'x', 'y', 'shape']));
    });

    it('stays below when no line leads to a saved box, and where every place is crossed as well', () => {
      expect(drawn(column, steps(2, [1, 2])).boxes[0]).toMatchObject({ x: 0, y: 810 });
      // The way there is free, although another place would be nearer.
      expect(drawn([at('a', 0, 0), card('slot', { x: 510, y: 200 })], steps(1, [0, 1])).boxes[0]).toMatchObject({ x: 0, y: 410 });
      const ring = [-340, 0, 340].flatMap(x => [-200, 0, 200].map(y => x || y ? at(`${x}/${y}`, x, y) : card('slot', { x, y })));
      expect(drawn(ring, steps(1, [1, 0])).overlapping).toBe(false);
    });

    it('stands beside a card as close as the lines allow, and level with it', () => {
      const place = (drawing: ChatSketch) => drawn([card('slot', { x: 510, y: 200 })], drawing).boxes.map(({ x, y }) => [x, y]);
      expect(place(steps(1, [0, 1]))).toEqual([[832, 30], [832, 200]]);
      // One line comes from above and one from below.
      expect(place(steps(2, [1, 0], [0, 2]))).toEqual([[832, -73], [832, 97], [832, 297]]);
      // The way through the card puts its two neighbours side by side, and the third box out of their way.
      expect(place(steps(3, [0, 1], [3, 0]))).toEqual([[832, -65], [832, 305], [832, 505], [832, 105]]);
    });

    it('takes the place with the fewest crossed boxes where a line has to cross one', () => {
      const cards = ['a', 'b', 'c'], drawing: ChatSketch = { boxes: [...cards.map(cardId => ({ title: cardId, text: '', shape: 'card' as const, cardId })), { title: 'Alle', text: '', shape: 'step' }],
        lines: cards.map((_, from) => ({ from, to: 3, label: '' })) };
      expect(drawn(cards.map((id, i) => card(id, { x: i * 340, y: 0 })), drawing).through).toHaveLength(1);
    });
  });

  it('copes with many cards in a circle that are all there except one', () => {
    const count = 30, ring: ChatSketch = { boxes: Array.from({ length: count }, (_, i) => ({ title: 'B' + i, text: '', shape: 'card', cardId: 'c' + i })),
      lines: Array.from({ length: 60 }, (_, i) => ({ from: i % count, to: (i + (i < count ? 1 : 2)) % count, label: '' })) };
    const { boxes, edges } = change(ring, Array.from({ length: count - 1 }, (_, i) => card('c' + i)), new Map([['c29', 'Letzte']]));
    expect(boxes.map(box => box.title)).toEqual(['Plan', 'Letzte']);
    expect(edges).toHaveLength(60);
  });
});
