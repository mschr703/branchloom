export interface TeamAgentScope {
  expectedMemberId?: string;
  workspaceId: string;
  projectId: string;
}

export interface TeamAgentBase {
  repositoryRequired?: boolean;
  /** A reviewed correction is selected as a separate copy. Never fast-forward an existing folder. */
  corrected?: true;
  kind: 'unset' | 'empty' | 'commit' | 'host';
  commit: string | null;
  revision: number;
  canManage: boolean;
}

// Paths and local readiness never leave this computer.
export interface TeamAgentSetup extends TeamAgentBase {
  repositoryName?: string;
  /** Local, single-choice confirmation. Never sent to the team server. */
  choiceId?: string;
  checkoutPath: string | null;
  localCommit: string | null;
  ready: boolean;
  /** A local receipt exists. Revalidate it with the owner and server before switching. */
  correctionReady?: true;
  /** The folder lacks the shared commit, and there is a remote that may have it. */
  canFetch?: true;
  /** Whether the remote has the commit of the folder. Only on request, and missing without a remote. */
  uploaded?: boolean;
  /** Whether this device gets a new shared state by itself. Missing where there is nothing to get. */
  follow?: TeamStateFollow;
}

/** The choice of one person for one project on this device. */
export interface TeamStateFollow {
  on: boolean;
  /** Why the last attempt did not bring the state. */
  problem?: string;
  /** Agents can start from the new state, but the folder itself stays where it is, so that nothing in it gets lost. `own`: commits of the person or no branch. */
  stays?: 'changes' | 'own' | 'agent' | 'filter';
}

export interface PublishTeamAgentBase extends TeamAgentScope {
  /** Required when confirming a folder in the desktop app. */
  choiceId?: string;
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

/** A member would like to start their own agents in this project. Only the owner can allow it, with `TeamAgentStartGrant`. */
export interface TeamAgentRequest { askedAt: string; /** The owner said not now. The member may ask again. */ declinedAt?: string }

/** `decline` names the request the owner saw. */
export type TeamAgentRequestChange = TeamAgentScope & { memberId: string } & ({ action: 'ask' | 'withdraw' } | { action: 'decline'; askedAt: string });
