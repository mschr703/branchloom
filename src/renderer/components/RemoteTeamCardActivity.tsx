import type { LanguagePreference } from '../language';
import { boardLabels, boardCount } from '../board-language';
import { useId, useRef, useState } from 'react';
import { ArrowUpRight, Bot, ChevronDown } from 'lucide-react';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import type { TeamPresenceMember } from '../../shared/team-presence';
import { cardDetailLabels } from './card-detail-language';
import { projectMemberColor } from '../../shared/team-member-color';
import { teamAgentName } from '../team-card-agent-view';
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

function activity(editing: boolean, plural: boolean, language: LanguagePreference) {
  const t = boardLabels(language);
  return editing ? t(plural ? 'editDrafts' : 'editDraft') : t(plural ? 'viewCards' : 'viewCard');
}

function PeerNames({ people, members, language }: { language: LanguagePreference; people: TeamPresenceMember[]; members: Roster }) {
  const first = people[0];
  if (!first) return null;
  const t = boardLabels(language);
  const editing = first.editing === true;
  const action = editing && people.length > 1 ? t('editTogether') : activity(editing, people.length > 1, language);
  return <span className="remote-board-peer-names" data-editing={editing}>
    {people.map((person, index) => <span key={person.memberId}>
      <Face person={person} members={members} /><bdi>{person.displayName}</bdi>{index < people.length - 1 ? ', ' : ''}
    </span>)} {action}
  </span>;
}

/** Only the authorized board resolves names of cards. Filters are personal and do not limit this list. */
export function BoardPresenceJump({ board, presence, members, onOpenCard, language = 'de' }: {
  language?: LanguagePreference;
  board: CollaborativeTeamBoard; presence: ReadonlyMap<string, TeamPresenceMember[]>; members: Roster;
  onOpenCard: (cardId: string) => void;
}) {
  const t = boardLabels(language);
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
  const label = t('peerCards', boardCount(language, 'people', people.length), language === 'de' && groups.length === 1 ? 'einer Karte' : boardCount(language, 'cards', groups.length));
  return <div className="remote-board-peers" onKeyDown={(event) => {
    if (open && event.key === 'Escape') { event.stopPropagation(); setOpen(false); trigger.current?.focus(); }
  }}>
    <button type="button" ref={trigger} className="text-button remote-board-peers-toggle" aria-expanded={open}
      aria-controls={open ? listId : undefined} title={t('jump')}
      onClick={() => setOpen(!open)}>
      <span className="remote-card-faces">{people.slice(0, 2).map((person) =>
        <Face key={person.memberId} person={person} members={members} />)}</span>
      {label}{together && <strong>{t('together')}</strong>}
      <ChevronDown size={14} aria-hidden="true" />
    </button>
    {open && <div id={listId} className="remote-board-peers-list" role="group" aria-label={t('teamOpen')}>
      {groups.map(({ id, editors, viewers }) => <button key={id} type="button" data-card-id={id}
        onClick={() => { setOpen(false); onOpenCard(id); }}>
        <span className="remote-board-peer-title">{titles.get(id) ?? t('loadCard', id.slice(0, 6))}</span>
        <PeerNames language={language} people={editors} members={members} />
        <PeerNames language={language} people={viewers} members={members} />
        <ArrowUpRight size={16} aria-hidden="true" />
      </button>)}
    </div>}
  </div>;
}

function PeopleLine({ people, members, language }: { people: TeamPresenceMember[]; members: Roster; language: LanguagePreference }) {
  const first = people[0];
  if (!first) return null;
  const action = activity(first.editing === true, people.length > 1, language);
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

export function CardPresenceLines({ cardId, people, members, english = false, language = english ? 'en' : 'de' }: {
  cardId: string; people?: TeamPresenceMember[]; members: Roster; english?: boolean; language?: LanguagePreference;
}) {
  if (!people?.length) return null;
  return <span className="remote-card-presence" id={'team-card-presence-' + cardId}>
    <PeopleLine people={people.filter((item) => item.editing === true)} members={members} language={language} />
    <PeopleLine people={people.filter((item) => !item.editing)} members={members} language={language} />
  </span>;
}

export function CardRunReport({ card, observedAt, offline, members, language = 'de' }: {
  language?: LanguagePreference;
  card: Card; observedAt: string; offline: boolean; members: Roster;
}) {
  const t = boardLabels(language);
  const run = card.memberRun;
  if (!run && !card.runningSince) return <>{card.completedAt ? t('done') : t('noRun')}</>;
  const report = run ? t('memberAgent', run.actorName) + ' · ' + memberRunReportLabel(run.state, run.updatedAt, observedAt, run.stopRequestedAt, language)
    : t('hostReport');
  return <>
    <span className="team-member-avatar remote-card-bot" aria-hidden="true"
      data-color={run ? projectMemberColor(run.actorId, members) : undefined}><Bot size={14} /></span>
    <span title={run?.agent ? report + ' · ' + teamAgentName(language, run.agent) : report}>{offline ? t('last') + ' · ' : ''}{report}</span>
  </>;
}

/** Others on this card in one line each for editing and viewing, followed by a reported run. */
export function OpenCardActivity({ card, observedAt, members, people = [], onOpenRun, language = 'de' }: {
  language?: LanguagePreference;
  card: Card; observedAt: string; members: Roster; people?: TeamPresenceMember[]; onOpenRun?: () => void;
}) {
  if (!card.memberRun && !card.runningSince && !people.length) return null;
  const t = boardLabels(language);
  const row = (group: TeamPresenceMember[]) => group.length > 0 && <div className="remote-card-people" data-editing={group[0]!.editing === true}>
    <PeerNames people={group.slice(0, 3)} members={members} language={language} />
    {group.length > 3 && <details>
      <summary>{boardCount(language, 'morePeople', group.length - 3)}</summary>
      <PeerNames people={group.slice(3)} members={members} language={language} />
    </details>}
  </div>;
  return <div className="remote-open-card-activity" role="group" aria-label={t('activity')}>
    {row(people.filter(person => person.editing))}
    {row(people.filter(person => !person.editing))}
    {(card.memberRun || card.runningSince) && <div className="remote-open-card-run"
      data-report={reportedCardState(card, observedAt, false)}>
      <CardRunReport language={language} card={card} observedAt={observedAt} offline={false} members={members} />
      {onOpenRun && <button type="button" className="text-button" onClick={onOpenRun}>{cardDetailLabels(language)('toExecution')}</button>}
    </div>}
  </div>;
}
