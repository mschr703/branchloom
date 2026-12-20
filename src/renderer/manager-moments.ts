import type { CollaborativeTeamBoard, TeamProjectMember } from '../main/team-remote-client';
import type { TeamActiveMemberRunPage } from '../main/team-workspace';
import type { TeamManagerInitiative } from '../main/team-manager-settings';
import type { TeamManagerCoordinationOverview } from '../shared/team-manager-coordination';
import { validCalendarDate } from '../shared/card-schedule';
import { memberRunFreshness } from '../shared/member-run-freshness';
import { recentFailure } from '../shared/manager-recent-run';
import { obviousTerminalColumnName } from '../shared/review-destination';
import { managerSignals } from './team-manager-attention';
import { currentReview, type ReviewFollowup } from './team-review-followup';
import type { LanguagePreference } from './language';

type Board = CollaborativeTeamBoard;
type Card = Board['cards'][number];
const priority = ['question', 'failed', 'joint', 'prerequisite', 'changed', 'blocked', 'review', 'overdue', 'today', 'check', 'handoff', 'checkpoint'] as const;
export type MomentKind = typeof priority[number];
export interface ManagerMoment {
  kind: MomentKind;
  key: string;
  card: Card;
  groupId?: string;
  at?: string;
  source?: string;
  assignee?: string;
  explanation?: string;
  review?: ReviewFollowup;
}
export interface MomentEvidence {
  initiative: TeamManagerInitiative;
  muted: Array<string | null>;
  roster: TeamProjectMember[];
  active?: TeamActiveMemberRunPage;
  calendar?: { memberId: string; reviews: ReviewFollowup[] };
}

const dateKey = (date: Date) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'),
  String(date.getDate()).padStart(2, '0')].join('-');

