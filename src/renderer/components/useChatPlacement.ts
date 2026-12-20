import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';

/** A drawer beside the chat can share keyboard focus with it. Other dialogs remain modal. */
export const CardChatLayout = createContext<{ side: boolean; dockForCard?: () => void }>({ side: false });

export function useChatBesideCard(detailOpen: boolean) {
  const { side, dockForCard } = useContext(CardChatLayout);
  useLayoutEffect(() => {
    if (detailOpen) dockForCard?.();
  }, [detailOpen, dockForCard]);
  // Use show() on the first frame too, so a team card never briefly makes the chat inert.
  return side || (detailOpen && !!dockForCard);
}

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
  const side = open && fits && placement === 'side';
  const dockForCard = open && fits && placement === 'auto' ? onBoardDiscussion : undefined;
  const cardLayout = useMemo(() => ({ side, dockForCard }), [side, dockForCard]);
  return { stage, side, cardLayout, onBoardDiscussion,
    onSideChange: fits ? onSideChange : undefined };
}
