import { createContext, useCallback, useLayoutEffect, useRef, useState } from 'react';

/** A drawer beside the chat can share keyboard focus with it. Other dialogs remain modal. */
export const BesideProjectChat = createContext(false);

type Placement = 'auto' | 'side' | 'floating';

export function useChatPlacement(open: boolean) {
  const stage = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<Placement>('auto');
  const [fits, setFits] = useState(false);
  useLayoutEffect(() => {
    const element = stage.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const measure = () => setFits(element.clientWidth >= 820 && element.clientHeight >= 380);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);
  // A deliberate undock wins over further mentions until this chat closes.
  useLayoutEffect(() => { if (!open) setPlacement('auto'); }, [open]);
  const onBoardDiscussion = useCallback(() => setPlacement(last => last === 'auto' ? 'side' : last), []);
  const onSideChange = useCallback((attached: boolean) => setPlacement(attached ? 'side' : 'floating'), []);
  return { stage, side: open && fits && placement === 'side', onBoardDiscussion,
    onSideChange: fits ? onSideChange : undefined };
}
