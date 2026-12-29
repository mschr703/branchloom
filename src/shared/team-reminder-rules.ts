import type { TeamCalendarEvent } from './team-calendar';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export const LEAD_MINUTES = [0, 5, 15, 30, 60, 1440] as const;
export const MAX_SAVED_REMINDERS = 500;
const CATCH_UP_MS = 24 * 60 * 60 * 1000;
/** Somebody can still move an event that did not take place. */
const KNOWN_MS = 14 * CATCH_UP_MS;

export type TeamReminderLeadMinutes = typeof LEAD_MINUTES[number];
export const validReminderLead = (value: unknown): value is TeamReminderLeadMinutes =>
  LEAD_MINUTES.includes(value as TeamReminderLeadMinutes);
export interface TeamReminderScope { workspaceId: string; projectId: string; memberId: string }
export interface TeamReminderPreferences {
  enabled: boolean;
  leadMinutes: TeamReminderLeadMinutes;
  quietStart: string;
  quietEnd: string;
}
export interface TeamReminderState {
  activatedAt: string;
  dismissed: string[];
  snoozed: Record<string, string>;
  /** Events that the person settled or saved here, as they were at that moment. */
  heard: KnownTeamEvent[];
  /** Events as they stood in the open bell. A change stays in the list after that, but it is no news any more. */
  read: KnownTeamEvent[];
  known: KnownTeamEvent[];
}
/** The fields that decide whether a reminder is due. Titles and agendas are not needed. */
export type TeamReminderEvent = Pick<TeamCalendarEvent, 'id' | 'projectId' | 'startsAt' | 'cancelledAt' | 'participantIds' | 'managerLeadMinutes'>;
export interface DueTeamReminder<Event extends TeamReminderEvent = TeamCalendarEvent> {
  key: string;
  event: Event;
  dueAt: string;
  late: boolean;
}

/** An event as its participant last heard of it. */
export type KnownTeamEvent = Pick<TeamCalendarEvent, 'id' | 'startsAt' | 'endsAt' | 'revision'>;
/** The event takes place at another time now, or not at all. */
export interface TeamEventChange { event: TeamCalendarEvent; /** The start that the participant knows. */ was: string }
/** Whoever has not heard of the change yet can be wrong from this moment on. */
export const changeMattersAt = ({ event, was }: TeamEventChange): string => was < event.startsAt ? was : event.startsAt;

/** Keeps one entry for each event and never goes back to an older revision. */
export function hearEvent(events: KnownTeamEvent[], { id, startsAt, endsAt, revision }: KnownTeamEvent): KnownTeamEvent[] {
  return events.some((event) => event.id === id && event.revision >= revision) ? events
    : [...events.filter((event) => event.id !== id), { id, startsAt, endsAt, revision }];
}

export const DEFAULT_TEAM_REMINDER_PREFERENCES: TeamReminderPreferences = {
  enabled: true, leadMinutes: 15, quietStart: '22:00', quietEnd: '08:00',
};

export function canonicalInstant(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 24) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}

export function validTeamReminderKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const separator = value.indexOf('@');
  return separator > 0 && UUID.test(value.slice(0, separator)) &&
    canonicalInstant(value.slice(separator + 1));
}

export function checkedTeamReminderScope(scope: TeamReminderScope): TeamReminderScope {
  if (![scope.workspaceId, scope.projectId, scope.memberId].every((id) => UUID.test(id))) {
    throw new Error('Invalid team reminder scope.');
  }
  return scope;
}

export function cleanTeamReminderPreferences(value: unknown): TeamReminderPreferences {
  const saved = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return {
    enabled: typeof saved.enabled === 'boolean' ? saved.enabled : DEFAULT_TEAM_REMINDER_PREFERENCES.enabled,
    leadMinutes: LEAD_MINUTES.includes(saved.leadMinutes as TeamReminderLeadMinutes)
      ? saved.leadMinutes as TeamReminderLeadMinutes : DEFAULT_TEAM_REMINDER_PREFERENCES.leadMinutes,
    quietStart: typeof saved.quietStart === 'string' && CLOCK.test(saved.quietStart)
      ? saved.quietStart : DEFAULT_TEAM_REMINDER_PREFERENCES.quietStart,
    quietEnd: typeof saved.quietEnd === 'string' && CLOCK.test(saved.quietEnd)
      ? saved.quietEnd : DEFAULT_TEAM_REMINDER_PREFERENCES.quietEnd,
  };
}

