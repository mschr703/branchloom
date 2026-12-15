import { useId, useRef, useState } from 'react';
import { ArrowUpRight, Bot, ChevronDown } from 'lucide-react';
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
  const seen = new Set<string>();
  for (const person of presence ?? []) {
    if (person.view !== 'board' || !person.cardId || person.memberId === ownId || seen.has(person.memberId)) continue;
    seen.add(person.memberId);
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

function activity(editing: boolean, plural: boolean, english = false) {
  if (english) {
    if (editing) return plural ? 'are editing the draft' : 'is editing the draft';
    return plural ? 'have the card open' : 'has the card open';
  }
  if (editing) return plural ? 'bearbeiten den Entwurf' : 'bearbeitet den Entwurf';
  return plural ? 'haben die Karte offen' : 'hat die Karte offen';
}

function PeerNames({ people, members }: { people: TeamPresenceMember[]; members: Roster }) {
  const first = people[0];
  if (!first) return null;
  const editing = first.editing === true;
  const action = editing && people.length > 1 ? 'bearbeiten gemeinsam den Entwurf' : activity(editing, people.length > 1);
  return <span className="remote-board-peer-names" data-editing={editing}>
    {people.map((person, index) => <span key={person.memberId}>
      <Face person={person} members={members} /><bdi>{person.displayName}</bdi>{index < people.length - 1 ? ', ' : ''}
    </span>)} {action}
  </span>;
}

/** Only the authorized board resolves names of cards. Filters are personal and do not limit this list. */
export function BoardPresenceJump({ board, presence, members, onOpenCard }: {
  board: CollaborativeTeamBoard; presence: ReadonlyMap<string, TeamPresenceMember[]>; members: Roster;
  onOpenCard: (cardId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const titles = new Map(board.cards.map((card) => [card.id, card.title]));
  const groups = [...presence].filter(([id]) => titles.has(id) || board.truncated)
    .map(([id, people]) => ({ id, editors: people.filter((person) => person.editing), viewers: people.filter((person) => !person.editing) }))
    .sort((a, b) => b.editors.length - a.editors.length);
  if (!groups.length) return null;
  const people = groups.flatMap(({ editors, viewers }) => [...editors, ...viewers]);
  const together = groups.some(({ editors }) => editors.length > 1);
  const label = `${people.length} ${people.length === 1 ? 'Person' : 'Personen'} auf ${groups.length === 1 ? 'einer Karte' : groups.length + ' Karten'}`;
  return <div className="remote-board-peers" onKeyDown={(event) => {
    if (open && event.key === 'Escape') { event.stopPropagation(); setOpen(false); trigger.current?.focus(); }
  }}>
    <button type="button" ref={trigger} className="text-button remote-board-peers-toggle" aria-expanded={open}
      aria-controls={open ? listId : undefined} title="Zu den offenen Karten anderer Teammitglieder"
      onClick={() => setOpen(!open)}>
      <span className="remote-card-faces">{people.slice(0, 2).map((person) =>
        <Face key={person.memberId} person={person} members={members} />)}</span>
      {label}{together && <strong>Gemeinsame Bearbeitung</strong>}
      <ChevronDown size={14} aria-hidden="true" />
    </button>
    {open && <div id={listId} className="remote-board-peers-list" role="group" aria-label="Offene Karten im Team">
      {groups.map(({ id, editors, viewers }) => <button key={id} type="button" data-card-id={id}
        onClick={() => { setOpen(false); onOpenCard(id); }}>
        <span className="remote-board-peer-title">{titles.get(id) ?? `Karte #${id.slice(0, 6)} laden`}</span>
        <PeerNames people={editors} members={members} />
        <PeerNames people={viewers} members={members} />
        <ArrowUpRight size={16} aria-hidden="true" />
      </button>)}
    </div>}
  </div>;
}

function PeopleLine({ people, members, english }: { people: TeamPresenceMember[]; members: Roster; english: boolean }) {
  const first = people[0];
  if (!first) return null;
  const action = activity(first.editing === true, people.length > 1, english);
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

export function CardPresenceLines({ cardId, people, members, english = false }: {
  cardId: string; people?: TeamPresenceMember[]; members: Roster; english?: boolean;
}) {
  if (!people?.length) return null;
  return <span className="remote-card-presence" id={'team-card-presence-' + cardId}>
    <PeopleLine people={people.filter((item) => item.editing === true)} members={members} english={english} />
    <PeopleLine people={people.filter((item) => !item.editing)} members={members} english={english} />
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
