import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import type { Node } from '@xyflow/react';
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
