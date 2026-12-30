import { createContext, useEffect, useLayoutEffect, useRef, type FormEvent } from 'react';

export const CanReload = createContext<() => boolean>(() => true);

/** Leave checks may offer to discard work. A reload must never accept that offer. */
export function withoutDiscarding(check: () => boolean): boolean {
  const ask = window.confirm;
  window.confirm = () => false;
  try { return check(); } finally { window.confirm = ask; }
}

/** Editors with a leave guard can also have work in progress outside their fields.
 * For the other inputs remember only which fields were edited, never their text.
 * Include hidden panes: the chat can remain mounted behind another view. */
export function useWindowReload(canLeave: () => boolean) {
  // A cleared field that was filled before editing can also be an unsaved change.
  const edited = useRef(new WeakMap<Element, boolean>());
  function onInputCapture({ target }: FormEvent) {
    if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
      if (target instanceof HTMLInputElement && /^(?:button|radio|checkbox|range|color|submit|hidden|search)$/.test(target.type)) return;
      if (!edited.current.has(target)) edited.current.set(target, !!target.defaultValue);
    } else if (target instanceof HTMLElement && target.isContentEditable) {
      edited.current.set(target, true);
    }
  }
  function canReload() {
    if (document.querySelector('[data-hold-reload]')) return false;
    for (const field of document.querySelectorAll('input, textarea, [contenteditable]')) {
      if (edited.current.get(field) || (edited.current.has(field) &&
          (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.value)) return false;
    }
    return withoutDiscarding(canLeave);
  }
  const now = useRef(canReload);
  useLayoutEffect(() => { now.current = canReload; });
  useEffect(() => window.studio?.onUnsavedAsked?.(() => !now.current()), []);
  return { canReload, onInputCapture };
}
