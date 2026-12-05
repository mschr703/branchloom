import { useEffect, useState } from 'react';
import { ChevronDown, Terminal } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { TeamMemberRunEvent } from '../../main/team-workspace';
import { memberRunFreshness, memberRunReportLabel } from '../member-run-freshness';
import { observedSessionActivity, readableSessionOutput } from '../activity-transcript';
import './board-session-dock.css';
import './team-member-activity-dock.css';

type MemberCard = CollaborativeTeamBoard['cards'][number];
type MemberRun = NonNullable<MemberCard['memberRun']> | CollaborativeTeamBoard['recentMemberRuns'][number];
type Scope = 'all' | 'mine' | 'team';
type LocalActivity = Record<string, { actorId: string; runId: string; output: string; raw?: string; state: string }>;
const eventLabels: Record<TeamMemberRunEvent['kind'], string> = {
  reserved: 'Start reserviert', dispatching: 'Agentenstart beansprucht', running: 'Laufend gemeldet',
  succeeded: 'Erfolg gemeldet', failed: 'Fehler gemeldet', cancelled: 'Start abgebrochen',
  expired: 'Reservierung abgelaufen', stop_requested: 'Stopp angefragt',
  owner_resolved: 'Unsicheren Lauf vom Owner geklärt',
};

