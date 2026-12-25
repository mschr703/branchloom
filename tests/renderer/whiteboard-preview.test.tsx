// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { SubBoardPreview } from '../../src/renderer/components/SubBoardPreview';
import { PREVIEW_HEIGHT, PREVIEW_WIDTH, whiteboardPreview } from '../../src/renderer/whiteboard-preview';

type Whole = Parameters<typeof whiteboardPreview>[0];
const box = (id: string, x: number, y: number, extra: object = {}) => ({ id, x, y, title: id, shape: 'card', boardId: 'shop', ...extra });
const whole = (nodes: object[], extra: object = {}) => ({ nodes, edges: [], ...extra }) as unknown as Whole;

it('draws what lies directly in the inner whiteboard, in its own proportions', () => {
  const drawing = whiteboardPreview(whole([box('a', 0, 0, { width: 200, height: 100 }), box('b', 400, 0, { width: 200, height: 100, shape: 'note' }),
    box('deep', 400, 300, { width: 200, height: 100, subBoard: true }), box('below', 0, 0, { boardId: 'deep' }), box('outside', 0, 0, { boardId: null })]), 'shop');
  expect(drawing.boxes.map(item => item.id)).toEqual(['a', 'b', 'deep']);
  const [a, b, deep] = drawing.boxes;
  expect(a!.width / a!.height).toBeCloseTo(2);
  expect(b!.x - a!.x).toBeCloseTo(a!.width * 2);
  expect([a!.kind, b!.kind, deep!.kind]).toEqual(['box', 'note', 'board']);
  // Everything stays inside, with the same room on both sides.
  const left = Math.min(...drawing.boxes.map(item => item.x)), right = PREVIEW_WIDTH - Math.max(...drawing.boxes.map(item => item.x + item.width));
  const top = Math.min(...drawing.boxes.map(item => item.y)), bottom = PREVIEW_HEIGHT - Math.max(...drawing.boxes.map(item => item.y + item.height));
  expect(left).toBeGreaterThan(0); expect(top).toBeGreaterThan(0);
  expect(left).toBeCloseTo(right); expect(top).toBeCloseTo(bottom);
});

it('does not blow a single small box up and never draws one too small to be seen', () => {
  const [one] = whiteboardPreview(whole([box('a', 5000, -4000, { width: 200, height: 100 })]), 'shop').boxes;
  expect(one!.width).toBeLessThan(PREVIEW_WIDTH / 2);
  expect(one!.x + one!.width / 2).toBeCloseTo(PREVIEW_WIDTH / 2);
  const wide = whiteboardPreview(whole([box('a', 0, 0), box('b', 60_000, 0)]), 'shop').boxes;
  expect(wide.every(item => item.width >= 2 && item.height >= 2)).toBe(true);
  expect(Math.max(...wide.map(item => item.x + item.width))).toBeLessThanOrEqual(PREVIEW_WIDTH);
});

it('shows areas, connections and drawn lines too, but only so many boxes as can be told apart', () => {
  const drawing = whiteboardPreview(whole([box('a', 0, 0), box('b', 500, 0), box('c', 0, 0, { boardId: null })], {
    edges: [{ id: 'e', sourceId: 'a', targetId: 'b' }, { id: 'other', sourceId: 'c', targetId: 'c' }],
    sections: [{ id: 's', x: -40, y: -40, width: 400, height: 400, boardId: 'shop' }, { id: 'away', x: 0, y: 0, width: 9000, height: 9000 }],
    lines: [{ id: 'l', x1: 0, y1: 300, x2: 400, y2: 300, boardId: 'shop' }] }), 'shop');
  expect([drawing.areas.length, drawing.lines.length]).toEqual([1, 2]);
  const many = whiteboardPreview(whole(Array.from({ length: 300 }, (_, index) => box('n' + index, (index % 20) * 260, Math.floor(index / 20) * 180))), 'shop');
  expect(many.boxes.length).toBeLessThanOrEqual(80);
  expect(whiteboardPreview(whole([]), 'shop')).toEqual({ boxes: [], areas: [], lines: [] });
});

it('is a picture beside the name and says nothing to a screen reader', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'), root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });
  await act(async () => root.render(<SubBoardPreview whole={whole([box('a', 0, 0), box('b', 300, 0, { shape: 'note' })])} boardId="shop" />));
  const picture = host.querySelector('svg')!;
  expect(picture.getAttribute('aria-hidden')).toBe('true');
  expect([...picture.querySelectorAll('rect')].map(item => item.getAttribute('class'))).toEqual(['is-box', 'is-note']);
  await act(async () => root.render(<SubBoardPreview whole={whole([])} boardId="shop" />));
  expect(host.querySelector('svg')!.classList.contains('is-empty')).toBe(true);
});
