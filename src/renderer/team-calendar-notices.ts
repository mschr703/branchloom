import type { BackgroundReminderStatus } from '../shared/background-reminders';
import type { TeamCalendarEvent } from '../shared/team-calendar';
import { changeMattersAt, teamReminderDelivery, type KnownTeamEvent, type TeamEventChange } from '../shared/team-reminder-rules';
import { currentReview, reviewFollowups, type ReviewFollowup } from './team-review-followup';
import { clearTeamReminderState, dueTeamReminders, inTeamReminderQuietHours, loadTeamReminderState, newTeamEventChanges,
  type DueTeamReminder, type TeamReminderAccount, type TeamReminderPreferences, type TeamReminderScope,
  } from './team-calendar-reminders';

const MAX_CONNECTIONS = 12;
/** Answers can overtake each other. An older one must not replace what the person knows by then. */
const answered = new Map<string, number>();
let requests = 0;

export interface TeamCalendarNotice extends DueTeamReminder {
  scope: TeamReminderScope;
  review?: ReviewFollowup;
  /** The event moved or was cancelled, and this person has not settled that here. Unless a reminder is due as well, `key` is no reminder key. */
  change?: Pick<TeamEventChange, 'was'>;
  /** The person already had this on the screen, in the open bell or in Windows. It stays in the list, but it is no news. */
  seen?: true;
}

export interface TeamCalendarNoticePage {
  items: TeamCalendarNotice[];
  limited: boolean;
}

/** Drops what the person has finished since these notices were loaded. */
export function unsettledTeamNotices(items: TeamCalendarNotice[], preferences: TeamReminderPreferences,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null, now = new Date()): TeamCalendarNotice[] {
  return items.flatMap((item) => {
    const state = loadTeamReminderState(storage, item.scope);
    const has = (list: KnownTeamEvent[]) => list.some(({ id, revision }) => id === item.event.id && revision >= item.event.revision);
    const due = dueTeamReminders([item.event], item.scope, preferences, state, now).length > 0, read = has(state.read);
    const change = has(state.heard) || due && read ? undefined : item.change;
    if (!change && !due) return [];
    return [{ ...item, change, ...(change && read && { seen: true as const }), review: item.review && currentReview(item.review, now.getTime()) ? item.review : undefined }];
  });
}

/** Each poll uses an authorized coordinator read. A failed connection contributes no cached event text.
 * `seen` is what Windows showed while the bell was out of sight, by member. */
export async function loadTeamCalendarNotices(projectId: string, preferences: TeamReminderPreferences,
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
  now?: Date, account?: TeamReminderAccount, seen?: BackgroundReminderStatus['seen']): Promise<TeamCalendarNoticePage> {
  if (!preferences.enabled) return { items: [], limited: false };
  const requestedAt = now ?? new Date(), request = ++requests;
  const connections = account ? [account] : await window.studio.teamConnections();
  const selected = connections.slice(0, MAX_CONNECTIONS);
  const settled = await Promise.allSettled(selected.map(async (connection) => {
    const scope: TeamReminderScope = { workspaceId: connection.workspaceId,
      projectId, memberId: connection.memberId };
    const shown = seen?.[connection.memberId];
    try {
      const workspace = await window.studio.teamWorkspace(connection.workspaceId);
      if (workspace.member.id !== connection.memberId ||
        !workspace.projects.some((project) => project.id === projectId && !project.archived)) {
        clearTeamReminderState(storage, scope);
        return { items: [], limited: false };
      }
      const snapshot = await window.studio.teamCalendarEvents({ workspaceId: connection.workspaceId, projectId,
        expectedMemberId: connection.memberId });
      if (snapshot.projectId !== projectId) throw new Error('Calendar project changed.');
      // Keep the first-read baseline, but a reminder or quiet period can begin during the request.
      const state = loadTeamReminderState(storage, scope, requestedAt);
      const delivery = now ?? new Date();
      const events = snapshot.events.filter((event: TeamCalendarEvent) => event.projectId === projectId);
      const due = dueTeamReminders(events, scope, preferences, state, delivery);
      const newest = Math.max(request, answered.get(JSON.stringify(scope)) ?? 0);
      answered.set(JSON.stringify(scope), newest);
      const found = newTeamEventChanges(newest === request ? storage : null, scope, state, events, delivery, shown?.changes);
      const changes = inTeamReminderQuietHours(delivery, preferences.quietStart, preferences.quietEnd) ? [] : found;
      const reviews = await reviewFollowups(due, scope, snapshot, delivery);
      // One event appears once, also when the reminder for its new time is already due. A review that has ended needs its decision first.
      return { items: [...due.flatMap((reminder): TeamCalendarNotice[] => {
        const { key, event } = reminder, review = reviews.get(key);
        if (review) return [{ ...reminder, scope, review }];
        const change = changes.find((item) => item.event.id === event.id && !item.seen);
        if (change || !shown?.reminders.includes(teamReminderDelivery(key, state.snoozed[key])))
          return [{ ...reminder, scope, change: change && { was: change.was } }];
        // Until the event ends, the person can still open or postpone it here.
        return Date.parse(event.endsAt) > delivery.getTime() ? [{ ...reminder, scope, seen: true }] : [];
      }), ...changes.filter(({ event }) => !due.some((reminder) => reminder.event.id === event.id))
          .map(({ event, was, seen }): TeamCalendarNotice => ({ key: `${event.id}#${event.revision}`, event, scope,
            dueAt: changeMattersAt({ event, was }), late: false, change: { was }, ...(seen && { seen }) }))], limited: snapshot.truncated };
    } catch (reason) {
      if (/access was revoked|not permitted/i.test(reason instanceof Error ? reason.message : String(reason))) {
        clearTeamReminderState(storage, scope);
      }
      throw reason;
    }
  }));
  const items = settled.flatMap((result) => result.status === 'fulfilled' ? result.value.items : []);
  items.sort((left, right) => Number(left.seen ?? 0) - Number(right.seen ?? 0) ||
    left.dueAt.localeCompare(right.dueAt) || left.key.localeCompare(right.key));
  return { items, limited: connections.length > MAX_CONNECTIONS ||
    settled.some((result) => result.status === 'rejected' || result.value.limited) };
}
