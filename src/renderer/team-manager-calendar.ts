import type { TeamManagerInitiative } from '../main/team-manager-settings';
import type { TeamCalendarEvent, TeamCalendarSnapshot } from '../shared/team-calendar';

const DAY_MS = 24 * 60 * 60 * 1_000;
const MAX_VISIBLE = 5;
const horizonDays: Record<TeamManagerInitiative, number> = {
  attentive: 14, balanced: 7, quiet: 2,
};

export interface TeamManagerCalendarOutlook {
  events: TeamCalendarEvent[];
  remaining: number;
  horizonDays: number;
  observedAt: string;
  truncated: boolean;
}

/** A deterministic view of the current authenticated team calendar; no model inference or reminders. */
export function teamManagerCalendarOutlook(snapshot: TeamCalendarSnapshot,
  initiative: TeamManagerInitiative, now = new Date()): TeamManagerCalendarOutlook {
  if (!Number.isFinite(now.getTime())) throw new Error('Invalid calendar observation time.');
  const days = horizonDays[initiative];
  const cutoff = now.getTime() + days * DAY_MS;
  const upcoming = snapshot.events.filter((event) => {
    const start = Date.parse(event.startsAt);
    const end = Date.parse(event.endsAt);
    return event.projectId === snapshot.projectId && !event.cancelledAt &&
      Number.isFinite(start) && Number.isFinite(end) && end > now.getTime() &&
      start <= cutoff && start < end;
  }).sort((left, right) => Date.parse(left.startsAt) - Date.parse(right.startsAt) ||
    left.id.localeCompare(right.id));
  return { events: upcoming.slice(0, MAX_VISIBLE), remaining: Math.max(0, upcoming.length - MAX_VISIBLE),
    horizonDays: days, observedAt: snapshot.observedAt, truncated: snapshot.truncated };
}
