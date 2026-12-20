import type { WorkflowProfileReview } from './workflow-plan';

export const MAX_ROUND_STARTS = 100;

export interface WorkflowRoundLimits {
  endAt: string;
  maxStarts: number;
  approveSteps: boolean;
  continueIndependent: boolean;
}

export type WorkflowRoundRequest = { projectId: string; runId: string } & (
  | { action: 'preview'; limits: WorkflowRoundLimits }
  | { action: 'start'; token: string; confirmed: true }
  | { action: 'stop'; activationId: string }
);

export interface WorkflowRoundTask {
  workflowId: string;
  cardId: string;
  title: string;
  description: string;
  after: string[];
  steps: Array<{
    stage: string;
    instruction: string;
    profile: WorkflowProfileReview;
    useWorktree: boolean;
    requireApproval: boolean;
  }>;
  boundary: 'manual' | 'approval' | 'haltpoint' | 'paused' | 'done' | 'blocked' | null;
}

export interface WorkflowRoundPreview {
  token: string;
  name: string;
  path: string;
  limits: WorkflowRoundLimits;
  tasks: WorkflowRoundTask[];
}

export type WorkflowRoundEnd = 'complete' | 'blocked' | 'stopped' | 'expired' | 'budget' | 'offline' | 'restart' | 'changed';

export interface WorkflowRoundStatus {
  id: string;
  runId: string;
  startedAt: string;
  endedAt: string | null;
  reason: WorkflowRoundEnd | null;
  limits: WorkflowRoundLimits | null;
  attempts: Array<{
    workflowId: string;
    stepIndex: number;
    approved: boolean;
    sessionId: string | null;
    completed: boolean | null;
    startedAt: string;
  }>;
}
