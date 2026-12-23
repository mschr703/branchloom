import { useEffect, useRef, type RefObject } from 'react';

/** A button that locks itself drops the keyboard focus to the page, and its card stops hearing Escape.
 * The card holds the focus meanwhile and gives it back when the button is free again. */
export function useKeptFocus(container: RefObject<HTMLElement | null>): void {
  const waiting = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const card = container.current, focused = document.activeElement;
    if (!card) return;
    if (focused instanceof HTMLElement && focused !== card && card.contains(focused) && focused.matches(':disabled')) {
      waiting.current = focused;
      card.focus({ preventScroll: true });
    } else if (waiting.current && focused !== card) waiting.current = null;
    else if (waiting.current?.isConnected && !waiting.current.matches(':disabled')) {
      waiting.current.focus({ preventScroll: true });
      waiting.current = null;
    }
  });
}
