import { useTeamConversationAccess } from './useTeamConversationAccess';

export interface TeamReadScope {
  workspaceId: string;
  projectId: string;
  expectedMemberId?: string;
}

async function confirmMember({ workspaceId, projectId, expectedMemberId }: TeamReadScope) {
  const { member, projects } = await window.studio.teamWorkspace(workspaceId);
  if (!member.id || member.workspaceId !== workspaceId || member.revokedAt ||
      (expectedMemberId !== undefined && member.id !== expectedMemberId) ||
      !projects.some(project => project.id === projectId)) throw new Error();
  return member.id;
}

/** Some shared snapshots carry a project ID but no reader ID. Confirm the same reader on both sides of the read. */
export function useTeamProjectRead<T>({ workspaceId, projectId, expectedMemberId }: TeamReadScope,
  read: (scope: Required<TeamReadScope>) => Promise<T>) {
  const access = useTeamConversationAccess({ workspaceId, projectId, expectedMemberId }, async (expected) => {
    const memberId = await confirmMember({ workspaceId, projectId, expectedMemberId: expected });
    const scope = { workspaceId, projectId, expectedMemberId: memberId };
    const data = await read(scope);
    await confirmMember(scope);
    return { memberId, data };
  });
  return { data: access.value?.data, error: access.error, refresh: access.refresh };
}