/** Unknown or damaged entries are dropped. The caller decides which baseline belongs to them. */
export function cleanTeamReminderMarks(value: unknown): Pick<TeamReminderState, 'dismissed' | 'snoozed' | 'heard'> {
  const saved = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const dismissed = Array.isArray(saved.dismissed)
    ? [...new Set(saved.dismissed.filter(validTeamReminderKey))].slice(-MAX_SAVED_REMINDERS) : [];
  const snoozed: Record<string, string> = {};
  if (saved.snoozed && typeof saved.snoozed === 'object' && !Array.isArray(saved.snoozed)) {
    for (const [key, until] of Object.entries(saved.snoozed as Record<string, unknown>).slice(-MAX_SAVED_REMINDERS)) {
      if (validTeamReminderKey(key) && canonicalInstant(until)) snoozed[key] = until;
    }
  }
  return { dismissed, snoozed, heard: cleanKnownTeamEvents(saved.heard).slice(-MAX_SAVED_REMINDERS) };
}

/** Without a revision, an entry comes from a version that only planned reminders. */
export function cleanKnownTeamEvents(value: unknown): KnownTeamEvent[] {
  return (Array.isArray(value) ? value as Array<Partial<KnownTeamEvent> | null> : []).flatMap((item) => {
    const { id, startsAt, endsAt, revision } = item ?? {};
    return validTeamReminderKey(`${id}@${startsAt}`) && canonicalInstant(endsAt)
      ? [{ id: id!, startsAt: startsAt!, endsAt, revision: Number.isSafeInteger(revision) ? revision! : 0 }] : [];
  });
}

function minutes(value: string): number { return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5)); }

export function inTeamReminderQuietHours(now: Date, quietStart: string, quietEnd: string): boolean {
  if (!CLOCK.test(quietStart) || !CLOCK.test(quietEnd)) return false;
  const start = minutes(quietStart), end = minutes(quietEnd);
  const current = now.getHours() * 60 + now.getMinutes();
  return start !== end && (start > end ? current >= start || current < end : current >= start && current < end);
}

function quietUntil(due: Date, preferences: TeamReminderPreferences): Date {
  const { quietStart, quietEnd } = preferences;
  if (!inTeamReminderQuietHours(due, quietStart, quietEnd)) return due;
  const start = minutes(quietStart), end = minutes(quietEnd);
  const current = due.getHours() * 60 + due.getMinutes();
  const next = new Date(due);
  if (start > end && current >= start) next.setDate(next.getDate() + 1);
  next.setHours(Math.floor(end / 60), end % 60, 0, 0);
  // On the second occurrence of a repeated hour, setHours chooses the earlier instant.
  if (next <= due) return new Date((Math.floor(due.getTime() / 60_000) + (end - current + 1440) % 1440) * 60_000);
  // A missing quiet-end minute in spring advances to the first real minute outside the interval.
  if (next.getHours() * 60 + next.getMinutes() !== end) {
    while (next.getTime() - 60_000 > due.getTime() &&
      !inTeamReminderQuietHours(new Date(next.getTime() - 60_000), quietStart, quietEnd))
      next.setTime(next.getTime() - 60_000);
  }
  return next;
}

/** The first allowed moment for this reminder on this device, after lead time, snooze and quiet hours. */
export function teamReminderDeliveryAt(startsAt: string, preferences: TeamReminderPreferences,
  snoozedUntil?: string, managerLeadMinutes?: TeamReminderLeadMinutes): Date {
  const lead = validReminderLead(managerLeadMinutes) ? managerLeadMinutes : preferences.leadMinutes;
  const initialMs = new Date(startsAt).getTime() - lead * 60_000;
  return quietUntil(new Date(snoozedUntil && canonicalInstant(snoozedUntil)
    ? Math.max(initialMs, new Date(snoozedUntil).getTime()) : initialMs), preferences);
}

