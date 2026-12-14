/** Locations are reported separately from the coordinator's draft-edit evidence. */
export const TEAM_PRESENCE_VIEWS = [
  'board', 'ideas', 'chat', 'activity', 'workflows', 'calendar', 'team', 'decisions',
  'whiteboard', 'memory', 'milestones', 'agents', 'terminal', 'browser', 'design',
  'changelog', 'settings',
] as const;

export type TeamPresenceView = typeof TEAM_PRESENCE_VIEWS[number];

export interface TeamPresenceMember {
  memberId: string;
  displayName: string;
  view: TeamPresenceView;
  /** An open board card, reported by the member's visible client. This is viewing, not editing. */
  cardId?: string;
  /** A recent accepted draft mutation on this same open card with a live subscription. */
  editing?: true;
  observedAt: string;
  /** Remaining lifetime when read on the coordinator. No client/server clock synchronization required. */
  visibleForMs?: number;
  editingForMs?: number;
}

export function isTeamPresenceView(value: unknown): value is TeamPresenceView {
  return typeof value === 'string' && TEAM_PRESENCE_VIEWS.some((view) => view === value);
}
