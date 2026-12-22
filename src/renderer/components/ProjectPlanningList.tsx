import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import type { LanguagePreference } from '../language';
import { boardLabels, boardCount } from '../board-language';
import { planningText } from './project-planning-language';
import type { HeldIdeas, PlanningCard } from '../../shared/project-planning';
import { effectiveKind } from '../../shared/planning-triage';

const PAGE_SIZE = 40;

export function usePlanPages(language: LanguagePreference, count: number, filter: string, ideas = false) {
  const b = boardLabels(language), t = planningText(language, ideas);
  const [offset, setOffset] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const pages = Math.ceil(count / PAGE_SIZE);
  const page = Math.max(0, Math.min(offset, pages - 1));
  useEffect(() => { setOffset(0); }, [filter]);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [filter, page]);
  return {
    scroll,
    show: (index: number) => setOffset(Math.floor(index / PAGE_SIZE)),
    slice: <T,>(rows: T[]) => rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE),
    footer: <div className="pp-pages">
      <span role="status">{ideas ? count ? t('source') + ' · ' + count : t('noSources')
        : count ? boardCount(language, 'cards', count) : b('noCards')}</span>
      {pages > 1 && <>
        <button type="button" className="icon-button" disabled={!page} aria-label={t('previous')}
          onClick={() => setOffset(page - 1)}><ChevronLeft size={17} aria-hidden /></button>
        <span>{page + 1} / {pages}</span>
        <button type="button" className="icon-button" disabled={page + 1 >= pages} aria-label={t('next')}
          onClick={() => setOffset(page + 1)}><ChevronRight size={17} aria-hidden /></button>
      </>}
    </div>,
  };
}

export function PlanningSearch({ language, query, onChange, children, ideas = false }: {
  language: LanguagePreference; query: string; onChange: (q: string) => void; children?: ReactNode; ideas?: boolean;
}) {
  const label = planningText(language, ideas)('find');
  return <div className="pp-tools">
    <label className="pp-search"><Search size={16} aria-hidden />
      <input type="search" autoComplete="off" aria-label={label} placeholder={label} value={query} onChange={event => onChange(event.target.value)} />
    </label>
    {children}
  </div>;
}

type IdeaSelection = { sources: Set<string>; change: (ids: Set<string>) => void; disabled: boolean };

export function PlanningInventoryList({ language, cards: inventory, ideas, selection, held }: {
  language: LanguagePreference; cards: PlanningCard[]; ideas: boolean; selection?: IdeaSelection; held?: HeldIdeas;
}) {
  const saved = new Map(held?.rows.map(row => [row.id, row]));
  const byId = new Map(inventory.map(card => [card.id,card]));
  const cards = held ? [...held.rows.flatMap(row => byId.get(row.id) ?? []),
    ...inventory.filter(card => !saved.has(card.id))] : inventory;
  const [query, search] = useState('');
  const [column, filter] = useState('');
  const [selectedOnly, review] = useState(false);
  const t = planningText(language, ideas), b = boardLabels(language);
  // All imported lists share one virtual column. Group by their source label.
  const source = (card: PlanningCard) => ideas ? card.column : card.columnId;
  const columns = new Map(cards.map(c => [source(c), c.column]));
  const numbers = new Map(cards.map((c, i) => [c.id, i + 1]));
  const classification = (card: PlanningCard) => {
    const previous = saved.get(card.id);
    const kind = effectiveKind(card,held,previous);
    if (!kind) return;
    return previous && !held?.changed && kind === 'task' ?
      [t(kind),t(previous.timing),b(previous.priority)].join(' · ') : t(kind);
  };
  const term = query.trim().toLocaleLowerCase();
  const rows = cards.filter(c => (!selectedOnly || selection?.sources.has(c.id)) && (!column || column === source(c))
    && (!term || [c.title, c.column, b(c.priority), saved.has(c.id) ? t('held') : '', ideas && classification(c)]
      .some(v => v && v.toLocaleLowerCase().includes(term))));
  const all = !!selection && rows.length > 0 && rows.every(row => selection.sources.has(row.id));
  const select = (items: PlanningCard[], checked: boolean) => {
    if (!selection || selection.disabled) return;
    const ids = new Set(selection.sources);
    for (const { id } of items) { if (checked) ids.add(id); else ids.delete(id); }
    if (!ids.size) review(false);
    selection.change(ids);
  };
  const pages = usePlanPages(language, rows.length, JSON.stringify([query, column, selectedOnly]), ideas);
  return <section className="pp-list" aria-label={t('inventory')}>
    <PlanningSearch ideas={ideas} language={language} query={query} onChange={search}>
      {columns.size > 1 && <select aria-label={ideas ? t('source') : b('byColumn')} value={column} onChange={event => filter(event.target.value)}>
        <option value="">{ideas ? t('allSources') : b('allCards')}</option>
        {[...columns].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>}
    </PlanningSearch>
    {selection && <div className="pp-actions">
      <label className="pp-choice"><input type="checkbox" checked={all} disabled={selection.disabled || !rows.length}
        ref={el => { if (el) el.indeterminate = !all && rows.some(row => selection.sources.has(row.id)); }}
        onChange={event => select(rows, event.target.checked)} />{t('selectResults')} ({rows.length})</label>
      {selection.sources.size > 0 && <button type="button" className="text-button" disabled={selection.disabled}
        aria-pressed={selectedOnly} onClick={() => { search(''); filter(''); review(!selectedOnly); }}>
        {selectedOnly ? t('allSources') : t('reviewSources') + ' (' + selection.sources.size + ')'}
      </button>}
    </div>}
    {held && <p className="pp-message" role="status">{t('held')} · {held.rows.length} {held.changed && t('heldChanged')}</p>}
    <div className="pp-scroll" ref={pages.scroll}>
      {pages.slice(rows).map((card, index, page) => <div key={card.id}>
        {(!index || source(card) !== source(page[index - 1]!)) && <h3>{card.column}</h3>}
        <div className="pp-row">
          {selection && <label className="pp-select">
            <input type="checkbox" checked={selection.sources.has(card.id)} disabled={selection.disabled}
              aria-label={b('select') + ' · ' + card.title} onChange={event => select([card], event.target.checked)} />
          </label>}
          <span className="pp-number">#{numbers.get(card.id)}</span>
          <div className="pp-title">{card.title}
            {ideas && classification(card) && <small>{classification(card)}</small>}
            {!!card.after.length && <small>{t('existing')} · {card.after.map(id =>
              numbers.has(id) ? '#' + numbers.get(id) : '—').join(', ')}</small>}
          </div>
          {(!ideas || card.priority !== 'none') &&
            <span className="pp-priority" data-level={card.priority}>{b(card.priority)}</span>}
        </div>
      </div>)}
    </div>
    {pages.footer}
  </section>;
}
