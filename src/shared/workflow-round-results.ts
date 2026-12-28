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

export interface WorkflowRoundResults {
  projectId: string;
  runId: string;
  id: string;
  startedAt: string;
  endedAt: string;
  reason: WorkflowRoundEnd;
  olderId: string | null;
  newerId: string | null;
  limits?: WorkflowRoundLimits;
  /** A saved trial of cards in this plan, independent of the activation or current checkout. */
  trial?: { resultHead: string; testedAt: string; cardIds: string[] };
  unanswered?: number;
  tasks: RoundTaskResult[];
}
