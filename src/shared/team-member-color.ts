export const TEAM_MEMBER_COLORS = ['stone', 'blue', 'green', 'amber', 'violet', 'rose'] as const;
export type TeamMemberColor = typeof TEAM_MEMBER_COLORS[number];

/** Stable identity color for members who have not selected a project-specific one. */
export function memberColor(id: string, saved: string | null | undefined): TeamMemberColor {
  if (TEAM_MEMBER_COLORS.includes(saved as TeamMemberColor)) return saved as TeamMemberColor;
  let value = 0;
  for (const char of id) value = (value * 31 + char.charCodeAt(0)) >>> 0;
  return TEAM_MEMBER_COLORS[value % TEAM_MEMBER_COLORS.length]!;
}
