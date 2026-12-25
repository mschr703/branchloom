import { useEffect, useRef } from 'react';
import { useUiLanguage } from '../ui-language';
import { adoptionText } from './adoption-language';
import { reviewCopy } from './board-review-language';
import { useReviews } from './BoardReviews';
import { reviewTitles, useDesignReviewText } from './design-review-language';

/**
 * A result waits for required reviews from the board: which ones, who does them, and the way there. `again` looks at the result once more
 * as soon as they are done. `null` where nothing waits, and on pages that do not know the reviews.
 */
export function useReviewWay(cardId: string, waiting: boolean, again: () => void): { text: string; note: string; label: string; open: () => void } | null {
  const ui = useReviews(), language = useUiLanguage(), a = adoptionText(language), t = reviewCopy(language), r = useDesignReviewText();
  const { data, byCard, roles, names, markOf } = ui?.model ?? {};
  const missing = waiting && data ? (byCard!.get(cardId) ?? []).filter(item => item.required && item.status !== 'approved') : undefined;
  const left = missing?.length, before = useRef<number>(undefined), shown = ui?.shown === cardId;
  useEffect(() => {
    // The window of the reviewers still covers the card.
    if (shown) return;
    const had = before.current;
    before.current = left;
    if (had && left === 0) again();
  }, [left, shown]);
  // The board may have read its reviews before this result arrived.
  useEffect(() => { if (waiting) ui?.model.refresh(); }, [waiting]);
  if (!ui || !data || !missing) return null;
  const label = a('openReviews'), open = () => ui.open(cardId);
  if (!missing.length) return shown ? { text: a('reviewsDone'), note: '', label, open } : null;
  const name = (role: string) => names!.get(role) ?? role;
  const agents = missing.map(({ role }) => ({ role, mark: markOf!(cardId, roles!.get(role)?.kind) })), said = agents.find(({ mark }) => mark?.verdict);
  const who = !data.canEdit ? t('readOnly') : missing.some(item => !item.canSign) ? a('reviewLater') : agents.some(({ mark }) => mark?.state === 'running') ? a('reviewRunning')
    : said ? a('reviewSaid', name(said.role), r(reviewTitles(said.mark!.cause)[said.mark!.verdict!])) : a('reviewByPerson');
  return { text: a('reviewsLeft', missing.map(({ role }) => name(role)).join(', ')), note: [missing.some(item => item.status === 'stale') && t('changed'), who].filter(Boolean).join(' '), label, open };
}
