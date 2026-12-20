import { createHash } from 'node:crypto';
import type { WorkerStep } from '../shared/team-worker-step';

export function workflowStepDigest(step: WorkerStep): string {
  return createHash('sha256').update(JSON.stringify(['step-v1', step.planId, step.planRevision, step.step,
    step.stepRevision, step.cardId, step.cardRevision, step.role, step.instruction, Boolean(step.reopen)])).digest('hex');
}
