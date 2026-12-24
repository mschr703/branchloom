import { ReviewMarks, useReviewTargets } from './BoardReviews';
import { boardLabels, boardCount } from '../board-language';
import { Fragment } from 'react';
import { useTeamTableEditing, type TableAccess } from './TeamTableEditing';
import { BoardCardLabels } from './BoardCardLabels';
import { CardWaitsLine } from './CardWaits';
import { shownWaitStage, type WaitBoard } from '../card-waits';
import { TeamReferenceMark, teamReferenceId, useTeamReferences } from './TeamCardReferences';
import { TeamQuestionHint } from './TeamQuestionHint';
import { CardTalkNews, cardNewsId } from './CardTalkNews';
import { useTeamNews } from '../team-news';
import { CardPresenceLines } from './RemoteTeamCardActivity';
import type { TeamPresenceMember } from '../../shared/team-presence';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import type { TeamCardPlanningDecision } from '../../main/team-card-planning-requests';
import type { LanguagePreference } from '../language';
import { plannedDayLabel } from '../planned-day';
import { validCalendarDate } from '../../shared/card-schedule';
import type { BoardTableSort } from '../board-view-preference';
import { shownText } from '../marked-text-language';
import { projectMemberColor, type TeamMemberColor } from '../../shared/team-member-color';
import './team-planner-table-view.css';
import './team-member-color.css';

type TeamCard = CollaborativeTeamBoard['cards'][number];
export type TeamPlannerGrouping = 'area' | 'stage';

interface Props {
  edit?: TableAccess;
  registerLeaveGuard?: (guard: () => boolean, saving: boolean) => () => void;
  board: CollaborativeTeamBoard;
  allCards?: TeamCard[];
  /** What the cards wait for. */
  waits?: WaitBoard;
  members: TeamProjectMember[] | null;
  presence?: ReadonlyMap<string, TeamPresenceMember[]>;
  groupBy: TeamPlannerGrouping;
  sortBy?: BoardTableSort;
  language: LanguagePreference;
  checkbox?: (card: TeamCard) => React.ReactNode;
  actions?: (card: TeamCard) => React.ReactNode;
  onOpenCard: (cardId: string) => void;
  canPropose?: boolean;
  canReview?: boolean;
  pendingRequests?: TeamCardPlanningDecision[];
  reviewCoverage?: 'loading' | 'complete' | 'truncated' | 'error';
  onOpenProposal?: (cardId: string) => void;
  onReviewRequest?: (cardId: string, requestId: string) => void;
}

interface Group { key: string; label: string; cards: TeamCard[] }

/** The table follows the board's canonical order and never stores a separate plan. */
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

function memberLabel(card: TeamCard, members: TeamProjectMember[] | null, language: LanguagePreference): { name: string; initials: string | null; color?: TeamMemberColor } {
  const t = boardLabels(language);
  if (!card.assigneeMemberId) return { name: t('unassigned'), initials: null };
  if (!members) return { name: t('membersLoading'), initials: null };
  const member = members.find((item) => item.id === card.assigneeMemberId);
  if (!member) return { name: t('memberUnavailable'), initials: null };
  const name = member.displayName.trim();
  return { name, initials: name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase()).join(''),
    color: projectMemberColor(member.id, members) };
}

