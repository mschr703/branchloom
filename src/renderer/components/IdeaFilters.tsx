import type { ReactNode } from 'react';
import type { KnownFilter, knownFilters } from '../idea-filters';
import type { LanguagePreference } from '../language';
import { FilterChoice, FilterMenu, type ActiveFilter } from './FilterMenu';
import { ideasCopy } from './ideas-language';
import { planningText } from './project-planning-language';

interface Source { value: string; name: string; count: number }

/** The filters that the notes of this device and the ideas of a team have in common, as a menu and as what is on right now. */
export function ideaFilters({ language, source, sources, onSource, known, options, onKnown, more }: {
  language: LanguagePreference;
  source: string; sources: readonly Source[]; onSource: (value: string) => void;
  known: KnownFilter; options: ReturnType<typeof knownFilters>; onKnown: (value: KnownFilter) => void;
  /** What only one of the two has. */ more?: { active: ActiveFilter; control: ReactNode };
}): { active: ActiveFilter[]; menu: ReactNode } {
  const t = ideasCopy[language], p = planningText(language, true);
  const knownName = (value: KnownFilter) => value === 'all' ? '' : value === 'decision' ? t.decision : value === 'none' ? t.unsorted
    : value.startsWith('kind:') ? p(value.slice(5) as 'task') : value.slice(5);
  const active = [
    { field: t.source, name: sources.find(item => item.value === source)?.name ?? '', clear: () => onSource('all') },
    { field: t.known, name: options ? knownName(known) : '', clear: () => onKnown('all') },
    ...(more ? [more.active] : []),
  ].filter(item => item.name);
  return { active, menu: (sources.length > 0 || options || more) && <FilterMenu language={language} count={active.length}>
    <FilterChoice language={language} name={t.source} label={t.source} value={source === 'all' ? '' : source} onChange={value => onSource(value || 'all')}
      options={sources.map(({ value, name, count }) => ({ value, name: `${name} (${count})` }))} />
    <FilterChoice language={language} name={t.known} label={t.known} value={known === 'all' ? '' : known} onChange={value => onKnown(value || 'all')}
      options={options ? [...options.decision, ...options.kinds, ...options.areas].map(({ filter, count }) => ({ value: filter, name: `${knownName(filter)} (${count})` })) : []} />
    {more?.control}
  </FilterMenu> };
}
