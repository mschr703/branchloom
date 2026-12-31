import { BookOpen, ChevronRight } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { CARD_MEMORY_MAX_CHARACTERS } from '../../shared/card-memory';
import type { ReferenceChoice } from '../../shared/card-reference';
import { RUN_KNOWLEDGE_LIMIT, runKnowledgeText, type RunKnowledge, type RunKnowledgeItem } from '../../shared/run-knowledge';
import type { LanguagePreference } from '../language';
import { knowledgeText } from './card-knowledge-language';
import { runKnowledgeLabels, runKnowledgeReason } from './team-run-knowledge-language';
import './card-memory-picker.css';

const same = (a: ReferenceChoice, b: ReferenceChoice) => a.id === b.id && a.stamp === b.stamp;

/** Released references for one own run. Nothing is chosen in advance. The device reads the texts again before it starts. */
export function TeamRunKnowledge({ workspaceId, projectId, memberId, cardId, revision, language, disabled, offline, failure, onChoice }: {
  workspaceId: string; projectId: string; memberId: string; cardId: string; revision: number; language: LanguagePreference; disabled: boolean;
  /** The team server does not answer. The texts are out of sight then. The choice stays and is checked again afterwards. */
  offline: boolean;
  /** A refused start. The choice may be the reason, so it is checked again. */
  failure: string;
  /** Has to stay the same function, or a choice is lost with every render. */
  onChoice: (choice: ReferenceChoice[]) => void;
}) {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [result, setResult] = useState<RunKnowledge>();
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<RunKnowledgeItem[]>([]);
  const [dropped, setDropped] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const current = useRef(chosen), input = useRef<HTMLInputElement>(null), prefix = useId();
  const t = runKnowledgeLabels(language);

  function choose(next: RunKnowledgeItem[]) {
    current.current = next;
    onChoice(next.map(({ id, stamp }) => ({ id, stamp })));
    setChosen(next);
  }
  useEffect(() => () => onChoice([]), [onChoice]);
  useEffect(() => {
    let active = true;
    if (offline || typeof window.studio.teamRunKnowledge !== 'function') return;
    void window.studio.teamRunKnowledge({ workspaceId, expectedMemberId: memberId,
      request: { projectId, action: 'find', cardId, query, keep: current.current.map(item => item.id) } }).then(found => {
      if (!active) return;
      setFailed(false); setResult(found);
      const lost = current.current.filter(item => !found?.items.some(entry => same(entry, item)));
      if (!lost.length) return;
      setDropped(lost.map(item => item.title));
      choose(current.current.filter(item => !lost.includes(item)));
    }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [workspaceId, projectId, memberId, cardId, revision, query, failure, attempt, offline]);

  if (offline || (!failed && !result?.total && !dropped.length)) return null;
  const full = chosen.length >= RUN_KNOWLEDGE_LIMIT, items = result?.items ?? [];
  const summary = chosen.length ? t('selected', { n: chosen.length }) : failed ? t('unavailable') : t(query ? 'found' : 'offers', { n: items.length });
  return <details className="card-memory-picker">
    <summary><ChevronRight className="card-memory-chevron" size={14} aria-hidden /><BookOpen size={16} aria-hidden />{t('heading')}
      <span role="status" data-selected={chosen.length > 0}>{summary}</span></summary>
    <div className="card-memory-content">
      <p>{t('hint')}</p>
      {!!dropped.length && <p className="card-memory-warning" role="status" data-dropped>{t('dropped', { titles: dropped.join(', ') })}</p>}
      <form className="card-memory-search" role="search" onSubmit={event => { event.preventDefault(); setQuery(search.trim()); }}>
        <input ref={input} type="search" value={search} maxLength={120} aria-label={t('search')} placeholder={t('search')}
          onChange={event => setSearch(event.currentTarget.value)} />
        <button type="submit" className="secondary-button small" disabled={search.trim() === query}>{t('go')}</button>
        {query && <button type="button" className="text-button" onClick={() => { setSearch(''); setQuery(''); input.current?.focus(); }}>{t('back')}</button>}
      </form>
      {failed ? <p role="alert">{t('failed')}{' '}
        <button type="button" className="text-button" onClick={() => { setAttempt(value => value + 1); input.current?.focus(); }}>{t('again')}</button></p>
        : items.length ? <div className="card-memory-results" role="group" aria-label={t('heading')}>
          {items.map((item, index) => {
            const checked = chosen.some(entry => same(entry, item)), id = `${prefix}-${index}`;
            const long = !checked && !full && runKnowledgeText([...chosen, item]).length > CARD_MEMORY_MAX_CHARACTERS;
            return <label className="card-memory-source" key={item.id}>
              <input type="checkbox" checked={checked} disabled={disabled || !checked && (full || long)} aria-labelledby={id} aria-describedby={`${id}-info`}
                onChange={() => { setDropped([]); choose(checked ? chosen.filter(entry => entry.id !== item.id) : [...chosen, item]); }} />
              <span><strong id={id}><bdi>{item.title}</bdi></strong>
                <span id={`${id}-info`} className="card-memory-description">
                  <span>{runKnowledgeReason(language, item.reason)}</span>
                  <span className="card-memory-excerpt">{item.text}</span>
                  {item.truncated && <span>{knowledgeText(language)('shortened')}</span>}
                  {long && <span className="card-memory-warning">{t('long')}</span>}
                </span></span>
            </label>;
          })}</div> : <p>{t(query ? 'nothing' : 'none')}</p>}
      {full && <p role="status">{t('full')}</p>}
      {!failed && result?.limited && <p>{t('limited')}</p>}
      {!failed && !!result?.blocked && <p>{t('blocked', { n: result.blocked })}</p>}
    </div>
  </details>;
}
