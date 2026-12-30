import { useUiLanguage } from '../ui-language';
import { languageLocale, type LanguagePreference } from '../language';
import { activityFormats, activityLabel, activityText, countLabel, displayActivity, displayDuration, groupTitle } from './activity-language';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { cardDetailLabels } from './card-detail-language';
import { AgentCaption } from './AgentCaption';
import { AGENT_KIND_NAMES, AgentIdentity, agentRoleName } from './AgentIdentity';
import { ArrowLeft, ArrowUpRight, BrainCircuit, Clock3, Download, GitBranch, Search, X } from 'lucide-react';
import type { ProjectSnapshot, Session, SessionRawLog } from '../../shared/types';
import { activityGroups, activityItems, formatDuration, sessionDuration, sessionStatus,
  type ActivityItem, type ActivityKindFilter, type ActivityStatusFilter } from '../activity-data';
import { readableSessionOutput, serializeSessionTranscript, sessionTranscriptFileName, usesTerminalScreen } from '../activity-transcript';
import { usageStart, type UsagePeriod } from '../usage-data';
import { UsagePanel, type OpenTeamRun } from './UsagePanel';
import { SessionTerminal } from './LazySessionTerminal';
import { ActivityRunOverview } from './ActivityRunOverview';
import '../activity.css';

interface Props { snapshot: ProjectSnapshot;
  /** Both sections belong to one view, so an open run and its filters survive the change. */
  section?: 'activity' | 'usage'; onSection?: (section: 'activity' | 'usage') => void;
  openSession?: { id: string; token: number; fromWorkflowId?: string } | null; onSessionClosed?: () => void; onOpenCard: (id: string) => void; onOpenWorkflow: (id: string) => void; onSaveSessionAsNote?: (session: Session) => Promise<void>;
  /** The team this project is shared with. */
  workspaceId?: string; onOpenTeamRun?: OpenTeamRun }


function dateTime(value: string, language: LanguagePreference): string {
  const { fullTime } = activityFormats[language];
  const t = activityText[language];
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? fullTime.format(date) : t.notRecorded;
}


function activityMatches(item: ActivityItem, query: string, language: LanguagePreference) {
  if (!query) return true;
  const identity = item.agentCaption?.identity;
  return [item.title, item.subtitle, item.detail, item.statusLabel, `#${item.targetId}`, item.sessionId,
    identity?.kind && AGENT_KIND_NAMES[identity.kind], identity && agentRoleName(identity.role, language)]
    .some((value) => value?.toLocaleLowerCase(languageLocale(language)).includes(query));
}

function ActivityTime({ value, label, reference }: { value: string; label: string; reference?: number }) {
  const date = new Date(value);
  const language = useUiLanguage();
  const t = activityText[language];
  const { shortDay, shortTime } = activityFormats[language];
  if (!Number.isFinite(date.getTime())) return <span>{t.unknownTime}</span>;
  const showDate = reference !== undefined && new Date(reference).toDateString() !== date.toDateString();
  const description = `${label} · ${dateTime(value, language)}`;
  return <time dateTime={value} title={description} aria-label={description}>
    {showDate && `${shortDay.format(date)} `}{shortTime.format(date)}
  </time>;
}

/** Tick only the live clock. Keep the searchable list and the terminal outside the one-second update. */
function RunningDuration({ start }: { start: number }) {
  const language = useUiLanguage();
  const t = activityText[language];
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) setNow(Date.now()); }, 1_000);
    return () => window.clearInterval(timer);
  }, []);
  return <>{Number.isFinite(start) && start <= now ? displayDuration(formatDuration(now - start), language) : t.missingDuration}</>;
}

