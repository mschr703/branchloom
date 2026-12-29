import type { WorkflowRoundEnd, WorkflowRoundLimits } from './workflow-round';
import type { IntegrationState } from './integration-queue';

export interface RoundResultRequest {
  projectId: string;
  runId: string;
  activationId?: string;
}

export interface RoundAttemptResult {
  stepIndex: number;
  startedAt: string;
  approved: boolean;
  sessionId: string | null;
  outcome: 'unattached' | 'running' | 'interrupted' | 'stopped' | 'failed' | 'incomplete' | 'completed' | 'missing';
  /** Only this session's questions without a delivered answer. Older ones may have left the inbox. */
  questions?: { id: string; text: string | null; inbox: boolean; answered: boolean }[];
  /** Explicit statements in the original handoff. Never approvals or instructions. */
  assumptions?: string[];
}

/** The integration ledger belongs to a card. It does not record a workflow launch ID. */
export type SavedCardIntegration = IntegrationState | 'stale' | 'review' | 'test' | 'testFailed';

export interface RoundTaskResult {
  workflowId: string;
  cardId: string;
  attempts: RoundAttemptResult[];
  currentIssue: 'basis' | 'changed' | 'question' | 'active' | 'interrupted' | 'missing' | null;
  hasWorktree: boolean;
  savedIntegration: SavedCardIntegration | null;
}

export type RoundTrialPage = import('./result-batch').ResultTrialPage & { runId: string; activationId: string };
export type RoundTrialView = import('./result-batch').ResultTrialView & { runId: string; activationId: string };

export interface WorkflowRoundResults {
  projectId: string;
  runId: string;
  id: string;
  startedAt: string;
  endedAt: string;
  reason: WorkflowRoundEnd;
  usageLimit?: import('./workflow-round').RoundUsageLimit;
  olderId: string | null;
  newerId: string | null;
  limits?: WorkflowRoundLimits;
  /** A successful local rehearsal traced to the commits of this specific closed activation. */
  trial?: {
    resultHead: string; testedAt: string; cardIds: string[]; id?: string; pages?: string[];
    /** A fresh, text-only offer. Never stored in the immutable trial. */
    feedback?: 'unavailable' | 'unrelated' | (import('./result-batch').RoundFeedbackTarget & { reportFeedbackId: string });
  };
  unanswered?: number;
  tasks: RoundTaskResult[];
}
