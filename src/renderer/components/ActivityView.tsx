import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { AgentCaption } from './AgentCaption';
import { AGENT_KIND_NAMES, AgentIdentity, agentRoleName } from './AgentIdentity';
import { ArrowUpRight, BrainCircuit, Clock3, Download, GitBranch, Search, X } from 'lucide-react';
import type { ProjectSnapshot, Session, SessionRawLog } from '../../shared/types';
import { activityGroups, activityItems, formatDuration, sessionDuration, sessionStatus,
  type ActivityItem, type ActivityKindFilter, type ActivityStatusFilter } from '../activity-data';
import { readableSessionOutput, serializeSessionTranscript, sessionTranscriptFileName, usesTerminalScreen } from '../activity-transcript';
import { usageStart, type UsagePeriod } from '../usage-data';
import { UsagePanel } from './UsagePanel';
import { SessionTerminal } from './LazySessionTerminal';
import '../activity.css';

interface Props { snapshot: ProjectSnapshot; openSession?: { id: string; token: number } | null; onSessionClosed?: () => void; onOpenCard: (id: string) => void; onOpenWorkflow: (id: string) => void; onSaveSessionAsNote?: (session: Session) => Promise<void> }

const fullTime = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

function dateTime(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? fullTime.format(date) : 'nicht erfasst';
}

const statusNames: Record<ActivityStatusFilter, string> = {
  all: 'Alle', running: 'Läuft', attention: 'Zu prüfen', finished: 'Beendet',
  stopped: 'Gestoppt', paused: 'Pausiert', idle: 'Ohne Lauf',
};
const shortTime = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const shortDay = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });

function activityMatches(item: ActivityItem, query: string) {
  if (!query) return true;
  const identity = item.agentCaption?.identity;
  return [item.title, item.subtitle, item.detail, item.statusLabel, `#${item.targetId}`, item.sessionId,
    identity?.kind && AGENT_KIND_NAMES[identity.kind], identity && agentRoleName(identity.role)]
    .some((value) => value?.toLocaleLowerCase('de-DE').includes(query));
}

function ActivityTime({ value, label, reference }: { value: string; label: string; reference?: number }) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return <span>Zeit unbekannt</span>;
  const showDate = reference !== undefined && new Date(reference).toDateString() !== date.toDateString();
  const description = `${label} · ${dateTime(value)}`;
  return <time dateTime={value} title={description} aria-label={description}>
    {showDate && `${shortDay.format(date)} `}{shortTime.format(date)}
  </time>;
}

/** Tick only the live clock. Keep the searchable list and the terminal outside the one-second update. */
function RunningDuration({ start }: { start: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) setNow(Date.now()); }, 1_000);
    return () => window.clearInterval(timer);
  }, []);
  return <>{Number.isFinite(start) && start <= now ? formatDuration(now - start) : 'Dauer fehlt'}</>;
}

// Compare parallel runs on one time axis per visible group. Durations are elapsed time, never estimates.
function timeAxis(items: ActivityItem[]) {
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
    ? new Date(at).toLocaleTimeString('de-DE', { timeStyle: last - first < 120_000 ? 'medium' : 'short' })
    : shortDay.format(at) + ' ' + shortTime.format(at);
  return { first, last, from: format(first), to: format(last) };
}

