import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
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
import { RelatedFacts, useFactMatches } from './KnowledgeFacts';
import { LocalSemanticSearch } from './LocalSemanticSearch';
import { OllamaHint } from './OllamaHint';
import { useOllamaModels } from '../ollama-models';
import './local-knowledge.css';

type Source = ProjectMemoryHit & KnowledgeSource;
type Filter = 'all' | Source['kind'];
interface Props {
  projectId: string;
  revision: string;
  questionDraft?: React.RefObject<string | null>;
  localTaskComparison?: boolean;
  onComparisonRevoked?: () => void;
  onOpenCard?: (id: string) => void;
  onOpenSession?: (id: string) => void;
  onReveal: (hit: ProjectMemoryHit) => void;
}

interface PendingQuestion { target?: KnowledgeTarget; recheck?: boolean }

function stop(question: PendingQuestion | null) {
  if (question?.target) void window.studio.stopLocalKnowledge(question.target).catch(() => undefined);
}

function sourceKey(hit: Source) { return hit.kind + ':' + hit.sourceId; }

function sameSource(before: Source, after: Source) {
  return before.kind === after.kind && before.sourceId === after.sourceId && before.semantic === after.semantic &&
    before.cardId === after.cardId && before.sessionId === after.sessionId && before.updatedAt === after.updatedAt &&
    before.title === after.title && before.snippet === after.snippet && before.archived === after.archived;
}

function isSource(hit: ProjectMemoryHit, kind: Source['kind']): hit is Source {
  return hit.kind === kind && !!hit.sourceId && !hit.path && !hit.gitRef &&
    (hit.kind === 'task' ? hit.cardId === hit.sourceId && !hit.sessionId : hit.sessionId === hit.sourceId);
}

export function LocalKnowledgeSearch(props: Props) {
  return <SearchPanel key={props.projectId} {...props} />;
}

