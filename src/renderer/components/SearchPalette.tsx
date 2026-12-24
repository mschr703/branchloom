import { useEffect, useMemo, useRef, useState } from 'react';
import { useUiLanguage } from '../ui-language';
import { searchText } from '../search-language';
import { viewName } from '../project-views';
import { AgentCaption } from './AgentCaption';
import { BrainCircuit, CalendarDays, Columns3, GitBranch, PanelsTopLeft, ScrollText, Search, X } from 'lucide-react';
import { isTeamOutage } from '../../shared/team-outage';
import type { ProjectSnapshot } from '../../shared/types';
import { failureText } from '../failure-text';
import { projectSearchIndex, sessionSearchResult, teamSearchIndex, type ProjectSearchResult, type TeamSearchResult } from '../project-search';
import { useTeamProjectRead, type TeamReadScope } from './useTeamProjectRead';
import './search-inline.css';

interface Props {
  snapshot: ProjectSnapshot;
  onClose: () => void;
  onNavigate: (result: ProjectSearchResult) => void;
}

interface TeamProps extends TeamReadScope {
  projectName: string;
  onClose: () => void;
  onOpenCard: (id: string) => boolean | void;
  onOpenWorkflow?: (planId: string, memberId: string) => boolean | void;
  onOpenWhiteboard: (nodeId: string) => boolean | void;
  onOpenCalendar?: (event: { id: string; startsAt: string }) => boolean | void;
}

const iconFor = { card: Columns3, note: BrainCircuit, workflow: GitBranch, session: ScrollText,
  whiteboard: PanelsTopLeft, event: CalendarDays };
const resultLimit = 30;

export function SearchPalette(props: Props) {
  return <LocalSearch key={props.snapshot.project.id} {...props} />;
}

function LocalSearch({ snapshot, onClose, onNavigate }: Props) {
  const [query, setQuery] = useState('');
  const language = useUiLanguage(), t = searchText(language);
  const [sessions, setSessions] = useState<{ query: string; results: ProjectSearchResult[]; error?: boolean }>();
  const search = useMemo(() => projectSearchIndex(snapshot, language), [snapshot, language]);
  const term = query.trim();
  const transcripts = term.length >= 2;
  const matches = sessions?.query === term ? sessions : undefined;

  useEffect(() => {
    setSessions(undefined);
    if (!transcripts) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void window.studio.searchSessionTranscripts({ projectId: snapshot.project.id, query: term })
        .then((hits) => { if (!cancelled) setSessions({ query: term, results: hits.map(hit => sessionSearchResult(hit, language)) }); })
        .catch(() => { if (!cancelled) setSessions({ query: term, results: [], error: true }); });
    }, 150);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [snapshot.project.id, term, transcripts, language]);

  const results = [...search(term, transcripts ? 20 : resultLimit), ...(matches?.results ?? [])].slice(0, resultLimit);
  return <InlineSearch projectName={snapshot.project.name} query={query} setQuery={setQuery} results={results}
    placeholder={t('local')} intro={t('recent') + ' ' + snapshot.project.name}
    empty={t('localEmpty')} pending={transcripts && !matches ? t('transcript') : undefined}
    warning={matches?.error ? t('transcriptFailed') : undefined}
    onNavigate={onNavigate} onClose={onClose} />;
}

export function TeamSearchPalette(props: TeamProps) {
  const identity = [props.workspaceId, props.projectId, props.expectedMemberId, Boolean(props.onOpenCalendar), Boolean(props.onOpenWorkflow), useUiLanguage()];
  return <TeamSearch key={JSON.stringify(identity)} {...props} />;
}

// Only the explicit transport outage from this client's read path is recoverable.
// Denial, response validation failures and unknown errors abort the entire read.
async function optionalRead<T>(request: Promise<T>): Promise<T | undefined> {
  try {
    const value = await request;
    if (value == null) throw new Error();
    return value;
  } catch (reason) {
    if (reason instanceof Error && isTeamOutage(failureText(reason)))
      return undefined;
    throw reason;
  }
}

function TeamSearch(props: TeamProps) {
  const language = useUiLanguage(), t = searchText(language);
  const { workspaceId, projectId, projectName, onOpenCard, onOpenWhiteboard, onOpenCalendar, onOpenWorkflow, onClose } = props;
  const [query, setQuery] = useState('');
  const { data, error, refresh } = useTeamProjectRead(props, async (scope) => {
    const target = { workspaceId, projectId };
    const primary = window.studio.teamBoard(scope);
    const [board, whiteboard, calendar, plans] = await Promise.all([
      primary, optionalRead(window.studio.teamWhiteboard({ ...target, levels: true })),
      onOpenCalendar ? optionalRead(window.studio.teamCalendarEvents(scope)) : undefined,
      primary.then(current => onOpenWorkflow && current.supportsWorkflowPlans
        ? optionalRead(window.studio.teamWorkflowPlans({ ...scope, operation: { action: 'read', select: null } })) : undefined),
    ]);
    if (plans && (plans.memberId !== scope.expectedMemberId || plans.projectId !== projectId || plans.workspaceId !== workspaceId))
      throw new Error();
    const missing = [
      !whiteboard && viewName('whiteboard', language),
      onOpenCalendar && !calendar && viewName('calendar', language),
      onOpenWorkflow && board.supportsWorkflowPlans && !plans && viewName('workflows', language),
    ].filter(Boolean);
    return { search: teamSearchIndex(projectId, board, whiteboard, calendar, plans?.entries, language),
      reader: scope.expectedMemberId, missing, limited: board.truncated || calendar?.truncated };
  });
  const results = data?.search(query, resultLimit + 1) ?? [];

  function navigate(result: TeamSearchResult) {
    const opened = result.kind === 'card' ? onOpenCard(result.id)
      : result.kind === 'workflow' ? (data && onOpenWorkflow ? onOpenWorkflow(result.id, data.reader) : false)
      : result.kind === 'whiteboard' ? onOpenWhiteboard(result.id)
      : onOpenCalendar?.({ id: result.id, startsAt: result.startsAt });
    if (opened !== false) onClose();
  }

  return <InlineSearch projectName={projectName} query={query} setQuery={setQuery} results={results.slice(0, resultLimit)}
    placeholder={t('shared')} intro={t('team') + ' · ' + projectName} empty={t('sharedEmpty')} more={results.length > resultLimit}
    pending={!data && !error ? t('loading') : undefined} error={error ? t('denied') : undefined} onRetry={refresh}
    warning={[data?.missing.length ? t('missing') + ' · ' + data.missing.join(', ') : '', data?.limited ? t('limited') : ''].filter(Boolean).join(' ')}
    warnRetry={!!data?.missing.length}
    onNavigate={navigate} onClose={onClose} />;
}

