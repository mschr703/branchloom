import { useTeamConversationAccess } from './useTeamConversationAccess';

export interface TeamReadScope {
  workspaceId: string;
  projectId: string;
  expectedMemberId?: string;
}

async function confirmMember({ workspaceId, projectId, expectedMemberId }: TeamReadScope) {
  const { member, projects } = await window.studio.teamWorkspace(workspaceId);
  const project = projects.find(item => item.id === projectId);
  if (!project || !member.id || member.workspaceId !== workspaceId || member.revokedAt ||
      (expectedMemberId !== undefined && member.id !== expectedMemberId)) throw new Error();
  return { member, project };
}

export type TeamProjectAccess = Awaited<ReturnType<typeof confirmMember>>;
const rights = ['canEditDraft', 'canManageTask', 'canStartAgent', 'canShareResult', 'canReadCode', 'canProposePlan', 'canAcceptPlan'] as const;

/** Some shared snapshots carry a project ID but no reader ID. Confirm the same reader on both sides of the read. */
export async function readConfirmedProject<T>(target: TeamReadScope,
  read: (scope: Required<TeamReadScope>, access: TeamProjectAccess) => Promise<T>) {
  const before = await confirmMember(target);
  const memberId = before.member.id;
  const scope = { workspaceId: target.workspaceId, projectId: target.projectId, expectedMemberId: memberId };
  const data = await read(scope, before);
  const after = await confirmMember(scope);
  if (before.member.role !== after.member.role || before.project.archived !== after.project.archived ||
    rights.some(key => before.project[key] !== after.project[key])) throw new Error();
  return { memberId, data };
}

export function useTeamProjectRead<T>({ workspaceId, projectId, expectedMemberId }: TeamReadScope,
  read: (scope: Required<TeamReadScope>, access: TeamProjectAccess) => Promise<T>) {
  const access = useTeamConversationAccess({ workspaceId, projectId, expectedMemberId }, expected =>
    readConfirmedProject({ workspaceId, projectId, expectedMemberId: expected }, read));
  return { data: access.value?.data, kept: access.kept?.data, error: access.error, interrupted: access.interrupted, refresh: access.refresh };
}
