import { useEffect, useRef } from 'react';

/** Escape closes a dialog that is no native `<dialog>`. Whatever lies on top and took the key keeps it. */
export function useEscape(open: boolean, close: () => void): void {
  const latest = useRef(close);
  useEffect(() => { latest.current = close; });
  useEffect(() => {
    if (!open) return;
    const press = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && !document.querySelector('dialog[open]:not(.project-chat-layer)')) latest.current();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [open]);
}

/** For a window that handles its own keys. A control that vanishes under its own click leaves the focus on the page, and nobody hears Escape then. */
export function useEscapeWithoutFocus(close: () => void): void {
  useEscape(true, () => { if (document.activeElement === document.body) close(); });
}
