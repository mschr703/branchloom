import { useEffect, useState } from 'react';
import { ChevronDown, Terminal } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { memberRunFreshness, memberRunReportLabel } from '../member-run-freshness';
import './board-session-dock.css';
import './team-member-activity-dock.css';

type MemberCard = CollaborativeTeamBoard['cards'][number];
type Scope = 'all' | 'mine' | 'team';

/** The coordinator reports run state, not a live CLI transcript or a progress estimate. */
export function TeamMemberActivityDock({ cards, observedAt, ownMemberId, onOpenCard }: {
  cards: MemberCard[]; observedAt: string; ownMemberId: string | null; onOpenCard: (cardId: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [scope, setScope] = useState<Scope>('all');
  const runs = cards.filter((card) => card.memberRun);
  const filtered = runs.filter((card) => scope === 'all' ||
    (scope === 'mine' ? card.memberRun?.actorId === ownMemberId : card.memberRun?.actorId !== ownMemberId));

  useEffect(() => { if (runs.length) setExpanded(true); }, [runs.length]);
  useEffect(() => { if (!ownMemberId) setScope('all'); }, [ownMemberId]);

  return <section className="board-session-dock team-member-activity-dock" aria-label="Team-Agentenläufe">
    <button type="button" className="board-session-toggle" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
      <Terminal size={15} aria-hidden="true" /><span>Agentenläufe im Team</span>
      <strong>{runs.length} {runs.length === 1 ? 'Lauf gemeldet' : 'Läufe gemeldet'}</strong>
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
          const run = card.memberRun!;
          const reportedAt = Number.isFinite(Date.parse(run.updatedAt))
            ? new Date(run.updatedAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : 'unbekannt';
          const label = memberRunReportLabel(run.state, run.updatedAt, observedAt, run.stopRequestedAt);
          const freshness = memberRunFreshness(run.state, run.updatedAt, observedAt);
          return <button key={run.runId} type="button" className="team-member-activity-row" onClick={() => onOpenCard(card.id)}
            aria-label={`${card.title} öffnen, ${run.actorName}, ${label}, zuletzt gemeldet ${reportedAt}`}>
            <span className="team-member-activity-marker" data-freshness={freshness} aria-hidden="true" />
            <span className="team-member-activity-work"><strong>{card.title}</strong><small>{run.actorName}</small></span>
            <span className="team-member-activity-report"><span>{label}</span>
              <time dateTime={run.updatedAt}>Zuletzt {reportedAt}</time></span>
          </button>;
        })}
        {!filtered.length ? <p className="board-session-empty">{runs.length ? 'Für diese Auswahl ist kein Mitgliederlauf gemeldet.' : 'Kein Mitgliederlauf gemeldet.'}</p> : null}
      </div>
      <p className="team-member-activity-limit">Der Status stammt aus der letzten Koordinator-Meldung. Lokale Agentenausgabe ist nur auf dem ausführenden Gerät sichtbar.</p>
    </div> : null}
  </section>;
}
