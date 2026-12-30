import type { SessionState } from './types';

export type WorkflowProgressState = 'pending' | 'running' | 'complete' | 'needs_review' | 'manual_wait';

/** Current step of an active local workflow. Only IDs, no transcript or path. */
export interface WorkflowStepCard {
  cardId: string;
  sessionId: string | null;
  /** Only a single direct dependency present at the recorded pause can identify the last handoff. */
  solePrerequisiteId?: string;
  /** Verified adoption of this run, even after it left the runnable route. */
  adoptedAt?: string;
  /** A later run in this card's copy preceded the adoption. The original run stays in the step history. */
  revisedCardAdoptedAt?: string;
  state: WorkflowProgressState;
}

export const stepCardAdoption = (row: WorkflowStepCard) => row.adoptedAt ?? row.revisedCardAdoptedAt;

export interface WorkflowRunEvidenceRow {
  stepIndex: number;
  cardId: string;
  cardTitle: string | null;
  state: WorkflowProgressState;
  session: {
    id: string;
    agentName: string;
    state: SessionState;
    startedAt: string;
    endedAt: string | null;
    exitCode: number | null;
    /** A recorded stop alone is not proof of process exit. */
    stopConfirmed?: boolean;
  } | null;
  missingSession: boolean;
}

export interface WorkflowRunEvidence {
  projectId: string;
  workflowId: string;
  rows: WorkflowRunEvidenceRow[];
  moreAvailable: boolean;
}