// Compare parallel runs on one time axis per visible group. Durations are elapsed time, never estimates.
function timeAxis(items: ActivityItem[], language: LanguagePreference) {
  const { shortDay, shortTime } = activityFormats[language];
  const runs = items.flatMap((item) => {
    const start = Date.parse(item.timestamp);
    if (!item.sessionId || !Number.isFinite(start) || item.durationMs === null) return [];
    return [{ start, end: start + item.durationMs }];
  });
  if (runs.length < 2) return null;
  const first = Math.min(...runs.map((run) => run.start));
  const last = Math.max(...runs.map((run) => run.end));
  if (last <= first) return null;
  const format = (at: number) => new Date(first).toDateString() === new Date(last).toDateString()
    ? new Date(at).toLocaleTimeString(languageLocale(language), { timeStyle: last - first < 120_000 ? 'medium' : 'short' })
    : shortDay.format(at) + ' ' + shortTime.format(at);
  return { first, last, from: format(first), to: format(last) };
}

function ActivityRow({ item, axis, now, openTranscript, onOpenCard, onOpenWorkflow }: Pick<Props, 'onOpenCard' | 'onOpenWorkflow'> & {
  axis: ReturnType<typeof timeAxis>;
  item: ActivityItem; now: number; openTranscript: (id: string, opener: HTMLElement) => void;
}) {
  const language = useUiLanguage();
  const t = activityText[language];
  const { sessionId } = item;
  const running = item.status === 'running';
  const workflow = item.kind === 'workflow';
  const start = Date.parse(item.timestamp);
  // The next saved output can arrive between two view-clock ticks.
  const recorded = running ? item.lastOutputAt : item.endedAt;
  const eventTime = recorded && Date.parse(recorded) >= start ? recorded : null;
  const shortId = `#${item.targetId.slice(0, 6)}`;
  return <article className="activity-item" data-status={item.status} data-kind={item.kind}>
    <div className="activity-time">
      <ActivityTime value={item.timestamp} label={sessionId ? t.started : t.updated}
        reference={running || (!workflow && !sessionId) ? now : undefined} />
      {sessionId ? <small>{running ? <RunningDuration start={start} /> : item.durationMs === null ? t.missingDuration : displayDuration(formatDuration(item.durationMs), language)}</small>
        : <small>{t.updated}</small>}
    </div>
    <div className="activity-task">
      <h3>{item.title}</h3>
      <div className="activity-source">
        {workflow ? <><GitBranch size={14} aria-hidden="true" />{item.subtitle}</> : <>
          <span className="activity-card-number" title={item.targetId}>{shortId}</span>
          {item.agentCaption ? <AgentCaption caption={item.agentCaption} /> : sessionId ? t.removedAgent : item.detail}
        </>}
      </div>
    </div>
    {axis && sessionId && item.durationMs !== null && Number.isFinite(start) && <div className="activity-interval" aria-hidden="true"
      title={`${dateTime(item.timestamp, language)} – ${running ? t.now : dateTime(item.endedAt!, language)} · ${displayDuration(formatDuration(item.durationMs), language)}`}>
      <span style={{ left: `${(start - axis.first) / (axis.last - axis.first) * 100}%`,
        width: `${item.durationMs / (axis.last - axis.first) * 100}%` }} />
    </div>}
    <div className="activity-state">
      <strong>{item.statusLabel}</strong>
      {workflow ? <small>{item.detail}</small> : null}
      {sessionId && (eventTime || item.exitCode !== null) ? <small>
        {eventTime ? <>{running ? t.lastOutput : t.end} <ActivityTime value={eventTime} label={running ? t.lastOutput : t.finished} reference={start} /></> : null}
        {item.exitCode !== null ? <>{eventTime ? ' · ' : ''}{t.exit} {item.exitCode}</> : null}
      </small> : null}
    </div>
    <div className="activity-row-actions">
      {sessionId ? <button type="button" onClick={(event) => openTranscript(sessionId, event.currentTarget)}
        aria-label={`${t.viewHistory} · ${item.title} · ${dateTime(item.timestamp, language)}`}>{t.viewHistory}</button> : null}
      {!item.missingTarget ? <button type="button" className="activity-target"
        aria-label={`${workflow ? t.openWorkflow : t.openCard} · ${item.title}`}
        onClick={() => workflow ? onOpenWorkflow(item.targetId) : onOpenCard(item.targetId)}>
        {workflow ? t.openWorkflow : t.openCard}<ArrowUpRight size={14} aria-hidden="true" />
      </button> : null}
    </div>
  </article>;
}

