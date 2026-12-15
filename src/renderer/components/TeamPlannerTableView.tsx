import { TeamRunBlocker } from './TeamRunDependencies';
import { TeamQuestionHint } from './TeamQuestionHint';
import { CardPresenceLines } from './RemoteTeamCardActivity';
import type { TeamPresenceMember } from '../../shared/team-presence';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import type { CardPriority } from '../../shared/types';
import type { TeamCardPlanningDecision } from '../../main/team-card-planning-requests';
import type { LanguagePreference } from '../language';
import { validCalendarDate } from '../../shared/card-schedule';
import type { BoardTableSort } from '../board-view-preference';
import { projectMemberColor, type TeamMemberColor } from '../../shared/team-member-color';
import './team-planner-table-view.css';
import './team-member-color.css';

type TeamCard = CollaborativeTeamBoard['cards'][number];
export type TeamPlannerGrouping = 'area' | 'stage';

interface Props {
  board: CollaborativeTeamBoard;
  allCards?: TeamCard[];
  members: TeamProjectMember[] | null;
  presence?: ReadonlyMap<string, TeamPresenceMember[]>;
  groupBy: TeamPlannerGrouping;
  sortBy?: BoardTableSort;
  language: LanguagePreference;
  onOpenCard: (cardId: string) => void;
  canPropose?: boolean;
  canReview?: boolean;
  pendingRequests?: TeamCardPlanningDecision[];
  reviewCoverage?: 'loading' | 'complete' | 'truncated' | 'error';
  onOpenProposal?: (cardId: string) => void;
  onReviewRequest?: (cardId: string, requestId: string) => void;
}

interface Group { key: string; label: string; cards: TeamCard[] }

const priorityLabels: Record<LanguagePreference, Record<CardPriority, string>> = {
  de: { none: 'Keine', low: 'Niedrig', medium: 'Mittel', high: 'Hoch', urgent: 'Dringend' },
  en: { none: 'None', low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' },
};

/** A remote table is a read-only projection of the board, never an independent plan. */
export function groupTeamPlannerCards(board: CollaborativeTeamBoard, groupBy: TeamPlannerGrouping, sortBy: BoardTableSort = 'board'): Group[] {
  // The coordinator's card array is the canonical board order. Sorting a copy
  // keeps equal and missing dates stable without changing Kanban or agent order.
  const cards = board.cards.map((card, index) => ({ card, index }))
    .sort((a, b) => {
      if (sortBy !== 'due') return a.index - b.index;
      const first = a.card.plannedDueDate && validCalendarDate(a.card.plannedDueDate) ? a.card.plannedDueDate : null;
      const second = b.card.plannedDueDate && validCalendarDate(b.card.plannedDueDate) ? b.card.plannedDueDate : null;
      return first && second ? first.localeCompare(second) || a.index - b.index
        : first ? -1 : second ? 1 : a.index - b.index;
    }).map(({ card }) => card);
  if (groupBy === 'stage') {
    const known = new Set(board.columns.map((column) => column.id));
    const groups = board.columns.map((column) => ({
      key: column.id,
      label: column.name,
      cards: cards.filter((card) => card.columnId === column.id),
    })).filter((group) => group.cards.length > 0);
    const unplaced = cards.filter((card) => !known.has(card.columnId));
    return unplaced.length ? [...groups, { key: 'unplaced', label: '', cards: unplaced }] : groups;
  }

  const groups = new Map<string, Group>();
  for (const card of cards) {
    const label = card.planningArea?.trim() || '';
    const key = label.toLocaleLowerCase();
    const group = groups.get(key) ?? { key, label, cards: [] };
    group.cards.push(card);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => !a.key ? 1 : !b.key ? -1 : a.label.localeCompare(b.label));
}

function memberLabel(card: TeamCard, members: TeamProjectMember[] | null, en: boolean): { name: string; initials: string | null; color?: TeamMemberColor } {
  if (!card.assigneeMemberId) return { name: en ? 'Unassigned' : 'Nicht zugewiesen', initials: null };
  if (!members) return { name: en ? 'Loading members' : 'Mitglieder werden geladen', initials: null };
  const member = members.find((item) => item.id === card.assigneeMemberId);
  if (!member) return { name: en ? 'Member unavailable' : 'Mitglied nicht verfügbar', initials: null };
  const name = member.displayName.trim();
  return { name, initials: name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase()).join(''),
    color: projectMemberColor(member.id, members) };
}

