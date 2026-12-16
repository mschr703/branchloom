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
  cardId: string | null;
  revision: number;
  cancelledAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface TeamCalendarSnapshot {
  projectId: string;
  observedAt: string;
  events: TeamCalendarEvent[];
  truncated: boolean;
}

export interface TeamCalendarMutationInput {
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
