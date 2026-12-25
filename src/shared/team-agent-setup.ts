export interface TeamAgentScope {
  expectedMemberId?: string;
  workspaceId: string;
  projectId: string;
}

export interface TeamAgentBase {
  repositoryRequired?: boolean;
  kind: 'unset' | 'empty' | 'commit' | 'host';
  commit: string | null;
  revision: number;
  canManage: boolean;
}

// Paths and local readiness never leave this computer.
export interface TeamAgentSetup extends TeamAgentBase {
  repositoryName?: string;
  checkoutPath: string | null;
  localCommit: string | null;
  ready: boolean;
  /** The folder lacks the shared commit, and there is a remote that may have it. */
  canFetch?: true;
  /** Whether the remote has the commit of the folder. Only on request, and missing without a remote. */
  uploaded?: boolean;
}

export interface PublishTeamAgentBase extends TeamAgentScope {
  kind: 'empty' | 'commit';
  expectedRevision: number;
  commit: string | null;
}

export interface TeamAgentStartGrant extends TeamAgentScope {
  memberId: string;
  grant: boolean;
  expectedRoleRevision: number;
  expectedCanStartAgent: boolean;
}

export interface TeamAgentStartResult {
  memberId: string;
  canStartAgent: boolean;
}
