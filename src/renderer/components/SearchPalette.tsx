import { useEffect, useMemo, useRef, useState } from 'react';
import { AgentCaption } from './AgentCaption';
import { BrainCircuit, CalendarDays, Columns3, GitBranch, PanelsTopLeft, ScrollText, Search, X } from 'lucide-react';
import type { ProjectSnapshot } from '../../shared/types';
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
  const [sessions, setSessions] = useState<{ query: string; results: ProjectSearchResult[]; error?: boolean }>();
  const search = useMemo(() => projectSearchIndex(snapshot), [snapshot]);
  const term = query.trim();
  const transcripts = term.length >= 2;
  const matches = sessions?.query === term ? sessions : undefined;

  useEffect(() => {
    setSessions(undefined);
    if (!transcripts) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void window.studio.searchSessionTranscripts({ projectId: snapshot.project.id, query: term })
        .then((hits) => { if (!cancelled) setSessions({ query: term, results: hits.map(sessionSearchResult) }); })
        .catch(() => { if (!cancelled) setSessions({ query: term, results: [], error: true }); });
    }, 150);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [snapshot.project.id, term, transcripts]);

  const results = [...search(term, transcripts ? 20 : resultLimit), ...(matches?.results ?? [])].slice(0, resultLimit);
  return <InlineSearch projectName={snapshot.project.name} query={query} setQuery={setQuery} results={results}
    placeholder="Karten, Notizen, Abläufe suchen…" intro={`Zuletzt geändert in ${snapshot.project.name}`}
    empty="Noch keine Karten, Notizen oder Workflows." pending={transcripts && !matches ? 'Agentenverläufe werden durchsucht…' : undefined}
    warning={matches?.error ? 'Agentenverläufe konnten gerade nicht durchsucht werden.' : undefined}
    onNavigate={onNavigate} onClose={onClose} />;
}

export function TeamSearchPalette(props: TeamProps) {
  const identity = [props.workspaceId, props.projectId, props.expectedMemberId, Boolean(props.onOpenCalendar)];
  return <TeamSearch key={JSON.stringify(identity)} {...props} />;
}

function TeamSearch(props: TeamProps) {
  const { workspaceId, projectId, projectName, onOpenCard, onOpenWhiteboard, onOpenCalendar, onClose } = props;
  const [query, setQuery] = useState('');
  const { data, error, refresh } = useTeamProjectRead(props, async (scope) => {
    const target = { workspaceId, projectId };
    const [board, whiteboard, calendar] = await Promise.all([
      window.studio.teamBoard(scope), window.studio.teamWhiteboard(target),
      onOpenCalendar ? window.studio.teamCalendarEvents(target) : undefined,
    ]);
    return { search: teamSearchIndex(projectId, board, whiteboard, calendar),
      limited: board.truncated || calendar?.truncated };
  });
  const results = data?.search(query, resultLimit + 1) ?? [];

  function navigate(result: TeamSearchResult) {
    const opened = result.kind === 'card' ? onOpenCard(result.id)
      : result.kind === 'whiteboard' ? onOpenWhiteboard(result.id)
      : onOpenCalendar?.({ id: result.id, startsAt: result.startsAt });
    if (opened !== false) onClose();
  }

  return <InlineSearch projectName={projectName} query={query} setQuery={setQuery} results={results.slice(0, resultLimit)}
    placeholder={onOpenCalendar ? 'Karten, Whiteboard, Termine suchen…' : 'Karten und Whiteboard suchen…'}
    intro={`Teamprojekt · ${projectName}`} empty="Noch keine gemeinsamen Einträge." more={results.length > resultLimit}
    pending={!data && !error ? 'Teamprojekt wird geladen…' : undefined} error={error} onRetry={refresh}
    warning={data?.limited ? 'Die Suche umfasst nur den geladenen Ausschnitt.' : undefined}
    onNavigate={navigate} onClose={onClose} />;
}

type Result = ProjectSearchResult | TeamSearchResult;
const resultKey = (item: Result) => `${item.kind}:${item.id}`;

function InlineSearch<T extends Result>({ projectName, query, setQuery, results, placeholder, intro, empty, pending,
  error, warning, more, onRetry, onClose, onNavigate }: {
    projectName: string; query: string; setQuery: (query: string) => void; results: T[];
    placeholder: string; intro: string; empty: string; pending?: string; error?: string; warning?: string; more?: boolean;
    onRetry?: () => void; onClose: () => void; onNavigate: (result: T) => void;
  }) {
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

  return <div className="search-inline" ref={searchRef} role="search" aria-label={`Suche in ${projectName}`} onKeyDown={onKeyDown}
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) onClose(); }}>
    <div className="search-input-wrap">
      <Search size={18} aria-hidden="true" />
      <input ref={inputRef} role="combobox" aria-expanded="true" aria-controls="project-search-results"
        aria-activedescendant={activeId} aria-autocomplete="list" aria-label="Suchbegriff" autoComplete="off"
        placeholder={placeholder} maxLength={160} value={query} onChange={(event) => {
          setQuery(event.target.value); setSelection(undefined);
        }} />
      <button type="button" className="icon-button" onClick={onClose} aria-label="Suche schließen"><X size={16} aria-hidden="true" /></button>
    </div>
    <div className="search-results-panel">
      <div className="search-results-title" aria-live="polite">
        {query.trim() && !error && (!pending || results.length) ? `${results.length}${more ? '+' : ''} Treffer in ${projectName}` : intro}
      </div>
      <div className="search-results" id="project-search-results" role="listbox" aria-label="Suchergebnisse" aria-busy={Boolean(pending)}>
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
        <button type="button" className="text-button" onClick={() => { inputRef.current?.focus(); onRetry?.(); }}>Erneut prüfen</button>
      </div> : !results.length && !warning ? <div className="search-no-results" role="status">
        {pending ?? (query.trim() ? 'Keine Treffer in diesem Projekt.' : empty)}
      </div> : null}
      {warning && <div className="search-warning" role="status">{!results.length && query.trim() ? 'Keine Treffer. ' : ''}{warning}</div>}
      <div className="search-footer">↑ ↓ auswählen · Enter öffnen · Esc schließen</div>
    </div>
  </div>;
}