export function TeamPlannerTableView({ checkbox, actions, board, allCards = board.cards, waits, members, presence, groupBy, sortBy = 'board', language, onOpenCard,
  canPropose = false, canReview = false, pendingRequests = [], reviewCoverage = 'complete',
  onOpenProposal, onReviewRequest, edit, registerLeaveGuard }: Props) {
  const t = boardLabels(language);
  const reviewTarget = useReviewTargets();
  const references = useTeamReferences();
  const news = useTeamNews();
  const groups = groupTeamPlannerCards(board, groupBy, sortBy);
  const place = (card: CollaborativeTeamBoard['cards'][number]) => groupBy === 'stage' ? card.planningArea?.trim() || null
    : board.columns.find((column) => column.id === card.columnId)?.name ?? null;
  const edits = useTeamTableEditing(board.supportsTableEdits ? edit : undefined, allCards, language, registerLeaveGuard);
  return <section className="team-planner-table" aria-label={t('teamTasksTable')}>
    {edits.feedback}
    {edits.editor && !board.cards.some(card => card.id === edits.editing) &&
      <div className="planner-table-edit-row team-table-filtered"><p>{t('outside')}</p>{edits.editor}</div>}
    {groups.length === 0 ? <p className="team-planner-table-empty">{t('emptyBoard')}</p> : null}
    {groups.map((group) => {
      const label = group.label || (groupBy === 'stage' ? (t('otherStage')) : (t('noArea')));
      return <section className="team-planner-table-group" key={group.key}>
        <h3><span>{label}</span><small>{boardCount(language, 'tasks', group.cards.length)}</small></h3>
        <div className="team-planner-table-scroll" role="region" tabIndex={0} aria-label={`${label}: ${t('tableRegion')}`}>
          <table><thead><tr>
            <th scope="col">{t('task')}</th>
            <th scope="col">{t('responsibility')}</th>
            <th scope="col">{t('nextStep')}</th>
            <th scope="col">{t('plannedDay')}</th>
            <th scope="col">{t('priority')}</th>
            <th scope="col">{t('planning')}</th>
          </tr></thead><tbody>
            {group.cards.map((card) => {
              const owner = memberLabel(card, members, language);
              const people = presence?.get(card.id);
              const pending = pendingRequests.filter((request) => request.cardId === card.id);
              const review = reviewTarget(card);
              const shown = waits?.cards.find(item => item.id === card.id);
              return <Fragment key={card.id}><tr {...review.target} data-card-id={card.id}>
                <td className="team-planner-table-task">{checkbox?.(card)}<button type="button" aria-describedby={[
                  card.labels?.length ? 'team-labels-' + card.id : null,
                  references?.ids.has(card.id) ? teamReferenceId(card.id) : null,
                  waits && shown && shownWaitStage(waits, shown) ? 'board-card-waits-' + card.id : null,
                  card.coordination?.openQuestions ? 'team-question-' + card.id : null,
                  news[card.id] ? cardNewsId(card.id) : null,
                  people?.length ? 'team-card-presence-' + card.id : null,
                ].filter(Boolean).join(' ') || undefined} onClick={() => onOpenCard(card.id)} aria-label={`${shownText(language, card.title)} · ${t('openDetails')}`} {...review.button}><span className="team-planner-table-id">{review.check}#{card.id.slice(0, 6)}{place(card) && <> · {shownText(language, place(card)!)}</>}</span><strong>{shownText(language, card.title)}</strong>
                  <BoardCardLabels labels={card.labels} id={'team-labels-' + card.id} />
                  <TeamReferenceMark cardId={card.id} />
                  {waits && shown && <CardWaitsLine language={language} snapshot={waits} card={shown} />}
                  <CardTalkNews cardId={card.id} language={language} />
                  <TeamQuestionHint cardId={card.id} link={card.coordination} language={language} />
                  <CardPresenceLines cardId={card.id} people={people} members={members} language={language} />
                </button><ReviewMarks id={card.id} table />{!edits.editor && !review.check && actions?.(card)}</td>
                <td data-label={t('responsibility')}><span className="team-planner-table-owner">{owner.initials ? <span className="team-planner-table-avatar" data-color={owner.color} aria-hidden="true">{owner.initials}</span> : null}<span>{owner.name}</span></span></td>
                <td data-label={t('nextStep')} className={card.nextStep?.trim() ? '' : 'team-planner-table-muted'}>
                  <div className="planner-table-next-cell"><span>{shownText(language, card.nextStep?.trim() || t('notSet'))}</span>{!review.check && edits.trigger(card, 'area')}</div>
                </td>
                <td data-label={t('plannedDay')} className={card.plannedDueDate ? '' : 'team-planner-table-muted'}>
                  <div className="planner-table-date-cell"><span>{plannedDayLabel(card.plannedDueDate, language)}</span>{!review.check && edits.trigger(card, 'date')}</div>
                </td>
                <td data-label={t('priority')}>{(review.check ? null : edits.priority(card)) ??
                  <span className={`team-planner-table-priority is-${card.priority}`}>{t(card.priority)}</span>}</td>
                <td data-label={t('planning')} className="team-planner-table-action">
                  {!review.check && canReview && reviewCoverage !== 'complete' ? <button type="button" onClick={() => onOpenCard(card.id)}>
                    {t('checkTask')}
                  </button> : !review.check && pending.length && onReviewRequest ? <button type="button" onClick={() => onReviewRequest(card.id, pending[0]!.requestId)}>
                    {t('reviewCount', boardCount(language, 'proposals', pending.length))}
                  </button> : !review.check && canPropose && onOpenProposal ? <button type="button" onClick={() => onOpenProposal(card.id)}>
                    {t('propose')}
                  </button> : <span className="team-planner-table-muted">—</span>}
                </td>
              </tr>{edits.editing === card.id && edits.editor &&
                <tr className="planner-table-edit-row"><td colSpan={6}>{edits.editor}</td></tr>}</Fragment>;
            })}
          </tbody></table>
        </div>
      </section>;
    })}
    {canReview && reviewCoverage !== 'complete' ? <p className="team-planner-table-note" role="status">{reviewCoverage === 'loading'
      ? t('overviewLoading')
      : reviewCoverage === 'truncated'
        ? t('overviewTruncated')
        : t('overviewError')}</p> : null}
    {sortBy === 'due' ? <p className="team-planner-table-note">{t('teamDateHint')}</p> : null}
  </section>;
}
