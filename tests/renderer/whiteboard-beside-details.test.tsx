// @vitest-environment jsdom
import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import type { Node, ReactFlowInstance } from '@xyflow/react';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { setReduceMotion } from '../../src/renderer/motion';
import { useBesideDetails } from '../../src/renderer/whiteboard-motion';

beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); });
afterEach(() => { setReduceMotion(false); vi.unstubAllGlobals(); });

/** A canvas from 100 to 900 with 70 for the tools. The details open beside it, and one box is chosen. */
async function open(box: { x: number; width: number }) {
  const setViewport = vi.fn(), canvas = document.createElement('div');
  canvas.style.setProperty('--sketch-rail', '70px');
  canvas.getBoundingClientRect = () => new DOMRect(100, 0, 800, 600);
  document.body.append(canvas);
  const api = { getViewport: () => ({ x: 5, y: 6, zoom: 1 }), setViewport, flowToScreenPosition: (point: { x: number }) => point,
    getInternalNode: () => ({ internals: { positionAbsolute: { x: box.x, y: 0 } }, measured: { width: box.width } }) } as unknown as ReactFlowInstance<Node>;
  function Details({ shown, id }: { shown: boolean; id?: string }) {
    useBesideDetails(shown, id, useRef(api), useRef<HTMLElement>(canvas));
    return null;
  }
  const root = createRoot(document.createElement('div'));
  onTestFinished(async () => { await act(async () => root.unmount()); canvas.remove(); });
  const render = (shown: boolean, id?: string) => act(async () => root.render(<Details shown={shown} id={id} />));
  await render(false, 'a');
  return { canvas, setViewport, render };
}

it('brings a box out from behind the details', async () => {
  const { setViewport, render } = await open({ x: 700, width: 250 });
  await render(true, 'a');
  await vi.waitFor(() => expect(setViewport).toHaveBeenCalledWith({ x: 5 - 70, y: 6, zoom: 1 }, { duration: 180 }));
});

it('keeps the beginning of a wide box beside the tools and moves at once without motion', async () => {
  setReduceMotion(true);
  const { setViewport, render } = await open({ x: 200, width: 900 });
  await render(true, 'a');
  await vi.waitFor(() => expect(setViewport).toHaveBeenCalledWith({ x: 5 - 10, y: 6, zoom: 1 }, { duration: 0 }));
});

it('leaves the canvas alone for a box in sight and while a box is dragged', async () => {
  vi.useFakeTimers();
  onTestFinished(() => { vi.useRealTimers(); });
  const seen = await open({ x: 300, width: 200 });
  await seen.render(true, 'a');
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(seen.setViewport).not.toHaveBeenCalled();
  const dragged = await open({ x: 700, width: 250 });
  dragged.canvas.innerHTML = '<div class="react-flow__node dragging"></div>';
  await dragged.render(true, 'a');
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(dragged.setViewport).not.toHaveBeenCalled();
});
