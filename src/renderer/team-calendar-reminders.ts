import type { TeamCalendarEvent } from '../shared/team-calendar';
import { DEFAULT_TEAM_REMINDER_PREFERENCES, MAX_SAVED_REMINDERS, canonicalInstant, checkedTeamReminderScope,
  cleanKnownTeamEvents, cleanTeamReminderMarks, cleanTeamReminderPreferences, dueTeamReminders, hearEvent, teamEventChanges,
  validTeamReminderKey, type KnownTeamEvent, type TeamEventChange, type TeamReminderPreferences, type TeamReminderScope,
  type TeamReminderState } from '../shared/team-reminder-rules';

const PREFERENCES_KEY = 'branchloom:team-calendar-reminder-preferences:v1';
const STATE_PREFIX = 'branchloom:team-calendar-reminders:v1:';

export { DEFAULT_TEAM_REMINDER_PREFERENCES, dueTeamReminders, inTeamReminderQuietHours, validTeamReminderKey } from '../shared/team-reminder-rules';
export type { DueTeamReminder, TeamReminderLeadMinutes, TeamReminderPreferences, TeamReminderScope,
  TeamReminderState } from '../shared/team-reminder-rules';
export type TeamReminderAccount = Pick<TeamReminderScope, 'workspaceId' | 'memberId'>;

function storageKey(scope: TeamReminderScope): string {
  checkedTeamReminderScope(scope);
  return `${STATE_PREFIX}${scope.workspaceId}:${scope.projectId}:${scope.memberId}`;
}

/** Local display preference only; an event is still owned by the team coordinator. */
export function readTeamReminderPreferences(storage: Pick<Storage, 'getItem'> | null): TeamReminderPreferences {
  try { return cleanTeamReminderPreferences(JSON.parse(storage?.getItem(PREFERENCES_KEY) ?? 'null')); }
  catch { return { ...DEFAULT_TEAM_REMINDER_PREFERENCES }; }
}

export function saveTeamReminderPreferences(storage: Pick<Storage, 'setItem'> | null,
  preferences: TeamReminderPreferences): TeamReminderPreferences {
  const clean = cleanTeamReminderPreferences(preferences);
  try { storage?.setItem(PREFERENCES_KEY, JSON.stringify(clean)); } catch { /* This session keeps its selected value. */ }
  return clean;
}

