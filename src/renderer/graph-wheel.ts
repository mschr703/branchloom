/** Convert mouse notches, precision trackpads and pinch gestures to a
 * common logarithmic scale. A pixel of travel must never equal a notch. */
export function graphWheelDelta(event: Pick<WheelEvent, 'deltaMode' | 'deltaY' | 'ctrlKey'>) {
  const scale = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? 160 : 1;
  const pixels = event.deltaY * scale;
  return Math.max(-.45, Math.min(.45, pixels * (event.ctrlKey && !event.deltaMode ? .009 : .0018)));
}

type Point = { x: number; y: number };

/** Accumulate high-frequency wheel events. Each frame applies a fraction of
 * the remaining logarithmic zoom about the pointer. Pointer down interrupts
 * the tail immediately so it cannot pull a node away during a drag. */
export function graphWheel(surface: Element, apply: (factor: number, anchor: Point) => void) {
  let pending = 0;
  let frame = 0;
  let last = 0;
  let anchor: Point = { x: 0, y: 0 };
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  function cancel() {
    if (frame) cancelAnimationFrame(frame);
    frame = pending = 0;
  }
  function tick(now: number) {
    frame = 0;
    const elapsed = Math.max(1, Math.min(60, now - last));
    last = now;
    const delta = Math.abs(pending) < .001 || reduce?.matches ? pending : pending * (1 - Math.exp(-elapsed / 34));
    pending -= delta;
    apply(Math.exp(delta), anchor);
    if (pending) frame = requestAnimationFrame(tick);
  }
  function wheel(event: Event) {
    if (!(event instanceof WheelEvent) || event.defaultPrevented || !event.deltaY || event.buttons) return;
    if (event.target instanceof Element && event.target.closest('button, input, select, textarea')) return;
    const delta = graphWheelDelta(event);
    if (!Number.isFinite(delta)) return;
    event.preventDefault();
    event.stopPropagation();
    anchor = { x: event.clientX, y: event.clientY };
    if (delta * pending < 0) pending = 0;
    pending = Math.max(-1, Math.min(1, pending + delta));
    if (frame) return;
    const now = performance.now();
    last = now - 12;
    tick(now);
  }
  surface.addEventListener('wheel', wheel, { passive: false, capture: true });
  surface.addEventListener('pointerdown', cancel, true);
  return {
    cancel,
    dispose: () => {
      cancel();
      surface.removeEventListener('wheel', wheel, true);
      surface.removeEventListener('pointerdown', cancel, true);
    },
  };
}
