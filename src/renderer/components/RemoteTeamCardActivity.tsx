import { Bot } from 'lucide-react';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import type { TeamPresenceMember } from '../../shared/team-presence';
import { projectMemberColor } from '../../shared/team-member-color';
import { memberRunFreshness, memberRunReportLabel } from '../member-run-freshness';
import './team-member-color.css';

type Card = CollaborativeTeamBoard['cards'][number];
type Roster = TeamProjectMember[] | null;

/** The app supplies the currently authorized project snapshot. An open card alone is only a view. */
export function boardCardPresence(presence: TeamPresenceMember[] | undefined, ownId: string | null) {
  const cards = new Map<string, TeamPresenceMember[]>();
  if (!ownId) return cards;
  for (const person of presence ?? []) {
    if (person.view !== 'board' || !person.cardId || person.memberId === ownId) continue;
    const people = cards.get(person.cardId) ?? [];
    people.push(person);
    cards.set(person.cardId, people);
  }
  return cards;
}

/** A reservation, a pending launch and a requested stop all occupy the card without proving execution. */
export function reportedCardState(card: Card, observedAt: string, offline: boolean) {
  const run = card.memberRun;
  if (!run && !card.runningSince) return 'none';
  if (offline) return 'uncertain';
  if (!run) return 'running';
  if (run.stopRequestedAt) return 'stopping';
  if (run.state !== 'running') return 'pending';
  return memberRunFreshness(run.state, run.updatedAt, observedAt) === 'fresh' ? 'running' : 'uncertain';
}

function Face({ person, members }: { person: TeamPresenceMember; members: Roster }) {
  const parts = person.displayName.trim().split(/\s+/);
  const first = Array.from(parts[0] ?? '');
  const initials = parts.length > 1 ? first[0]! + Array.from(parts.at(-1)!)[0]! : first.slice(0, 2).join('');
  return <span className="team-member-avatar remote-card-face" aria-hidden="true"
    data-color={projectMemberColor(person.memberId, members)}>{initials.toLocaleUpperCase()}</span>;
}

function activity(editing: boolean, plural: boolean) {
  if (editing) return plural ? 'bearbeiten den Entwurf' : 'bearbeitet den Entwurf';
  return plural ? 'haben die Karte offen' : 'hat die Karte offen';
}

function PeopleLine({ people, members }: { people: TeamPresenceMember[]; members: Roster }) {
  const first = people[0];
  if (!first) return null;
  const action = activity(first.editing === true, people.length > 1);
  const name = people.length > 1 ? first.displayName.trim().split(/\s+/)[0] : first.displayName;
  const label = people.map((item) => item.displayName).join(', ') + ' ' + action;
  return <span className="remote-card-people" title={label} role="group" aria-label={label} data-editing={first.editing === true}>
    <span className="remote-card-faces">{people.slice(0, 2).map((person) =>
      <Face key={person.memberId} person={person} members={members} />)}</span>
    <span className="remote-card-person">{name}</span>
    {people.length > 1 && <span className="remote-card-more">+{people.length - 1}</span>}
    <span> {action}</span>
  </span>;
}

export function CardPresenceLines({ cardId, people, members }: {
  cardId: string; people?: TeamPresenceMember[]; members: Roster;
}) {
  if (!people?.length) return null;
  return <span className="remote-card-presence" id={'team-card-presence-' + cardId}>
    <PeopleLine people={people.filter((item) => item.editing === true)} members={members} />
    <PeopleLine people={people.filter((item) => !item.editing)} members={members} />
  </span>;
}

export function CardRunReport({ card, observedAt, offline, members }: {
  card: Card; observedAt: string; offline: boolean; members: Roster;
}) {
  const run = card.memberRun;
  if (!run && !card.runningSince) return <>{card.completedAt ? 'Abgeschlossen' : 'Kein aktiver Lauf gemeldet'}</>;
  const report = run ? 'Agent von ' + run.actorName + ' · ' + memberRunReportLabel(run.state, run.updatedAt, observedAt, run.stopRequestedAt)
    : 'Hostlauf gemeldet';
  return <>
    <span className="team-member-avatar remote-card-bot" aria-hidden="true"
      data-color={run ? projectMemberColor(run.actorId, members) : undefined}><Bot size={14} /></span>
    <span title={report}>{offline ? 'Letzter Stand · ' : ''}{report}</span>
  </>;
}

export function OpenCardActivity({ card, observedAt, members, people = [] }: {
  card: Card; observedAt: string; members: Roster; people?: TeamPresenceMember[];
}) {
  if (!card.memberRun && !card.runningSince && !people.length) return null;
  const ordered = [...people].sort((a, b) => Number(Boolean(b.editing)) - Number(Boolean(a.editing)));
  const personRow = (person: TeamPresenceMember) => <div key={person.memberId} className="remote-card-people"
    data-editing={person.editing === true}>
    <Face person={person} members={members} />
    <span><bdi>{person.displayName}</bdi> {activity(person.editing === true, false)}</span>
  </div>;
  return <div className="remote-open-card-activity" role="group" aria-label="Aktivität auf dieser Karte">
    {ordered.slice(0, 3).map(personRow)}
    {ordered.length > 3 && <details>
      <summary>{ordered.length - 3} weitere {ordered.length === 4 ? 'Person' : 'Personen'}</summary>
      {ordered.slice(3).map(personRow)}
    </details>}
    {(card.memberRun || card.runningSince) && <div className="remote-open-card-run"
      data-report={reportedCardState(card, observedAt, false)}>
      <CardRunReport card={card} observedAt={observedAt} offline={false} members={members} />
    </div>}
  </div>;
}
