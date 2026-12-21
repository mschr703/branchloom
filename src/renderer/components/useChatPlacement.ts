import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';

/** A card shares focus with the chat even if the user pulls it out of the side column. */
export const CardChatLayout = createContext<{ shareFocus: boolean; dockForCard?: () => () => void }>({ shareFocus: false });

export function useChatBesideCard(detailOpen: boolean) {
  const { shareFocus, dockForCard } = useContext(CardChatLayout);
  useLayoutEffect(() => {
    if (detailOpen) return dockForCard?.();
  }, [detailOpen, dockForCard]);
  // Use show() on the first frame too, so a team card never briefly makes the chat inert.
  return detailOpen && shareFocus;
}

type Placement = 'auto' | 'board' | 'pinned' | 'floating';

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
  const onBoardDiscussion = useCallback(() => setPlacement(last => last === 'auto' ? 'board' : last), []);
  const onSideChange = useCallback((attached: boolean) => {
    setPlacement(attached ? 'pinned' : 'floating');
    // Escape during a pull must restore automatic docking without creating a pin.
    return () => setPlacement(placement);
  }, [placement]);
  // Keep the same cleanup through automatic docking. A manual choice always wins.
  const followCard = useCallback(() => {
    onBoardDiscussion();
    return () => setPlacement(last => last === 'board' ? 'auto' : last);
  }, [onBoardDiscussion]);
  const shareFocus = open && fits;
  const side = shareFocus && (placement === 'board' || placement === 'pinned');
  const dockForCard = shareFocus && (placement === 'auto' || placement === 'board') ? followCard : undefined;
  const cardLayout = useMemo(() => ({ shareFocus, dockForCard }), [shareFocus, dockForCard]);
  return { stage, side, cardLayout, onBoardDiscussion,
    onSideChange: fits ? onSideChange : undefined };
}
