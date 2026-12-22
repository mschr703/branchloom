import { useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { boardLabels } from '../board-language';
import type { LanguagePreference } from '../language';
import './column-cards.css';

const PAGE = 60;

/** A long column opens with its first 60 cards. Every search, filter and count still covers all of them.
 * Rows are only added at the end and never taken away again, so nothing moves while someone reads.
 * `show` lists cards that must be there right away, such as the open one or a card that was just moved. */
export function ColumnCards<T extends { id: string }>({ cards, show, language, children }: {
  cards: T[]; show: (string | null | undefined)[]; language: LanguagePreference; children: (card: T) => ReactNode;
}) {
  const t = boardLabels(language);
  const [limit, setLimit] = useState(PAGE);
  const reach = Math.max(0, ...show.map(id => id ? cards.findIndex(card => card.id === id) + 1 : 0));
  if (reach > limit) setLimit(Math.ceil(reach / PAGE) * PAGE);
  const rest = cards.length - limit;
  return <>
    {cards.slice(0, limit).map(children)}
    {rest > 0 && <div className="column-more">
      <small>{t('cardsShown', limit, cards.length)}</small>
      <button type="button" onClick={event => {
        const body = event.currentTarget.closest('.column-more')!.parentElement!;
        flushSync(() => setLimit(limit + PAGE));
        // The button moves down. Go on with the first new card, which now stands in its place.
        body.querySelectorAll('[data-card-id]')[limit]?.querySelector<HTMLElement>('.task-card')?.focus({ preventScroll: true });
      }}>{t('moreCards', Math.min(PAGE, rest))}</button>
    </div>}
  </>;
}
