import { ChevronRight } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { LanguagePreference } from '../language';
import { reducedMotion } from '../motion';
import { referenceText } from './card-reference-language';
import './reference-face.css';

type Props = {
  card: { id: string; title: string }; language: LanguagePreference;
  /** Only a known reference gets a preference in this person's view of the project. */
  scope: string | null; storage: () => Storage | null;
  reviewing: boolean; children: (folded: boolean) => ReactNode;
};

/** Keep the original open/drag button and the menu as direct children of the card. */
export function ReferenceFace({ scope, ...props }: Props) {
  if (!scope) return props.children(false);
  const preference = 'branchloom:board-reference-fold:v1:' + encodeURIComponent(scope) + ':' + encodeURIComponent(props.card.id);
  return <FoldingReference key={preference} preference={preference} {...props} />;
}

function FoldingReference({ preference, card, language, storage, reviewing, children }: Omit<Props, 'scope'> & { preference: string }) {
  const [folded, fold] = useState(() => {
    try { return storage()?.getItem(preference) === 'folded'; } catch { return false; }
  });
  const motion = useRef<Animation | undefined>(undefined);
  const label = referenceText(language)(folded ? 'expand' : 'collapse', { cards: card.title });
  function toggle(button: HTMLButtonElement) {
    const face = button.previousElementSibling as HTMLElement;
    const before = face.getBoundingClientRect().height;
    motion.current?.cancel();
    flushSync(() => fold(!folded));
    button.focus({ preventScroll: true });
    if (!reducedMotion()) {
      const after = face.getBoundingClientRect().height;
      if (before !== after) motion.current = face.animate?.(
        [{ minHeight: 0, height: before + 'px' }, { minHeight: 0, height: after + 'px' }], { duration: 140, easing: 'ease-out' });
    }
    try {
      if (folded) storage()?.removeItem(preference);
      else storage()?.setItem(preference, 'folded');
    } catch { /* The choice still works for the open card. */ }
  }
  return <>{children(folded)}
    {!reviewing && <button className="reference-fold" type="button" aria-controls={'board-card-' + card.id}
      aria-expanded={!folded} aria-label={label} title={label} onClick={event => toggle(event.currentTarget)}>
      <ChevronRight size={16} aria-hidden />
    </button>}
  </>;
}
