import { DEFAULT_TEAM_REMINDER_PREFERENCES, MAX_SAVED_REMINDERS, canonicalInstant, checkedTeamReminderScope,
  cleanTeamReminderMarks, cleanTeamReminderPreferences, validTeamReminderKey, type TeamReminderPreferences,
  type TeamReminderScope, type TeamReminderState } from '../shared/team-reminder-rules';

const PREFERENCES_KEY = 'branchloom:team-calendar-reminder-preferences:v1';
const STATE_PREFIX = 'branchloom:team-calendar-reminders:v1:';

export { DEFAULT_TEAM_REMINDER_PREFERENCES, dueTeamReminders, inTeamReminderQuietHours } from '../shared/team-reminder-rules';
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
    ? saved.activatedAt : now.toISOString(), ...cleanTeamReminderMarks(saved) };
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
  Pick<TeamReminderState, 'dismissed' | 'snoozed'> {
  const marks: Pick<TeamReminderState, 'dismissed' | 'snoozed'> = { dismissed: [], snoozed: {} };
  for (let index = 0; index < (storage?.length ?? 0); index++) {
    const key = storage!.key(index);
    if (!key?.startsWith(STATE_PREFIX)) continue;
    let saved: unknown;
    try { saved = JSON.parse(storage!.getItem(key) ?? 'null'); } catch { continue; }
    const { dismissed, snoozed } = cleanTeamReminderMarks(saved);
    marks.dismissed.push(...dismissed);
    Object.assign(marks.snoozed, snoozed);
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