function plannedDayLabel(value: string | null, language: LanguagePreference): string {
  if (!value || !validCalendarDate(value)) return language === 'en' ? 'Not planned' : 'Nicht geplant';
  return new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'de-DE', {
    day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${value}T00:00:00Z`));
}

export function TeamPlannerTableView({ board, allCards = board.cards, members, presence, groupBy, sortBy = 'board', language, onOpenCard,
  canPropose = false, canReview = false, pendingRequests = [], reviewCoverage = 'complete',
  onOpenProposal, onReviewRequest }: Props) {
  const en = language === 'en';
  const groups = groupTeamPlannerCards(board, groupBy, sortBy);
  return <section className="team-planner-table" aria-label={en ? 'Team tasks as a table' : 'Teamaufgaben als Tabelle'}>
    {groups.length === 0 ? <p className="team-planner-table-empty">{en ? 'No tasks on this board.' : 'Keine Aufgaben auf diesem Board.'}</p> : null}
    {groups.map((group) => {
      const label = group.label || (groupBy === 'stage' ? (en ? 'Other stage' : 'Andere Stufe') : (en ? 'No area' : 'Ohne Bereich'));
      return <section className="team-planner-table-group" key={group.key}>
        <h3><span>{label}</span><small>{group.cards.length} {en ? (group.cards.length === 1 ? 'task' : 'tasks') : (group.cards.length === 1 ? 'Aufgabe' : 'Aufgaben')}</small></h3>
        <div className="team-planner-table-scroll" role="region" tabIndex={0} aria-label={`${label}: ${en ? 'task table' : 'Aufgabentabelle'}`}>
          <table><thead><tr>
            <th scope="col">{en ? 'Task' : 'Aufgabe'}</th>
            <th scope="col">{en ? 'Responsibility' : 'Verantwortung'}</th>
            <th scope="col">{en ? 'Next step' : 'Nächster Schritt'}</th>
            <th scope="col">{en ? 'Planned day' : 'Termin'}</th>
            <th scope="col">{en ? 'Priority' : 'Priorität'}</th>
            <th scope="col">{en ? 'Planning' : 'Planung'}</th>
          </tr></thead><tbody>
            {group.cards.map((card) => {
              const owner = memberLabel(card, members, en);
              const people = presence?.get(card.id);
              const pending = pendingRequests.filter((request) => request.cardId === card.id);
              return <tr key={card.id} data-card-id={card.id}>
                <td className="team-planner-table-task"><button type="button" aria-describedby={[
                  card.runGate?.canStart === false ? 'team-dependency-' + card.id : null,
                  card.coordination?.openQuestions ? 'team-question-' + card.id : null,
                  people?.length ? 'team-card-presence-' + card.id : null,
                ].filter(Boolean).join(' ') || undefined} onClick={() => onOpenCard(card.id)} aria-label={`${card.title} · ${en ? 'open task details' : 'Aufgabendetails öffnen'}`}><span className="team-planner-table-id">#{card.id.slice(0, 6)}</span><strong>{card.title}</strong>
                  <TeamRunBlocker card={card} cards={allCards} english={en} />
                  <TeamQuestionHint cardId={card.id} link={card.coordination} english={en} />
                  <CardPresenceLines cardId={card.id} people={people} members={members} english={en} />
                </button></td>
                <td data-label={en ? 'Responsibility' : 'Verantwortung'}><span className="team-planner-table-owner">{owner.initials ? <span className="team-planner-table-avatar" data-color={owner.color} aria-hidden="true">{owner.initials}</span> : null}<span>{owner.name}</span></span></td>
                <td data-label={en ? 'Next step' : 'Nächster Schritt'} className={card.nextStep?.trim() ? '' : 'team-planner-table-muted'}>{card.nextStep?.trim() || (en ? 'Not set' : 'Nicht festgelegt')}</td>
                <td data-label={en ? 'Planned day' : 'Termin'} className={card.plannedDueDate ? '' : 'team-planner-table-muted'}>{plannedDayLabel(card.plannedDueDate, language)}</td>
                <td data-label={en ? 'Priority' : 'Priorität'}><span className={`team-planner-table-priority is-${card.priority}`}>{priorityLabels[language][card.priority]}</span></td>
                <td data-label={en ? 'Planning' : 'Planung'} className="team-planner-table-action">
                  {canReview && reviewCoverage !== 'complete' ? <button type="button" onClick={() => onOpenCard(card.id)}>
                    {en ? 'Check proposals in task' : 'Anträge in Karte prüfen'}
                  </button> : pending.length && onReviewRequest ? <button type="button" onClick={() => onReviewRequest(card.id, pending[0]!.requestId)}>
                    {pending.length} {en ? (pending.length === 1 ? 'proposal' : 'proposals') : (pending.length === 1 ? 'Vorschlag' : 'Vorschläge')} {en ? 'review' : 'prüfen'}
                  </button> : canPropose && onOpenProposal ? <button type="button" onClick={() => onOpenProposal(card.id)}>
                    {en ? 'Propose change' : 'Änderung vorschlagen'}
                  </button> : <span className="team-planner-table-muted">—</span>}
                </td>
              </tr>;
            })}
          </tbody></table>
        </div>
      </section>;
    })}
    {canReview && reviewCoverage !== 'complete' ? <p className="team-planner-table-note" role="status">{reviewCoverage === 'loading'
      ? en ? 'Loading the proposal overview. Check a task for its current requests.' : 'Antragsübersicht wird geladen. Die Karte zeigt ihre aktuellen Anträge.'
      : reviewCoverage === 'truncated'
        ? en ? 'More than 100 requests are pending. Open a task to review its complete request list.' : 'Mehr als 100 Anträge sind offen. Öffne eine Karte für ihre vollständige Antragsliste.'
        : en ? 'The proposal overview is unavailable. Try opening a task to check its requests.' : 'Antragsübersicht nicht erreichbar. Versuche die Anträge über die Karte zu prüfen.'}</p> : null}
    {board.truncated ? <p className="team-planner-table-note">{en ? 'This board is truncated. Some tasks may not be shown.' : 'Dieses Board ist gekürzt. Einige Aufgaben werden möglicherweise nicht angezeigt.'}</p> : null}
    {sortBy === 'due' ? <p className="team-planner-table-note">{en ? 'View only: tasks without a valid date appear last in each group. Board and agent order stay unchanged.' : 'Nur Ansicht: Karten ohne gültigen Termin stehen je Gruppe zuletzt. Board- und Agentenreihenfolge bleiben unverändert.'}</p> : null}
  </section>;
}
