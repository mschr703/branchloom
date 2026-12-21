import type { TeamCalendarEvent } from '../shared/team-calendar';
import { reviewFollowups, type ReviewFollowup } from './team-review-followup';
import { clearTeamReminderState, dueTeamReminders, loadTeamReminderState,
  type DueTeamReminder, type TeamReminderAccount, type TeamReminderPreferences, type TeamReminderScope,
  } from './team-calendar-reminders';

const MAX_CONNECTIONS = 12;

export interface TeamCalendarNotice extends DueTeamReminder {
  scope: TeamReminderScope;
  review?: ReviewFollowup;
}

export interface TeamCalendarNoticePage {
  items: TeamCalendarNotice[];
  limited: boolean;
}

/** Each poll uses an authorized coordinator read. A failed connection contributes no cached event text. */
export async function loadTeamCalendarNotices(projectId: string, preferences: TeamReminderPreferences,
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
  now?: Date, account?: TeamReminderAccount): Promise<TeamCalendarNoticePage> {
  if (!preferences.enabled) return { items: [], limited: false };
  const requestedAt = now ?? new Date();
  const connections = account ? [account] : await window.studio.teamConnections();
  const selected = connections.slice(0, MAX_CONNECTIONS);
  const settled = await Promise.allSettled(selected.map(async (connection) => {
    const scope: TeamReminderScope = { workspaceId: connection.workspaceId,
      projectId, memberId: connection.memberId };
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
      const due = dueTeamReminders(snapshot.events.filter((event: TeamCalendarEvent) => event.projectId === projectId),
        scope, preferences, state, delivery);
      const reviews = await reviewFollowups(due, scope, snapshot, delivery);
      return { items: due.map(reminder => ({ ...reminder, scope, review: reviews.get(reminder.key) })),
        limited: snapshot.truncated };
    } catch (reason) {
      if (/access was revoked|not permitted/i.test(reason instanceof Error ? reason.message : String(reason))) {
        clearTeamReminderState(storage, scope);
      }
      throw reason;
    }
  }));
  const items = settled.flatMap((result) => result.status === 'fulfilled' ? result.value.items : []);
  items.sort((left, right) => left.dueAt.localeCompare(right.dueAt) || left.key.localeCompare(right.key));
  return { items, limited: connections.length > MAX_CONNECTIONS ||
    settled.some((result) => result.status === 'rejected' || result.value.limited) };
}
