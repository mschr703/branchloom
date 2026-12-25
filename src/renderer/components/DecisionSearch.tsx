import { Search } from 'lucide-react';
import type { GlobalInboxCategory } from '../../shared/global-inbox';
import type { LanguagePreference } from '../language';
import { decisionCopy } from './decision-language';
import { FilterChoice } from './FilterMenu';

const reasons = ['approval', 'review', 'manual', 'paused'] as const;

/** One line for searching and the four reasons. They are few enough to stand there without a menu. */
export function DecisionSearch({ language, label, hint, query, onQuery, category, onCategory }: {
  language: LanguagePreference; label: string; hint: string; query: string; onQuery: (value: string) => void;
  category: GlobalInboxCategory; onCategory: (value: GlobalInboxCategory) => void;
}) {
  const t = decisionCopy[language];
  return <div className="decision-controls" role="search">
    <label className="decision-search"><Search size={16} aria-hidden="true" /><input type="search" maxLength={200} value={query} onChange={event => onQuery(event.target.value)} placeholder={hint} aria-label={label} /></label>
    <FilterChoice language={language} name={t.reason} label={t.reason} value={category === 'all' ? '' : category} onChange={value => onCategory(value || 'all')}
      options={reasons.map(value => ({ value, name: t[value] }))} />
  </div>;
}
