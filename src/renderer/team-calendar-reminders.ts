import type { TeamCalendarEvent } from '../shared/team-calendar';

const PREFERENCES_KEY = 'branchloom:team-calendar-reminder-preferences:v1';
const STATE_PREFIX = 'branchloom:team-calendar-reminders:v1:';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const LEAD_MINUTES = [0, 5, 15, 30, 60, 1440] as const;
const MAX_SAVED_ITEMS = 500;
const CATCH_UP_MS = 24 * 60 * 60 * 1000;

export type TeamReminderLeadMinutes = typeof LEAD_MINUTES[number];
export interface TeamReminderScope { workspaceId: string; projectId: string; memberId: string }
export type TeamReminderAccount = Pick<TeamReminderScope, 'workspaceId' | 'memberId'>;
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
}
export interface DueTeamReminder {
  key: string;
  event: TeamCalendarEvent;
  dueAt: string;
  late: boolean;
}

export const DEFAULT_TEAM_REMINDER_PREFERENCES: TeamReminderPreferences = {
  enabled: true, leadMinutes: 15, quietStart: '22:00', quietEnd: '08:00',
};

function canonicalInstant(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 24) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}

function validKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const separator = value.indexOf('@');
  return separator > 0 && UUID.test(value.slice(0, separator)) &&
    canonicalInstant(value.slice(separator + 1));
}

function storageKey(scope: TeamReminderScope): string {
  if (![scope.workspaceId, scope.projectId, scope.memberId].every((id) => UUID.test(id))) {
    throw new Error('Invalid team reminder scope.');
  }
  return `${STATE_PREFIX}${scope.workspaceId}:${scope.projectId}:${scope.memberId}`;
}

function cleanPreferences(value: unknown): TeamReminderPreferences {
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

/** Local display preference only; an event is still owned by the team coordinator. */
export function readTeamReminderPreferences(storage: Pick<Storage, 'getItem'> | null): TeamReminderPreferences {
  try { return cleanPreferences(JSON.parse(storage?.getItem(PREFERENCES_KEY) ?? 'null')); }
  catch { return { ...DEFAULT_TEAM_REMINDER_PREFERENCES }; }
}

export function saveTeamReminderPreferences(storage: Pick<Storage, 'setItem'> | null,
  preferences: TeamReminderPreferences): TeamReminderPreferences {
  const clean = cleanPreferences(preferences);
  try { storage?.setItem(PREFERENCES_KEY, JSON.stringify(clean)); } catch { /* This session keeps its selected value. */ }
  return clean;
}

function cleanState(value: unknown, now: Date): TeamReminderState {
  const saved = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const dismissed = Array.isArray(saved.dismissed) ? [...new Set(saved.dismissed.filter(validKey))].slice(-MAX_SAVED_ITEMS) : [];
  const snoozed: Record<string, string> = {};
  if (saved.snoozed && typeof saved.snoozed === 'object' && !Array.isArray(saved.snoozed)) {
    for (const [key, until] of Object.entries(saved.snoozed as Record<string, unknown>).slice(-MAX_SAVED_ITEMS)) {
      if (validKey(key) && canonicalInstant(until)) snoozed[key] = until;
    }
  }
  return { activatedAt: canonicalInstant(saved.activatedAt) && new Date(saved.activatedAt) <= now
    ? saved.activatedAt : now.toISOString(), dismissed, snoozed };
}

/** A first authorized read establishes a baseline so old meetings do not create new badges. */
export function loadTeamReminderState(storage: Pick<Storage, 'getItem' | 'setItem'> | null,
  scope: TeamReminderScope, now = new Date()): TeamReminderState {
  const key = storageKey(scope);
  let saved: unknown = null;
  try { saved = JSON.parse(storage?.getItem(key) ?? 'null'); } catch { /* Use a new local baseline. */ }
  const state = cleanState(saved, now);
  try { storage?.setItem(key, JSON.stringify(state)); } catch { /* This session still uses the baseline. */ }
  return state;
}

export function clearTeamReminderState(storage: Pick<Storage, 'removeItem'> | null,
  scope: TeamReminderScope): void {
  try { storage?.removeItem(storageKey(scope)); } catch { /* Access clearing must not crash the view. */ }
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

/** Evaluate only a freshly authorized event list. No source text is stored in reminder state. */
export function dueTeamReminders(events: TeamCalendarEvent[], scope: TeamReminderScope,
  preferences: TeamReminderPreferences, state: TeamReminderState, now = new Date()): DueTeamReminder[] {
  storageKey(scope);
  const selected = cleanPreferences(preferences);
  if (!selected.enabled || !canonicalInstant(state.activatedAt)) return [];
  const currentMs = now.getTime();
  // A reminder may have become due before quiet hours while this app was closed.
  // Recheck the actual delivery time as well as the scheduled reminder time.
  if (inTeamReminderQuietHours(now, selected.quietStart, selected.quietEnd)) return [];
  const baselineMs = new Date(state.activatedAt).getTime();
  const dismissed = new Set(state.dismissed);
  const due: DueTeamReminder[] = [];
  for (const event of events.slice(0, 500)) {
    if (event.projectId !== scope.projectId || event.cancelledAt ||
      !event.participantIds.includes(scope.memberId) ||
      !UUID.test(event.id) || !canonicalInstant(event.startsAt)) continue;
    const startsMs = new Date(event.startsAt).getTime();
    if (startsMs < baselineMs || currentMs >= startsMs + CATCH_UP_MS) continue;
    const key = `${event.id}@${event.startsAt}`;
    if (dismissed.has(key)) continue;
    const initialMs = startsMs - selected.leadMinutes * 60_000;
    const snooze = state.snoozed[key];
    const scheduledMs = snooze && canonicalInstant(snooze)
      ? Math.max(initialMs, new Date(snooze).getTime()) : initialMs;
    const deliveryAt = quietUntil(new Date(scheduledMs), selected);
    if (currentMs < deliveryAt.getTime()) continue;
    due.push({ key, event, dueAt: deliveryAt.toISOString(), late: currentMs >= startsMs });
  }
  return due.sort((left, right) => left.dueAt.localeCompare(right.dueAt) || left.key.localeCompare(right.key));
}

export function dismissTeamReminder(storage: Pick<Storage, 'setItem'> | null, scope: TeamReminderScope,
  state: TeamReminderState, key: string): TeamReminderState {
  const storageId = storageKey(scope);
  if (!validKey(key)) return state;
  const snoozed = { ...state.snoozed };
  delete snoozed[key];
  const next: TeamReminderState = { ...state,
    dismissed: [...new Set([...state.dismissed, key])].slice(-MAX_SAVED_ITEMS), snoozed };
  try { storage?.setItem(storageId, JSON.stringify(next)); } catch { /* Keep in-memory state. */ }
  return next;
}

export function snoozeTeamReminder(storage: Pick<Storage, 'setItem'> | null, scope: TeamReminderScope,
  state: TeamReminderState, key: string, until: Date): TeamReminderState {
  const storageId = storageKey(scope);
  if (!validKey(key) || !Number.isFinite(until.getTime())) return state;
  const snoozed = Object.fromEntries([...Object.entries(state.snoozed), [key, until.toISOString()]]
    .slice(-MAX_SAVED_ITEMS)) as Record<string, string>;
  const next: TeamReminderState = { ...state, snoozed };
  try { storage?.setItem(storageId, JSON.stringify(next)); } catch { /* Keep in-memory state. */ }
  return next;
}