export function ActivityView({ snapshot, section = 'activity', onSection, openSession, onSessionClosed, onOpenCard, onOpenWorkflow, onSaveSessionAsNote, workspaceId, onOpenTeamRun }: Props) {
  const language = useUiLanguage();
  const t = activityText[language];
  const statusNames: Record<ActivityStatusFilter, string> = {
    all: t.all, running: t.running, attention: t.attention, finished: t.finished,
    stopped: t.stopped, paused: t.paused, idle: t.idle,
  };
  const [kind, setKind] = useState<ActivityKindFilter>('all');
  const [status, setStatus] = useState<ActivityStatusFilter>('all');
  const [agentFilter, setAgentFilter] = useState<{ id: string; period: UsagePeriod } | null>(null);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(100);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [externalSession, setExternalSession] = useState<Session | null>(null);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [sessionError, setSessionError] = useState('');
  const [preferredMode, setTranscriptMode] = useState<'auto' | 'overview' | 'readable' | 'raw'>('auto');
  const [rawLog, setRawLog] = useState<SessionRawLog | null>(null);
  const [rawLoading, setRawLoading] = useState(false);
  const [rawError, setRawError] = useState('');
  const [rawRequest, setRawRequest] = useState(0);
  const [rawRequestTarget, setRawRequestTarget] = useState<string | null>(null);
  const [savingNote, setSavingNote] = useState(false);
  const [terminalSnapshot, setTerminalSnapshot] = useState<{ sessionId: string; text: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const transcriptDialog = useRef<HTMLElement | null>(null);
  const transcriptOpener = useRef<HTMLElement | null>(null);
  const activitySearch = useRef<HTMLInputElement | null>(null);
  const sourceWorkflow = !snapshot.team && openSession?.fromWorkflowId && openSession.id === selectedSessionId &&
    snapshot.workflows.some(flow => flow.projectId === snapshot.project.id && flow.id === openSession.fromWorkflowId)
    ? openSession.fromWorkflowId : undefined;
  const selectedInSnapshot = Boolean(selectedSessionId && snapshot.sessions.some((item) => item.id === selectedSessionId));
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(timer); }, []);
  useEffect(() => { setAgentFilter(null); setSelectedSessionId(null); setExternalSession(null); setTerminalSnapshot(null); transcriptOpener.current = null; }, [snapshot.project.id]);
  useEffect(() => {
    setTranscriptMode('auto'); setRawRequestTarget(null); setRawLog(null); setRawLoading(false); setRawError('');
  }, [snapshot.project.id, selectedSessionId, openSession?.token]);
  useEffect(() => {
    if (openSession) {
      // Deep links can arrive after their original view has unmounted. Return
      // to the activity search rather than focusing the document body.
      transcriptOpener.current = null;
      setTerminalSnapshot(null);
      setSelectedSessionId(openSession.id);
    }
  }, [openSession?.id, openSession?.token]);
  useEffect(() => {
    if (!selectedSessionId || selectedInSnapshot) { setExternalSession(null); setSessionLoading(false); setSessionError(''); return; }
    let active = true;
    setSessionLoading(true);
    setSessionError('');
    void window.studio.sessionForProject({ projectId: snapshot.project.id, sessionId: selectedSessionId })
      .then((value) => { if (active) setExternalSession(value); })
      .catch(() => { if (active) setSessionError(t.historyError); })
      .finally(() => { if (active) setSessionLoading(false); });
    return () => { active = false; };
  }, [selectedSessionId, snapshot.project.id, selectedInSnapshot]);
  function openTranscript(sessionId: string, opener: HTMLElement) {
    transcriptOpener.current = opener;
    setTerminalSnapshot(null);
    setSelectedSessionId(sessionId);
  }
  function closeTranscript() {
    const opener = transcriptOpener.current;
    transcriptOpener.current = null;
    setTerminalSnapshot(null);
    setSelectedSessionId(null);
    setExternalSession(null);
    onSessionClosed?.();
    window.setTimeout(() => {
      if (opener?.isConnected && opener.getClientRects().length > 0) opener.focus();
      else activitySearch.current?.focus();
    }, 0);
  }
  function keepFocusInTranscript(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Tab' || !transcriptDialog.current) return;
    const dialog = transcriptDialog.current;
    const focusable = [...dialog.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
      .filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0);
    if (!focusable.length) { event.preventDefault(); dialog.focus(); return; }
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    const current = document.activeElement;
    const focusOnControl = focusable.some((element) => element === current);
    if (event.shiftKey && (current === first || !focusOnControl)) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && (current === last || !focusOnControl)) {
      event.preventDefault(); first.focus();
    }
  }
  useEffect(() => {
    if (!selectedSessionId) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') closeTranscript(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedSessionId, onSessionClosed]);

  const rows = useMemo(() => section === 'activity' ? activityItems(snapshot, now, kind).map(item => displayActivity(item, language)) : [], [section, snapshot, now, kind, language]);
  const search = query.trim().toLocaleLowerCase(languageLocale(language));
  const profile = agentFilter && snapshot.agents.find((agent) => agent.id === agentFilter.id);
  const matches = useMemo(() => {
    const since = agentFilter ? usageStart(now, agentFilter.period).getTime() : 0;
    return rows.filter((item) => {
      if (agentFilter) {
        const started = Date.parse(item.timestamp);
        if (item.agentId !== agentFilter.id || !Number.isFinite(started) || started < since || started > now) return false;
      }
      return activityMatches(item, search, language);
    });
  }, [rows, agentFilter, now, search, language]);
  const filtered = status === 'all' ? matches : matches.filter((item) => item.status === status);
  const groups = activityGroups(filtered.slice(0, limit), now);
  const counts: Record<ActivityStatusFilter, number> = { all: matches.length, running: 0, attention: 0, finished: 0, stopped: 0, paused: 0, idle: 0 };
  for (const item of matches) counts[item.status]++;
  const filtering = Boolean(agentFilter || search || kind !== 'all' || status !== 'all');
  useEffect(() => { setLimit(100); }, [search, kind, status, agentFilter, snapshot.project.id]);
  const selectedSession = snapshot.sessions.find((item) => item.id === selectedSessionId) ?? (externalSession?.id === selectedSessionId ? externalSession : null);
  const terminalScreen = Boolean(selectedSession && usesTerminalScreen(selectedSession.output));
  const terminalCopyReady = Boolean(selectedSession && terminalSnapshot?.sessionId === selectedSession.id && terminalSnapshot.text.trim());
  const selectedAgent = selectedSession && snapshot.agents.find((agent) => agent.id === selectedSession.agentId);
  const rawEligible = Boolean(selectedSession && !terminalScreen && selectedAgent?.kind === 'codex');
  const overviewAvailable = rawEligible && !snapshot.team && !workspaceId && selectedSession?.projectId === snapshot.project.id &&
    typeof window.studio?.sessionRunEvidence === 'function';
  const transcriptMode = preferredMode === 'auto' ? (sourceWorkflow && overviewAvailable ? 'overview' : 'readable')
    : (preferredMode === 'overview' && !overviewAvailable || preferredMode === 'raw' && !rawEligible) ? 'readable' : preferredMode;
  const selectedRawTarget = selectedSession ? `${snapshot.project.id}:${selectedSession.cardId}:${selectedSession.id}` : null;
  const visibleRawLog = rawLog?.projectId === snapshot.project.id && rawLog?.cardId === selectedSession?.cardId && rawLog?.sessionId === selectedSession?.id ? rawLog : null;
  useEffect(() => {
    if (transcriptMode !== 'raw' || !selectedSession || !rawEligible || rawRequestTarget !== selectedRawTarget) return;
    let active = true;
    setRawLog(null);
    setRawLoading(true);
    setRawError('');
    void window.studio.sessionRawLog({ projectId: snapshot.project.id, cardId: selectedSession.cardId, sessionId: selectedSession.id })
      .then((value) => { if (active) setRawLog(value); })
      .catch(() => { if (active) setRawError(t.rawError); })
      .finally(() => { if (active) setRawLoading(false); });
    return () => { active = false; };
  }, [transcriptMode, selectedSession?.id, selectedSession?.cardId, snapshot.project.id, rawEligible, rawRequest, rawRequestTarget, selectedRawTarget]);
  function resetFilters() {
    setAgentFilter(null); setQuery(''); setKind('all'); setStatus('all');
    activitySearch.current?.focus();
  }

  function exportTranscript(session: Session) {
    const exportSession = sessionForReadableCopy(session);
    const cardTitle = snapshot.cards.find((card) => card.id === session.cardId)?.title ?? 'Entfernte Karte';
    const agentName = snapshot.agents.find((agent) => agent.id === session.agentId)?.name ?? 'Entfernter Agent';
    const blob = new Blob([serializeSessionTranscript(exportSession, cardTitle, agentName)], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = sessionTranscriptFileName(session.id);
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  function exportRawLog(log: SessionRawLog) {
    const blob = new Blob([log.text], { type: 'application/x-ndjson;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `branchloom-session-${log.sessionId}-raw.jsonl`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  async function saveAsNote(session: Session) {
    if (!onSaveSessionAsNote || savingNote || session.state === 'running') return;
    setSavingNote(true);
    try { await onSaveSessionAsNote(sessionForReadableCopy(session)); }
    finally { setSavingNote(false); }
  }

  function sessionForReadableCopy(session: Session): Session {
    if (!usesTerminalScreen(session.output)) return session;
    const text = terminalSnapshot?.sessionId === session.id ? terminalSnapshot.text : '';
    return { ...session, output: `[Gespeicherter Terminalausschnitt; ältere Bildschirmstände können überschrieben sein.]\n\n${text}` };
  }

  return <div className="standard-page activity-page">
    <h2 className="sr-only">{section === 'activity' ? t.projectActivity : t.projectUsage}</h2>
    {section === 'activity' && <div className="activity-toolbar">
      <div className="activity-tools">
        <label className="activity-query"><Search size={16} aria-hidden="true" />
          <input type="search" ref={activitySearch} value={query} onChange={(event) => setQuery(event.target.value)}
            placeholder={t.placeholder} aria-label={t.search} />
        </label>
        <select aria-label={t.kind} value={kind} onChange={(event) => { setAgentFilter(null); setKind(event.target.value as ActivityKindFilter); }}>
          <option value="all">{t.allKinds}</option><option value="session">{t.agentRuns}</option>
          <option value="workflow">{t.workflows}</option><option value="card">{t.latestByCard}</option>
        </select>
      </div>
    </div>}
    {section === 'usage' ? <UsagePanel snapshot={snapshot} now={now}
      initialPeriod={agentFilter?.period}
      onShowAgent={(id, period) => {
        setKind('session'); setStatus('all'); setQuery(''); setAgentFilter({ id, period }); onSection?.('activity');
      }}
      onOpenWorkflow={onOpenWorkflow} onOpenCard={onOpenCard} onOpenSession={openTranscript}
      workspaceId={workspaceId} onOpenTeamRun={onOpenTeamRun} key={snapshot.project.id} /> : <div className="activity-browser">
      <div className="activity-status-filters" role="group" aria-label={t.filterStatus}>
        {agentFilter && <button className="activity-agent-filter" type="button" autoFocus
          onClick={() => { setAgentFilter(null); activitySearch.current?.focus(); }}>
          <span className="sr-only">{t.removeFilter} </span>
          {profile ? <AgentIdentity agent={profile} /> : t.removedAgent}
          <span>{agentFilter.period} {t.days}</span><X size={14} aria-hidden="true" />
        </button>}
        {(Object.keys(statusNames) as ActivityStatusFilter[]).map((value) =>
          value === 'all' || value === status || counts[value] ? <button key={value} type="button"
            aria-pressed={status === value} data-status={value} onClick={() => setStatus(value)}>
            {statusNames[value]} <span>{counts[value]}</span>
          </button> : null)}
        {filtering ? <button type="button" className="activity-reset" onClick={resetFilters}>
          <X size={14} aria-hidden="true" />{t.reset}</button> : null}
      </div>
      <span className="sr-only" role="status">{filtered.length} {countLabel(language, filtered.length, 'entry')}</span>
      <div className="activity-list">
        {groups.map(([group, items]) => {
          const label = groupTitle(language, group, items[0]!);
          const axis = timeAxis(items, language);
          return <section key={group} aria-label={label} className={axis ? 'activity-group with-scale' : 'activity-group'}>
            <h2><span>{label}</span>{axis && <span className="activity-scale" aria-hidden="true">
              <span>{axis.from}</span><span>{t.duration}</span><span>{axis.to}</span>
            </span>}</h2>
            {items.map((item) => <ActivityRow key={`${item.kind}:${item.id}`} item={item} axis={axis} now={now}
              openTranscript={openTranscript} onOpenCard={onOpenCard} onOpenWorkflow={onOpenWorkflow} />)}
          </section>;
        })}
        {!groups.length ? <div className="activity-empty"><Clock3 size={24} aria-hidden="true" />
          <h3>{filtering ? t.noneFound : t.noActivity}</h3>
          <p>{filtering ? t.filterHint
            : t.startHint}</p>
        </div> : null}
      </div>
      {filtered.length > limit ? <button className="activity-load-more" type="button" onClick={() => setLimit((value) => value + 100)}>
        {t.showMore}{filtered.length - limit})</button> : null}
      {snapshot.sessions.length >= 200 ? <p className="activity-coverage">{t.coverage}</p> : null}
    </div>}
    {selectedSessionId ? <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeTranscript(); }}>
      <section ref={transcriptDialog} className="dialog wide activity-transcript-dialog" role="dialog" aria-modal="true" aria-labelledby="activity-transcript-title" tabIndex={-1} onKeyDown={keepFocusInTranscript}>
        <div className="dialog-heading"><div>
          {sourceWorkflow ? <button type="button" className="text-button return-to-workflow" onClick={() => onOpenWorkflow(sourceWorkflow)}>
            <ArrowLeft size={15} aria-hidden />{cardDetailLabels(language)('backToWorkflow')}</button> : <small>{t.agentRun}</small>}
          <h2 id="activity-transcript-title">{selectedSession ? snapshot.cards.find((card) => card.id === selectedSession.cardId)?.title ?? t.removedCard : t.agentHistory}</h2></div><button className="icon-button" type="button" autoFocus aria-label={t.closeHistory} onClick={closeTranscript}><X size={18} /></button></div>
        {selectedSession ? <div className="activity-transcript-meta">
          {selectedAgent ? <AgentIdentity agent={selectedAgent} /> : t.removedAgent}
          <span>#{selectedSession.cardId.slice(0, 6)}</span>
          <span>{t.startTime} {dateTime(selectedSession.startedAt, language)}</span>
          {selectedSession.state !== 'running' ? <span>{t.endTime} {selectedSession.endedAt ? dateTime(selectedSession.endedAt, language) : t.notRecorded}</span> : null}
          <span>{t.elapsed} {selectedSession.state === 'running' ? <RunningDuration start={Date.parse(selectedSession.startedAt)} /> : displayDuration(formatDuration(sessionDuration(selectedSession, now)), language)}</span>
          <span>{t.status} {activityLabel(language, sessionStatus(selectedSession, snapshot.interruptedSessions?.some((item) => item.sessionId === selectedSession.id)).label)}</span>
          {selectedSession.exitCode !== null ? <span>{t.exitCode} {selectedSession.exitCode}</span> : null}
        </div> : null}
        {selectedSession && rawEligible ? <div className="activity-transcript-switch" role="group" aria-label={t.outputView}>
          {overviewAvailable && <button type="button" aria-pressed={transcriptMode === 'overview'} onClick={() => setTranscriptMode('overview')}>{t.overview}</button>}
          <button type="button" aria-pressed={transcriptMode === 'readable'} onClick={() => setTranscriptMode('readable')}>{t.readable}</button>
          <button type="button" aria-pressed={transcriptMode === 'raw'} onClick={() => { setRawRequestTarget(selectedRawTarget); setTranscriptMode('raw'); }}>{t.raw}</button>
        </div> : null}
        {transcriptMode === 'overview' && selectedSession && overviewAvailable ?
          <ActivityRunOverview key={selectedRawTarget} session={selectedSession}
            task={snapshot.cards.find(card => card.id === selectedSession.cardId && card.projectId === snapshot.project.id)?.description} />
          : transcriptMode === 'raw' && selectedSession && rawEligible ? <><p className="activity-raw-notice">{t.rawHint} {visibleRawLog?.truncatedCharacters ? `${activityFormats[language].numbers.format(visibleRawLog.truncatedCharacters)} ${t.truncated}` : ''}</p><pre className="activity-transcript-output" role="log">{rawLoading ? t.rawLoading : rawError || visibleRawLog?.text || t.noRaw}</pre></> : terminalScreen && selectedSession ? <div className="activity-terminal-output"><p>{t.terminalHint}</p>
          <Suspense fallback={<p role="status">{t.terminalLoading}</p>}>
            <SessionTerminal key={selectedSession.id} session={selectedSession} allowInput={false} autoFocus={false} ariaLabel={t.terminal} onRenderedText={(text) => setTerminalSnapshot((old) => old?.sessionId === selectedSession.id && old.text === text ? old : { sessionId: selectedSession.id, text })} />
          </Suspense>
        </div> : <pre className="activity-transcript-output" role="log">{selectedSession ? readableSessionOutput(selectedSession.output) || t.noOutput : sessionLoading ? t.historyLoading : sessionError || t.notFound}</pre>}
        <div className="dialog-actions">{selectedSession && transcriptMode === 'readable' ? <button className="secondary-button" type="button" disabled={terminalScreen && !terminalCopyReady} onClick={() => exportTranscript(selectedSession)}><Download size={15} /> {terminalScreen ? t.saveExcerpt : t.saveText}</button> : null}{selectedSession && transcriptMode === 'raw' && rawEligible ? <><button className="secondary-button" type="button" onClick={() => setRawRequest((value) => value + 1)}>{t.refresh}</button><button className="secondary-button" type="button" disabled={!visibleRawLog || rawLoading || Boolean(rawError)} onClick={() => { if (visibleRawLog) exportRawLog(visibleRawLog); }}><Download size={15} /> {t.export}</button></> : null}{selectedSession && onSaveSessionAsNote && transcriptMode === 'readable' ? <button className="secondary-button" type="button" disabled={savingNote || selectedSession.state === 'running' || (terminalScreen && !terminalCopyReady)} onClick={() => void saveAsNote(selectedSession)}><BrainCircuit size={15} /> {savingNote ? t.saving : t.saveMemory}</button> : null}<button className="primary-button" type="button" onClick={closeTranscript}>{t.close}</button></div>
      </section>
    </div> : null}
  </div>;
}