function SearchPanel({ projectId, revision, questionDraft, localTaskComparison, onComparisonRevoked,
  onOpenCard, onOpenSession, onReveal }: Props) {
  const language = useUiLanguage();
  const t = knowledgeText(language);
  const s = semanticText(language);
  const labels = boardLabels(language);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [expanded, setExpanded] = useState(false);
  const [result, setResult] = useState<{ hits: Source[]; failed?: boolean }>();
  const [changed, setChanged] = useState(false);
  // A focus refresh must recheck the proposed order even before it has been confirmed.
  const [pendingRanking, setPendingRanking] = useState<Source[] | null>(null);
  const checking = pendingRanking !== null;
  const [preview, setPreview] = useState(0);
  const generation = useRef(0);
  const [mode, setMode] = useState<'words' | 'similar' | 'ask'>('words');
  const [revoked, setRevoked] = useState(false);
  const revoke = useCallback(() => { setRevoked(true); onComparisonRevoked?.(); }, [onComparisonRevoked]);
  const mayCompare = localTaskComparison === true && !revoked;
  const comparing = mayCompare && mode === 'similar';
  const asking = mode === 'ask';
  const [ranked, setRanked] = useState<Source[]>([]);
  const previous = useRef({ revision, mayCompare });
  const [checked, setChecked] = useState<string[]>([]);
  const { models, model, chooseModel, loading: loadingModels, problem, check, lose } =
    useOllamaModels(asking, (): Promise<KnowledgeModel[]> => window.studio.localKnowledgeModels());
  // Only unsent text follows the user between views. Sources and models need a fresh choice.
  const [question, setQuestion] = useState(() => questionDraft?.current ?? '');
  const [running, setRunning] = useState(false);
  const [issue, setIssue] = useState('');
  const [reply, setReply] = useState<KnowledgeAnswer & { sources: Source[] }>();
  const request = useRef<PendingQuestion | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const focusedSource = useRef<Source | undefined>(undefined);
  const short = !!query.trim() && !/[\p{L}\p{N}]{2}/u.test(query.normalize('NFKD').replace(/\p{M}/gu, ''));
  const words = result?.hits ?? [];
  const hits = [...ranked, ...words.filter(hit => !ranked.some(card => hit.kind === 'task' && hit.sourceId === card.sourceId))];
  const selected = hits.filter(hit => checked.includes(sourceKey(hit)));
  const factQuery = asking && question.trim() ? question : query;
  const factHits = useFactMatches(expanded && !comparing && !short && filter === 'all' ? factQuery : '');
  const onlyFacts = !checking && !hits.length && !!factHits.length && result && !result.failed;
  const canSend = !!model && !!question.trim() && !!selected.length && !running && !loadingModels && !checking;

  function clearReply() { setIssue(''); setReply(undefined); }
  function clearRequest() {
    const active = request.current;
    request.current = null;
    stop(active);
    setRunning(false); setReply(undefined);
  }
  function discardHits() {
    generation.current++;
    setPendingRanking(null); setResult({ hits: [] }); setRanked([]); setChecked([]);
  }
  function cancel() {
    if (checking) discardHits();
    clearRequest(); setIssue(t('stopped'));
  }
  function close() {
    generation.current++;
    clearRequest(); setExpanded(false); setMode('words'); setChecked([]); clearReply(); input.current?.focus();
  }
  function show(next: typeof mode) {
    setExpanded(true); setMode(next); clearReply(); setChecked([]);
    if (next === 'similar') setRanked([]);
  }
  function discardSelection() {
    if (request.current) clearRequest();
    clearReply(); setChecked([]); setChanged(true);
  }

  // Re-read the same index pages. A keyword excerpt cannot confirm a comparison result.
  async function load(check?: { ranking?: Source[]; open?: Source; graph?: boolean }) {
    const id = ++generation.current;
    const ranking = check ? check.ranking ?? pendingRanking ?? ranked : [];
    let destination: Source | undefined;
    // Keep Escape within the search when the triggering button leaves the DOM.
    if (check?.open) {
      input.current?.focus();
      if (comparing) setPreview(value => value + 1);
    }
    if (check) {
      const field = document.activeElement;
      if (field instanceof HTMLInputElement && field.type === 'checkbox' && results.current?.contains(field)) {
        focusedSource.current = hits.find(hit => sourceKey(hit) === field.value);
        results.current.focus({ preventScroll: true });
      }
      setPendingRanking(ranking);
    }
    try {
      const kinds: Source['kind'][] = filter === 'all' ? ['task', 'conversation'] : [filter];
      const pages = await Promise.all([
        ...kinds.map(kind => window.studio.searchProjectMemoryIndex({ projectId, query, kind })),
        ...(ranking.length ? [window.studio.searchProjectMemoryIndex({ projectId, kind: 'task', query: '', activeTasksOnly: true })] : []),
      ]);
      if (id !== generation.current) return;
      if (pages.some(page => page.status?.projectId !== projectId)) { revoke(); throw Error(); }
      const allowed = pages.every(page => page.status.localTaskComparison === true);
      if (!allowed && mayCompare) { revoke(); return; }

      const current = kinds.flatMap((kind, i) => pages[i]!.hits.filter((hit): hit is Source => isSource(hit, kind)));
      if (!query.trim()) current.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      setResult({ hits: current });
      if (!check) return;
      const active = pages[kinds.length]?.hits ?? [];
      const eligible = active.filter((hit): hit is Source => allowed && mayCompare && isSource(hit, 'task') &&
        !hit.archived && !hit.comparisonBlocked).map(hit => ({ ...hit, semantic: true as const }));
      const confirmed = ranking.flatMap(before => eligible.find(hit => sameSource(before, hit)) ?? []);
      setRanked(confirmed);
      const find = (before: Source) => (before.semantic ? confirmed : current).find(after => sameSource(before, after));
      if (hits.some(hit => !find(hit)) || confirmed.length !== ranking.length) setChanged(true);
      if (selected.some(hit => !find(hit))) { discardSelection(); return; }
      if (!check.open) return true;
      destination = find(check.open);
    } catch {
      if (id === generation.current) {
        setResult({ hits: [], failed: true }); setRanked([]);
        if (check) discardSelection();
      }
    } finally {
      if (id === generation.current) setPendingRanking(null);
    }
    if (!destination) return;
    if (!check?.graph && destination.kind === 'task' && onOpenCard && destination.cardId) onOpenCard(destination.cardId);
    else if (!check?.graph && destination.kind === 'conversation' && onOpenSession && destination.sessionId) onOpenSession(destination.sessionId);
    else { close(); onReveal(destination); }
  }

  useLayoutEffect(() => () => { const active = request.current; request.current = null; stop(active); }, []);
  useLayoutEffect(() => { setRevoked(false); }, [projectId, revision, localTaskComparison]);
  useLayoutEffect(() => {
    const changedScope = previous.current.revision !== revision || previous.current.mayCompare !== mayCompare;
    previous.current = { revision, mayCompare };
    if (changedScope && results.current?.contains(document.activeElement)) {
      focusedSource.current = undefined;
      input.current?.focus();
    }
    if (request.current) clearRequest();
    if (!mayCompare && (ranked.length || mode === 'similar')) setMode('words');
    setChanged(expanded && changedScope && (changed || !!checked.length || mode === 'similar'));
    setResult(undefined); setRanked([]); setChecked([]); setPendingRanking(null); clearReply();
    const id = generation.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (expanded && !short) {
      if (changedScope) void load({ ranking: [] });
      else timer = setTimeout(() => { if (generation.current === id) void load(); }, query ? 140 : 0);
    }
    return () => { generation.current++; clearTimeout(timer); };
  }, [expanded, query, filter, revision, mayCompare]);

  useLayoutEffect(() => {
    const source = focusedSource.current;
    if (checking || !source) return;
    focusedSource.current = undefined;
    if (!results.current || document.activeElement !== results.current) return;
    const index = hits.findIndex(hit => sameSource(source, hit));
    const box = results.current.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[index];
    (box && !box.disabled ? box : input.current)?.focus();
  }, [checking, result]);

  const refocus = useEffectEvent(() => {
    if (!expanded || document.hidden) return;
    const pending = request.current;
    if (pending && !pending.target) {
      // Refresh before sending without superseding the check that owns the question.
      pending.recheck = true;
      return;
    }
    if (comparing) setPreview(value => value + 1);
    if (!short) void load({});
  });
  useEffect(() => {
    window.addEventListener('focus', refocus);
    document.addEventListener('visibilitychange', refocus);
    return () => {
      window.removeEventListener('focus', refocus);
      document.removeEventListener('visibilitychange', refocus);
    };
  }, []);

  async function send() {
    if (!canSend || !model || request.current) return;
    const pending: PendingQuestion = {};
    request.current = pending;
    setRunning(true); clearReply();
    try {
      // The visible selection can change between picking a source and pressing Send.
      do {
        pending.recheck = false;
        if (!await load({}) || request.current !== pending) return;
      } while (pending.recheck);
      pending.target = { projectId, requestId: crypto.randomUUID() };
      if (questionDraft) questionDraft.current = null;
      const answer = await window.studio.askLocalKnowledge({ ...pending.target, confirmed: true, model, query,
        question: question.trim(), sources: selected.map(({ kind, sourceId, title, snippet, updatedAt, archived, semantic }) =>
          ({ kind, sourceId, title, snippet, updatedAt, archived, ...(semantic && { semantic }) })) });
      if (request.current !== pending) return;
      if (!answer.citations.length || new Set(answer.citations).size !== answer.citations.length ||
        answer.citations.some(n => !Number.isInteger(n) || !selected[n - 1])) {
        setIssue(t('invalid')); return;
      }
      // Citation numbers belong to the submitted order, even after the index reorders hits.
      setReply({ ...answer, sources: selected });
      await load({});
    } catch (reason) {
      if (request.current !== pending) return;
      const code = String(reason);
      if (code.includes('KNOWLEDGE_STALE')) {
        discardHits(); setChanged(true);
        return;
      }
      if (/KNOWLEDGE_(MODEL|UNAVAILABLE|OFFLINE)/.test(code)) { lose(code); return; }
      setIssue(t(code.includes('KNOWLEDGE_BLOCKED') ? 'blocked' :
        code.includes('KNOWLEDGE_BUSY') ? 'busy' : code.includes('KNOWLEDGE_ANSWER') ? 'invalid' : 'unavailable'));
    } finally {
      if (request.current === pending) { request.current = null; setRunning(false); }
    }
  }
  const direct = (hit: Source) => hit.kind === 'task' ? onOpenCard : onOpenSession;
  const typeName = (hit: Source) => (ranked.length ? s(hit.semantic ? 'match' : 'keyword') + ' · ' : '') +
    t(hit.kind === 'task' ? 'task' : 'run');
  return <section className="local-knowledge" aria-label={t('search')} onKeyDown={event => {
    if (event.key === 'Escape' && expanded && !event.repeat) { event.preventDefault(); running ? cancel() : close(); }
  }}>
    <div className="local-knowledge-bar">
      <label><Search size={16} aria-hidden /><input ref={input} type="search" maxLength={160} aria-label={t('search')} placeholder={t('search')}
        value={query} disabled={running} onChange={event => { setQuery(event.target.value); setExpanded(true); }}
        onKeyDown={event => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          if (!expanded) setExpanded(true);
          else if (!short && !running && !checking) {
            if (comparing) setPreview(value => value + 1);
            void load({});
          }
        }} /></label>
      <select aria-label={t('filter')} disabled={running} value={filter}
        onChange={event => {
          setFilter(event.target.value as Filter); setExpanded(true);
          if (mode === 'similar' && event.target.value === 'conversation') setMode('words');
        }}>
        <option value="all">{labels('all')}</option><option value="task">{t('tasks')}</option>
        <option value="conversation">{t('runs')}</option>
      </select>
      {mayCompare && <button type="button" className="secondary-button small" aria-pressed={comparing} disabled={running || checking || filter === 'conversation'}
        onClick={() => show(comparing ? 'words' : 'similar')}>{s('similar')}</button>}
      <button type="button" className="secondary-button small" aria-pressed={asking} disabled={running || checking}
        onClick={() => show(asking ? 'words' : 'ask')}>{t('ask')}</button>
      {expanded && <button type="button" className="icon-button" disabled={running} aria-label={t('close')} title={t('close')}
        onClick={close}><ChevronUp size={16} aria-hidden /></button>}
    </div>
    {expanded && <div className="local-knowledge-panel" data-split={comparing || asking}>
      {comparing && <LocalSemanticSearch key={JSON.stringify([revision, filter])} refreshToken={preview}
        projectId={projectId} query={query} short={short} onRevoked={revoke} onResults={hits => {
          show('words'); void load({ ranking: hits }); input.current?.focus();
        }} />}
      <div ref={results} tabIndex={-1}>
        {changed && <p role="status">{t('changed')}</p>}
        {!checking && !!ranked.length && <div className="local-knowledge-ranking">
          <p role="status">{s('ranked')}</p>
          <button type="button" className="text-button" disabled={running}
            onClick={() => { setRanked([]); setChecked([]); clearReply(); }}>{s('words')}</button>
        </div>}
        <RelatedFacts key={factQuery} matches={factHits} local />
        {asking && <p>{t('select')} {selected.length} / {MAX_KNOWLEDGE_SOURCES}</p>}
        {onlyFacts ? null : checking || !hits.length ? <p role="status">{short ? t('short') : checking || !result ? t('loading') : result.failed ? t('failed') : t('nothing')}</p> :
          <ul aria-label={t('hits')}>{hits.map(hit => {
            const id = sourceKey(hit);
            const picked = checked.includes(id);
            return <li key={id}>
              <label>
                {asking && <input type="checkbox" value={id} checked={picked} disabled={running || (!picked && selected.length >= MAX_KNOWLEDGE_SOURCES)}
                  onChange={() => { setChecked(picked ? checked.filter(value => value !== id) : [...checked, id]); clearReply(); setChanged(false); }} />}
                <span><small>{typeName(hit)} · {new Date(hit.updatedAt).toLocaleString(languageLocale(language))}
                  {hit.archived && ' · ' + labels('archived')}</small><bdi>{hit.title}</bdi>{hit.snippet && <span>{shownExcerpt(language, hit)}</span>}</span>
              </label>
              <div>{direct(hit) && <button type="button" className="text-button" disabled={running} onClick={() => void load({ open: hit })}>
                {t('open')} <ArrowUpRight size={14} aria-hidden /></button>}
                <button type="button" className="text-button" disabled={running} onClick={() => void load({ open: hit, graph: true })}>{t('reveal')}</button></div>
            </li>;
          })}</ul>}
      </div>
      {asking && <div className="local-knowledge-question">
        {loadingModels && <p role="status">{t('loading')}</p>}
        {!loadingModels && problem && <OllamaHint problem={problem} onCheck={() => void check()} />}
        {!!models.length && <>
          <div><select aria-label={t('model')} disabled={running} value={model?.name ?? ''}
            onChange={event => { chooseModel(event.target.value); clearReply(); }}>
            <option value="">{t('model')}</option>{models.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
          </select></div>
          <label>{t('question')}<textarea value={question} maxLength={MAX_KNOWLEDGE_QUESTION} rows={2} disabled={running}
            onChange={event => {
              if (questionDraft) questionDraft.current = event.target.value;
              setQuestion(event.target.value); clearReply();
            }} /></label>
          <p>{t('consent')}</p>
          {running ? <div>{!checking && <span role="status">{t('running')}</span>}
            <button className="secondary-button small" type="button" autoFocus onClick={cancel}>{t('stop')}</button></div> :
            <button type="button" className="primary-button small" disabled={!canSend} onClick={() => void send()}>{t('send')}</button>}
        </>}
        {issue && <p role="status">{issue}</p>}
        {!checking && !running && reply && <section aria-label={t('answer')}><strong>{t('answer')} · {model?.name}</strong>
          <p role="status">{reply.answer}</p>
          <span>{t('references')}</span>
          {reply.citations.map(n => {
            const hit = reply.sources[n - 1]!;
            return <div key={n} className="local-knowledge-citation">
              <button type="button" className="text-button" onClick={() => void load({ open: hit })}>
                <span>[{n}] {typeName(hit)} · <bdi>{hit.title}</bdi></span> <ArrowUpRight size={14} aria-hidden /></button>
              {direct(hit) && <button type="button" className="text-button" onClick={() => void load({ open: hit, graph: true })}>
                {t('reveal')} [{n}]</button>}
            </div>;
          })}
        </section>}
      </div>}
    </div>}
  </section>;
}
