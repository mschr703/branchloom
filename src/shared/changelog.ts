export type ChangelogPeriod = 'day' | 'week';
export type ChangelogScope = 'head' | 'saved-worktrees';

export interface ChangelogSource {
  kind: 'project-head' | 'card-worktree';
  cardId?: string;
  cardTitle?: string;
  branch?: string;
}

export interface ChangelogFileChange {
  path: string;
  /** Git does not give line counts for binary changes. */
  additions: number | null;
  deletions: number | null;
}

export interface ChangelogRunLink {
  sessionId: string;
  agentId: string;
  agentName: string;
  cardId: string;
  cardTitle: string;
}

/** The two commit IDs were observed before and after the run. They do not prove authorship. */
export interface ChangelogReversalStep extends ChangelogRunLink {
  before: string;
  after: string;
  observedAt: string;
  cardRevision: number;
  currentRevision: number;
}

export interface ChangelogReversal {
  reviewKey: string;
  intentional: boolean;
  steps: ChangelogReversalStep[];
}

export interface ChangelogReversalDecision {
  projectId: string;
  expectedHead: string;
  reviewKey: string;
  intentional: boolean;
}

export interface ChangelogMainUpdate {
  /** First-parent changes from the preceding local tracking ref, newest first. */
  baseHash?: string;
  commits: ChangelogCommit[];
  /** A successful command event corroborated by the same, unambiguous reflog update. */
  pushedBy?: ChangelogRunLink;
}

/** Locally recorded remote-tracking ref update, not the current remote state. */
export interface ChangelogPushReceipt {
  hash: string;
  pushedAt: string;
  targetRef: string;
  mainUpdate?: ChangelogMainUpdate;
}

export interface ChangelogCommit {
  hash: string;
  committedAt: string;
  subject: string;
  /** Git commit author name. This is not a verified Branchloom team identity. */
  authorName?: string;
  sources?: ChangelogSource[];
  /** Changed HEAD observed at session end. Separate from authorship and push attribution. */
  linkedRuns?: ChangelogRunLink[];
  /** First-parent numstat sample. Absent when Git could not provide details. */
  files?: ChangelogFileChange[];
  fileCount?: number;
}

export interface ChangelogIssue { cardId: string | null; cardTitle: string | null; reason: string }

/** A saved local browser result, not proof that a particular commit was served. */
export interface ChangelogQaObservation {
  id: string;
  cardId: string;
  cardTitle: string;
  endedAt: string;
  status: 'passed' | 'failed' | 'error';
  checkoutState: 'clean' | 'dirty' | 'changed' | 'unavailable' | 'not-recorded';
  checkoutHead: string | null;
}

/** Diff comments are activity, never an approval or commit-level review result. */
export interface ChangelogReviewActivity {
  cardId: string;
  cardTitle: string;
  count: number;
  lastAt: string;
}

/** A persisted card change. A column move alone does not mean work was completed. */
export interface ChangelogCardEvent {
  id: string;
  cardId: string;
  cardTitle: string;
  kind: 'completed' | 'reopened' | 'moved';
  occurredAt: string;
  fromColumnName?: string | null;
  toColumnName?: string | null;
  /** A person confirmed the new column with this passage of the card. No run and no check. */
  passage?: string;
}

/** Recorded CLI session outcome. This does not imply the card was delivered or its output reviewed. */
export interface ChangelogAgentRun {
  id: string;
  cardId: string;
  cardTitle: string;
  agentId?: string;
  agentName: string;
  origin: 'direct' | 'workflow' | 'queue';
  state: 'running' | 'exited' | 'failed' | 'stopped';
  exitCode: number | null;
  startedAt: string;
  endedAt: string | null;
  /** Persisted last output timestamp; silence does not imply completion. */
  lastOutputAt?: string | null;
}

/** Observed structured one-shot Codex CLI metadata, never a verified code or task result. */
export interface ChangelogCodexEvent {
  id: string;
  sessionId: string;
  cardId: string;
  cardTitle: string;
  agentName: string;
  kind: 'turn-started' | 'turn-completed' | 'command-started' | 'command-finished' | 'file-change' | 'error';
  observedAt: string;
  result?: 'completed' | 'failed' | 'unknown';
  exitCode?: number | null;
  fileCount?: number | null;
}

/** A durable integration receipt; Git presence is checked again for the displayed HEAD. */
export interface ChangelogIntegrationReceipt {
  cardId: string;
  cardTitle: string;
  integratedAt: string;
  integratedHead: string | null;
  targetBranch: string;
  approvalMode: 'manual' | 'automatic' | null;
  reviewMode?: 'queue-unattended';
  headPresence: 'present' | 'missing' | 'unverified';
  review: { reviewedAt: string; matchesSnapshot: boolean } | null;
  test: { scriptName: string; state: string; exitCode: number | null; matchesSnapshot: boolean } | null;
}

export interface ProjectChangelog {
  projectId: string;
  period: ChangelogPeriod;
  since: string;
  until: string;
  checkedAt: string;
  scope: ChangelogScope;
  state: 'ready' | 'no-repository' | 'no-commits';
  head: string | null;
  commits: ChangelogCommit[];
  /** Repository-wide, selected by reflog time independently of visible commits. */
  pushReceipts?: ChangelogPushReceipt[];
  /** Exact local first-parent tree returns. Omitted from exported summaries. */
  reversals?: ChangelogReversal[];
  morePushesAvailable?: boolean;
  moreAvailable: boolean;
  issues: ChangelogIssue[];
  checkedWorktrees: number;
  qaObservations: ChangelogQaObservation[];
  qaTotal: number;
  reviewActivity: ChangelogReviewActivity[];
  reviewTotal: number;
  /** Present in current reports; optional for older stored/rendered report fixtures. */
  cardEvents?: ChangelogCardEvent[];
  cardEventTotal?: number;
  agentRuns: ChangelogAgentRun[];
  agentRunTotal: number;
  /** Latest retained per-session metadata within the selected period. */
  codexEvents?: ChangelogCodexEvent[];
  codexEventTotal?: number;
  integrationReceipts: ChangelogIntegrationReceipt[];
  integrationTotal: number;
}
