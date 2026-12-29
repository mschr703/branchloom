import type { TeamManagerCheck } from './team-manager-coordination';

export interface JointProject {
  workspaceId: string;
  projectId: string;
  memberId: string;
}
export interface JointScope extends JointProject {
  groupId: string;
  revision: number;
}
export interface JointTarget extends JointScope {
  cardId: string;
  runId: string;
}
export interface JointShareGrant extends JointProject {
  targetId: string;
  expectedRoleRevision: number;
  grant: boolean;
}
export interface JointPart {
  /** Separate from the temporary preview. Bound to a particular published review commit. */
  branchConsent?: { granted: boolean; revision: number };
  cardId: string;
  runId: string;
  actorId: string;
  canShare: boolean;
  fileCount: number;
  generation: number;
  digest: string | null;
  sharedAt: string | null;
}
export interface JointReport {
  commit: string;
  checkedAt: string;
  sharedAt: string;
  outcome: 'assembled' | 'fields-passed' | 'fields-failed';
}
export interface JointOverview extends JointScope {
  /** An explicit report from the owner. Never an independently verified merge or release. */
  report?: JointReport;
  checkStatus?: import('./team-joint-check-status').JointCheckStatus;
  baseCommit: string;
  owner: boolean;
  /** A coordinator that checks the selected contributions when saving a protected note. */
  noteVersion?: 1;
  parts: JointPart[];
  /** A change of run or accepted plan invalidates the entire selection. */
  selection: string;
  /** Present only for a complete set of explicitly shared files. */
  fingerprint: string | null;
  check?: TeamManagerCheck;
}

export interface JointFileInfo {
  path: string;
  bytes: number;
  deleted: boolean;
}
export interface JointSharePreview extends JointTarget {
  generation: number;
  selection: string;
  digest: string;
  approval: string;
  files: Array<JointFileInfo & { text: string }>;
}
export interface JointWithdrawal extends JointTarget {
  generation: number;
  selection: string;
  digest: string;
  confirmed: true;
}
export interface JointConfirmShare extends JointTarget {
  approval: string;
  selection: string;
  digest: string;
  confirmed: true;
}
export interface JointBuild extends JointScope {
  /** View an existing local receipt only. Never fetch the contribution payload or create a new checkout. */
  localOnly?: true;
  fingerprint: string;
  confirmed: true;
}
export interface JointResultFile extends JointFileInfo {
  cardId: string;
  /** Plain text, never an HTML preview or executable. */
  excerpt: string;
  truncated: boolean;
}
export interface JointResult {
  localChecks?: import('./team-joint-check-status').LocalCheckSelection;
  fingerprint: string;
  baseCommit: string;
  commit: string;
  builtAt: string;
  contributions: { cardId: string; runId: string; commit: string }[];
  files: JointResultFile[];
  fieldTest: null | { kind?: 'join-point'; passed: boolean; rows: number; fields: number; detail: string };
}
export interface JointBranchConsent extends JointTarget {
  selection: string; fingerprint: string; commit: string; expectedRevision: number; grant: boolean; confirmed: true;
}
export interface JointBranchPreview {
  approval: string; branch: string; directory: string; commit: string; baseCommit: string;
  files: string[]; expiresAt: string;
}
export interface JointBranchCreate extends JointOpen { approval: string }
export interface JointBranchCreated { branch: string; commit: string; alreadyPresent: boolean }

export interface JointOpen extends JointBuild {
  commit: string;
}

/** One selection, one owner session, one check. No script or agent is started. */
export interface JointWatchState {
  id: string;
  groupId: string;
  revision: number;
  selection: string;
  state: 'waiting' | 'checking' | 'completed' | 'stopped';
  expiresAt: string;
  fingerprint?: string;
}
export interface JointWatchRequest extends JointScope {
  selection: string;
  generations: number[];
  confirmed: true;
}
export interface JointCancelWatch extends JointProject {
  id: string;
}
