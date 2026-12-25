import { languageLocale, type LanguagePreference } from '../language';
import type { EndedRun } from '../team-ended-runs';
import { boardLabels, boardCount } from '../board-language';
import { useId, useRef, useState } from 'react';
import { ArrowUpRight, Bot, ChevronDown } from 'lucide-react';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import type { TeamPresenceMember } from '../../shared/team-presence';
import { cardDetailLabels } from './card-detail-language';
import { teamResultText } from './team-result-language';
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

/** How the last run ended, as long as nothing more recent is known about the card. */
export const shownEnd = (card: Card, ended?: EndedRun): EndedRun | undefined =>
  card.memberRun || card.runningSince || card.completedAt ? undefined : ended;

/** The last result that somebody handed over, unless the card went on after it. One that waits stays until the owner decided. */
export const shownResult = (card: Card, ended?: EndedRun): Card['lastResult'] => {
  const { lastResult } = card;
  if (!lastResult || card.memberRun || card.runningSince) return undefined;
  if (lastResult.decision === null) return lastResult;
  return card.completedAt || ended && ended.runId !== lastResult.runId && Date.parse(ended.at) > Date.parse(lastResult.receivedAt) ? undefined : lastResult;
};

export function CardRunReport({ card, ended, observedAt, offline, members, memberId, language = 'de' }: {
  language?: LanguagePreference; ended?: EndedRun; /** Who reads this. */ memberId?: string | null;
  card: Card; observedAt: string; offline: boolean; members: Roster;
}) {
  const t = boardLabels(language), time = (at: string) => new Date(at).toLocaleString(languageLocale(language), { dateStyle: 'medium', timeStyle: 'short' });
  const run = card.memberRun, end = shownEnd(card, ended), result = shownResult(card, ended);
  if (result) {
    const r = teamResultText.speak(language), owner = members?.find(member => member.role === 'owner'), name = members?.find(member => member.id === result.memberId)?.displayName ?? r('Ein Mitglied');
    const mine = result.decision === null && !!owner && owner.id === memberId;
    const report = result.decision === 'adopted' ? r('Ergebnis von {0} übernommen', name) : result.decision === 'declined' ? r('Ergebnis von {0} nicht übernommen', name)
      : mine ? r('Ergebnis von {0} wartet auf dich', name) : r('Ergebnis von {0} wartet auf {1}', name, owner?.displayName ?? 'Owner');
    return <>
      <span className="team-member-avatar remote-card-bot" aria-hidden="true" data-color={projectMemberColor(result.memberId, members)}><Bot size={14} /></span>
      <span data-waits-for-you={mine || undefined} title={report + ' · ' + time(result.receivedAt)}>{offline ? t('last') + ' · ' : ''}{report}</span>
    </>;
  }
  if (end) {
    const report = t('memberAgent', end.actorName) + ' · ' + t(end.state === 'succeeded' ? 'runDone' : end.state);
    return <>
      <span className="team-member-avatar remote-card-bot" aria-hidden="true" data-color={projectMemberColor(end.actorId, members)}><Bot size={14} /></span>
      <span title={report + ' · ' + time(end.at)}>{offline ? t('last') + ' · ' : ''}{report}</span>
    </>;
  }
  if (!run && !card.runningSince) return <>{card.completedAt ? t('done') : t('noRun')}</>;
  const report = run ? t('memberAgent', run.actorName) + ' · ' + memberRunReportLabel(run.state, run.updatedAt, observedAt, run.stopRequestedAt, language)
    : t('hostReport');
  return <>
    <span className="team-member-avatar remote-card-bot" aria-hidden="true"
      data-color={run ? projectMemberColor(run.actorId, members) : undefined}><Bot size={14} /></span>
    <span title={run?.agent ? report + ' · ' + teamAgentName(language, run.agent) : report}>{offline ? t('last') + ' · ' : ''}{report}</span>
  </>;
}

/** Others on this card. They share the row of the preview button, so the card does not move when somebody comes or goes. */
export function OpenCardPeople({ people = [], members, language }: { people?: TeamPresenceMember[]; members: Roster; language: LanguagePreference }) {
  if (!people.length) return null;
  return <span className="remote-card-visitors">
    <PeopleLine people={people.filter(person => person.editing === true)} members={members} language={language} />
    <PeopleLine people={people.filter(person => !person.editing)} members={members} language={language} />
  </span>;
}

/** A run that a device reports for the open card, or how the last one ended. */
export function OpenCardActivity({ card, ended, observedAt, members, memberId, onOpenRun, language = 'de' }: {
  language?: LanguagePreference; ended?: EndedRun; memberId?: string | null;
  card: Card; observedAt: string; members: Roster; onOpenRun?: () => void;
}) {
  if (!card.memberRun && !card.runningSince && !shownEnd(card, ended) && !shownResult(card, ended)) return null;
  return <div className="remote-open-card-activity" role="group" aria-label={boardLabels(language)('activity')}>
    <div className="remote-open-card-run" data-report={reportedCardState(card, observedAt, false)}>
      <CardRunReport language={language} card={card} ended={ended} observedAt={observedAt} offline={false} members={members} memberId={memberId} />
      {onOpenRun && <button type="button" className="text-button" onClick={onOpenRun}>{cardDetailLabels(language)('toExecution')}</button>}
    </div>
  </div>;
}
