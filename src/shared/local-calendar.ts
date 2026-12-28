export interface LocalCalendarDetails {
  title: string;
  startsAt: string;
  endsAt: string;
  timeZone: string;
  location: string;
  agenda: string;
  cardId: string | null;
}

export interface LocalCalendarEvent extends LocalCalendarDetails {
  id: string;
  projectId: string;
  revision: number;
}

export type LocalCalendarRequest = { projectId: string } & (
  | { action: 'read' }
  | ({ mutationId: string; expectedRevision: number } & (
    | ({ action: 'save'; eventId: string | null } & LocalCalendarDetails)
    | { action: 'cancel'; eventId: string }
  ))
);

export interface LocalCalendarSnapshot {
  projectId: string;
  events: LocalCalendarEvent[];
  repeated?: true;
}
