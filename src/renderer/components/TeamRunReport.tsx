import type { LanguagePreference } from '../language';
import type { TeamRunRecord } from '../use-result-cards';
import { HandoffFacts } from './RunHandoffPanel';
import { resultReviewText } from './result-review-language';
import './run-handoff.css';

/** The report that a run of a member left on the team server, the same one that its card shows. */
export function TeamRunReport({ found, language }: { found: TeamRunRecord; language: LanguagePreference }) {
  const t = resultReviewText(language);
  if (typeof found === 'string') return <p className="result-quiet">{t(found)}</p>;
  return <>
    {!found.notes && <p className="result-quiet">{t('noReport')}</p>}
    <HandoffFacts notes={found.notes} git={found.git} />
  </>;
}
