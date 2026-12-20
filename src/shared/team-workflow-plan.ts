import { validManagerId as uuid } from './team-manager-check-validation';
import { TEAM_ORDER_INVALID } from './team-run-order';
import { validateWorkflowPlan, type WorkflowPlan } from './workflow-plan';

export type PlanScope = { workspaceId: string; projectId: string; expectedMemberId: string };
export type PlanVersion = { id: string; revision: number };
export type CardBinding = { cardId: string; revision: number };
type Mutation = { mutationId: string; confirmed: true };
export type TeamPlanOperation =
  | { action: 'read'; select: string | null }
  | (Mutation & (
    | { action: 'save'; previous: PlanVersion | null; plan: WorkflowPlan }
    | { action: 'apply'; source: PlanVersion; columnId: string; bindings: Array<CardBinding | null> }
    | { action: 'advance'; source: PlanVersion; card: CardBinding; step: number }
    | { action: 'remove' | 'archive'; source: PlanVersion }
  ));
export type TeamWorkflowPlanRequest = PlanScope & { operation: TeamPlanOperation };
export type PlanSummary = PlanVersion & { name: string; active: boolean; size: number };
export type PlanDetail = PlanSummary & { plan: WorkflowPlan; cards: Array<{ cardId: string; step: number }> };
export interface TeamPlanLibrary {
  projectId: string; workspaceId: string; memberId: string;
  entries: PlanSummary[];
  selected: PlanDetail | null;
  receipt: { mutationId: string; repeated: boolean } | null;
}

export const sharedPlanBytes = 192 * 1024;
export const libraryLimit = 100;
export const invalidPlan = (): never => { throw Error(TEAM_ORDER_INVALID); };
const revision = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return invalidPlan();
  return v as Record<string, unknown>;
};

function version(raw: unknown) {
  const { id, revision: value } = record(raw);
  if (!uuid(id) || !revision(value) || !value) return invalidPlan();
  return { id, revision: value };
}

function binding(raw: unknown) {
  const { cardId, revision: value } = record(raw);
  if (!uuid(cardId) || !revision(value)) return invalidPlan();
  return { cardId, revision: value };
}

export function checkedSharedPlan(value: unknown): WorkflowPlan {
  let plan: WorkflowPlan;
  try { plan = validateWorkflowPlan(value); } catch { return invalidPlan(); }
  for (const task of plan.tasks) {
    if (!uuid(task.id)) return invalidPlan();
    for (const step of task.steps) {
      // A template can refer to a role. Device presets and worktree access stay on that device.
      if (step.agentId || step.useWorktree || !uuid(step.columnId) || (step.role && !step.requireApproval)) return invalidPlan();
    }
  }
  if (new TextEncoder().encode(JSON.stringify(plan)).byteLength > sharedPlanBytes) return invalidPlan();
  return plan;
}

function operation(value: unknown): TeamPlanOperation {
  const raw = record(value);
  const { action, mutationId, confirmed } = raw;
  if (action === 'read') {
    if (raw.select !== null && !uuid(raw.select)) return invalidPlan();
    return { action, select: raw.select };
  }
  if (!uuid(mutationId) || confirmed !== true) return invalidPlan();
  if (action === 'save') return { action, mutationId, confirmed, plan: checkedSharedPlan(raw.plan),
    previous: raw.previous === null ? null : version(raw.previous) };
  const source = version(raw.source);
  if (action === 'archive' || action === 'remove') return { action, mutationId, confirmed, source };
  if (action === 'advance') {
    if (!revision(raw.step) || raw.step > 29) return invalidPlan();
    return { action, mutationId, confirmed, source, card: binding(raw.card), step: raw.step };
  }
  if (action !== 'apply' || !uuid(raw.columnId) || !Array.isArray(raw.bindings) ||
      !raw.bindings.length || raw.bindings.length > 30) return invalidPlan();
  const bindings = Array.from(raw.bindings, value => value === null ? null : binding(value));
  const ids = bindings.flatMap(card => card ? [card.cardId.toLowerCase()] : []);
  if (new Set(ids).size !== ids.length) return invalidPlan();
  return { action, source, mutationId, confirmed, columnId: raw.columnId, bindings };
}

export function checkedPlanRequest(value: unknown): TeamWorkflowPlanRequest {
  const { workspaceId, projectId, expectedMemberId, operation: op } = record(value);
  if (!uuid(workspaceId) || !uuid(projectId) || !uuid(expectedMemberId)) return invalidPlan();
  return { workspaceId, projectId, expectedMemberId, operation: operation(op) };
}

function summary(value: unknown): PlanSummary {
  const { name, active, size } = record(value);
  if (typeof name !== 'string' || !name.trim() || name.length > 90 || typeof active !== 'boolean'
    || !revision(size) || size < 1 || size > 30) return invalidPlan();
  return { ...version(value), name, active, size };
}

export function checkedPlanLibrary(value: unknown, request: TeamWorkflowPlanRequest): TeamPlanLibrary {
  const { workspaceId, projectId, memberId, entries: items, selected: detail, receipt: proof } = record(value);
  const op = request.operation;
  if (workspaceId !== request.workspaceId || projectId !== request.projectId || memberId !== request.expectedMemberId ||
    !Array.isArray(items) || items.length > libraryLimit) return invalidPlan();
  const entries = Array.from(items, summary);
  if (new Set(entries.map(entry => entry.id)).size !== entries.length) return invalidPlan();
  let selected: PlanDetail | null = null;
  if (detail !== null) {
    const { plan: raw, cards: positions } = record(detail);
    const plan = checkedSharedPlan(raw);
    const info = entries.find(entry => entry.id === record(detail).id);
    if (!info || info.name !== plan.name || info.size !== plan.tasks.length ||
      !Array.isArray(positions) || positions.length !== (info.active ? info.size : 0)) return invalidPlan();
    const cards = Array.from(positions, (value, index) => {
      const { cardId, step } = record(value);
      if (!uuid(cardId) || !revision(step) || step > plan.tasks[index]!.steps.length) return invalidPlan();
      return { cardId, step };
    });
    if (new Set(cards.map(card => card.cardId)).size !== cards.length) return invalidPlan();
    selected = { ...info, plan, cards };
  }
  let receipt: TeamPlanLibrary['receipt'] = null;
  if (op.action === 'read') {
    if (proof !== null || (selected?.id ?? null) !== op.select) return invalidPlan();
  } else {
    const { mutationId, repeated } = record(proof);
    if (mutationId !== op.mutationId || typeof repeated !== 'boolean') return invalidPlan();
    if (!repeated && ((op.action === 'save' && (!selected || selected.active ||
      JSON.stringify(selected.plan) !== JSON.stringify(op.plan))) ||
      (op.action === 'apply' && (!selected?.active || selected.cards.length !== op.bindings.length ||
        op.bindings.some((binding, i) => binding && binding.cardId !== selected!.cards[i]?.cardId))) ||
      (op.action === 'advance' && (selected?.id !== op.source.id ||
        !selected.cards.some(item => item.cardId === op.card.cardId && item.step === op.step + 1))) ||
      ((op.action === 'remove' || op.action === 'archive') && entries.some(item => item.id === op.source.id)))) return invalidPlan();
    receipt = { mutationId, repeated };
  }
  return { workspaceId, projectId, memberId, entries, selected, receipt };
}
