import { useLayoutEffect, useRef, type RefObject } from 'react';

/** Shows a modal dialog while its component is mounted. Nothing outside can take focus before it is closed,
 * so `returnTo` names where focus continues when the button that opened it is hidden again. */
export function useModalDialog(returnTo?: () => HTMLElement | null | undefined): RefObject<HTMLDialogElement | null> {
  const dialog = useRef<HTMLDialogElement>(null);
  const target = useRef(returnTo);
  target.current = returnTo;
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => { element.close(); target.current?.()?.focus(); };
  }, []);
  return dialog;
}

/** The menu that holds a hidden entry stays reachable through its own button. */
export const menuButton = (entry: HTMLElement | null) => entry?.closest('details')?.querySelector('summary');
