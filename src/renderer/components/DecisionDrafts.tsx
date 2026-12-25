import { useCallback } from 'react';
import { DECISION_TEXT, type DecisionDraft } from '../../shared/decisions';
import { plain } from '../../shared/telling-words';
import { decisionRowText } from './decision-row-language';
import { SuggestionDrafts } from './SuggestionDrafts';

/** Notes and lists of decisions look again as well. */
export const DECISIONS_CHANGED = 'branchloom:decisions-changed';

/** What the manager read out of a message as decided. */
export function DecisionDrafts({ projectId, ids, onOpenCard }: { projectId: string; /** Only what belongs to one answer. */ ids?: readonly string[]; onOpenCard?: (cardId: string) => void }) {
  const t = decisionRowText.useText();
  const read = useCallback(() => window.studio?.projectDecisions?.(projectId)?.then(known => known.drafts), [projectId]);
  return <SuggestionDrafts<DecisionDraft> read={read} changed={DECISIONS_CHANGED} limit={DECISION_TEXT} text={item => item.what} shows={ids && (item => ids.includes(item.id))}
    decide={(id, choice) => window.studio.decideDecisionDraft({ projectId, id, ...(choice.accept ? { keep: true, ...(choice.text !== undefined && { what: choice.text }), language: t.language } : { keep: false }) })}
    say={{ title: t('Als Entscheidung merken?'), field: t('Was ist entschieden?'), accept: t('Merken'), dismiss: t('Nicht merken'), kept: t('Gemerkt. Der Manager fragt das nicht noch einmal.'),
      hint: t('Der Manager fragt dann nicht noch einmal, und passende Karten bekommen sie beim Start mit.') }}
    about={({ why, words, replaces, cards }) => <>
      {why && !plain(words).includes(plain(why).trim()) && <p>{t.rich('Warum: {0}', <bdi>{why}</bdi>)}</p>}
      {replaces.map(old => <p key={old.id}>{t.rich('Ersetzt: {0}', <s><bdi>{old.what}</bdi></s>)}</p>)}
      <p>{t.rich('Du an den Manager: {0}', <q><bdi>{words}</bdi></q>)}{cards.map(card => <span key={card.id}> · {onOpenCard ? <button type="button" onClick={() => onOpenCard(card.id)}><bdi>{card.title}</bdi></button> : <bdi>{card.title}</bdi>}</span>)}</p>
    </>} />;
}
