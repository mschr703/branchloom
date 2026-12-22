import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { CARD_PRIORITIES } from '../../shared/card-metadata';
import { boardLabels } from '../board-language';
import { languageLocale, type LanguagePreference } from '../language';
import './team-board-metadata-filters.css';

import type { ReviewData } from './useBoardReviewData';
import { ReviewFilter } from './BoardReviews';
import { useBoardAreaFilter } from './BoardAreaFilter';
import { referenceText } from './card-reference-language';

type Metadata = Pick<CollaborativeTeamBoard['cards'][number], 'priority' | 'labels'> &
  Partial<Pick<CollaborativeTeamBoard['cards'][number], 'planningArea' | 'id'>>;
const planningArea = (card: Metadata) => card.planningArea;
const labelKey = (name: string) => name.toLocaleLowerCase('de-DE');

/** Match only the current authenticated projection. Never persist project text as a preference. */
export function useTeamBoardMetadataFilters(cards: readonly Metadata[] | undefined, language: LanguagePreference, reviews?: ReviewData,
  assignee?: { label: string; control: ReactNode }, references?: ReadonlySet<string>) {
  const t = boardLabels(language);
  const [priority, setPriority] = useState<Metadata['priority'] | ''>('');
  const [selected, setSelected] = useState('');
  const labels = useMemo(() => {
    const unique = new Map<string, string>();
    for (const card of cards ?? []) for (const name of card.labels ?? []) {
      const key = labelKey(name);
      if (!unique.has(key)) unique.set(key, name);
    }
    return [...unique.values()].sort(new Intl.Collator(languageLocale(language)).compare);
  }, [cards, language]);
  const label = selected ? labels.find(name => labelKey(name) === selected) ?? '' : '';
  useEffect(() => {
    if (selected && !label) setSelected('');
  }, [selected, label]);

  const area = useBoardAreaFilter(cards, planningArea, language);

  const [onlyReferences, setOnlyReferences] = useState(false);
  const active = Boolean(priority || label || area.key || onlyReferences || reviews?.filter || assignee?.label);
  const reset = () => { setPriority(''); setSelected(''); setOnlyReferences(false); area.reset(); reviews?.setFilter(''); };
  const matches = (card: Metadata) => (!priority || priority === card.priority) && area.matches(card)
    && (!onlyReferences || Boolean(card.id && references?.has(card.id)))
    && (!label || Boolean(card.labels?.some(name => labelKey(name) === selected)));
  const controls = <details className="board-filter-options remote-team-metadata-filter"
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
    }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !event.currentTarget.open) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }}>
    <summary>{t('filter')}{active ? ' · ' + t('active') : ''}</summary>
    <div className="board-filter-fields">
      <label>
        <span>{t('priority')}</span>
        <select aria-label={t('byPriority')} value={priority}
          onChange={event => setPriority(event.currentTarget.value as Metadata['priority'] | '')}>
          <option value="">{t('priorities')}</option>
          {CARD_PRIORITIES.map(({ value }) => <option key={value} value={value}>{t(value)}</option>)}
        </select>
      </label>
      {assignee?.control}
      {area.control}
      {labels.length > 0 && <label>
        <span>{t('label')}</span>
        <select aria-label={t('byLabel')} value={label} onChange={event => setSelected(labelKey(event.currentTarget.value))}>
          <option value="">{t('labels')}</option>
          {labels.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>}
      {(!!references?.size || onlyReferences) && <label>
        <span>{t('status')}</span>
        <select aria-label={t('byArchive')} value={onlyReferences ? 'references' : ''} onChange={event => setOnlyReferences(!!event.currentTarget.value)}>
          <option value="">{t('activeCards')}</option>
          <option value="references">{referenceText(language)('references')} ({references?.size ?? 0})</option>
        </select>
      </label>}
      {reviews && <ReviewFilter model={reviews} />}
    </div>
  </details>;
  return { active, matches, controls, reset,
    labels: [assignee?.label ?? '', priority && t(priority), area.label, label, onlyReferences ? referenceText(language)('references') : '', reviews?.filter ? reviews.t('checks') : ''],
    scopeKey: JSON.stringify([priority, label, ...(reviews?.filter ? [reviews.filter] : []), ...(area.key ? ['area', area.key] : []),
      ...(onlyReferences ? ['references'] : [])]) };
}