type Result = ProjectSearchResult | TeamSearchResult;
const resultKey = (item: Result) => `${item.kind}:${item.id}`;

function InlineSearch<T extends Result>({ projectName, query, setQuery, results, placeholder, intro, empty, pending,
  error, warning, more, warnRetry, onRetry, onClose, onNavigate }: {
    projectName: string; query: string; setQuery: (query: string) => void; results: T[];
    placeholder: string; intro: string; empty: string; pending?: string; error?: string; warning?: string; more?: boolean; warnRetry?: boolean;
    onRetry?: () => void; onClose: () => void; onNavigate: (result: T) => void;
  }) {
  const t = searchText(useUiLanguage());
  const [selection, setSelection] = useState<string>();
  const inputRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLDivElement>(null);
  const activeIndex = Math.max(0, results.findIndex(item => resultKey(item) === selection));
  const selected = results[activeIndex];
  const activeId = selected ? `search-result-${activeIndex}` : undefined;

  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      if (!searchRef.current?.contains(event.target as Node)) onClose();
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [onClose]);
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId, query]);

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return; }
    if (event.target !== inputRef.current) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); event.stopPropagation();
      if (!results.length) return;
      const next = results[(activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length];
      if (next) setSelection(resultKey(next));
    } else if (event.key === 'Enter' && selected) {
      event.preventDefault(); event.stopPropagation(); onNavigate(selected);
    }
  }

  return <div className="search-inline" ref={searchRef} role="search" aria-label={t('search') + ' ' + projectName} onKeyDown={onKeyDown}
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) onClose(); }}>
    <div className="search-input-wrap">
      <Search size={18} aria-hidden="true" />
      <input ref={inputRef} role="combobox" aria-expanded="true" aria-controls="project-search-results"
        aria-activedescendant={activeId} aria-autocomplete="list" aria-label={t('term')} autoComplete="off"
        placeholder={placeholder} maxLength={160} value={query} onChange={(event) => {
          setQuery(event.target.value); setSelection(undefined);
        }} />
      <button type="button" className="icon-button" onClick={onClose} aria-label={t('close')}><X size={16} aria-hidden="true" /></button>
    </div>
    <div className="search-results-panel">
      <div className="search-results-title" aria-live="polite">
        {query.trim() && !error && (!pending || results.length) ? `${results.length}${more ? '+' : ''} ${t('hits')} ${projectName}` : intro}
      </div>
      <div className="search-results" id="project-search-results" role="listbox" aria-label={t('results')} aria-busy={Boolean(pending)}>
        {results.map((result, index) => {
          const Icon = iconFor[result.kind];
          return <button key={resultKey(result)} id={`search-result-${index}`} type="button" role="option" tabIndex={-1}
            aria-selected={index === activeIndex} className={index === activeIndex ? 'search-result active' : 'search-result'}
            onMouseDown={event => event.preventDefault()} onMouseEnter={() => setSelection(resultKey(result))}
            onClick={() => onNavigate(result)}>
            <span className="search-result-icon"><Icon size={17} aria-hidden="true" /></span>
            <span className="search-result-copy"><strong>{result.title}</strong>
              <small>{result.agentCaption ? <AgentCaption caption={result.agentCaption} /> : result.context}{result.snippet ? ` · ${result.snippet}` : ''}</small>
            </span>
          </button>;
        })}
      </div>
      {error ? <div className="search-no-results" role="alert">{error}
        <button type="button" className="text-button" onClick={() => { inputRef.current?.focus(); onRetry?.(); }}>{t('retry')}</button>
      </div> : !results.length && !warning ? <div className="search-no-results" role="status">
        {pending ?? (query.trim() ? t('noResults') : empty)}
      </div> : null}
      {warning && <div className="search-warning" role="status">{!results.length && query.trim() ? t('none') + ' ' : ''}{warning}
        {warnRetry && <button type="button" className="text-button" onClick={() => { inputRef.current?.focus(); onRetry?.(); }}>{t('retry')}</button>}</div>}
      <div className="search-footer">{t('keys')}</div>
    </div>
  </div>;
}