/** A private reading aid. No generated prose, message bodies, task briefs or persisted names. */
export function managerMoments(board: Board, report: TeamManagerCoordinationOverview, evidence: MomentEvidence,
  dismissed: string[], topicId?: string | null, now = new Date(), language: LanguagePreference = 'de'): ManagerMoment[] {
  const observed = Date.parse(board.observedAt);
  if (!report.canManage || board.projectPauseState !== 'active' || !Number.isFinite(observed)
    || !Number.isFinite(now.getTime()) || observed > now.getTime() + 15_000 || now.getTime() - observed > 45_000
    || evidence.muted.includes(topicId ?? null)) return [];
  const { initiative, active, muted } = evidence;
  const today = dateKey(now);
  const oldest = dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 14));
  const validColumns = new Set(board.columns.filter(c => !obviousTerminalColumnName(c.name)).map(c => c.id));
  const candidates = board.cards.filter(c => !c.completedAt && validColumns.has(c.columnId) && !muted.includes(c.id));
  const visible = new Map(candidates.map(card => [card.id, card]));
  const groups = new Map(report.groups.map(group => [group.groupId, group]));
  const suggestions: ManagerMoment[] = [];

  function add(kind: MomentKind, card: Card, source?: string, at?: string, groupId?: string, explanation?: string, review?: ReviewFollowup) {
    if (!visible.has(card.id) || (topicId && topicId !== card.id)
      || (initiative === 'quiet' && !['question', 'failed', 'joint', 'blocked'].includes(kind))
      || (initiative !== 'attentive' && ['today', 'handoff', 'checkpoint'].includes(kind))) return;
    const group = card.coordination && groups.get(card.coordination.id);
    if (card.coordination && (!group || !group.cardIds.includes(card.id)
      || group.cardIds.some(id => !visible.has(id) || group.expectedCards[id] !== visible.get(id)?.revision
        || visible.get(id)?.coordination?.id !== group.groupId))) return;
    if (card.runGate?.dependencies.some(d => muted.includes(d.prerequisiteCardId))) return;
    const key = JSON.stringify([kind, card.id, card.revision, card.plannedDueDate, source, at, card.memberRun?.runId,
      card.coordination?.openQuestions, group?.groupId, group?.revision, group?.expectedMessages, group?.state,
      group?.runs.map(r => [r.runId, r.state]), group?.combinedTest?.head, card.coordination?.reportSharedAt,
      ...(review ? [review.eventId, review.eventRevision, review.startsAt] : []),
      ...(kind === 'joint' ? [group?.sharedChecks?.commit, group?.sharedChecks?.status.revision] : [])]);
    const assignee = evidence.roster.find(m => m.id === card.assigneeMemberId)?.displayName;
    suggestions.push({ kind, key, card, groupId, source, at, assignee, explanation, ...(review && { review }) });
  }

  for (const signal of managerSignals(board, report, language)) {
    if (signal.cards.some(card => !visible.has(card.id))) continue;
    const card = signal.cards.find(item => item.id === (topicId ?? signal.target));
    if (!card) continue;
    const { kind, group } = signal;
    if (kind === 'joint' && group?.sharedChecks) {
      const { commit, status } = group.sharedChecks;
      const shared = Date.parse(status.sharedAt);
      if (shared > observed || observed - shared >= 86_400_000) continue;
      add(kind, card, 'Git ' + commit.slice(0, 10), status.sharedAt, group.groupId, signal.reason + ' ' + signal.next);
    } else if (kind === 'failed' || kind === 'handoff') {
      const row = group?.runs.find(run => run.state === (kind === 'failed' ? 'failed' : 'finished'));
      const stamp = group?.combinedTest?.at ?? row?.at;
      if (!stamp || !Number.isFinite(Date.parse(stamp)) || Date.parse(stamp) > observed ||
        observed - Date.parse(stamp) > 24 * 60 * 60_000) continue;
      add(kind, card, group?.combinedTest?.head.slice(0, 8) ?? row?.runId?.slice(0, 8), stamp);
    } else if (kind === 'question' || kind === 'changed' || kind === 'check' || kind === 'blocked') {
      if (kind === 'blocked' && !group) continue; // Resolve the actual child and its prerequisite below.
      add(kind, card, undefined, undefined, signal.results ? group?.groupId : undefined);
    }
  }
  const calendar = evidence.calendar;
  if (calendar && initiative !== 'quiet' && !muted.includes(null)) {
    for (const review of [...calendar.reviews].sort((a, b) => b.endsAt.localeCompare(a.endsAt))) {
      const card = visible.get(review.cardId);
      if (!card || card.revision !== review.cardRevision || card.title !== review.cardTitle ||
        review.memberId !== calendar.memberId || review.workspaceId !== report.workspaceId || review.projectId !== report.projectId ||
        !currentReview(review, now.getTime()) || Date.parse(review.endsAt) > observed) continue;
      add('review', card, undefined, review.endsAt, undefined, undefined, review);
    }
  }
  for (const card of candidates) {
    if (topicId && topicId !== card.id) continue;
    const failure = recentFailure(board, card);
    if (failure && !card.coordination) add('failed', card, failure.runId.slice(0, 8), failure.updatedAt);
    const missing = card.runGate?.dependencies.find(d => d.status === 'blocked' && visible.has(d.prerequisiteCardId));
    if (missing && !card.memberRun && !card.runningSince) add('prerequisite', card, missing.prerequisiteCardId);
    const date = card.plannedDueDate;
    if (date && validCalendarDate(date) && date >= oldest && date <= today) add(date === today ? 'today' : 'overdue', card, date);
    const run = card.memberRun;
    if (!active || run?.state !== 'running' || run.stopRequestedAt ||
      memberRunFreshness(run.state, run.updatedAt, board.observedAt) !== 'fresh' ||
      !Number.isFinite(Date.parse(active.observedAt)) || Math.abs(Date.parse(active.observedAt) - observed) > 30_000 ||
      !active.runs.some(item => item.runId === run.runId && item.cardId === card.id && item.actorId === run.actorId &&
        !item.stopRequestedAt && item.state === 'running' && memberRunFreshness(item.state, item.updatedAt, active.observedAt) === 'fresh')) continue;
    const check = active.checkpoints?.filter(item => item.cardId === card.id && item.projectId === report.projectId &&
      item.actorId === run.actorId && item.runId === run.runId && Number.isSafeInteger(item.sourceId) && item.sourceId > 0 &&
      Date.parse(item.reportedAt) <= Math.min(observed, Date.parse(active.observedAt)) &&
      observed - Date.parse(item.reportedAt) <= 15 * 60_000)
      .sort((a, b) => Date.parse(b.reportedAt) - Date.parse(a.reportedAt))[0];
    if (check) add('checkpoint', card, 'G' + check.sourceId, check.reportedAt);
  }
  const selected: ManagerMoment[] = [];
  const covered = new Set<string>();
  for (const item of suggestions.sort((a, b) => priority.indexOf(a.kind) - priority.indexOf(b.kind))) {
    const key = item.card.coordination?.id ?? item.card.id;
    if (covered.has(key) || (item.review && selected.some(prior => prior.review))) continue;
    covered.add(key);
    if (!dismissed.includes(item.key)) selected.push(item);
    if (selected.length >= 3) break;
  }
  return selected;
}
