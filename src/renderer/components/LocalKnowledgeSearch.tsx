import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, ChevronUp, Search } from 'lucide-react';
import type { ProjectMemoryHit } from '../../shared/project-memory-index';
import { MAX_KNOWLEDGE_QUESTION, MAX_KNOWLEDGE_SOURCES, type KnowledgeAnswer, type KnowledgeModel,
  type KnowledgeSource, type KnowledgeTarget } from '../../shared/local-knowledge';
import { boardLabels } from '../board-language';
import { languageLocale } from '../language';
import { shownExcerpt } from '../marked-text-language';
import { useUiLanguage } from '../ui-language';
import { knowledgeText } from './local-knowledge-language';
import { semanticText } from './local-semantic-language';
import { LocalSemanticSearch } from './LocalSemanticSearch';
import './local-knowledge.css';

type Source = ProjectMemoryHit & KnowledgeSource;
type Filter = 'all' | Source['kind'];
interface Props {
  projectId: string;
  revision: string;
  localTaskComparison?: boolean;
  onComparisonRevoked?: () => void;
  onOpenCard?: (id: string) => void;
  onOpenSession?: (id: string) => void;
  onReveal: (hit: ProjectMemoryHit) => void;
}

function stop(target: KnowledgeTarget | null) {
  if (target) void window.studio.stopLocalKnowledge(target).catch(() => undefined);
}

