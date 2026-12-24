import { useLayoutEffect, useRef, type RefObject } from 'react';

/** A field that is locked while something is sent loses the focus. It gets it back, unless the person went somewhere else meanwhile. */
export function useKeepsFocus(field: RefObject<HTMLTextAreaElement | null>, locked: boolean) {
  const kept = useRef(false);
  useLayoutEffect(() => {
    const active = () => document.activeElement;
    if (!locked) {
      if (kept.current && (!active() || active() === document.body || active() === field.current)) field.current?.focus({ preventScroll: true });
      kept.current = false;
      return;
    }
    // The button that sends belongs to the field.
    const form = field.current?.form;
    kept.current = !!field.current && (active() === field.current || !!form?.contains(active()));
    const leave = (event: PointerEvent) => { if (!(event.target instanceof Node && form?.contains(event.target))) kept.current = false; };
    document.addEventListener('pointerdown', leave, true);
    return () => document.removeEventListener('pointerdown', leave, true);
  }, [locked]);
}
