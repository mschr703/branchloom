import { useContext, useMemo, useState } from 'react';
import { ArrowUpRight, ChevronRight, Search } from 'lucide-react';
import { factKinds, matchingFacts, type FactState, type KnowledgeFact } from '../knowledge-facts';
import type { AtlasNode } from '../knowledge-atlas';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { FactSources } from '../use-knowledge-facts';
import { factText } from './knowledge-facts-language';
import './knowledge-facts.css';

const states: FactState[] = ['current', 'open', 'draft', 'located', 'reached', 'outdated', 'replaced', 'disabled'];

function Fact({ item }: { item: KnowledgeFact }) {
  const language = useUiLanguage(), t = factText(language);
  const links = useContext(FactSources);
  const stamp = Number.isFinite(Date.parse(item.date)) ? new Date(item.date).toLocaleString(languageLocale(language), { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const version = [item.revision !== undefined ? '#' + item.revision : '', stamp].filter(Boolean).join(' · ');
  function link(label: string, id?: string, go?: (id: string) => void) {
    return id && go ? <button className="text-button" type="button" onClick={() => go(id)}><bdi>{label}</bdi><ArrowUpRight size={14} aria-hidden /></button> : <bdi>{label}</bdi>;
  }
  return <details className="knowledge-fact" data-kind={item.kind} data-status={item.state}>
    <summary><ChevronRight size={15} aria-hidden /><span>{t(item.kind)}</span><bdi>{item.title}</bdi><small>{t(item.state)}</small></summary>
    <div>
      {item.detail && <p dir="auto">{item.detail}</p>}
      {item.kind === 'evidence' && <p>{t('evidenceHint')}</p>}
      <dl>
        <dt>{t('source')}</dt>
        <dd>{item.noteId ? link(t(item.source), item.noteId, links.onOpenNote) : link(t(item.source), item.runId, links.onOpenSession)}
          {item.by && <> · <bdi>{item.by}</bdi></>}</dd>
        <dt>{t('reason')}</dt><dd dir="auto">{item.reason || t('unknown')}</dd>
        <dt>{t('scope')}</dt><dd>
          {item.projectWide ? t('project') : item.topic ? <bdi>{item.topic}</bdi> : !item.cards.length && t('unknown')}
          {item.cards.map(card => <div key={card.id}>{link(card.title, card.id, links.onOpenCard)}</div>)}
        </dd>
        <dt>{t('version')}</dt><dd>{version || t('unknown')}</dd>
        {item.successor && <><dt>{t('successor')}</dt><dd dir="auto">{item.successor}</dd></>}
      </dl>
    </div>
  </details>;
}

function Rows({ found, page }: { found: KnowledgeFact[]; page: number }) {
  const t = factText(useUiLanguage()), [limit, setLimit] = useState(page);
  return <div className="knowledge-fact-list">
    {found.slice(0, limit).map(item => <Fact item={item} key={item.id} />)}
    {found.length > limit && <button className="text-button" type="button" onClick={() => setLimit(limit + page)}>{t('more')}</button>}
  </div>;
}

export function KnowledgeFacts() {
  const { items, loading, partial, questionLimit } = useContext(FactSources);
  const t = factText(useUiLanguage());
  const [query, setQuery] = useState(''), [kind, setKind] = useState(''), [state, setState] = useState('');
  const found = useMemo(() => matchingFacts(items, query).filter(item => (!kind || item.kind === kind) && (!state || item.state === state)),
    [items, query, kind, state]);
  return <section className="knowledge-facts" aria-label={t('title')}>
    <div className="knowledge-fact-controls">
      <label><Search size={16} aria-hidden /><input type="search" aria-label={t('search')} placeholder={t('search')}
        value={query} maxLength={500} onChange={event => setQuery(event.target.value)} /></label>
      <select aria-label={t('all')} value={kind} onChange={event => setKind(event.target.value)}>
        <option value="">{t('all')}</option>
        {factKinds.map(value => <option key={value} value={value}>{t(value)}</option>)}
      </select>
      <select aria-label={t('states')} value={state} onChange={event => setState(event.target.value)}>
        <option value="">{t('states')}</option>
        {states.map(value => <option key={value} value={value}>{t(value)}</option>)}
      </select>
    </div>
    {partial && <p role="status">{t('partial')}</p>}
    {questionLimit && <p role="status">{t('limit')}</p>}
    {found.length ? <Rows key={JSON.stringify([query, kind, state])} found={found} page={24} />
      : <p role="status">{t(loading ? 'loading' : items.length ? 'noHits' : 'empty')}</p>}
  </section>;
}

export function useFactMatches(query?: string, nodes?: AtlasNode[]) {
  const { items } = useContext(FactSources);
  return useMemo(() => {
    if (query === undefined) return items;
    if (!query.trim()) return [];
    if (!nodes) return matchingFacts(items, query);
    // Follow the same scope as the network, including its archive switch.
    const shown = new Set(nodes.map(node => node.id));
    const visible = items.flatMap(item => {
      const cards = item.cards.filter(card => shown.has('task:' + card.id));
      if ((item.cards.length || item.noteId || item.runId) && !cards.length &&
        !shown.has('note:' + item.noteId) && !shown.has('run:' + item.runId)) return [];
      return cards.length === item.cards.length ? item : { ...item, cards };
    });
    return matchingFacts(visible, query);
  }, [items, query, nodes]);
}

/** Same records and wording in all views. A similar phrase is never a saved link. */
export function RelatedFacts({ matches, node, local }: { matches?: KnowledgeFact[]; node?: AtlasNode; local?: boolean }) {
  const { items } = useContext(FactSources);
  const t = factText(useUiLanguage());
  const found = useMemo(() => node ? items.filter(item => node.kind === 'task' ? item.cards.some(card => card.id === node.source)
    : node.kind === 'note' ? item.noteId === node.source : item.runId === node.source)
    : matches ?? [], [items, matches, node]);
  if (!found.length) return null;
  return <section className="knowledge-facts is-related" aria-label={t('title')}>
    <h4>{t('title')}</h4>
    {local && <p>{t('local')}</p>}
    <Rows key={node?.id} found={found} page={4} />
  </section>;
}