function cleanState(value: unknown, now: Date): TeamReminderState {
  const saved = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return { activatedAt: canonicalInstant(saved.activatedAt) && new Date(saved.activatedAt) <= now
    ? saved.activatedAt : now.toISOString(), ...cleanTeamReminderMarks(saved),
    read: cleanKnownTeamEvents(saved.read).slice(-MAX_SAVED_REMINDERS), known: cleanKnownTeamEvents(saved.known) };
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

/** Finished and postponed reminders of every team on this device. They contain IDs and times only. */
export function allTeamReminderMarks(storage: Pick<Storage, 'getItem' | 'key' | 'length'> | null):
  Pick<TeamReminderState, 'dismissed' | 'snoozed' | 'heard'> {
  const marks: Pick<TeamReminderState, 'dismissed' | 'snoozed' | 'heard'> = { dismissed: [], snoozed: {}, heard: [] };
  for (let index = 0; index < (storage?.length ?? 0); index++) {
    const key = storage!.key(index);
    if (!key?.startsWith(STATE_PREFIX)) continue;
    let saved: { read?: unknown } | null;
    try { saved = JSON.parse(storage!.getItem(key) ?? 'null'); } catch { continue; }
    const { dismissed, snoozed, heard } = cleanTeamReminderMarks(saved);
    marks.dismissed.push(...dismissed);
    Object.assign(marks.snoozed, snoozed);
    // Windows does not have to tell what stood in the open bell.
    marks.heard.push(...heard, ...cleanKnownTeamEvents(saved?.read));
  }
  return marks;
}

export function clearTeamReminderState(storage: Pick<Storage, 'removeItem'> | null,
  scope: TeamReminderScope): void {
  try { storage?.removeItem(storageKey(scope)); } catch { /* Access clearing must not crash the view. */ }
}

export function dismissTeamReminder(storage: Pick<Storage, 'setItem'> | null, scope: TeamReminderScope,
  state: TeamReminderState, key: string): TeamReminderState {
  const storageId = storageKey(scope);
  if (!validTeamReminderKey(key)) return state;
  const snoozed = { ...state.snoozed };
  delete snoozed[key];
  const next: TeamReminderState = { ...state,
    dismissed: [...new Set([...state.dismissed, key])].slice(-MAX_SAVED_REMINDERS), snoozed };
  try { storage?.setItem(storageId, JSON.stringify(next)); } catch { /* Keep in-memory state. */ }
  return next;
}

/** Moves and cancellations that the person has not settled in this window. The first read only sets the baseline.
 * `shown` is what they had on the screen in Windows. Like in the open bell, that ends the news, but not the entry. */
export function newTeamEventChanges(storage: Pick<Storage, 'setItem'> | null, scope: TeamReminderScope, state: TeamReminderState,
  events: TeamCalendarEvent[], now: Date, shown: KnownTeamEvent[] = []): Array<TeamEventChange & { seen?: true }> {
  const { known, changes } = teamEventChanges(events, scope, state.known, state.heard, now);
  try { storage?.setItem(storageKey(scope), JSON.stringify({ ...state, known })); } catch { /* The next read compares again. */ }
  const last = shown.reduce(hearEvent, state.read), seen = ({ event }: TeamEventChange) => last.some(({ id }) => id === event.id);
  // Whoever saw a move also has to hear that the event moved back.
  const news = teamEventChanges(events, scope, last, state.heard, now).changes.filter(seen);
  return [...news, ...changes.filter(({ event }) => !news.some((change) => change.event.id === event.id))
    .map((change) => seen(change) ? { ...change, seen: true as const } : change)];
}

function mark(storage: Pick<Storage, 'getItem' | 'setItem'> | null, scope: TeamReminderScope, event: KnownTeamEvent,
  list: 'heard' | 'read'): void {
  try {
    const state = loadTeamReminderState(storage, scope);
    storage?.setItem(storageKey(scope), JSON.stringify({ ...state, [list]: hearEvent(state[list], event) }));
  } catch { /* The notice can appear once more. */ }
}

/** The person settled this event in the bell or saved it here. Neither the bell nor Windows tells them again. */
export const hearTeamEvent = (storage: Pick<Storage, 'getItem' | 'setItem'> | null, scope: TeamReminderScope,
  event: KnownTeamEvent): void => mark(storage, scope, event, 'heard');

/** The change of this event stood in the open bell. */
export const readTeamEvent = (storage: Pick<Storage, 'getItem' | 'setItem'> | null, scope: TeamReminderScope,
  event: KnownTeamEvent): void => mark(storage, scope, event, 'read');

/** The person came from the bell or from Windows and has this event open now. What was new or due about it is settled. */
export function settleTeamEvent(storage: Pick<Storage, 'getItem' | 'setItem'> | null, scope: TeamReminderScope,
  event: TeamCalendarEvent, preferences: TeamReminderPreferences, now = new Date()): void {
  hearTeamEvent(storage, scope, event);
  // After the end of a review with a card, the same reminder leads to the decision.
  if (event.kind === 'review' && event.cardId) return;
  try {
    const state = loadTeamReminderState(storage, scope, now);
    for (const { key } of dueTeamReminders([event], scope, preferences, state, now)) dismissTeamReminder(storage, scope, state, key);
  } catch { /* The reminder can appear once more. */ }
}

export function snoozeTeamReminder(storage: Pick<Storage, 'setItem'> | null, scope: TeamReminderScope,
  state: TeamReminderState, key: string, until: Date): TeamReminderState {
  const storageId = storageKey(scope);
  if (!validTeamReminderKey(key) || !Number.isFinite(until.getTime())) return state;
  const snoozed = Object.fromEntries([...Object.entries(state.snoozed), [key, until.toISOString()]]
    .slice(-MAX_SAVED_REMINDERS)) as Record<string, string>;
  const next: TeamReminderState = { ...state, snoozed };
  try { storage?.setItem(storageId, JSON.stringify(next)); } catch { /* Keep in-memory state. */ }
  return next;
}
