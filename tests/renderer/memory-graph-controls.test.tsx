// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import type { MemoryNote } from '../../src/shared/types';
import { MemoryGraph } from '../../src/renderer/components/MemoryView';
import { graphWheel, graphWheelDelta } from '../../src/renderer/graph-wheel';
import { graphScope } from '../../src/renderer/memory-graph';

const stamp = '2026-01-01T00:00:00Z';
const notes: MemoryNote[] = [
  { id: 'a', projectId: 'p', title: 'Plan', body: '[[Build]]', links: ['b'], tags: [], createdAt: stamp, updatedAt: stamp },
  { id: 'b', projectId: 'p', title: 'Build', body: '', links: [], tags: [], createdAt: stamp, updatedAt: stamp },
];

describe('manual memory graph controls', () => {
  it('scales pixel, line and page deltas and interrupts the zoom tail before a drag', () => {
    const input = (deltaY: number, deltaMode = 0, ctrlKey = false) => graphWheelDelta({ deltaY, deltaMode, ctrlKey });
    expect(input(1)).toBeCloseTo(input(100) / 100);
    expect(input(3, 1)).toBeCloseTo(input(96));
    expect(input(-1, 2)).toBeCloseTo(input(-160));
    expect(input(1, 0, true)).toBeGreaterThan(input(1));
    expect(input(10000)).toBeLessThan(1);
    const canvas = document.createElement('div');
    let nextFrame: FrameRequestCallback | null = null;
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { nextFrame = fn; return 1; });
    vi.stubGlobal('cancelAnimationFrame', () => { nextFrame = null; });
    const apply = vi.fn();
    const scroll = graphWheel(canvas, apply);
    try {
      const wheel = () => canvas.dispatchEvent(new WheelEvent('wheel', { clientX: 34, clientY: 87, deltaY: 50, cancelable: true }));
      wheel(); wheel(); wheel();
      expect(apply).toHaveBeenCalledTimes(1);
      expect(apply).toHaveBeenCalledWith(expect.any(Number), { x: 34, y: 87 });
      for (let i = 1; i < 40 && nextFrame; i++) {
        const frame = nextFrame as FrameRequestCallback;
        nextFrame = null;
        frame(performance.now() + i * 16);
      }
      expect(nextFrame).toBeNull();
      expect(apply.mock.calls.reduce((factor, [step]) => factor * step, 1)).toBeCloseTo(Math.exp(input(150)), 8);
      wheel();
      canvas.dispatchEvent(new MouseEvent('pointerdown'));
      expect(nextFrame).toBeNull();
      scroll.dispose();
      apply.mockClear(); wheel();
      expect(apply).not.toHaveBeenCalled();
    } finally { scroll.dispose(); vi.unstubAllGlobals(); }
  });

  it('moves a note without opening it, pans only the background, then resets and opens on a fresh click', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const onSelect = vi.fn();
    try {
      await act(async () => { root.render(<MemoryGraph scope={graphScope(notes, null, 'all')} selectedId={null} onSelect={onSelect} />); });
      const graph = host.querySelector<SVGSVGElement>('svg.memory-graph')!;
      graph.getBoundingClientRect = () => new DOMRect(0, 0, 640, 400);
      const node = () => graph.querySelector<SVGGElement>('[aria-label="Notiz Build öffnen"]')!;
      const edgeEnd = () => Number(graph.querySelector('line.graph-edge')!.getAttribute('x2'));
      const originalX = edgeEnd();
      const originalY = Number(graph.querySelector('line.graph-edge')!.getAttribute('y2'));
      // jsdom does not retarget pointer events after pointer capture.
      let captured: SVGElement | null = null;
      for (const element of [graph, node()]) {
        element.setPointerCapture = () => { captured = element; };
        element.hasPointerCapture = () => captured === element;
        element.releasePointerCapture = () => { captured = null; };
      }
      const pointer = async (target: SVGElement, type: string, x: number, y: number) => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y,
          button: 0, buttons: type === 'pointerup' || type === 'click' ? 0 : 1, detail: 1 });
        Object.assign(event, { pointerId: 7, pointerType: 'mouse', isPrimary: true });
        await act(async () => {
          (captured ?? target).dispatchEvent(event);
          if (type === 'pointerup') captured = null;
        });
      };
      await pointer(node(), 'pointerdown', originalX, originalY);
      await pointer(node(), 'pointermove', originalX + 40, originalY);
      await pointer(node(), 'pointerup', originalX + 40, originalY);
      await pointer(node(), 'click', originalX + 40, originalY);
      expect(onSelect).not.toHaveBeenCalled();
      expect(edgeEnd()).toBeCloseTo(originalX + 40);
      expect(graph.getAttribute('viewBox')).toBe('0 0 640 400');
      await pointer(graph, 'pointerdown', 70, 80);
      await pointer(graph, 'pointermove', 100, 100);
      await pointer(graph, 'pointerup', 100, 100);
      expect(graph.getAttribute('viewBox')).toBe('-30 -20 640 400');
      expect(edgeEnd()).toBeCloseTo(originalX + 40);
      expect(onSelect).not.toHaveBeenCalled();
      await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Notizgraph einpassen"]')!.click(); });
      expect(graph.getAttribute('viewBox')).toBe('0 0 640 400');
      expect(edgeEnd()).toBeCloseTo(originalX);
      await pointer(node(), 'pointerdown', originalX, originalY);
      await pointer(node(), 'pointerup', originalX, originalY);
      await pointer(node(), 'click', originalX, originalY);
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect).toHaveBeenCalledWith('b');
    } finally {
      await act(async () => { root.unmount(); });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('zooms and resets the real linked-note graph while keeping note selection usable', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const onSelect = vi.fn();
    try {
      await act(async () => { root.render(<MemoryGraph scope={graphScope(notes, null, 'all')} selectedId={null} onSelect={onSelect} />); });
      const graph = host.querySelector('svg.memory-graph')!;
      expect(graph.getAttribute('viewBox')).toBe('0 0 640 400');
      expect(host.querySelectorAll('line.graph-edge')).toHaveLength(1);
      expect(host.querySelectorAll('.graph-node circle')).toHaveLength(notes.length);
      expect(host.querySelectorAll('.graph-node rect.graph-hit')).toHaveLength(notes.length);
      await act(async () => { graph.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' })); });
      expect(graph.getAttribute('viewBox')).not.toBe('0 0 640 400');
      await act(async () => { graph.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Home' })); });
      expect(graph.getAttribute('viewBox')).toBe('0 0 640 400');
      await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Notizgraph vergrößern"]')!.click(); });
      expect(graph.getAttribute('viewBox')).toBe('64 40 512 320');
      await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Notizgraph einpassen"]')!.click(); });
      expect(graph.getAttribute('viewBox')).toBe('0 0 640 400');
      graph.getBoundingClientRect = () => new DOMRect(0, 0, 640, 800);
      const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 100, clientY: 150, deltaY: -100 });
      await act(async () => { graph.dispatchEvent(wheel); });
      expect(wheel.defaultPrevented).toBe(true);
      const [x, y, width, height] = graph.getAttribute('viewBox')!.split(' ').map(Number);
      expect(x! + 100 / 640 * width!).toBeCloseTo(100);
      expect(y! - 50 / 400 * height!).toBeCloseTo(-50);
      expect(graph.getAttribute('viewBox')).not.toBe('0 0 640 400');
      await act(async () => { host.querySelector<SVGGElement>('[aria-label="Notiz Build öffnen"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      expect(onSelect).toHaveBeenCalledWith('b');
    } finally {
      await act(async () => { root.unmount(); });
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });
});
