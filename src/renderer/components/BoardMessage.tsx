import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { boardLabels } from '../board-language';
import type { LanguagePreference } from '../language';
import './board-message.css';

/** Messages lie over the lower edge of the board, so no column moves away under the pointer. */
export const BoardMessages = ({ children }: { children: ReactNode }) =>
  <div className="board-messages"><div>{children}</div></div>;

/** Leaves by itself, but stays while somebody is on it or the window is out of sight. */
export function BoardMessage({ text, language, onClose }: { text: string; language: LanguagePreference; onClose: () => void }) {
  const close = useRef(onClose);
  close.current = onClose;
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held) return;
    let timer: number | undefined;
    const wait = () => {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(() => close.current(), 8_000);
    };
    wait();
    document.addEventListener('visibilitychange', wait);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', wait); };
  }, [text, held]);
  return <p className="inline-note board-message" role="status" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}
    onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
    <span>{text}</span>
    <button type="button" className="icon-button" aria-label={boardLabels(language)('closeNotice')} onClick={() => close.current()}>
      <X size={16} aria-hidden="true" /></button>
  </p>;
}
