import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { CARD_PRIORITIES } from '../../shared/card-metadata';
import { boardLabels } from '../board-language';
import { languageLocale, type LanguagePreference } from '../language';

import type { ReviewData } from './useBoardReviewData';
import { ReviewFilter } from './BoardReviews';
import { FilterChoice, FilterMenu, PriorityMark, type ActiveFilter } from './FilterMenu';
import { NamedLabelMark } from './LabelMark';
import { useBoardAreaFilter } from './BoardAreaFilter';
import { referenceText } from './card-reference-language';

type Metadata = Pick<CollaborativeTeamBoard['cards'][number], 'priority' | 'labels'> &
  Partial<Pick<CollaborativeTeamBoard['cards'][number], 'planningArea' | 'id'>>;
const planningArea = (card: Metadata) => card.planningArea;
const labelKey = (name: string) => name.toLocaleLowerCase('de-DE');

/** Match only the current authenticated projection. Never persist project text as a preference. */
export function useTeamBoardMetadataFilters(cards: readonly Metadata[] | undefined, language: LanguagePreference, reviews?: ReviewData,
  assignee?: { active: ActiveFilter; control: ReactNode }, references?: ReadonlySet<string>) {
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
  const referencesName = `${referenceText(language)('references')} (${references?.size ?? 0})`;
  const matches = (card: Metadata) => (!priority || priority === card.priority) && area.matches(card)
    && (!onlyReferences || Boolean(card.id && references?.has(card.id)))
    && (!label || Boolean(card.labels?.some(name => labelKey(name) === selected)));
  const activeFilters = [
    ...(assignee ? [assignee.active] : []),
    { field: t('priority'), name: priority && t(priority), clear: () => setPriority('') },
    area.active,
    { field: t('label'), name: label, clear: () => setSelected('') },
    { field: t('status'), name: onlyReferences ? referencesName : '', clear: () => setOnlyReferences(false) },
    ...(reviews ? [reviews.active] : []),
  ].filter(item => item.name);
  const controls = <FilterMenu language={language} count={activeFilters.length} className="remote-team-metadata-filter">
    <FilterChoice language={language} name={t('priority')} label={t('byPriority')} value={priority} onChange={setPriority}
      options={CARD_PRIORITIES.map(({ value }) => ({ value, name: t(value), mark: <PriorityMark priority={value} /> }))} />
    {assignee?.control}
    {area.control}
    <FilterChoice language={language} name={t('label')} label={t('byLabel')} value={label && labelKey(label)} onChange={setSelected}
      options={labels.map(name => ({ value: labelKey(name), name, mark: <NamedLabelMark name={name} /> }))} />
    <FilterChoice language={language} name={t('status')} label={t('byArchive')} value={onlyReferences ? 'references' : ''} onChange={value => setOnlyReferences(!!value)}
      options={references?.size || onlyReferences ? [{ value: 'references', name: referencesName }] : []} />
    {reviews && <ReviewFilter model={reviews} />}
  </FilterMenu>;
  return { active: activeFilters.length > 0, matches, controls, activeFilters,
    scopeKey: JSON.stringify([priority, label, ...(reviews?.filter ? [reviews.filter] : []), ...(area.key ? ['area', area.key] : []),
      ...(onlyReferences ? ['references'] : [])]) };
}
