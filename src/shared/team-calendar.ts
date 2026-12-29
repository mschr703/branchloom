import type { TeamReminderLeadMinutes } from './team-reminder-rules';

export const MAX_EVENT_PEOPLE = 20;
export const MAX_EVENT_MS = 24 * 60 * 60 * 1000;

/** Local request guard. It is not part of the calendar payload sent to the coordinator. */
export interface TeamCalendarScope {
  workspaceId: string;
  projectId: string;
  expectedMemberId: string;
}

export interface TeamCalendarEvent {
  id: string;
  projectId: string;
  kind: 'meeting' | 'review';
  title: string;
  startsAt: string;
  endsAt: string;
  timeZone: string;
  agenda: string;
  participantIds: string[];
  managerLeadMinutes?: TeamReminderLeadMinutes;
  cardId: string | null;
  revision: number;
  cancelledAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface TeamCalendarSnapshot {
  projectId: string;
  supportsManagerLead?: true;
  observedAt: string;
  events: TeamCalendarEvent[];
  truncated: boolean;
}

export interface TeamCalendarMutationInput {
  /** Omitted by older clients to keep the current setting. Null explicitly restores personal lead times. */
  managerLeadMinutes?: TeamReminderLeadMinutes | null;
  eventId: string | null;
  expectedRevision: number;
  mutationId: string;
  kind: TeamCalendarEvent['kind'];
  title: string;
  startsAt: string;
  endsAt: string;
  timeZone: string;
  agenda: string;
  participantIds: string[];
  cardId: string | null;
  cancelled: boolean;
}

export interface TeamCalendarMutationResult { event: TeamCalendarEvent; repeated: boolean }
