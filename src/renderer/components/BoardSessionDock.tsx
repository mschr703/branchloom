import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Terminal } from 'lucide-react';
import type { ProjectSnapshot, Session } from '../../shared/types';
import type { HostedTeamMemberActivity } from '../../main/team-local-service';
import { observedSessionActivity, readableSessionOutput } from '../activity-transcript';
import { memberRunFreshness, memberRunReportLabel } from '../member-run-freshness';
import './board-session-dock.css';

interface Props {
  snapshot: ProjectSnapshot;
  onOpenSession: (cardId: string, sessionId: string) => void;
  memberActivity?: HostedTeamMemberActivity | null;
  memberActivityError?: boolean;
  onOpenMemberCard?: (cardId: string) => void;
}

/** Quote recorded output only. Structured protocol frames belong in the full session. */
export function sessionOutputPreview(output: string, maxLines = 3, maxChars = 480): string {
  return readableSessionOutput(output).split('\n').map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0 && !/^\s*\{\s*"type"\s*:/.test(line))
    .slice(-maxLines).join('\n').slice(-maxChars);
}

const stateLabel = (session: Session) => session.state === 'running' ? 'Läuft' : session.state === 'failed' ? 'Fehler' : session.state === 'stopped' ? 'Gestoppt' : 'Beendet';

export function BoardSessionDock({ snapshot, onOpenSession, memberActivity = null,
  memberActivityError = false, onOpenMemberCard }: Props) {
  const running = snapshot.sessions.filter((session) => session.state === 'running').sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const recent = [...snapshot.sessions].filter((session) => session.state !== 'running').sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 3);
  const visible = running.length ? running : recent;
  const [expanded, setExpanded] = useState(running.length > 0);
  const [agentFilter, setAgentFilter] = useState('all');
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState<'all' | 'local' | 'team'>('all');
  const previousCount = useRef(running.length);
  const agentOptions = [...new Set(visible.map((session) => session.agentId))].map((id) => ({
    id, name: snapshot.agents.find((agent) => agent.id === id)?.name ?? 'Agent unbekannt',
  }));
  const agentOptionKey = agentOptions.map((agent) => agent.id).join('|');
  const filtered = agentFilter === 'all' ? visible : visible.filter((session) => session.agentId === agentFilter);
  const selected = filtered.find((session) => session.id === selectedSessionId) ?? filtered[0] ?? null;
  const selectedCard = selected ? snapshot.cards.find((card) => card.id === selected.cardId) : null;
  const selectedAgent = selected ? snapshot.agents.find((agent) => agent.id === selected.agentId) : null;
  const excerpt = selected ? sessionOutputPreview(selected.output, 9, 1500) : '';
  const memberRuns = [...(memberActivity?.runs ?? []), ...(memberActivity?.recent ?? [])];
  const showLocal = !memberActivity || sourceFilter !== 'team';
  const showTeam = Boolean(memberActivity && sourceFilter !== 'local');

  useEffect(() => {
    if (running.length > previousCount.current) setExpanded(true);
    previousCount.current = running.length;
  }, [running.length]);
  useEffect(() => { if (memberRuns.length) setExpanded(true); }, [memberRuns.length]);
  useEffect(() => { if (!memberActivity) setSourceFilter('all'); }, [memberActivity?.ownerMemberId]);
  useEffect(() => {
    if (agentFilter !== 'all' && !agentOptions.some((agent) => agent.id === agentFilter)) setAgentFilter('all');
  }, [agentFilter, agentOptionKey]);

  return <section className="board-session-dock" aria-label="Agentensitzungen">
    <button type="button" className="board-session-toggle" aria-expanded={expanded} aria-controls={expanded ? 'board-session-list' : undefined} onClick={() => setExpanded((value) => !value)}>
      <Terminal size={15} aria-hidden="true" />
      <span>Agentensitzungen</span>
      <strong>{memberActivity ? `${running.length} lokal aktiv · ${memberRuns.length}${memberActivity.truncated ? '+' : ''} ${memberRuns.length === 1 ? 'Team-Meldung' : 'Team-Meldungen'}`
        : memberActivityError ? `${running.length} lokal aktiv · Team-Meldungen nicht verfügbar` : `${running.length} aktiv`}</strong>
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
        {showLocal ? <label>Agent <select aria-label="Agent filtern" value={agentFilter} onChange={(event) => { setAgentFilter(event.target.value); setSelectedSessionId(null); }}>
          <option value="all">Alle Agenten</option>{agentOptions.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
        </select></label> : null}
        {!memberActivity ? <span className="board-session-scope-note">Meine/Team: Mitgliedszuordnung fehlt noch</span> : null}
      </div>
      {showLocal && visible.length ? <div className="board-session-layout">
        <div className="board-session-agent-list" aria-label={running.length ? 'Laufende Agenten' : 'Letzte Agentenläufe'}>
          {filtered.map((session) => {
            const card = snapshot.cards.find((item) => item.id === session.cardId);
            const agent = snapshot.agents.find((item) => item.id === session.agentId);
            const activity = observedSessionActivity(session.output);
            return <button type="button" key={session.id} className="board-session-agent" aria-pressed={selected?.id === session.id} onClick={() => setSelectedSessionId(session.id)}>
              <span className={'board-session-running state-' + session.state} aria-hidden="true" />
              <span className="board-session-agent-copy"><strong>{agent?.name ?? 'Agent unbekannt'}</strong><small>{card?.title ?? 'Karte nicht mehr verfügbar'}</small><span>{activity ?? (session.state === 'running' ? 'Wartet auf erste Ausgabe' : 'Keine Ausgabe gespeichert')}</span></span>
              <span className="board-session-agent-state">{stateLabel(session)}</span>
            </button>;
          })}
          {!filtered.length ? <p className="board-session-empty">Für diesen Agenten ist gerade kein Lauf sichtbar.</p> : null}
        </div>
        {selected ? <section className="board-session-detail" aria-label="Ausgewählter Agentenlauf">
          <header><div><strong>{selectedAgent?.name ?? 'Agent unbekannt'}</strong><span>{stateLabel(selected)} · {Number.isNaN(Date.parse(selected.startedAt)) ? 'Startzeit unbekannt' : 'Start ' + new Date(selected.startedAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</span></div>
            {selectedCard ? <button type="button" onClick={() => onOpenSession(selectedCard.id, selected.id)}>Sitzung öffnen</button> : null}</header>
          <p>{selectedCard?.title ?? 'Karte nicht mehr verfügbar'}</p>
          <pre role="log" aria-live="off" aria-label="Zuletzt aufgezeichnete Agentenausgabe">{excerpt || (selected.state === 'running' ? 'Noch keine Ausgabe des laufenden Agenten.' : 'Keine Ausgabe gespeichert.')}</pre>
        </section> : null}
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
