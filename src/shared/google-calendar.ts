import type { TeamCalendarScope } from './team-calendar';

export type GoogleCalendarIssue = 'unavailable' | 'denied' | 'invalid' | 'offline' | 'expired' | 'conflict' |
  'cancelled' | 'busy' | 'access' | 'stale' | 'storage' | 'missing' | 'missingCalendar' | 'uncertain';

/** A window binds its requests to one explicit sign-in. No provider IDs leave the main process. */
export type GoogleCalendarRequest = TeamCalendarScope & { sessionId: string } & (
  { action: 'connect' | 'status' | 'close' | 'revoke' | 'resetCreation' | 'resetCalendar' } |
  { action: 'publish'; eventId: string; expectedRevision: number } |
  { action: 'remove' | 'forget'; eventId: string; expectedRevision: number; expectedLink: string }
);

export interface GoogleCalendarState {
  expiresAt: number;
  calendar: 'new' | 'creating' | 'ready';
  links: { eventId: string; version: string; revision: number | null; pending: boolean }[];
}

export type GoogleCalendarResult =
  | { ok: true; connection: GoogleCalendarState | null }
  | { ok: false; issue: GoogleCalendarIssue };
