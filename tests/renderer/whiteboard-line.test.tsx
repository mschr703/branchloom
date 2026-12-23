// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Position, ReactFlow, type Edge, type Node } from '@xyflow/react';
import { expect, it, onTestFinished, vi } from 'vitest';
import { whiteboardEdgeTypes } from '../../src/renderer/components/WhiteboardLine';

/** Boxes are 100 × 60. The ports stay left and right, so a line that still followed them would show here. */
const box = (id: string, x: number, y: number): Node => ({ id, position: { x, y }, width: 100, height: 60, data: { label: id }, handles: [
  { type: 'target', position: Position.Left, x: 0, y: 30, width: 10, height: 10 }, { type: 'source', position: Position.Right, x: 100, y: 30, width: 10, height: 10 }] });
const line = (source: string, target: string, more: Partial<Edge> = {}): Edge => ({ id: source + target, type: 'boxLine', source, target, ...more });

async function draw(nodes: Node[], edges: Edge[]) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Object.assign(SVGElement.prototype, { getBBox: () => ({ x: 0, y: 0, width: 20, height: 10 }) });
  const host = document.body.appendChild(document.createElement('main'));
  const root = createRoot(host);
  onTestFinished(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); Reflect.deleteProperty(SVGElement.prototype, 'getBBox'); });
  const render = (shown: Node[]) => act(async () => root.render(<ReactFlow nodes={shown} edges={edges} edgeTypes={whiteboardEdgeTypes} width={900} height={600} />));
  await render(nodes);
  const path = (id: string) => host.querySelector(`[data-id="${id}"] .react-flow__edge-path`)!;
  return { host, render, path, ends: (id: string) => path(id).getAttribute('d')!.match(/-?[\d.]+/g)!.map(Number) };
}

it('ends at the side that faces the other box, in every direction', async () => {
  const { ends } = await draw([box('m', 300, 300), box('right', 600, 300), box('left', 0, 300), box('up', 300, 0), box('down', 300, 600)],
    [line('m', 'right'), line('m', 'left'), line('m', 'up'), line('m', 'down')]);
  expect(ends('mright')).toEqual([406, 330, 594, 330]);
  expect(ends('mleft')).toEqual([294, 330, 106, 330]);
  expect(ends('mup')).toEqual([350, 294, 350, 66]);
  expect(ends('mdown')).toEqual([350, 366, 350, 594]);
});

it('points from centre to centre when the boxes are offset', async () => {
  const { ends } = await draw([box('a', 0, 0), box('b', 400, 100)], [line('a', 'b')]);
  const [x1, y1, x2, y2] = ends('ab');
  expect(x1).toBeCloseTo(106, 5);
  expect(x2).toBeCloseTo(394, 5);
  // The slope is that of the line between the centres 50|30 and 450|130.
  expect(y1).toBeCloseTo(44, 1);
  expect(y2).toBeCloseTo(116, 1);
});

it('follows a box that is moved to the other side', async () => {
  const { ends, render } = await draw([box('a', 300, 0), box('b', 600, 0)], [line('a', 'b')]);
  expect(ends('ab')).toEqual([406, 30, 594, 30]);
  await render([box('a', 300, 0), box('b', 0, 0)]);
  expect(ends('ab')).toEqual([294, 30, 106, 30]);
});

it('keeps two lines between the same boxes apart, each with its own label', async () => {
  const { ends, host } = await draw([box('a', 0, 0), box('b', 400, 0)], [line('a', 'b', { label: 'hin' }), line('b', 'a', { label: 'zurück' })]);
  const there = ends('ab');
  const back = ends('ba');
  expect(there[1]).toBe(there[3]);
  expect(back[1]).toBe(back[3]);
  expect(Math.abs(there[1]! - back[1]!)).toBeGreaterThanOrEqual(12);
  const at = [...host.querySelectorAll('.react-flow__edge-textwrapper')].map(item => Number(item.getAttribute('transform')!.match(/-?[\d.]+/)![0]));
  // Half way would be 250 minus half the label for both.
  expect(at[0]).toBeLessThan(220);
  expect(at[1]).toBeGreaterThan(260);
});

it('still reaches from border to border when boxes nearly touch, and never turns around when they overlap', async () => {
  const { ends } = await draw([box('a', 0, 0), box('near', 108, 0), box('over', 0, 40)], [line('a', 'near'), line('a', 'over')]);
  expect(ends('anear')).toEqual([100, 30, 108, 30]);
  const [, from, , to] = ends('aover');
  expect(to).toBeGreaterThanOrEqual(from!);
});

it('keeps arrowhead, line style and a wide grip', async () => {
  const { path, host } = await draw([box('a', 0, 0), box('b', 400, 0)],
    [line('a', 'b', { style: { strokeDasharray: '6 4' }, markerEnd: { type: 'arrowclosed' as never } })]);
  expect(path('ab').getAttribute('marker-end')).toMatch(/^url\(/);
  expect((path('ab') as SVGElement).style.strokeDasharray).toBe('6 4');
  expect(host.querySelector('.react-flow__edge-interaction')!.getAttribute('d')).toBe(path('ab').getAttribute('d'));
});
