import { useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { FilterX, ListFilter, X } from 'lucide-react';
import type { CardPriority } from '../../shared/types';
import { boardCount, boardLabels } from '../board-language';
import type { LanguagePreference } from '../language';
import './label-mark.css';
import './filter-menu.css';

const text = {
  de: { reset: 'Alle Filter zurücksetzen', clear: 'Zurücksetzen', remove: 'Filter {name} entfernen' },
  en: { reset: 'Clear all filters', clear: 'Clear', remove: 'Remove filter {name}' },
  fr: { reset: 'Effacer tous les filtres', clear: 'Effacer', remove: 'Retirer le filtre {name}' },
  'zh-CN': { reset: '清除所有筛选条件', clear: '清除', remove: '移除筛选条件 {name}' },
  ru: { reset: 'Сбросить все фильтры', clear: 'Сбросить', remove: 'Убрать фильтр {name}' },
};

/** A panel below its button. It opens to the side that has room, so it never makes the page wider. */
export function FilterMenu({ language, count, className, children }: { language: LanguagePreference; /** How many filters are on. */ count: number; className?: string; children: ReactNode }) {
  const t = boardLabels(language);
  const panel = useRef<HTMLDivElement>(null);
  return <details className={'board-filter-options' + (className ? ' ' + className : '')}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !event.currentTarget.open) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }}>
    <summary onClick={event => {
      const menu = event.currentTarget.parentElement as HTMLDetailsElement;
      if (menu.open) return;
      const { left } = menu.getBoundingClientRect(), width = panel.current?.getBoundingClientRect().width ?? 0;
      menu.dataset.side = left + width > document.documentElement.clientWidth - 16 ? 'end' : 'start';
    }}><ListFilter size={16} aria-hidden />{t('filter')}{count > 0 && <b>{count}<span className="sr-only"> {t('active')}</span></b>}</summary>
    <div className="board-filter-fields" ref={panel} tabIndex={-1}>{children}</div>
  </details>;
}

export interface FilterOption<Value extends string = string> { value: Value; name: string; mark?: ReactNode }
const FIRST = 9;

/** All choices of one filter side by side. A second click takes the choice back, so there is no entry for "all". */
export function FilterChoice<Value extends string>({ language, name, label, value, options, className, onChange }: {
  language: LanguagePreference; name: string; /** For the ears, as the name alone does not say that it filters. */ label: string; value: Value | ''; options: readonly FilterOption<Value>[];
  className?: string; onChange: (value: Value | '') => void;
}) {
  const t = boardLabels(language);
  const [whole, setWhole] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  if (!options.length) return null;
  const short = !whole && options.length > FIRST + 1;
  const shown = short ? options.filter((option, index) => index < FIRST || option.value === value) : options;
  return <div className={'filter-choice' + (className ? ' ' + className : '')} role="group" aria-label={label}>
    <span aria-hidden>{name}</span>
    <div ref={root}>{shown.map(option => <button key={option.value} type="button" aria-pressed={option.value === value}
      onClick={() => onChange(option.value === value ? '' : option.value)}>{option.mark}<bdi>{option.name}</bdi></button>)}
      {short && <button type="button" className="filter-choice-more" onClick={() => {
        flushSync(() => setWhole(true));
        root.current?.querySelectorAll('button')[FIRST]?.focus();
      }}>+{options.length - shown.length} {t('more')}</button>}</div>
  </div>;
}

const priorityColors = { urgent: 'red', high: 'orange', medium: 'lilac', low: 'default' } as const;
export const PriorityMark = ({ priority }: { priority: CardPriority }) => priority === 'none' ? null
  : <i className="label-mark" data-label-color={priorityColors[priority]} aria-hidden="true" />;

/** The place for what is filtered stays free beside the buttons. So a filter moves neither them nor the board below. */
export const FilterBar = ({ active, children }: { active: ReactNode; children: ReactNode }) =>
  <div className="board-filter-bar">{children}<div className="board-filter-place">{active}</div></div>;

export interface ActiveFilter { field: string; name: string; clear: () => void }

/** What is filtered right now. Every filter goes away on its own, or all of them together with the search. */
export function ActiveFilters({ language, count, active, reset }: { language: LanguagePreference; /** What is left to see. */ count: number; active: readonly ActiveFilter[]; reset: () => void }) {
  const t = text[language];
  const change = (from: HTMLElement, action: () => void) => {
    const menu = from.closest('.board-filters, .ideas-shelf, .team-ideas')?.querySelector<HTMLElement>('.board-filter-options > summary');
    flushSync(action);
    menu?.focus();
  };
  return <span className="board-filter-count board-active-filters">
    <span role="status" aria-live="polite">{boardCount(language, 'matches', count)}</span>
    <span className="active-filters">{active.map(({ field, name, clear }) => <button key={field} type="button" className="active-filter"
      title={field + ': ' + name} aria-label={t.remove.replace('{name}', () => field + ': ' + name)}
      onClick={event => change(event.currentTarget, clear)}><bdi><span>{field}: </span><b>{name}</b></bdi><X size={13} aria-hidden /></button>)}</span>
    <button type="button" className="text-button" aria-label={t.reset} title={t.reset} onClick={event => change(event.currentTarget, reset)}><FilterX size={16} aria-hidden /><span>{t.clear}</span></button>
  </span>;
}