export function teamReminderKey(event: Pick<TeamReminderEvent, 'id' | 'startsAt'>): string {
  return `${event.id}@${event.startsAt}`;
}

/**
 * Compares a freshly authorized event list with what this participant knows. The first read and a new invitation only
 * become known. A move or cancellation leaves the known time alone until the participant has heard of it: two moves are
 * one change and a move back is none. It is no news any more when both the known and the new time are over.
 */
export function teamEventChanges(events: TeamCalendarEvent[], scope: TeamReminderScope, before: KnownTeamEvent[],
  heard: TeamReminderState['heard'], now = new Date()): { known: KnownTeamEvent[]; changes: TeamEventChange[] } {
  const last = new Map(before.map((event) => [event.id, event])), changes: TeamEventChange[] = [];
  for (const event of events.slice(0, 500)) {
    if (event.projectId !== scope.projectId || !event.participantIds.includes(scope.memberId)) continue;
    const { id, startsAt, endsAt, revision, cancelledAt } = event, told = heard.find((item) => item.id === id), kept = last.get(id);
    const known = told && told.revision > (kept?.revision ?? -1) ? told : kept;
    const news = known && revision > known.revision && (cancelledAt || startsAt !== known.startsAt) &&
      Math.max(Date.parse(known.endsAt), cancelledAt ? 0 : Date.parse(endsAt)) > now.getTime();
    if (news) changes.push({ event, was: known.startsAt });
    last.set(id, news ? known : { id, startsAt, endsAt, revision });
  }
  return { known: [...last.values()].filter(({ id, endsAt }) => Date.parse(endsAt) > now.getTime() - KNOWN_MS ||
      changes.some(({ event }) => event.id === id)),
    changes };
}

/** Names one promised reminder. Postponing asks for exactly one more. */
export const teamReminderDelivery = (key: string, snoozedUntil?: string): string => snoozedUntil ? key + '#' + snoozedUntil : key;

/** Evaluate only a freshly authorized event list. No source text is stored in reminder state. */
export function dueTeamReminders<Event extends TeamReminderEvent>(events: Event[], scope: TeamReminderScope,
  preferences: TeamReminderPreferences, state: Pick<TeamReminderState, 'activatedAt' | 'dismissed' | 'snoozed'>, now = new Date()): DueTeamReminder<Event>[] {
  checkedTeamReminderScope(scope);
  const selected = cleanTeamReminderPreferences(preferences);
  if (!selected.enabled || !canonicalInstant(state.activatedAt)) return [];
  const currentMs = now.getTime();
  // A reminder may have become due before quiet hours while this app was closed.
  // Recheck the actual delivery time as well as the scheduled reminder time.
  if (inTeamReminderQuietHours(now, selected.quietStart, selected.quietEnd)) return [];
  const baselineMs = new Date(state.activatedAt).getTime();
  const dismissed = new Set(state.dismissed);
  const due: DueTeamReminder<Event>[] = [];
  for (const event of events.slice(0, 500)) {
    if (event.projectId !== scope.projectId || event.cancelledAt ||
      !event.participantIds.includes(scope.memberId) ||
      !UUID.test(event.id) || !canonicalInstant(event.startsAt)) continue;
    const startsMs = new Date(event.startsAt).getTime();
    if (startsMs < baselineMs || currentMs >= startsMs + CATCH_UP_MS) continue;
    const key = teamReminderKey(event);
    if (dismissed.has(key)) continue;
    const deliveryAt = teamReminderDeliveryAt(event.startsAt, selected, state.snoozed[key], event.managerLeadMinutes);
    if (currentMs < deliveryAt.getTime()) continue;
    due.push({ key, event, dueAt: deliveryAt.toISOString(), late: currentMs > startsMs });
  }
  return due.sort((left, right) => left.dueAt.localeCompare(right.dueAt) || left.key.localeCompare(right.key));
}
