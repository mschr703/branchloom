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
