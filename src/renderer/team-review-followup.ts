import type { TeamCalendarSnapshot } from '../shared/team-calendar';
import { obviousTerminalColumnName } from '../shared/review-destination';
import type { DueTeamReminder, TeamReminderScope } from './team-calendar-reminders';

/** Only the fields needed to identify an elapsed review. No agenda, chat, roster or agent text. */
export interface ReviewFollowup extends TeamReminderScope {
  eventId: string; eventTitle: string; eventRevision: number; startsAt: string; endsAt: string;
  cardId: string; cardTitle: string; cardRevision: number; observedAt: string;
}

export function sameReview(a: ReviewFollowup, b: ReviewFollowup): boolean {
  return a.workspaceId === b.workspaceId && a.projectId === b.projectId && a.memberId === b.memberId
    && a.eventId === b.eventId && a.eventRevision === b.eventRevision && a.startsAt === b.startsAt
    && a.eventTitle === b.eventTitle && a.cardTitle === b.cardTitle
    && a.endsAt === b.endsAt && a.cardId === b.cardId && a.cardRevision === b.cardRevision;
}

export function currentReview(review: ReviewFollowup, now: number): boolean {
  const at = Date.parse(review.observedAt);
  const start = Date.parse(review.startsAt), end = Date.parse(review.endsAt);
  return start < end && at <= now + 15_000 && now - at <= 45_000 && end <= Math.min(at, now)
    && now < start + 86_400_000;
}

/** Enrich the existing reminder only. A single authorized read covers all due reviews. */
export async function reviewFollowups(due: DueTeamReminder[], scope: TeamReminderScope,
  calendar: TeamCalendarSnapshot, now: Date): Promise<Map<string, ReviewFollowup>> {
  const result = new Map<string, ReviewFollowup>();
  const { projectId, workspaceId, memberId } = scope;
  const candidates = due.filter(({ event }) => event.kind === 'review' && event.projectId === projectId &&
    event.cardId && !event.cancelledAt && event.participantIds.includes(memberId) &&
    Date.parse(event.startsAt) < Date.parse(event.endsAt) && Date.parse(event.endsAt) <= now.getTime());
  if (!candidates.length || calendar.projectId !== projectId || calendar.truncated ||
    typeof window.studio.teamBoard !== 'function' || typeof window.studio.listTeamTopicMutes !== 'function') return result;
  const target = { workspaceId, projectId, expectedMemberId: memberId };
  const [board, muted] = await Promise.all([window.studio.teamBoard(target),
    window.studio.listTeamTopicMutes(target).catch((reason: unknown) => {
      // A server without topic mutes may still serve an ordinary calendar reminder.
      if (reason instanceof Error && /Coordinator request failed \(HTTP (404|405|501)\)\.$/.test(reason.message)) return null;
      throw reason;
    })]);
  if (!muted || board.projectPauseState !== 'active' || muted.includes(null)) return result;
  const times = [Date.parse(calendar.observedAt), Date.parse(board.observedAt)];
  const observed = Math.min(...times), latest = Math.max(...times);
  if (!Number.isFinite(observed) || latest - observed > 30_000 || latest > now.getTime() + 15_000)
    return result;
  const columns = new Set(board.columns.filter(c => !obviousTerminalColumnName(c.name)).map(c => c.id));
  const open = new Map(board.cards.filter(card => columns.has(card.columnId) && !card.completedAt && !muted.includes(card.id))
    .map(card => [card.id, card]));
  for (const { event, key } of candidates) {
    const card = open.get(event.cardId!);
    if (!card) continue;
    const review = { ...scope, eventId: event.id, eventTitle: event.title, eventRevision: event.revision,
      startsAt: event.startsAt, endsAt: event.endsAt, cardId: card.id, cardRevision: card.revision,
      cardTitle: card.title, observedAt: new Date(observed).toISOString() };
    if (currentReview(review, now.getTime())) result.set(key, review);
  }
  return result;
}
