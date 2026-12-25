import { useCallback, useEffect, useRef, type RefObject } from 'react';

/** So close to the end still counts as the end. */
const NEAR = 48;

interface Place { size: string; end: boolean; message: Element | undefined; top: number }

const sizeOf = (list: HTMLElement) => `${list.clientWidth}x${list.clientHeight}`;
const topOf = (list: HTMLElement, message: Element) => message.getBoundingClientRect().top - list.getBoundingClientRect().top;

/**
 * Keeps the place in a chat while its list gets another size, for example when the chat moves to the side: the newest message stays in view,
 * and whoever reads further up keeps the message at the top edge. Call the returned function after the chat has scrolled by itself.
 */
export function useChatPosition(chat: RefObject<HTMLElement | null>, messages: string): () => void {
  const place = useRef<Place | undefined>(undefined);
  const remember = useCallback(() => {
    const list = chat.current;
    if (!list?.clientHeight) return;
    const all = [...list.querySelectorAll(messages)];
    const message = all.find(item => topOf(list, item) >= 0) ?? all.at(-1);
    place.current = { size: sizeOf(list), end: list.scrollHeight - list.scrollTop - list.clientHeight < NEAR, message, top: message ? topOf(list, message) : 0 };
  }, [chat, messages]);
  useEffect(() => {
    const list = chat.current;
    if (!list || typeof ResizeObserver === 'undefined') return;
    // With another size the browser may move the list first. The observer then still knows the place before.
    const scrolled = () => { if (!place.current || place.current.size === sizeOf(list)) remember(); };
    const observer = new ResizeObserver(() => {
      const before = place.current;
      if (!list.clientHeight || before?.size === sizeOf(list)) return;
      if (before?.end) list.scrollTop = list.scrollHeight;
      else if (before?.message?.isConnected) list.scrollTop += topOf(list, before.message) - before.top;
      remember();
    });
    observer.observe(list);
    list.addEventListener('scroll', scrolled, { passive: true });
    return () => { observer.disconnect(); list.removeEventListener('scroll', scrolled); };
  }, [chat, remember]);
  return remember;
}
