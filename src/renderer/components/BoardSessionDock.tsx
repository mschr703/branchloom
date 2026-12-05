import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bell, ChevronDown, Code2, Eye, Sparkles, Terminal } from 'lucide-react';
import type { ProjectSnapshot, Session } from '../../shared/types';
import type { SessionRunEvidence } from '../../shared/session-evidence';
import type { HostedTeamMemberActivity } from '../../main/team-local-service';
import type { TeamPresenceMember } from '../../shared/team-presence';
import type { WorkflowRunEvidence } from '../../shared/workflow-evidence';
import { observedSessionActivity, observedSessionSteps, readableSessionOutput } from '../activity-transcript';
import { cardWorkflowSignal } from '../board-workflow-signals';
import { memberRunFreshness, memberRunReportLabel } from '../member-run-freshness';
import { agentCardHistory, sessionAttention, workflowAttentionForSession } from '../session-dock-model';
import { useSessionInputMode } from '../session-input-mode';
import './board-session-dock.css';

interface Props {
  snapshot: ProjectSnapshot;
  onOpenSession: (cardId: string, sessionId: string) => void;
  memberActivity?: HostedTeamMemberActivity | null;
  memberActivityError?: boolean;
  onOpenMemberCard?: (cardId: string) => void;
  onShowCard?: (cardId: string) => void;
  onOpenTeamCard?: (cardId: string) => void;
  onOpenQaReport?: (cardId: string, reportId: string) => void;
  teamPresence?: TeamPresenceMember[];
  workflowEvidence?: Record<string, WorkflowRunEvidence>;
}

/** Quote recorded output only. Structured protocol frames belong in the full session. */
export function sessionOutputPreview(output: string, maxLines = 3, maxChars = 480): string {
  return readableSessionOutput(output).split('\n').map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0 && !/^\s*\{\s*"type"\s*:/.test(line))
    .slice(-maxLines).join('\n').slice(-maxChars);
}

