// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import type { MemoryNote } from '../../src/shared/types';
import { MemoryGraph } from '../../src/renderer/components/MemoryView';
import { graphScope } from '../../src/renderer/memory-graph';

const stamp = '2026-01-01T00:00:00Z';
const notes: MemoryNote[] = [
  { id: 'a', projectId: 'p', title: 'Plan', body: '[[Build]]', links: ['b'], tags: [], createdAt: stamp, updatedAt: stamp },
  { id: 'b', projectId: 'p', title: 'Build', body: '', links: [], tags: [], createdAt: stamp, updatedAt: stamp },
];

describe('manual memory graph controls', () => {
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
      await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Notizgraph vergrößern"]')!.click(); });
      expect(graph.getAttribute('viewBox')).toBe('64 40 512 320');
      await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Notizgraph einpassen"]')!.click(); });
      expect(graph.getAttribute('viewBox')).toBe('0 0 640 400');
      graph.getBoundingClientRect = () => new DOMRect(0, 0, 640, 400);
      const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 320, clientY: 200, deltaY: -100 });
      await act(async () => { graph.dispatchEvent(wheel); });
      expect(wheel.defaultPrevented).toBe(true);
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