function ActivityRow({ item, axis, now, openTranscript, onOpenCard, onOpenWorkflow }: Pick<Props, 'onOpenCard' | 'onOpenWorkflow'> & {
  axis: ReturnType<typeof timeAxis>;
  item: ActivityItem; now: number; openTranscript: (id: string, opener: HTMLElement) => void;
}) {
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
      <ActivityTime value={item.timestamp} label={sessionId ? 'Gestartet' : 'Aktualisiert'}
        reference={running || (!workflow && !sessionId) ? now : undefined} />
      {sessionId ? <small>{running ? <RunningDuration start={start} /> : item.durationMs === null ? 'Dauer fehlt' : formatDuration(item.durationMs)}</small>
        : <small>Aktualisiert</small>}
    </div>
    <div className="activity-task">
      <h3>{item.title}</h3>
      <div className="activity-source">
        {workflow ? <><GitBranch size={14} aria-hidden="true" />{item.subtitle}</> : <>
          <span className="activity-card-number" title={item.targetId}>{shortId}</span>
          {item.agentCaption ? <AgentCaption caption={item.agentCaption} /> : sessionId ? 'Entfernter Agent' : item.detail}
        </>}
      </div>
    </div>
    {axis && sessionId && item.durationMs !== null && Number.isFinite(start) && <div className="activity-interval" aria-hidden="true"
      title={`${dateTime(item.timestamp)} – ${running ? 'jetzt' : dateTime(item.endedAt!)} · ${formatDuration(item.durationMs)}`}>
      <span style={{ left: `${(start - axis.first) / (axis.last - axis.first) * 100}%`,
        width: `${item.durationMs / (axis.last - axis.first) * 100}%` }} />
    </div>}
    <div className="activity-state">
      <strong>{item.statusLabel}</strong>
      {workflow ? <small>{item.detail}</small> : null}
      {sessionId && (eventTime || item.exitCode !== null) ? <small>
        {eventTime ? <>{running ? 'Letzte Ausgabe' : 'Ende'} <ActivityTime value={eventTime} label={running ? 'Letzte Ausgabe' : 'Beendet'} reference={start} /></> : null}
        {item.exitCode !== null ? <>{eventTime ? ' · ' : ''}Exit {item.exitCode}</> : null}
      </small> : null}
    </div>
    <div className="activity-row-actions">
      {sessionId ? <button type="button" onClick={(event) => openTranscript(sessionId, event.currentTarget)}
        aria-label={`Verlauf ansehen · ${item.title} · ${dateTime(item.timestamp)}`}>Verlauf ansehen</button> : null}
      {!item.missingTarget ? <button type="button" className="activity-target"
        aria-label={`${workflow ? 'Zum Workflow' : 'Zur Karte'} · ${item.title}`}
        onClick={() => workflow ? onOpenWorkflow(item.targetId) : onOpenCard(item.targetId)}>
        {workflow ? 'Zum Workflow' : 'Zur Karte'}<ArrowUpRight size={14} aria-hidden="true" />
      </button> : null}
    </div>
  </article>;
}

