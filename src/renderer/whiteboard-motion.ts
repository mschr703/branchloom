import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import type { Node, ReactFlowInstance } from '@xyflow/react';
import { reducedMotion } from './motion';
import './whiteboard-motion.css';

/** Length for a camera move on the canvas. */
export const motionTime = (ms: number) => reducedMotion() ? 0 : ms;

/** A little longer than the transition in whiteboard-motion.css, so that its last frame is not cut off. */
const GLIDE_MS = 260;

type Spot = { id: string; x: number; y: number };

/** The canvas hides a box and its lines until it knows their size. Boxes built from a new snapshot keep the size
 * that was measured before, so a save or a selection does not make them blink. */
export function keepMeasured(before: readonly Node[], next: Node[]): Node[] {
  const sizes = new Map(before.map(node => [node.id, node.measured]));
  return next.map(node => { const measured = node.measured ?? sizes.get(node.id); return measured ? { ...node, measured } : node; });
}

/** How large the canvas really draws its boxes. */
export const measuredSizes = (nodes: readonly Node[]) => new Map(nodes.flatMap(({ id, measured: { width, height } = {} }) =>
  width && height ? [[id, { width, height }] as const] : []));

/** Boxes glide to a new saved place, for example after undo or a drop into a column.
 * The next input ends the glide, and nothing glides under a pressed pointer. */
export function useCanvasGlide(canvas: RefObject<HTMLElement | null>, spots: readonly Spot[]) {
  const before = useRef<ReadonlyMap<string, Spot>>(new Map());
  const pressed = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    const stop = () => { clearTimeout(timer.current); surface.removeAttribute('data-gliding'); };
    const press = () => { pressed.current = true; stop(); };
    const release = () => { pressed.current = false; };
    surface.addEventListener('pointerdown', press, true);
    surface.addEventListener('keydown', stop, true);
    surface.addEventListener('wheel', stop, { capture: true, passive: true });
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    return () => {
      stop();
      surface.removeEventListener('pointerdown', press, true);
      surface.removeEventListener('keydown', stop, true);
      surface.removeEventListener('wheel', stop, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
    };
  }, [canvas]);

  // Before the browser paints, so that the transition is in place when the boxes move.
  useLayoutEffect(() => {
    const old = before.current;
    before.current = new Map(spots.map(spot => [spot.id, spot]));
    const moved = spots.some(spot => { const from = old.get(spot.id); return from && (from.x !== spot.x || from.y !== spot.y); });
    if (!moved || pressed.current || !canvas.current || reducedMotion()) return;
    canvas.current.setAttribute('data-gliding', '');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => canvas.current?.removeAttribute('data-gliding'), GLIDE_MS);
  }, [canvas, spots]);
}

/** New details appear softly when the selection changes. Nothing is mounted again and focus stays where it is. */
export function useSoftSwap(details: RefObject<HTMLElement | null>, selection: string) {
  const shown = useRef(selection);
  useLayoutEffect(() => {
    if (shown.current === selection) return;
    shown.current = selection;
    if (!reducedMotion()) details.current?.animate?.([{ opacity: .45 }, { opacity: 1 }], { duration: 140, easing: 'ease-out' });
  }, [details, selection]);
}

/** Longer than a double click, so that its second half still meets the box. */
const CLICK_MS = 260;

/** Opening the details takes room from the right side of the canvas. A box that would lie behind them glides into sight. */
export function useBesideDetails<Box extends Node>(open: boolean, id: string | null | undefined, flow: RefObject<ReactFlowInstance<Box> | null>, canvas: RefObject<HTMLElement | null>) {
  const latest = useRef(id);
  useLayoutEffect(() => { latest.current = id; });
  useEffect(() => {
    if (!open || !latest.current) return;
    const wait = setTimeout(() => {
      const api = flow.current, surface = canvas.current, box = latest.current ? api?.getInternalNode?.(latest.current) : undefined;
      if (!api || !surface || !box?.internals || !box.measured.width || surface.querySelector('.react-flow__node.dragging')) return;
      const { left, right } = surface.getBoundingClientRect(), { x, y } = box.internals.positionAbsolute;
      const start = api.flowToScreenPosition({ x, y }).x, end = api.flowToScreenPosition({ x: x + box.measured.width, y }).x;
      // A wide box keeps its beginning in sight.
      const shift = Math.min(end + EDGE - right, start - left - besideTools(surface));
      const view = api.getViewport();
      if (shift > 0) void api.setViewport({ ...view, x: view.x - shift }, { duration: motionTime(180) });
    }, CLICK_MS);
    return () => clearTimeout(wait);
  }, [open, flow, canvas]);
}
const EDGE = 20;
const besideTools = (surface: HTMLElement) => EDGE + (parseFloat(getComputedStyle(surface).getPropertyValue('--sketch-rail')) || 0);
