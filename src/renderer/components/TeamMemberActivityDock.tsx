import { useEffect, useState } from 'react';
import { ChevronDown, Terminal } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { memberRunFreshness, memberRunReportLabel } from '../member-run-freshness';
import { observedSessionActivity, readableSessionOutput } from '../activity-transcript';
import './board-session-dock.css';
import './team-member-activity-dock.css';

type MemberCard = CollaborativeTeamBoard['cards'][number];
type Scope = 'all' | 'mine' | 'team';
type LocalActivity = Record<string, { actorId: string; runId: string; output: string; raw?: string; state: string }>;

/** The coordinator reports run state, not a live CLI transcript or a progress estimate. */
export function TeamMemberActivityDock({ cards, observedAt, ownMemberId, onOpenCard, localActivity = {}, offline = false }: {
  cards: MemberCard[]; observedAt: string; ownMemberId: string | null; onOpenCard: (cardId: string) => void;
  localActivity?: LocalActivity; offline?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [scope, setScope] = useState<Scope>('all');
  const [selectedLogCardId, setSelectedLogCardId] = useState<string | null>(null);
  const [rawView, setRawView] = useState(false);
  // The coordinator removes completed runs from its compact board response.
  // Keep the executing device's local transcript reachable after completion.
  const runs = cards.filter((card) => card.memberRun ||
    (ownMemberId && localActivity[card.id]?.actorId === ownMemberId));
  const filtered = runs.filter((card) => scope === 'all' ||
    (scope === 'mine' ? (!card.memberRun || card.memberRun.actorId === ownMemberId)
      : Boolean(card.memberRun && card.memberRun.actorId !== ownMemberId)));
  const selectedLog = selectedLogCardId ? filtered.find((card) => card.id === selectedLogCardId) : null;
  const selectedActivity = selectedLog && ownMemberId && localActivity[selectedLog.id]?.actorId === ownMemberId &&
    (!selectedLog.memberRun || (selectedLog.memberRun.actorId === ownMemberId &&
      localActivity[selectedLog.id]?.runId === selectedLog.memberRun.runId))
    ? localActivity[selectedLog.id] : null;

  useEffect(() => { if (runs.length) setExpanded(true); }, [runs.length]);
  useEffect(() => { if (!ownMemberId) setScope('all'); }, [ownMemberId]);

  return <section className="board-session-dock team-member-activity-dock" aria-label="Team-Agentenläufe">
    <button type="button" className="board-session-toggle" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
      <Terminal size={15} aria-hidden="true" /><span>Agentenläufe im Team</span>
      <strong>{runs.length} {runs.length === 1 ? 'Lauf sichtbar' : 'Läufe sichtbar'}</strong>
      <ChevronDown size={15} aria-hidden="true" />
    </button>
    {expanded ? <div className="team-member-activity-content">
      <div className="board-session-scope" role="group" aria-label="Laufquelle">
        <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>Alle</button>
        <button type="button" aria-pressed={scope === 'mine'} disabled={!ownMemberId} onClick={() => setScope('mine')}>Meine</button>
        <button type="button" aria-pressed={scope === 'team'} disabled={!ownMemberId} onClick={() => setScope('team')}>Team</button>
      </div>
      <div className="team-member-activity-list" aria-live="polite">
        {filtered.map((card) => {
          const run = card.memberRun;
          const reportedAt = run && Number.isFinite(Date.parse(run.updatedAt))
            ? new Date(run.updatedAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : 'unbekannt';
          const report = run ? memberRunReportLabel(run.state, run.updatedAt, observedAt, run.stopRequestedAt)
            : 'Nur lokale Ausgabe · Ergebnis in der Karte prüfen';
          const label = offline && run ? `Letzter Stand: ${report}` : report;
          const freshness = offline ? 'stale' : run ? memberRunFreshness(run.state, run.updatedAt, observedAt) : 'local';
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
      {selectedActivity && (selectedActivity.output || selectedActivity.raw) ? <section className="team-member-activity-log" aria-label="Lokale Agentenausgabe">
        <header><strong>{selectedLog?.title}</strong><span>Letzter lokaler Ausschnitt · maximal 12.000 Zeichen</span></header>
        {selectedActivity.raw ? <div className="team-member-activity-log-tabs" role="group" aria-label="Ausgabeansicht">
          <button type="button" aria-pressed={!rawView} onClick={() => setRawView(false)}>Lesbar</button>
          <button type="button" aria-pressed={rawView} onClick={() => setRawView(true)}>Rohereignisse</button>
        </div> : null}
        <pre role="log" aria-live="off">{readableSessionOutput(rawView && selectedActivity.raw ? selectedActivity.raw : selectedActivity.output)}</pre>
      </section> : null}
      <p className="team-member-activity-limit">Der Status stammt aus der letzten Koordinator-Meldung. Lokale Agentenausgabe ist nur auf dem ausführenden Gerät sichtbar.</p>
    </div> : null}
  </section>;
}
