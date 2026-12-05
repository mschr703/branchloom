/** These are viewing locations, not edit or activity claims. */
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
  observedAt: string;
}

export function isTeamPresenceView(value: unknown): value is TeamPresenceView {
  return typeof value === 'string' && TEAM_PRESENCE_VIEWS.some((view) => view === value);
}
