export const teamGitVersionMissing = 'Der neue Stand ist noch nicht hochgeladen. Bitte den Owner, ihn hochzuladen, zum Beispiel zu GitHub.';

export interface TeamAgentScope {
  expectedMemberId?: string;
  workspaceId: string;
  projectId: string;
}

/** The current owner's recovery route. The transfer still needs a fresh grant check when it is opened. */
export interface TeamCorrectionSource {
  transferId: string;
  cardId: string;
  runId: string;
  baseCommit: string;
  /** Only the owner sees which adopted packets they may share by name. */
  canOffer?: true;
}

export interface TeamCopyRecipient {
  memberId: string;
  name: string;
  token: string;
  grantId: string | null;
}

export type ManageOwnerCopy = Required<TeamAgentScope> & {
  transferId: string; expectedRevision: number; commit: string;
} & (
  | { action: 'list' }
  | { action: 'allow' | 'revoke'; memberId: string; token: string; confirmed: true }
);

/** No filesystem path crosses from the renderer. The desktop chooses any missing source folder. */
export type RecoverTeamCorrection = Required<TeamAgentScope> & {
  /** A named recipient must present the very same grant for preview and use. */
  grantId?: string;
  transferId: string; expectedRevision: number; commit: string;
} & (
  | { action: 'prepare'; pickPrevious: boolean }
  | { action: 'use'; choiceId: string; confirmed: true }
);

export type CorrectionRecovery =
  | { step: 'review'; choiceId: string; baseCommit: string; commit: string; revision: number;
      files: string[]; fileCount: number; sourceName: string; sourceHead?: string }
  | { step: 'active'; setup: TeamAgentSetup };

export interface TeamAgentBase {
  correctionSource?: TeamCorrectionSource;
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
  incomingCorrection?: TeamCorrectionSource & { grantId: string };
  /** Local identity of the selected Git folder. Never a path or a permission to download. */
  packetTarget?: string;
  /** The folder lacks the shared commit, and there is a remote that may have it. */
  canFetch?: true;
  /** Whether the remote has the commit of the folder. Only on request, and missing without a remote. */
  uploaded?: boolean;
  /** Whether this device gets a new shared state by itself. Missing where there is nothing to get. */
  follow?: TeamStateFollow;
}

/** The choice of one person for one project on this device. */
export interface TeamStateFollow {
  /** The existing Git remote only. */
  on: boolean;
  /** A separate, personal opt-in for approved team packages in this folder. */
  packets?: boolean;
  packetTarget?: string;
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
