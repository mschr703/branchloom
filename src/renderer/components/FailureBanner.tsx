import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import './failure-banner.css';

/** A failure that nobody sees helps nobody. Open cards and dialogs cover the page, so the message
 * goes to the browser's top layer then. Without them it keeps its place above the content. */
export function FailureBanner({ text, dismissLabel, onDismiss }: { text: string; dismissLabel: string; onDismiss: () => void }) {
  const [covered] = useState(() => document.querySelector('.drawer-backdrop, .modal-backdrop, dialog[open]') !== null);
  const banner = useRef<HTMLDivElement>(null), dismiss = useRef(onDismiss);
  useLayoutEffect(() => { dismiss.current = onDismiss; });
  useLayoutEffect(() => { if (covered) banner.current?.showPopover?.(); }, [covered]);
  useEffect(() => {
    if (!covered) return;
    // The card below also closes on Escape. The message in front goes first.
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault(); event.stopPropagation();
      dismiss.current();
    };
    document.addEventListener('keydown', close, true);
    return () => document.removeEventListener('keydown', close, true);
  }, [covered]);
  return <div ref={banner} className="error-banner app-failure" role="alert" popover={covered ? 'manual' : undefined}>
    <span>{text}</span><button type="button" onClick={onDismiss} aria-label={dismissLabel}>×</button>
  </div>;
}
