import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { KnowledgeFilter } from '../knowledge-filter';
import type { KnowledgeTopicGroup } from '../knowledge-topic-groups';
import { useKnowledgeFilterText } from './knowledge-filter-language';
import './knowledge-map-filters.css';

interface Props {
  filter: KnowledgeFilter;
  onChange: (value: KnowledgeFilter) => void;
  topics: KnowledgeTopicGroup[];
  topicId: string;
  onTopic: (id: string) => void;
  overview: boolean;
  onReset: () => void;
}

const kinds = { all: 'Alle', tasks: 'Nur Aufgaben', runs: 'Läufe', notes: 'Laufnotizen' } as const;
const states = { all: 'Alle', exited: 'Beendet', failed: 'Fehlgeschlagen', stopped: 'Gestoppt' } as const;

export function KnowledgeMapFilters({ filter, onChange, topics, topicId, onTopic, overview, onReset }: Props) {
  const t = useKnowledgeFilterText();
  const id = useId();
  const filtersButton = useRef<HTMLButtonElement>(null);
  const topicsButton = useRef<HTMLButtonElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const hasTopics = topics.length > 0;
  const [topicsOpen, setTopicsOpen] = useState(overview && hasTopics);
  useLayoutEffect(() => { setTopicsOpen(overview && hasTopics); }, [overview, hasTopics]);
  // A zoom change can close the list, and a filter can remove just the focused topic.
  const keepTopicFocus = useCallback((option: HTMLInputElement | HTMLButtonElement | null) => {
    if (!option) return;
    return () => {
      if (document.activeElement === option) topicsButton.current?.focus();
    };
  }, []);

  const topic = topics.find(item => item.id === topicId);
  const tasksOnly = filter.kind === 'tasks';
  const state = tasksOnly ? 'all' : filter.state;
  const reversed = !!filter.from && !!filter.to && filter.from > filter.to;
  const dateHint = id + (reversed ? '-error' : '-dates');
  // Date inputs hold local calendar days. Parsing the bare date would shift it in western time zones.
  const day = (date: string) => t.date(date + 'T00:00:00', { dateStyle: 'short' });
  const active = [
    filter.from && t('Von') + ' ' + day(filter.from), filter.to && t('Bis') + ' ' + day(filter.to),
    filter.kind !== 'all' && t(kinds[filter.kind]), state !== 'all' && t(states[state]),
  ].filter(Boolean);

  function change(patch: Partial<KnowledgeFilter>) {
    const next = { ...filter, state, ...patch };
    if (next.kind === 'tasks') next.state = 'all';
    onChange(next);
  }

  return <section className="knowledge-map-filters" aria-label={t('Arbeitsquellen filtern')}>
    <div className="knowledge-filter-bar">
      <button type="button" ref={filtersButton} className="knowledge-filter-toggle" aria-expanded={filtersOpen}
        aria-controls={id + '-fields'} data-active={active.length > 0} onClick={() => setFiltersOpen(!filtersOpen)}>
        <ChevronDown size={14} aria-hidden />{t('Filter')}{active.length > 0 && ' (' + active.length + ')'}
      </button>
      <button type="button" ref={topicsButton} className="knowledge-topic-toggle"
        aria-expanded={topicsOpen} aria-controls={id + '-topics'} data-active={!!topicId} onClick={() => setTopicsOpen(!topicsOpen)}>
        <ChevronDown size={14} aria-hidden />{t('Themen')}
      </button>
      <button type="button" className="knowledge-filter-reset" onClick={onReset}>{t('Ansicht zurücksetzen')}</button>
    </div>
    {!filtersOpen && active.length > 0 && <p className="knowledge-filter-summary">{active.join(' · ')}</p>}
    <div id={id + '-fields'} hidden={!filtersOpen} onKeyDown={event => {
      if (event.key !== 'Escape') return;
      event.stopPropagation(); setFiltersOpen(false); filtersButton.current?.focus();
    }}>
      <div className="knowledge-filter-fields">
        <label>{t('Von')}<input type="date" name="from" value={filter.from} aria-invalid={reversed}
          aria-describedby={dateHint} onChange={event => change({ from: event.target.value })} /></label>
        <label>{t('Bis')}<input type="date" name="to" value={filter.to} aria-invalid={reversed}
          aria-describedby={dateHint} onChange={event => change({ to: event.target.value })} /></label>
        <label>{t('Quellentyp')}<select name="kind" value={filter.kind}
          onChange={event => change({ kind: event.target.value as KnowledgeFilter['kind'] })}>
          {Object.entries(kinds).map(([key, text]) => <option key={key} value={key}>{t(text)}</option>)}
        </select></label>
        <label>{t('Laufstatus')}<select name="state" disabled={tasksOnly} value={state}
          onChange={event => change({ state: event.target.value as KnowledgeFilter['state'] })}>
          {Object.entries(states).map(([key, text]) => <option key={key} value={key}>{t(text)}</option>)}
        </select></label>
      </div>
      <p><span id={id + '-dates'}>{t('Lokale Zeit, beide Tage eingeschlossen.')}</span>{' '}
        {t('Zugehörige Aufgaben bleiben bei Läufen und Notizen sichtbar.')}</p>
    </div>
    {reversed && <p id={id + '-error'} role="alert">{t('Das Enddatum liegt vor dem Startdatum.')}</p>}
    {topic && !topicsOpen && <p className="knowledge-filter-summary">
      {t(topic.kind === 'area' ? 'Planungsbereiche' : 'Labels')} · <bdi>{topic.title}</bdi>
    </p>}
    {topicId && !topic && <div className="knowledge-topic-missing">
      <span role="status">{t('Thema nicht mehr verfügbar')}</span>
      <button type="button" ref={keepTopicFocus} className="knowledge-topic-clear" onClick={() => onTopic('')}>
        {t('Alle Themen anzeigen')}
      </button>
    </div>}
    <div id={id + '-topics'} hidden={!topicsOpen} onKeyDown={event => {
      if (event.key !== 'Escape') return;
      event.stopPropagation(); setTopicsOpen(false); topicsButton.current?.focus();
    }}>
      {topicsOpen && !hasTopics && <p>{t('Keine gemeinsamen Planungsbereiche oder Labels.')}</p>}
      {topicsOpen && hasTopics && <div className="knowledge-topic-options" role="radiogroup" aria-label={t('Themen')}>
        <label><input type="radio" ref={keepTopicFocus} name={id} value="" checked={!topicId}
          onChange={() => onTopic('')} />{t('Alle Themen')}</label>
        {(['area', 'label'] as const).map(kind => {
          const items = topics.filter(item => item.kind === kind);
          if (!items.length) return null;
          return <div key={kind} role="group" aria-labelledby={id + '-' + kind}>
            <h4 id={id + '-' + kind}>{t(kind === 'area' ? 'Planungsbereiche' : 'Labels')}</h4>
            {items.map(item => <label key={item.id}>
              <input type="radio" ref={keepTopicFocus} name={id} value={item.id} checked={topicId === item.id}
                onChange={() => onTopic(item.id)} />
              <bdi>{item.title}</bdi><small>{t('{0} {0|Aufgabe|Aufgaben}', item.cardIds.size)}</small>
            </label>)}
          </div>;
        })}
      </div>}
    </div>
  </section>;
}
