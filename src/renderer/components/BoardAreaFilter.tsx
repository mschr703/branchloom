import { useEffect, useMemo, useState } from 'react';
import { boardLabels } from '../board-language';
import { languageLocale, type LanguagePreference } from '../language';
import { FilterChoice } from './FilterMenu';

const NONE = '\0none';
const keyOf = (area: string | null | undefined) => area?.trim().toLocaleLowerCase() || NONE;

/** One area filter for local and shared boards. It groups spellings like the table and only offers areas that are in use. */
export function useBoardAreaFilter<C>(cards: readonly C[] | undefined, areaOf: (card: C) => string | null | undefined,
  language: LanguagePreference) {
  const t = boardLabels(language);
  const [selected, setSelected] = useState('');
  const areas = useMemo(() => {
    const names = new Map<string, string>();
    for (const card of cards ?? []) {
      const name = areaOf(card)?.trim();
      if (name && !names.has(keyOf(name))) names.set(keyOf(name), name);
    }
    return [...names].sort(([, a], [, b]) => a.localeCompare(b, languageLocale(language)));
  }, [cards, areaOf, language]);
  const key = selected === NONE && areas.length || areas.some(([area]) => area === selected) ? selected : '';
  // A withdrawn area must not come back as a hidden filter with the next refresh.
  useEffect(() => { if (selected && !key) setSelected(''); }, [selected, key]);
  return {
    key, matches: (card: C) => !key || keyOf(areaOf(card)) === key, reset: () => setSelected(''),
    active: { field: t('area'), name: key === NONE ? t('noArea') : areas.find(([area]) => area === key)?.[1] ?? '', clear: () => setSelected('') },
    control: areas.length > 0 ? <FilterChoice language={language} name={t('area')} label={t('byArea')} value={key} onChange={setSelected}
      options={[...areas.map(([value, name]) => ({ value, name })), { value: NONE, name: t('noArea') }]} /> : null,
  };
}
