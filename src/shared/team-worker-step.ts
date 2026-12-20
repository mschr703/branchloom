import { validManagerId as uuid } from './team-manager-check-validation';
import type { PlanDetail } from './team-workflow-plan';
import { AGENT_ROLES, type AgentRole } from './types';
import { PLAN_LIMITS } from './workflow-plan';

export const STEP_CHANGED = 'Team workflow step changed. Review the current step before starting.';
export interface StepRef { planId: string; planRevision: number; step: number; stepRevision: number; reopen?: true }
export interface WorkerStep extends StepRef {
  cardId: string; cardRevision: number; role: AgentRole | null; instruction: string;
}

function changed(): never { throw Error(STEP_CHANGED); }
function positive(n: unknown): n is number { return Number.isSafeInteger(n) && Number(n) > 0; }

export function checkedStepRef(value: unknown): StepRef {
  const ref = value as StepRef;
  if (!ref || !uuid(ref.planId) || !positive(ref.planRevision) || !positive(ref.step)
    || ref.step > PLAN_LIMITS.steps || !positive(ref.stepRevision) || (ref.reopen !== undefined && ref.reopen !== true)) return changed();
  return { planId: ref.planId, planRevision: ref.planRevision, step: ref.step, stepRevision: ref.stepRevision, ...(ref.reopen && { reopen: true }) };
}

export function checkedWorkerStep(value: unknown, cardId: string, revision: number): WorkerStep {
  const ref = checkedStepRef(value);
  const step = value as WorkerStep;
  if (!uuid(cardId) || step.cardId !== cardId || !Number.isSafeInteger(revision) || revision < 0
    || step.cardRevision !== revision || (step.role !== null && !AGENT_ROLES.includes(step.role))
    || typeof step.instruction !== 'string' || step.instruction.length > PLAN_LIMITS.instruction
    || step.instruction.includes('\0')) return changed();
  return { ...ref, cardId, cardRevision: revision, role: step.role, instruction: step.instruction };
}

/** A plan may assign a role, never a private profile or more device privileges. */
export function workerStepForCard(detail: PlanDetail | null, ref: StepRef, cardId: string, revision: number): WorkerStep {
  if (!detail?.active || detail.id !== ref.planId || detail.revision !== ref.planRevision) return changed();
  const index = detail.cards.findIndex(item => item.cardId === cardId);
  const position = detail.cards[index], progress = position?.progress;
  const step = detail.plan.tasks[index]?.steps[ref.step - 1];
  if (!step || !position || position.step !== ref.step || progress?.state !== (ref.reopen ? 'confirmed' : 'selected')
    || progress.columnId !== step.columnId || progress.revision !== ref.stepRevision || progress.cardRevision !== revision) return changed();
  return checkedWorkerStep({ ...ref, cardId, cardRevision: revision, role: step.role, instruction: step.instruction }, cardId, revision);
}