export function ActivityView({ snapshot, openSession, onSessionClosed, onOpenCard, onOpenWorkflow, onSaveSessionAsNote }: Props) {
  const [section, setSection] = useState<'activity' | 'usage'>('activity');
  const [kind, setKind] = useState<ActivityKindFilter>('all');
  const [status, setStatus] = useState<ActivityStatusFilter>('all');
  const [agentFilter, setAgentFilter] = useState<{ id: string; period: UsagePeriod } | null>(null);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(100);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [externalSession, setExternalSession] = useState<Session | null>(null);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [sessionError, setSessionError] = useState('');
  const [transcriptMode, setTranscriptMode] = useState<'readable' | 'raw'>('readable');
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
  const selectedInSnapshot = Boolean(selectedSessionId && snapshot.sessions.some((item) => item.id === selectedSessionId));
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(timer); }, []);
  useEffect(() => { setAgentFilter(null); setSelectedSessionId(null); setExternalSession(null); setTerminalSnapshot(null); transcriptOpener.current = null; }, [snapshot.project.id]);
  useEffect(() => { setTranscriptMode('readable'); setRawRequestTarget(null); setRawLog(null); setRawLoading(false); setRawError(''); }, [snapshot.project.id, selectedSessionId]);
  useEffect(() => {
    if (openSession) {
      // Deep links can arrive after their original view has unmounted. Return
      // to the activity search rather than focusing the document body.
      transcriptOpener.current = null;
      setSection('activity');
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
      .catch(() => { if (active) setSessionError('Dieser gespeicherte Verlauf konnte nicht geladen werden.'); })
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

  const rows = useMemo(() => section === 'activity' ? activityItems(snapshot, now, kind) : [], [section, snapshot, now, kind]);
  const search = query.trim().toLocaleLowerCase('de-DE');
  const profile = agentFilter && snapshot.agents.find((agent) => agent.id === agentFilter.id);
  const matches = useMemo(() => {
    const since = agentFilter ? usageStart(now, agentFilter.period).getTime() : 0;
    return rows.filter((item) => {
      if (agentFilter) {
        const started = Date.parse(item.timestamp);
        if (item.agentId !== agentFilter.id || !Number.isFinite(started) || started < since || started > now) return false;
      }
      return activityMatches(item, search);
    });
  }, [rows, agentFilter, now, search]);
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
      .catch(() => { if (active) setRawError('Rohprotokoll konnte nicht geladen werden.'); })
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
    <h2 className="sr-only">{section === 'activity' ? 'Projektaktivität' : 'Nutzung im Projekt'}</h2>
    <div className="activity-toolbar">
      <div className="activity-section-switch" role="group" aria-label="Aktivitätsbereich">
        <button type="button" aria-pressed={section === 'activity'} onClick={() => setSection('activity')}>Aktivität</button>
        <button type="button" aria-pressed={section === 'usage'} onClick={() => setSection('usage')}>Nutzung</button>
      </div>
      {section === 'activity' ? <div className="activity-tools">
        <label className="activity-query"><Search size={16} aria-hidden="true" />
          <input type="search" ref={activitySearch} value={query} onChange={(event) => setQuery(event.target.value)}
            placeholder="Aufgabe, #ID oder Agent" aria-label="Aktivität durchsuchen" />
        </label>
        <select aria-label="Art der Aktivität" value={kind} onChange={(event) => { setAgentFilter(null); setKind(event.target.value as ActivityKindFilter); }}>
          <option value="all">Alle Aktivitäten</option><option value="session">Agentenläufe</option>
          <option value="workflow">Workflows</option><option value="card">Letzter Lauf je Karte</option>
        </select>
      </div> : null}
    </div>
    {section === 'usage' ? <UsagePanel snapshot={snapshot} now={now}
      initialPeriod={agentFilter?.period}
      onShowAgent={(id, period) => {
        setKind('session'); setStatus('all'); setQuery(''); setAgentFilter({ id, period }); setSection('activity');
      }}
      onOpenWorkflow={onOpenWorkflow} onOpenCard={onOpenCard} /> : <div className="activity-browser">
      <div className="activity-status-filters" role="group" aria-label="Nach Status filtern">
        {agentFilter && <button className="activity-agent-filter" type="button" autoFocus
          onClick={() => { setAgentFilter(null); activitySearch.current?.focus(); }}>
          <span className="sr-only">Filter entfernen </span>
          {profile ? <AgentIdentity agent={profile} /> : 'Entfernter Agent'}
          <span>{agentFilter.period} Tage</span><X size={14} aria-hidden="true" />
        </button>}
        {(Object.keys(statusNames) as ActivityStatusFilter[]).map((value) =>
          value === 'all' || value === status || counts[value] ? <button key={value} type="button"
            aria-pressed={status === value} data-status={value} onClick={() => setStatus(value)}>
            {statusNames[value]} <span>{counts[value]}</span>
          </button> : null)}
        {filtering ? <button type="button" className="activity-reset" onClick={resetFilters}>
          <X size={14} aria-hidden="true" />Filter zurücksetzen</button> : null}
      </div>
      <span className="sr-only" role="status">{filtered.length} {filtered.length === 1 ? 'Eintrag' : 'Einträge'}</span>
      <div className="activity-list">
        {groups.map(([label, items]) => {
          const axis = timeAxis(items);
          return <section key={label} aria-label={label} className={axis ? 'activity-group with-scale' : 'activity-group'}>
            <h2><span>{label}</span>{axis && <span className="activity-scale" aria-hidden="true">
              <span>{axis.from}</span><span>Laufzeit</span><span>{axis.to}</span>
            </span>}</h2>
            {items.map((item) => <ActivityRow key={`${item.kind}:${item.id}`} item={item} axis={axis} now={now}
              openTranscript={openTranscript} onOpenCard={onOpenCard} onOpenWorkflow={onOpenWorkflow} />)}
          </section>;
        })}
        {!groups.length ? <div className="activity-empty"><Clock3 size={24} aria-hidden="true" />
          <h3>{filtering ? 'Keine Treffer' : 'Noch keine Aktivität'}</h3>
          <p>{filtering ? 'Ändere den Filter oder suche nach einem anderen Titel, einer Karten-ID oder einem Agenten.'
            : 'Sobald du einen Agenten startest oder einen Workflow anlegst, erscheint der Verlauf hier.'}</p>
        </div> : null}
      </div>
      {filtered.length > limit ? <button className="activity-load-more" type="button" onClick={() => setLimit((value) => value + 100)}>
        Weitere Einträge anzeigen ({filtered.length - limit})</button> : null}
      {snapshot.sessions.length >= 200 ? <p className="activity-coverage">Die Ansicht enthält die letzten 200 Sitzungen und offene Unterbrechungen. Ältere Läufe können fehlen.</p> : null}
    </div>}
    {selectedSessionId ? <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeTranscript(); }}>
      <section ref={transcriptDialog} className="dialog wide activity-transcript-dialog" role="dialog" aria-modal="true" aria-labelledby="activity-transcript-title" tabIndex={-1} onKeyDown={keepFocusInTranscript}>
        <div className="dialog-heading"><div><small>Agentenlauf</small><h2 id="activity-transcript-title">{selectedSession ? snapshot.cards.find((card) => card.id === selectedSession.cardId)?.title ?? 'Entfernte Karte' : 'Agentenverlauf'}</h2></div><button className="icon-button" type="button" autoFocus aria-label="Verlauf schließen" onClick={closeTranscript}><X size={18} /></button></div>
        {selectedSession ? <div className="activity-transcript-meta">
          {selectedAgent ? <AgentIdentity agent={selectedAgent} /> : 'Entfernter Agent'}
          <span>#{selectedSession.cardId.slice(0, 6)}</span>
          <span>Beginn: {dateTime(selectedSession.startedAt)}</span>
          {selectedSession.state !== 'running' ? <span>Ende: {selectedSession.endedAt ? dateTime(selectedSession.endedAt) : 'nicht erfasst'}</span> : null}
          <span>Dauer: {selectedSession.state === 'running' ? <RunningDuration start={Date.parse(selectedSession.startedAt)} /> : formatDuration(sessionDuration(selectedSession, now))}</span>
          <span>Status: {sessionStatus(selectedSession, snapshot.interruptedSessions?.some((item) => item.sessionId === selectedSession.id)).label}</span>
          {selectedSession.exitCode !== null ? <span>Exit-Code: {selectedSession.exitCode}</span> : null}
        </div> : null}
        {selectedSession ? <div className="activity-transcript-switch" role="group" aria-label="Ausgabeansicht"><button type="button" aria-pressed={transcriptMode === 'readable'} onClick={() => setTranscriptMode('readable')}>Lesbare Ausgabe</button>{rawEligible ? <button type="button" aria-pressed={transcriptMode === 'raw'} onClick={() => { setRawRequestTarget(selectedRawTarget); setTranscriptMode('raw'); }}>Codex-Rohereignisse</button> : null}</div> : null}
        {transcriptMode === 'raw' && selectedSession && rawEligible ? <><p className="activity-raw-notice">Lokales Codex-JSONL-Protokoll. Kann Prompts und Werkzeugdaten enthalten; Export nur über die Schaltfläche unten. {visibleRawLog?.truncatedCharacters ? `${visibleRawLog.truncatedCharacters.toLocaleString('de-DE')} ältere Zeichen wurden wegen der Speichergrenze entfernt.` : ''}</p><pre className="activity-transcript-output" role="log">{rawLoading ? 'Rohprotokoll wird geladen…' : rawError || visibleRawLog?.text || 'Für diesen Lauf ist kein Codex-JSONL gespeichert.'}</pre></> : terminalScreen && selectedSession ? <div className="activity-terminal-output"><p>Interaktiver Terminalstand. Codex zeichnet den Bildschirm mehrfach neu; ältere Ansichten können überschrieben sein. Der Text-Export enthält den hier aufgezeichneten Ausschnitt.</p>
          <Suspense fallback={<p role="status">Terminal wird geladen…</p>}>
            <SessionTerminal key={selectedSession.id} session={selectedSession} allowInput={false} autoFocus={false} fontSize={13} ariaLabel="Aufgezeichneter Agententerminalstand" onRenderedText={(text) => setTerminalSnapshot((old) => old?.sessionId === selectedSession.id && old.text === text ? old : { sessionId: selectedSession.id, text })} />
          </Suspense>
        </div> : <pre className="activity-transcript-output" role="log">{selectedSession ? readableSessionOutput(selectedSession.output) || 'Noch keine Ausgabe gespeichert.' : sessionLoading ? 'Verlauf wird geladen…' : sessionError || 'Verlauf nicht gefunden.'}</pre>}
        <div className="dialog-actions">{selectedSession && transcriptMode === 'readable' ? <button className="secondary-button" type="button" disabled={terminalScreen && !terminalCopyReady} onClick={() => exportTranscript(selectedSession)}><Download size={15} /> {terminalScreen ? 'Ausschnitt als Text speichern' : 'Als Text speichern'}</button> : null}{selectedSession && transcriptMode === 'raw' && rawEligible ? <><button className="secondary-button" type="button" onClick={() => setRawRequest((value) => value + 1)}>Aktualisieren</button><button className="secondary-button" type="button" disabled={!visibleRawLog || rawLoading || Boolean(rawError)} onClick={() => { if (visibleRawLog) exportRawLog(visibleRawLog); }}><Download size={15} /> Rohprotokoll exportieren</button></> : null}{selectedSession && onSaveSessionAsNote && transcriptMode === 'readable' ? <button className="secondary-button" type="button" disabled={savingNote || selectedSession.state === 'running' || (terminalScreen && !terminalCopyReady)} onClick={() => void saveAsNote(selectedSession)}><BrainCircuit size={15} /> {savingNote ? 'Speichert…' : 'In Memory speichern'}</button> : null}<button className="primary-button" type="button" onClick={closeTranscript}>Schließen</button></div>
      </section>
    </div> : null}
  </div>;
}
