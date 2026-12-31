import type { ChangedRequirement } from '../../shared/integration-evidence';
import type { LanguagePreference } from '../language';
import { requirementLine } from './adoption-language';
import './changed-requirements.css';

/** What is different since the last run of a card, each with how it came to this card. */
export function ChangedRequirements({ items, language, limit = 8 }: { items: readonly ChangedRequirement[]; language: LanguagePreference; limit?: number }) {
  return <ul className="changed-requirements">
    {items.slice(0, limit).map((item, index) => { const { text, from } = requirementLine(language, item); return <li key={index}>{text}{from && <small>{from}</small>}</li>; })}
    {items.length > limit && <li>+{items.length - limit}</li>}
  </ul>;
}