export function LocalKnowledgeSearch({ projectId, revision, localTaskComparison, onComparisonRevoked,
  onOpenCard, onOpenSession, onReveal }: Props) {
  const language = useUiLanguage();
  const t = knowledgeText(language);
  const s = semanticText(language);
  const labels = boardLabels(language);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [expanded, setExpanded] = useState(false);
  const [result, setResult] = useState<{ key: string; hits: Source[]; failed?: boolean }>();
  const [mode, setMode] = useState<'words' | 'similar' | 'ask'>('words');
  const [revoked, setRevoked] = useState(false);
  const revoke = useCallback(() => { setRevoked(true); onComparisonRevoked?.(); }, [onComparisonRevoked]);
  const mayCompare = localTaskComparison === true && !revoked;
  const comparing = mayCompare && mode === 'similar';
  const asking = mode === 'ask';
  const [similar, setSimilar] = useState<{ key: string; hits: Source[] }>();
  const [checked, setChecked] = useState<string[]>([]);
  const [models, setModels] = useState<KnowledgeModel[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelName, setModelName] = useState('');
  const [question, setQuestion] = useState('');
  const [running, setRunning] = useState(false);
  const [issue, setIssue] = useState('');
  const [reply, setReply] = useState<KnowledgeAnswer>();
  const request = useRef<KnowledgeTarget | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const short = !!query.trim() && !/[\p{L}\p{N}]{2}/u.test(query.normalize('NFKD').replace(/\p{M}/gu, ''));
  const key = JSON.stringify([projectId, revision, query, filter]);
  const words = result?.key === key ? result.hits : [];
  const ranked = mayCompare && similar?.key === key ? similar.hits : [];
  const hits = [...ranked, ...words.filter(hit => !ranked.some(card => hit.kind === 'task' && hit.sourceId === card.sourceId))];
  const selected = hits.filter(hit => checked.includes(hit.kind + ':' + hit.sourceId));
  const model = models.find(entry => entry.name === modelName);
  const canSend = !!model && !!question.trim() && !!selected.length && !running && !loadingModels;

  function clearReply() { setIssue(''); setReply(undefined); }
  function cancel() {
    const active = request.current;
    request.current = null;
    stop(active);
    setRunning(false);
    if (active) setIssue(t('stopped'));
  }
  function close() {
    cancel(); setExpanded(false); setMode('words'); setChecked([]); clearReply(); input.current?.focus();
  }
  function show(next: typeof mode) {
    setExpanded(true); setMode(next); clearReply(); setChecked([]);
    if (next === 'similar') setSimilar(undefined);
  }
  useLayoutEffect(() => () => { const active = request.current; request.current = null; stop(active); }, []);
  useLayoutEffect(() => { setRevoked(false); }, [projectId, revision, localTaskComparison]);
  useLayoutEffect(() => {
    if (mayCompare || (!similar && mode !== 'similar')) return;
    cancel(); setSimilar(undefined); setMode('words'); setChecked([]); clearReply();
  }, [mayCompare, mode, similar]);
  useEffect(() => {
    setResult(undefined); setSimilar(undefined); setChecked([]); clearReply();
    if (request.current) cancel();
    if (!expanded || short) return;
    let active = true;
    const timer = setTimeout(() => {
      const kinds: Source['kind'][] = filter === 'all' ? ['task', 'conversation'] : [filter];
      void Promise.all(kinds.map(kind => window.studio.searchProjectMemoryIndex({ projectId, query, kind })))
        .then(pages => {
          if (!active) return;
          if (pages.some(page => page.status?.projectId !== projectId || page.status.localTaskComparison !== true)) revoke();
          if (pages.some(page => page.status?.projectId !== projectId)) throw Error();
          const hits = pages.flatMap((page, i) => page.hits.filter((hit): hit is Source => hit.kind === kinds[i]));
          if (!query.trim()) hits.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          setResult({ key, hits });
        }).catch(() => { if (active) setResult({ key, hits: [], failed: true }); });
    }, query ? 140 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [expanded, key, short, revoke]);

  async function checkModels() {
    if (loadingModels || running) return;
    setLoadingModels(true); setModelName(''); setModels([]); clearReply();
    try {
      const available = await window.studio.localKnowledgeModels();
      setModels(available);
      if (!available.length) setIssue(t('noModels'));
    } catch { setIssue(t('unavailable')); }
    finally { setLoadingModels(false); }
  }
  async function send() {
    if (!canSend || !model || request.current) return;
    const target = { projectId, requestId: crypto.randomUUID() };
    request.current = target;
    setRunning(true); clearReply();
    try {
      const answer = await window.studio.askLocalKnowledge({ ...target, confirmed: true, model, query,
        question: question.trim(), sources: selected.map(({ kind, sourceId, title, snippet, updatedAt, archived, semantic }) =>
          ({ kind, sourceId, title, snippet, updatedAt, archived, ...(semantic && { semantic }) })) });
      if (request.current === target) setReply(answer);
    } catch (reason) {
      if (request.current !== target) return;
      const code = String(reason);
      if (code.includes('KNOWLEDGE_MODEL') || code.includes('KNOWLEDGE_UNAVAILABLE')) {
        setModelName(''); setModels([]);
      }
      setIssue(t(code.includes('KNOWLEDGE_STALE') ? 'stale' : code.includes('KNOWLEDGE_BLOCKED') ? 'blocked' :
        code.includes('KNOWLEDGE_BUSY') ? 'busy' : code.includes('KNOWLEDGE_ANSWER') ? 'invalid' : 'unavailable'));
    } finally {
      if (request.current === target) { request.current = null; setRunning(false); }
    }
  }
  function reveal(hit: Source) {
    setExpanded(false); setMode('words'); onReveal(hit);
  }
  function open(hit: Source) {
    if (hit.kind === 'task' && onOpenCard && hit.cardId) onOpenCard(hit.cardId);
    else if (hit.kind === 'conversation' && onOpenSession && hit.sessionId) onOpenSession(hit.sessionId);
    else reveal(hit);
  }
  const typeName = (hit: Source) => (ranked.length ? s(hit.semantic ? 'match' : 'keyword') + ' · ' : '') +
    t(hit.kind === 'task' ? 'task' : 'run');
  return <section className="local-knowledge" aria-label={t('search')} onKeyDown={event => {
    if (event.key === 'Escape' && expanded && !event.repeat) { event.preventDefault(); running ? cancel() : close(); }
  }}>
    <div className="local-knowledge-bar">
      <label><Search size={16} aria-hidden /><input ref={input} type="search" maxLength={160} aria-label={t('search')} placeholder={t('search')}
        value={query} disabled={running} onChange={event => { setQuery(event.target.value); setExpanded(true); }}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); setExpanded(true); } }} /></label>
      <select aria-label={t('filter')} disabled={running} value={filter}
        onChange={event => {
          setFilter(event.target.value as Filter); setExpanded(true);
          if (mode === 'similar' && event.target.value === 'conversation') setMode('words');
        }}>
        <option value="all">{labels('all')}</option><option value="task">{t('tasks')}</option>
        <option value="conversation">{t('runs')}</option>
      </select>
      {mayCompare && <button type="button" className="secondary-button small" aria-pressed={comparing} disabled={running || filter === 'conversation'}
        onClick={() => show(comparing ? 'words' : 'similar')}>{s('similar')}</button>}
      <button type="button" className="secondary-button small" aria-pressed={asking} disabled={running}
        onClick={() => show(asking ? 'words' : 'ask')}>{t('ask')}</button>
      {expanded && <button type="button" className="icon-button" disabled={running} aria-label={t('close')} title={t('close')}
        onClick={close}><ChevronUp size={16} aria-hidden /></button>}
    </div>
    {expanded && <div className="local-knowledge-panel" data-split={comparing || asking}>
      {comparing && <LocalSemanticSearch key={JSON.stringify([projectId, revision, filter])}
        projectId={projectId} query={query} short={short} onRevoked={revoke} onResults={hits => {
          setSimilar({ key, hits }); show('words'); input.current?.focus();
        }} />}
      <div>
        {!!ranked.length && <div className="local-knowledge-ranking">
          <p role="status">{s('ranked')}</p>
          <button type="button" className="text-button" disabled={running}
            onClick={() => { setSimilar(undefined); setChecked([]); clearReply(); }}>{s('words')}</button>
        </div>}
        {asking && <p>{t('select')} {selected.length} / {MAX_KNOWLEDGE_SOURCES}</p>}
        {!hits.length ? <p role="status">{short ? t('short') : result?.key !== key ? t('loading') : result.failed ? t('failed') : t('nothing')}</p> :
          <ul aria-label={t('hits')}>{hits.map(hit => {
            const id = hit.kind + ':' + hit.sourceId;
            const picked = checked.includes(id);
            const direct = hit.kind === 'task' ? hit.cardId && onOpenCard : hit.sessionId && onOpenSession;
            return <li key={id}>
              <label>
                {asking && <input type="checkbox" checked={picked} disabled={running || (!picked && selected.length >= MAX_KNOWLEDGE_SOURCES)}
                  onChange={() => { setChecked(picked ? checked.filter(value => value !== id) : [...checked, id]); clearReply(); }} />}
                <span><small>{typeName(hit)} · {new Date(hit.updatedAt).toLocaleString(languageLocale(language))}
                  {hit.archived && ' · ' + labels('archived')}</small><bdi>{hit.title}</bdi>{hit.snippet && <span>{shownExcerpt(language, hit)}</span>}</span>
              </label>
              <div>{direct && <button type="button" className="text-button" disabled={running} onClick={() => open(hit)}>
                {t('open')} <ArrowUpRight size={14} aria-hidden /></button>}
                <button type="button" className="text-button" disabled={running} onClick={() => reveal(hit)}>{t('reveal')}</button></div>
            </li>;
          })}</ul>}
      </div>
      {asking && <div className="local-knowledge-question">
        <div><button type="button" className="secondary-button small" disabled={running || loadingModels}
          onClick={() => void checkModels()}>{loadingModels ? t('loading') : t('check')}</button>
          {!!models.length && <select aria-label={t('model')} disabled={running} value={modelName}
            onChange={event => { setModelName(event.target.value); clearReply(); }}>
            <option value="">{t('model')}</option>{models.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
          </select>}</div>
        <label>{t('question')}<textarea value={question} maxLength={MAX_KNOWLEDGE_QUESTION} rows={2} disabled={running}
          onChange={event => { setQuestion(event.target.value); clearReply(); }} /></label>
        <p>{t('consent')}</p>
        {running ? <div><span role="status">{t('running')}</span>
          <button className="secondary-button small" type="button" onClick={cancel}>{t('stop')}</button></div> :
          <button type="button" className="primary-button small" disabled={!canSend} onClick={() => void send()}>{t('send')}</button>}
        {issue && <p role="status">{issue}</p>}
        {reply && <section aria-label={t('answer')}><strong>{t('answer')} · {modelName}</strong>
          <p role="status">{reply.answer}</p>
          <span>{t('references')}</span>
          {reply.citations.map(n => {
            const hit = selected[n - 1];
            return hit && <button type="button" className="text-button" key={n} onClick={() => open(hit)}>
              [{n}] {typeName(hit)} · <bdi>{hit.title}</bdi> <ArrowUpRight size={14} aria-hidden /></button>;
          })}
        </section>}
      </div>}
    </div>}
  </section>;
}