/** The coordinator reports run state, not a live CLI transcript or a progress estimate. */
export function TeamMemberActivityDock({ cards, recentMemberRuns = [], events = [], eventsError = false,
  observedAt, ownMemberId, onOpenCard, localActivity = {}, offline = false }: {
  cards: MemberCard[]; observedAt: string; ownMemberId: string | null; onOpenCard: (cardId: string) => void;
  recentMemberRuns?: CollaborativeTeamBoard['recentMemberRuns']; events?: TeamMemberRunEvent[];
  eventsError?: boolean; localActivity?: LocalActivity; offline?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [scope, setScope] = useState<Scope>('all');
  const [selectedLogCardId, setSelectedLogCardId] = useState<string | null>(null);
  const [rawView, setRawView] = useState(false);
  // The coordinator removes completed runs from its compact board response.
  // Keep the executing device's local transcript reachable after completion.
  const active = cards.filter((card) => card.memberRun ||
    (ownMemberId && localActivity[card.id]?.actorId === ownMemberId &&
      !recentMemberRuns.some((run) => run.cardId === card.id)))
    .map((card) => ({ card, run: card.memberRun as MemberRun | null }));
  const recent = recentMemberRuns.filter((run) => !active.some((item) => item.card.id === run.cardId))
    .flatMap((run) => { const card = cards.find((item) => item.id === run.cardId); return card ? [{ card, run: run as MemberRun }] : []; });
  const runs = [...active, ...recent];
  const filtered = runs.filter(({ run }) => scope === 'all' ||
    (scope === 'mine' ? (!run || run.actorId === ownMemberId)
      : Boolean(run && run.actorId !== ownMemberId)));
  const filteredEvents = events.filter((event) => scope === 'all' ||
    (scope === 'mine' ? event.actorId === ownMemberId : event.actorId !== ownMemberId));
  const scopeLabel = scope === 'mine' ? 'Meine: ' : scope === 'team' ? 'Team: ' : '';
  const selectedLog = selectedLogCardId ? filtered.find(({ card }) => card.id === selectedLogCardId)?.card : null;
  const selectedRun = selectedLogCardId ? filtered.find(({ card }) => card.id === selectedLogCardId)?.run : null;
  const selectedActivity = selectedLog && ownMemberId && localActivity[selectedLog.id]?.actorId === ownMemberId &&
    (!selectedRun || (selectedRun.actorId === ownMemberId &&
      localActivity[selectedLog.id]?.runId === selectedRun.runId))
    ? localActivity[selectedLog.id] : null;

  useEffect(() => { if (runs.length) setExpanded(true); }, [runs.length]);
  useEffect(() => { if (events.length) setExpanded(true); }, [events.length]);
  useEffect(() => { if (!ownMemberId) setScope('all'); }, [ownMemberId]);

  return <section className="board-session-dock team-member-activity-dock" aria-label="Team-Agentenläufe">
    <button type="button" className="board-session-toggle" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
      <Terminal size={15} aria-hidden="true" /><span>Agentenläufe im Team</span>
      <strong>{scopeLabel}{filtered.length} {filtered.length === 1 ? 'Lauf' : 'Läufe'} · {filteredEvents.length} {filteredEvents.length === 1 ? 'Ereignis' : 'Ereignisse'}</strong>
      <ChevronDown size={15} aria-hidden="true" />
    </button>
    {expanded ? <div className="team-member-activity-content">
      <div className="board-session-scope" role="group" aria-label="Laufquelle">
        <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>Alle</button>
        <button type="button" aria-pressed={scope === 'mine'} disabled={!ownMemberId} onClick={() => setScope('mine')}>Meine</button>
        <button type="button" aria-pressed={scope === 'team'} disabled={!ownMemberId} onClick={() => setScope('team')}>Team</button>
      </div>
      <div className="team-member-activity-list" aria-live="polite">
        {filtered.map(({ card, run }) => {
          const reportedAt = run && Number.isFinite(Date.parse(run.updatedAt))
            ? new Date(run.updatedAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : 'unbekannt';
          const report = run ? run.state === 'succeeded' ? 'Erfolgreich gemeldet'
            : run.state === 'failed' ? 'Fehlgeschlagen gemeldet'
              : memberRunReportLabel(run.state as 'reserved' | 'dispatching' | 'running',
                run.updatedAt, observedAt, 'stopRequestedAt' in run ? run.stopRequestedAt : null)
            : 'Nur lokale Ausgabe · Ergebnis in der Karte prüfen';
          const label = offline && run ? `Letzter Stand: ${report}` : report;
          const freshness = offline ? 'stale' : run && (run.state === 'succeeded' || run.state === 'failed')
            ? 'fresh' : run ? memberRunFreshness(run.state as 'reserved' | 'dispatching' | 'running',
              run.updatedAt, observedAt) : 'local';
          const local = localActivity[card.id];
          const activity = local?.actorId === ownMemberId && (!run ||
            (run.actorId === ownMemberId && local.runId === run.runId)) ? local : null;
          const observed = activity?.output ? observedSessionActivity(activity.output) : null;
          return <div key={run?.runId ?? card.id} className="team-member-activity-entry"><button type="button" className="team-member-activity-row" onClick={() => onOpenCard(card.id)}
            aria-label={`${card.title} öffnen, ${run?.actorName ?? 'lokaler Agent'}, ${label}${run ? `, zuletzt gemeldet ${reportedAt}` : ''}`}>
            <span className="team-member-activity-marker" data-freshness={freshness} aria-hidden="true" />
            <span className="team-member-activity-work"><strong>{card.title}</strong><small>{run?.actorName ?? 'Lokaler Agent'}{activity?.state ? ` · ${activity.state}` : ''}</small>
              {observed ? <small className="team-member-activity-observed">{observed}</small> : null}</span>
            <span className="team-member-activity-report"><span>{label}</span>
              {run ? <time dateTime={run.updatedAt}>Zuletzt {reportedAt}</time> : null}</span>
          </button>{activity?.output || activity?.raw ? <button type="button" className="team-member-activity-open-log"
            aria-pressed={selectedLogCardId === card.id} onClick={() => setSelectedLogCardId((current) => current === card.id ? null : card.id)}>
            {selectedLogCardId === card.id ? 'Ausgabe schließen' : 'Lokale Ausgabe ansehen'}</button> : null}</div>;
        })}
        {!filtered.length ? <p className="board-session-empty">{runs.length ? 'Für diese Auswahl ist kein Mitgliederlauf gemeldet.' : 'Kein Mitgliederlauf gemeldet.'}</p> : null}
      </div>
      {events.length || eventsError ? <section className="team-member-event-feed" aria-label="Bestätigte Agentenereignisse">
        <h3>Verlauf <small>{offline || eventsError ? 'Letzter bekannter Stand' : 'Koordinator-Meldungen'}</small></h3>
        {filteredEvents.slice(-8).reverse().map((event) => {
          const visible = cards.some((card) => card.id === event.cardId);
          return <button key={event.sequence} type="button" className="team-member-event" data-kind={event.kind}
            disabled={!visible} onClick={() => onOpenCard(event.cardId)}
            title={visible ? undefined : 'Karte außerhalb des geladenen Board-Ausschnitts'}>
            <span className="team-member-event-mark" aria-hidden="true" />
            <span><strong>{eventLabels[event.kind]}</strong><small>{event.cardTitle} · {event.actorName}</small></span>
            <time dateTime={event.occurredAt}>{new Date(event.occurredAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time>
          </button>;
        })}
        {eventsError && !events.length ? <p className="board-session-empty">Ereignisverlauf nicht verfügbar.</p> : null}
        {!filteredEvents.length && events.length ? <p className="board-session-empty">Für diese Auswahl ist kein Agentenereignis gemeldet.</p> : null}
        {filteredEvents.length ? <p className="team-member-activity-limit">Letzte acht passende Einträge aus dem begrenzt geladenen Verlauf. Koordinator-Meldungen enthalten keine Agentenausgabe.</p> : null}
      </section> : null}
      {selectedActivity && (selectedActivity.output || selectedActivity.raw) ? <section className="team-member-activity-log" aria-label="Lokale Agentenausgabe">
        <header><strong>{selectedLog?.title}</strong><span>Letzter lokaler Ausschnitt · maximal 12.000 Zeichen</span></header>
        {selectedActivity.raw ? <div className="team-member-activity-log-tabs" role="group" aria-label="Ausgabeansicht">
          <button type="button" aria-pressed={!rawView} onClick={() => setRawView(false)}>Lesbar</button>
          <button type="button" aria-pressed={rawView} onClick={() => setRawView(true)}>Rohereignisse</button>
        </div> : null}
        <pre role="log" aria-live="off">{readableSessionOutput(rawView && selectedActivity.raw ? selectedActivity.raw : selectedActivity.output)}</pre>
      </section> : null}
      <p className="team-member-activity-limit">Aktive und bis zu fünf zuletzt abgeschlossene Mitgliederläufe im sichtbaren Board. Der Status stammt aus der letzten Koordinator-Meldung und ist keine unabhängige Prüfung. Lokale Agentenausgabe ist nur auf dem ausführenden Gerät sichtbar.</p>
    </div> : null}
  </section>;
}
