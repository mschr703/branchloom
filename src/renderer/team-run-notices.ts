import type { TeamMemberRunEvent } from '../main/team-workspace';

const MAX_CONNECTIONS = 12;
const FACT_KINDS = new Set<TeamMemberRunEvent['kind']>([
  'succeeded', 'failed', 'cancelled', 'expired', 'stop_requested', 'owner_resolved',
]);

export type TeamRunNoticeScope = { workspaceId: string; projectId: string; memberId: string };
export type TeamRunNotice = TeamRunNoticeScope & { event: TeamMemberRunEvent };

export function teamRunNoticeScopeKey(scope: TeamRunNoticeScope): string {
  return `${scope.workspaceId}:${scope.memberId}:${scope.projectId}`;
}

export function teamRunNoticeFingerprint(notice: TeamRunNotice): string {
  return `${teamRunNoticeScopeKey(notice)}:${notice.event.sequence}`;
}

/** Use only authenticated coordinator transitions. A topic mute applies to its card's run events. */
export async function loadTeamRunNotices(projectId: string): Promise<{
  items: TeamRunNotice[]; mutedIds: string[]; scopes: TeamRunNoticeScope[];
  limited: boolean; truncated: boolean;
}> {
  const connections = await window.studio.teamConnections();
  const selected = connections.slice(0, MAX_CONNECTIONS);
  const settled = await Promise.allSettled(selected.map(async (connection) => {
    const workspace = await window.studio.teamWorkspace(connection.workspaceId);
    if (workspace.member.id !== connection.memberId ||
      !workspace.projects.some((project) => project.id === projectId)) return null;
    const [page, muted] = await Promise.all([
      window.studio.teamMemberRunEvents({ workspaceId: connection.workspaceId, projectId }),
      window.studio.listTeamTopicMutes({ workspaceId: connection.workspaceId, projectId }),
    ]);
    const scope = { workspaceId: connection.workspaceId, projectId, memberId: connection.memberId };
    const facts = page.events.filter((event) => event.projectId === projectId && FACT_KINDS.has(event.kind))
      .map((event) => ({ ...scope, event }));
    return { scope, hasMore: page.hasMore,
      items: facts.filter((notice) => !muted.includes(notice.event.cardId)),
      mutedIds: facts.filter((notice) => muted.includes(notice.event.cardId)).map(teamRunNoticeFingerprint) };
  }));
  const successful = settled.flatMap((result) => result.status === 'fulfilled' && result.value ? [result.value] : []);
  const items = successful.flatMap((value) => value.items);
  items.sort((left, right) => right.event.sequence - left.event.sequence);
  return { items, mutedIds: successful.flatMap((value) => value.mutedIds),
    scopes: successful.map((value) => value.scope),
    limited: connections.length > MAX_CONNECTIONS || settled.some((result) => result.status === 'rejected'),
    truncated: successful.some((value) => value.hasMore) };
}
