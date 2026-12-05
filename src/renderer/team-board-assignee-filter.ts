export type TeamBoardAssigneeFilter = 'all' | 'unassigned' | `member:${string}`;

const memberFilter = /^member:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const key = (scope: string) => `branchloom:team-board-assignee:v1:${encodeURIComponent(scope)}`;

export function readTeamBoardAssigneeFilter(storage: Pick<Storage, 'getItem'> | null, scope: string): TeamBoardAssigneeFilter {
  try {
    const saved = storage?.getItem(key(scope));
    return saved === 'unassigned' || (saved && memberFilter.test(saved)) ? saved as TeamBoardAssigneeFilter : 'all';
  } catch { return 'all'; }
}

export function saveTeamBoardAssigneeFilter(storage: Pick<Storage, 'setItem'> | null, scope: string, filter: TeamBoardAssigneeFilter): void {
  if (filter !== 'all' && filter !== 'unassigned' && !memberFilter.test(filter)) return;
  try { storage?.setItem(key(scope), filter); } catch { /* The current view still keeps the choice. */ }
}

/** An unavailable roster entry cannot silently filter by a stale member ID. */
export function effectiveTeamBoardAssigneeFilter(filter: TeamBoardAssigneeFilter, ownMemberId: string | null,
  visibleMemberIds: readonly string[] | null): TeamBoardAssigneeFilter {
  if (!filter.startsWith('member:')) return filter;
  if (!ownMemberId) return 'all';
  const memberId = filter.slice('member:'.length);
  return memberId === ownMemberId || visibleMemberIds?.includes(memberId) ? filter : 'all';
}

export function teamBoardAssigneeMatches(assigneeMemberId: string | null, filter: TeamBoardAssigneeFilter): boolean {
  return filter === 'all' || (filter === 'unassigned' ? assigneeMemberId === null : assigneeMemberId === filter.slice('member:'.length));
}