const stateLabel = (session: Session) => session.state === 'running' ? 'Läuft' : session.state === 'failed' ? 'Fehler' : session.state === 'stopped' ? 'Gestoppt' : 'Beendet';
const outputTime = (session: Session) => session.lastOutputAt && Number.isFinite(Date.parse(session.lastOutputAt))
  ? new Date(session.lastOutputAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : null;

export function BoardSessionDock({ snapshot, onOpenSession, memberActivity = null,
  memberActivityError = false, onOpenMemberCard, onShowCard, onOpenTeamCard, onOpenQaReport,
  teamPresence = [], workflowEvidence = {} }: Props) {
  const running = snapshot.sessions.filter((session) => session.state === 'running').sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const recent = [...snapshot.sessions].filter((session) => session.state !== 'running')
    .sort((a, b) => (b.endedAt ?? b.startedAt).localeCompare(a.endedAt ?? a.startedAt)).slice(0, 3);
  const [agentFilter, setAgentFilter] = useState('all');
  const [followAgentId, setFollowAgentId] = useState<string | null>(null);
  const followedLatest = followAgentId ? [...snapshot.sessions].filter((session) => session.agentId === followAgentId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] : null;
  const baseVisible = agentFilter === 'all' ? [...running, ...recent]
    : [...snapshot.sessions].filter((session) => session.agentId === agentFilter)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 3);
  const visible = followedLatest && !baseVisible.some((session) => session.id === followedLatest.id)
    ? [...baseVisible, followedLatest] : baseVisible;
  const [expanded, setExpanded] = useState(running.length > 0);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState<'all' | 'local' | 'team'>('all');
  const [detailTab, setDetailTab] = useState<'result' | 'cards' | 'team' | 'notices'>('result');
  const [evidenceRefresh, setEvidenceRefresh] = useState(0);
  const [runEvidence, setRunEvidence] = useState<{ sessionId: string; value: SessionRunEvidence | null; error: boolean } | null>(null);
  const previousCount = useRef(running.length);
  const followedCardId = useRef<string | null>(null);
  const agentOptions = [...new Set(snapshot.sessions.map((session) => session.agentId))].map((id) => ({
    id, name: snapshot.agents.find((agent) => agent.id === id)?.name ?? 'Agent unbekannt',
  }));
  const agentOptionKey = agentOptions.map((agent) => agent.id).join('|');
  const filtered = agentFilter === 'all' ? visible : visible.filter((session) => session.agentId === agentFilter);
  const selected = (followAgentId ? filtered.find((session) => session.id === followedLatest?.id) : null)
    ?? filtered.find((session) => session.id === selectedSessionId) ?? filtered[0] ?? null;
  const selectedCard = selected ? snapshot.cards.find((card) => card.id === selected.cardId) : null;
  const selectedAgent = selected ? snapshot.agents.find((agent) => agent.id === selected.agentId) : null;
  const selectedInputMode = useSessionInputMode(snapshot.project.id, selected, selectedAgent?.kind);
  const excerpt = selected ? sessionOutputPreview(selected.output, 9, 1500) : '';
  const latestActivity = selected ? observedSessionActivity(selected.output) : null;
  const selectedOutputTime = selected ? outputTime(selected) : null;
  const recentSteps = selected ? observedSessionSteps(selected.output) : [];
  const selectedColumn = selectedCard ? snapshot.columns.find((column) => column.id === selectedCard.columnId) : null;
  const selectedSignal = selectedCard ? cardWorkflowSignal(selectedCard.id, snapshot.workflows, workflowEvidence) : null;
  const attention = selected ? sessionAttention(selected, null)
    ?? workflowAttentionForSession(selected, snapshot.workflows, workflowEvidence) : null;
  const history = selected ? agentCardHistory(snapshot.sessions, snapshot.cards, selected.agentId) : [];
  const boardViewers = teamPresence.filter((member) => member.view === 'board');
  const cardViewers = selectedCard ? boardViewers.filter((member) => member.cardId === selectedCard.id) : [];
  const memberRuns = [...(memberActivity?.runs ?? []), ...(memberActivity?.recent ?? [])];
  const localSummary = `${running.length} aktiv · ${recent.length} zuletzt`;
  const summary = memberActivity ? `${running.length} lokal aktiv · ${recent.length} lokal zuletzt · ${memberRuns.length}${memberActivity.truncated ? '+' : ''} ${memberRuns.length === 1 && !memberActivity.truncated ? 'Team-Meldung' : 'Team-Meldungen'}`
    : memberActivityError ? `${localSummary} · Team-Meldungen nicht verfügbar` : localSummary;
  const accessibleSummary = `${running.length} ${running.length === 1 ? 'aktiver lokaler Lauf' : 'aktive lokale Läufe'}, ${recent.length} ${recent.length === 1 ? 'zuletzt gespeicherter lokaler Lauf' : 'zuletzt gespeicherte lokale Läufe'}`;
  const accessibleTeamSummary = memberActivity ? `, ${memberRuns.length}${memberActivity.truncated ? ' oder mehr' : ''} ${memberRuns.length === 1 && !memberActivity.truncated ? 'Team-Meldung' : 'Team-Meldungen'}`
    : memberActivityError ? ', Team-Meldungen nicht verfügbar' : '';
  const showLocal = !memberActivity || sourceFilter !== 'team';
  const showTeam = Boolean(memberActivity && sourceFilter !== 'local');
  const fetchedRunEvidence = runEvidence?.sessionId === selected?.id ? runEvidence : null;
  const gitResult = selected?.state !== 'running' ? fetchedRunEvidence?.value?.gitResult : null;

  useEffect(() => {
    if (running.length > previousCount.current) setExpanded(true);
    previousCount.current = running.length;
  }, [running.length]);
  useEffect(() => { if (memberRuns.length) setExpanded(true); }, [memberRuns.length]);
  useEffect(() => { if (!memberActivity) setSourceFilter('all'); }, [memberActivity?.ownerMemberId]);
  useEffect(() => {
    if (agentFilter !== 'all' && !agentOptions.some((agent) => agent.id === agentFilter)) setAgentFilter('all');
  }, [agentFilter, agentOptionKey]);
  useEffect(() => {
    if (!followAgentId || !followedLatest || !onShowCard) return;
    if (followedCardId.current === followedLatest.cardId) return;
    followedCardId.current = followedLatest.cardId;
    onShowCard(followedLatest.cardId);
  }, [followAgentId, followedLatest?.cardId, onShowCard]);
  useEffect(() => {
    if (!expanded || !selected || detailTab !== 'result') return;
    let active = true;
    setRunEvidence(null);
    if (typeof window.studio?.sessionRunEvidence !== 'function') {
      setRunEvidence({ sessionId: selected.id, value: null, error: true });
      return;
    }
    void window.studio.sessionRunEvidence({ projectId: snapshot.project.id, sessionId: selected.id })
      .then((value) => {
        if (!active) return;
        const valid = value.sessionId === selected.id && value.projectId === snapshot.project.id && value.cardId === selected.cardId;
        setRunEvidence({ sessionId: selected.id, value: valid ? value : null, error: !valid });
      })
      .catch(() => { if (active) setRunEvidence({ sessionId: selected.id, value: null, error: true }); });
    return () => { active = false; };
  }, [snapshot.project.id, selected?.id, selected?.state, selected?.endedAt, detailTab, evidenceRefresh, expanded]);
  useEffect(() => {
    if (!expanded || !selected || typeof window.studio?.onSessionEvent !== 'function') return;
    return window.studio.onSessionEvent((event) => {
      if (event.type === 'evidence' && event.sessionId === selected.id && event.cardId === selected.cardId)
        setEvidenceRefresh((value) => value + 1);
    });
  }, [expanded, selected?.id, selected?.cardId]);

  return <section className="board-session-dock" aria-label="Agentensitzungen">
    <button type="button" className="board-session-toggle" aria-expanded={expanded} aria-controls={expanded ? 'board-session-list' : undefined}
      aria-label={`Agentensitzungen: ${accessibleSummary}${accessibleTeamSummary}; ${expanded ? 'einklappen' : 'ausklappen'}`}
      onClick={() => setExpanded((value) => !value)}>
      <Terminal size={15} aria-hidden="true" />
      <span>Agentensitzungen</span>
      <strong>{summary}</strong>
      <ChevronDown size={15} aria-hidden="true" />
    </button>
    {expanded ? <div id="board-session-list" className={`board-session-list board-session-workspace${memberActivity ? ' has-member-reports' : ''}`}>
      <div className="board-session-filters">
        <div className="board-session-scope" role="group" aria-label="Laufquelle">
          {memberActivity ? <>
            <button type="button" aria-pressed={sourceFilter === 'all'} onClick={() => setSourceFilter('all')}>Alle</button>
            <button type="button" aria-pressed={sourceFilter === 'local'} onClick={() => setSourceFilter('local')}>Lokal</button>
            <button type="button" aria-pressed={sourceFilter === 'team'} onClick={() => setSourceFilter('team')}>Team</button>
          </> : <>
            <button type="button" aria-pressed="true">Alle</button>
            <button type="button" disabled title="Sitzungen haben noch keine verlässliche Mitgliedszuordnung.">Meine</button>
            <button type="button" disabled title="Team-Agenten benötigen zugeordnete Worker-Läufe.">Team</button>
          </>}
        </div>
        {showLocal ? <label>Agent <select aria-label="Agent filtern" value={agentFilter} onChange={(event) => { setAgentFilter(event.target.value); setFollowAgentId(null); followedCardId.current = null; setSelectedSessionId(null); }}>
          <option value="all">Alle Agenten</option>{agentOptions.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
        </select></label> : null}
        {!memberActivity ? <span className="board-session-scope-note">Meine/Team: Mitgliedszuordnung fehlt noch</span> : null}
      </div>
      {showLocal && visible.length ? <div className="board-session-layout">
        <div className="board-session-agent-list" aria-label="Laufende und letzte Agentenläufe">
          {filtered.map((session) => {
            const card = snapshot.cards.find((item) => item.id === session.cardId);
            const agent = snapshot.agents.find((item) => item.id === session.agentId);
            const activity = observedSessionActivity(session.output);
            const rowAttention = sessionAttention(session, null)
              ?? workflowAttentionForSession(session, snapshot.workflows, workflowEvidence);
            const lastOutputTime = outputTime(session);
            return <button type="button" key={session.id} className="board-session-agent" data-attention={rowAttention?.kind ?? undefined}
              aria-pressed={selected?.id === session.id} onClick={() => { setFollowAgentId(null); followedCardId.current = null; setSelectedSessionId(session.id); setDetailTab('result'); }}>
              <span className="board-session-agent-icon" aria-hidden="true">{agent?.kind === 'codex' ? <Code2 size={16} /> : agent?.kind === 'claude' ? <Sparkles size={16} /> : <Terminal size={16} />}</span>
              <span className="board-session-agent-copy"><strong>{agent?.name ?? 'Agent unbekannt'}</strong><small>#{card?.id.slice(0, 6) ?? '—'} · {snapshot.columns.find((column) => column.id === card?.columnId)?.name ?? 'Karte fehlt'}</small><span className="board-session-agent-card">{card?.title ?? 'Karte nicht mehr verfügbar'}</span><span>{activity ?? (session.state === 'running' ? 'Wartet auf erste Ausgabe' : 'Keine Ausgabe gespeichert')}</span>{session.output ? <small className="board-session-output-time">{lastOutputTime ? <>Ausgabe <time dateTime={session.lastOutputAt!}>{lastOutputTime}</time></> : 'Ausgabezeit nicht erfasst'}</small> : null}</span>
              <span className="board-session-agent-state">{rowAttention?.kind === 'review' || rowAttention?.kind === 'manual'
                ? <><AlertTriangle size={13} aria-hidden="true" /> {rowAttention.kind === 'review' ? 'Review nötig' : 'Manuell offen'}</>
                : stateLabel(session)}</span>
            </button>;
          })}
          {!filtered.length ? <p className="board-session-empty">Für diesen Agenten ist gerade kein Lauf sichtbar.</p> : null}
        </div>
        {selected ? <><section className="board-session-detail" aria-label="Ausgewählter Agentenlauf">
          <header><div><span className="board-session-source">{selectedAgent?.name ?? 'Agent unbekannt'} · {selectedAgent?.kind ?? 'CLI'} · #{selectedCard?.id.slice(0, 6) ?? '—'}</span><strong>{selectedCard?.title ?? 'Karte nicht mehr verfügbar'}</strong><span>{selectedColumn?.name ?? 'Karte nicht verfügbar'} · {stateLabel(selected)} · {Number.isNaN(Date.parse(selected.startedAt)) ? 'Startzeit unbekannt' : 'Start ' + new Date(selected.startedAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</span></div>
            {selectedCard ? <button type="button" title={selected.state === 'running' && selectedInputMode === 'interactive' ? 'Öffnet die Karte mit der laufenden Sitzung und dem Nachrichtenfeld' : undefined}
              onClick={() => onOpenSession(selectedCard.id, selected.id)}>{selected.state === 'running' && selectedInputMode === 'interactive' ? 'Agent lenken' : 'Sitzung öffnen'}</button> : null}</header>
          {selectedCard ? <div className="board-session-follow"><span>Aktuelle Karte: <strong>#{selectedCard.id.slice(0, 6)} · {selectedCard.title}</strong></span>
            <button type="button" aria-pressed={followAgentId === selected.agentId} onClick={() => { const enable = followAgentId !== selected.agentId; followedCardId.current = enable ? selectedCard.id : null; setFollowAgentId(enable ? selected.agentId : null); setSelectedSessionId(null); if (enable) onShowCard?.(selectedCard.id); }}>{followAgentId === selected.agentId ? 'Folge Agent' : 'Agent folgen'}</button>
            <button type="button" disabled={!onShowCard} onClick={() => onShowCard?.(selectedCard.id)}>Karte zeigen</button></div> : null}
          {attention ? <div className="board-session-attention" data-kind={attention.kind}><strong>{attention.title}</strong><span>{attention.detail}</span><small>{attention.next}</small></div> : null}
          <div className="board-session-now" aria-label="Zuletzt beobachtete Agentenaktivität">
            <span className={'board-session-running state-' + selected.state} aria-hidden="true" />
            <div><small>Zuletzt aufgezeichnet</small><strong>{latestActivity ?? (selected.state === 'running' ? 'Wartet auf erste Ausgabe' : 'Keine Ausgabe gespeichert')}</strong></div>
          </div>
          <details className="board-session-timeline">
            <summary className="board-session-timeline-heading"><strong>Laufmeldungen und Zeiten</strong><small>{selected.output ? selectedOutputTime ? <>Letzte Ausgabe <time dateTime={selected.lastOutputAt!}>{selectedOutputTime}</time></> : 'Ausgabezeit nicht erfasst' : stateLabel(selected)}</small></summary>
            <ol>
              <li><time dateTime={selected.startedAt}>{Number.isNaN(Date.parse(selected.startedAt)) ? '—' : new Date(selected.startedAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</time><span>Prozess gestartet</span></li>
              {recentSteps.length ? recentSteps.map((step, index) => <li key={`${index}-${step}`} className={index === recentSteps.length - 1 ? 'is-latest' : undefined}><span aria-label="Zeitpunkt nicht gespeichert">—</span><span>{step}</span></li>)
                : <li><span aria-label="Zeitpunkt nicht gespeichert">—</span><span>{selected.state === 'running' ? 'Wartet auf erste Ausgabe' : 'Keine Ausgabe gespeichert'}</span></li>}
              {selected.endedAt && selected.state !== 'running' ? <li><time dateTime={selected.endedAt}>{Number.isNaN(Date.parse(selected.endedAt)) ? '—' : new Date(selected.endedAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</time><span>{selected.state === 'exited' ? 'Prozess beendet; Ergebnis prüfen' : selected.state === 'failed' ? 'Lauf fehlgeschlagen' : 'Lauf gestoppt'}</span></li> : null}
            </ol>
            <p>Es erscheinen höchstens drei Ausgabezeilen. Sie haben keinen gespeicherten Einzelzeitpunkt; die angezeigte Ausgabezeit gilt nur für den letzten gespeicherten Block. Die Meldungen belegen weder Modellgedanken noch fertige Features.</p>
          </details>
          <details className="board-session-raw"><summary>Lesbare Ausgabe anzeigen</summary><pre role="log" aria-live="off" aria-label="Zuletzt aufgezeichnete Agentenausgabe">{excerpt || (selected.state === 'running' ? 'Noch keine Ausgabe des laufenden Agenten.' : 'Keine Ausgabe gespeichert.')}</pre></details>
        </section>
        <aside className="board-session-context" aria-label="Kontext zur Sitzung">
          <nav aria-label="Sitzungsdetails">{([['result', 'Ergebnis'], ['cards', 'Karten'], ['team', 'Team'], ['notices', 'Hinweise']] as const).map(([id, label]) => <button key={id} type="button" aria-current={detailTab === id ? 'page' : undefined} onClick={() => setDetailTab(id)}>{label}</button>)}</nav>
          {detailTab === 'result' ? <div className="board-session-context-body"><h3>Ergebnis und Kontext</h3><p>{selected.state === 'running' ? 'Der Agent arbeitet noch. Ein Funktionsresultat ist nicht bestätigt.' : selected.state === 'exited' ? 'Der Prozess ist beendet. Prüfe Diff und Tests auf der Karte.' : 'Ein fertiges Ergebnis ist nicht belegt.'}</p>{selectedSignal ? <><h4>Kartenworkflow über alle Läufe</h4><p>{selectedSignal.summary}</p></> : null}
            {gitResult ? <div className="board-session-git-result">
              <h4>Git-Stand nach Lauf</h4>
              <p>{gitResult.fileCount === 0 ? 'Keine geänderten Dateien im Checkout erfasst.'
                : `${gitResult.fileCount} ${gitResult.fileCount === 1 ? 'Dateipfad' : 'Dateipfade'} im ${gitResult.git.scope === 'card-worktree' ? 'Karten-Worktree' : 'Projekt-Checkout'} beobachtet.`}</p>
              {gitResult.files.length ? <ul>{gitResult.files.map((file) => <li key={file}><code title={file}>{file}</code></li>)}</ul> : null}
              {gitResult.truncated ? <small>Weitere Dateipfade sind im gespeicherten Schnappschuss nicht einzeln aufgeführt.</small> : null}
              <small>Stand <time dateTime={gitResult.git.checkedAt}>{new Date(gitResult.git.checkedAt).toLocaleString('de-DE')}</time>. {gitResult.preexistingChanges ? 'Der Checkout hatte bereits beim Start Änderungen. ' : ''}Der Schnappschuss belegt nicht, wer die Dateien geändert hat; der aktuelle Diff kann inzwischen anders sein.</small>
              {selectedCard ? <button type="button" onClick={() => onOpenSession(selectedCard.id, selected.id)}>Karte zur Diff-Prüfung öffnen</button> : null}
            </div> : null}
            {fetchedRunEvidence?.value?.linkedQa.length ? <div className="board-session-linked-qa">
              <div><h4>Diesem Lauf zugeordnete Browser-QA</h4>
                <button type="button" onClick={() => setEvidenceRefresh((value) => value + 1)}>Aktualisieren</button></div>
              <ul>{fetchedRunEvidence.value.linkedQa.map((qa) => <li key={qa.reportId} data-status={qa.status}>
                <span><strong>{qa.status !== 'passed' ? <AlertTriangle size={12} aria-hidden="true" /> : null}
                  {qa.status === 'passed' ? 'Ohne erfasste Fehler' : qa.status === 'failed' ? 'Mit Fehlern' : 'Prüffehler'}</strong>
                  <small>{Number.isFinite(Date.parse(qa.endedAt))
                    ? <time dateTime={qa.endedAt}>{new Date(qa.endedAt).toLocaleString('de-DE')}</time> : 'Zeitpunkt unbekannt'}
                    {' · '}{qa.viewportWidth} × {qa.viewportHeight}</small></span>
                <button type="button" disabled={!onOpenQaReport}
                  onClick={() => onOpenQaReport?.(selected.cardId, qa.reportId)}>Bericht öffnen</button>
              </li>)}</ul>
              <p>Manuell verknüpfte Berichte. Sie belegen weder eine vom Agenten ausgeführte Prüfung noch den aktuellen Code-Stand.</p>
            </div> : null}
            {!fetchedRunEvidence ? <p role="status">Prüfbelege werden geladen.</p>
              : fetchedRunEvidence.error ? <p role="status">Laufbelege sind gerade nicht verfügbar.</p>
                : !fetchedRunEvidence.value?.linkedQa.length ? <p>Diesem Lauf ist kein Browser-QA-Bericht zugeordnet.</p> : null}
            <p className="board-session-evidence-note">Nur gespeicherte Zustände und beobachtete CLI-Ausgabe. Interne Modellgedanken sind nicht zugänglich.</p>
          </div> : null}
          {detailTab === 'cards' ? <div className="board-session-context-body"><h3>Karten dieses Agenten</h3><ol className="board-session-history">{history.map(({ card, session }) => <li key={session.cardId}><button type="button" disabled={!card || !onShowCard} onClick={() => card && onShowCard?.(card.id)}><strong>{card?.title ?? 'Karte nicht mehr verfügbar'}</strong><small>#{session.cardId.slice(0, 6)} · {new Date(session.startedAt).toLocaleString('de-DE')} · {stateLabel(session)}</small></button></li>)}</ol><p>Die Auswahl folgt neuen Sitzungen desselben Agenten, wenn „Agent folgen“ aktiv ist.</p></div> : null}
          {detailTab === 'team' ? <div className="board-session-context-body"><h3>Team am Board</h3>{cardViewers.length ? <><strong>{cardViewers.length} {cardViewers.length === 1 ? 'Mitglied sieht' : 'Mitglieder sehen'} diese Karte</strong><ul className="board-session-presence">{cardViewers.map((member) => <li key={member.memberId}><Eye size={14} aria-hidden="true" />{member.displayName} · Karte geöffnet</li>)}</ul></> : null}{boardViewers.filter((member) => member.cardId !== selectedCard?.id).length ? <ul className="board-session-presence">{boardViewers.filter((member) => member.cardId !== selectedCard?.id).map((member) => <li key={member.memberId}><Eye size={14} aria-hidden="true" />{member.displayName} · sieht das Board</li>)}</ul> : !cardViewers.length ? <p>{onOpenTeamCard ? 'Gerade schaut kein anderes Mitglied auf das Board.' : 'Für dieses Projekt ist keine Live-Anwesenheit verfügbar.'}</p> : null}<p className="board-session-evidence-note">Anwesenheit zeigt eine geöffnete Ansicht, keine Bearbeitung oder Sitzungsausgabe.</p>{selectedCard && onOpenTeamCard ? <button type="button" onClick={() => onOpenTeamCard(selectedCard.id)}>Karte im Team besprechen</button> : null}</div> : null}
          {detailTab === 'notices' ? <div className="board-session-context-body"><h3>Hinweise zu diesem Lauf</h3>{attention ? <><div className="board-session-notice"><Bell size={14} aria-hidden="true" /><strong>{attention.title}</strong></div><p>{attention.detail}</p><p>{attention.next}</p></> : <p>Für diesen Lauf ist kein Fehler oder manueller Review-Zustand gespeichert.</p>}<p className="board-session-evidence-note">Weitere offene Aufgaben und die Mitteilungseinstellungen findest du über die Glocke oben rechts. Hier erscheinen nur belegte Zustände des ausgewählten Laufs.</p></div> : null}
        </aside></> : null}
      </div> : showLocal ? <p className="board-session-empty">{memberActivity ? 'Noch keine lokale Agentensitzung in diesem Projekt.' : 'Noch keine Agentensitzung in diesem Projekt. Starte eine Karte, um ihren Verlauf hier zu sehen.'}</p> : null}
      {showTeam ? <div className="board-session-member-reports" aria-label="Gemeldete Mitgliederläufe">
        <div className="board-session-member-heading"><strong>Von Teammitgliedern gemeldet</strong><span>Stand {new Date(memberActivity!.observedAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</span></div>
        {memberRuns.length ? <div className="board-session-member-list">{memberRuns.map((run) => {
          const card = snapshot.cards.find((item) => item.id === run.cardId);
          const state = run.state === 'succeeded' ? 'Erfolgreich gemeldet'
            : run.state === 'failed' ? 'Fehlgeschlagen gemeldet'
              : memberRunReportLabel(run.state, run.updatedAt, memberActivity!.observedAt,
                'stopRequestedAt' in run ? run.stopRequestedAt : null);
          const freshness = run.state === 'succeeded' || run.state === 'failed' ? 'fresh'
            : memberRunFreshness(run.state, run.updatedAt, memberActivity!.observedAt);
          const reportedAt = Number.isFinite(Date.parse(run.updatedAt))
            ? new Date(run.updatedAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : 'unbekannt';
          return <button key={run.runId} type="button" className="board-session-member-row"
            disabled={!card || !onOpenMemberCard} onClick={() => onOpenMemberCard?.(run.cardId)}
            aria-label={`${card?.title ?? 'Karte nicht verfügbar'} öffnen, ${run.actorName}, ${state}, zuletzt gemeldet ${reportedAt}`}>
            <span className="board-session-member-marker" data-freshness={freshness} aria-hidden="true" />
            <span className="board-session-member-copy"><strong>{card?.title ?? 'Karte nicht verfügbar'}</strong><small>{run.actorName}</small></span>
            <span className="board-session-member-state">{state}<small>{run.state === 'succeeded' || run.state === 'failed' ? 'Abschluss gemeldet ' : 'Zuletzt '}{reportedAt}</small></span>
          </button>;
        })}</div> : <p className="board-session-empty">Kein Mitgliederlauf gemeldet.</p>}
        {memberActivity?.truncated ? <p className="board-session-member-note">Weitere Mitgliederläufe sind in dieser begrenzten Ansicht nicht enthalten.</p> : null}
        <p className="board-session-member-note">Aktive und bis zu fünf zuletzt abgeschlossene Läufe. Die letzte Meldung bestätigt nur den damaligen Zustand und ist keine unabhängige Prüfung. Agentenausgabe bleibt auf dem ausführenden Gerät.</p>
      </div> : null}
      {memberActivityError ? <p className="board-session-member-note" role="status">Team-Meldungen sind derzeit nicht verfügbar.</p> : null}
    </div> : null}
  </section>;
}
