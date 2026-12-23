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
    | { action: 'advance'; source: PlanVersion; card: CardBinding; step: number; stepRevision?: number }
    | { action: 'confirm' | 'restart'; source: PlanVersion; card: CardBinding; step: number; stepRevision: number; acceptedUnchanged?: true }
    | { action: 'remove' | 'archive'; source: PlanVersion }
  ));
export type TeamWorkflowPlanRequest = PlanScope & { operation: TeamPlanOperation };
export type PlanSummary = PlanVersion & { name: string; active: boolean; size: number };
export interface StepProgress {
  revision: number;
  state: 'waiting' | 'selected' | 'confirmed' | 'stale';
  cardRevision: number;
  columnId: string;
  needsRun: boolean;
  unchanged?: true;
}
export type PlanPosition = { cardId: string; step: number; progress?: StepProgress };
/** `descriptionsWithheld`: this member may not read card descriptions here, so the texts of the tasks are left out. */
export type PlanDetail = PlanSummary & { plan: WorkflowPlan; cards: PlanPosition[]; descriptionsWithheld?: true };
export interface TeamPlanLibrary {
  supportsConfirmedSteps?: true;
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
  if (action === 'advance' || action === 'confirm' || action === 'restart') {
    if (raw.acceptedUnchanged !== undefined && (action !== 'confirm' || raw.acceptedUnchanged !== true)) return invalidPlan();
    if (!revision(raw.step) || raw.step > 30 || (action === 'advance' ? raw.step === 30 : !raw.step)) return invalidPlan();
    const card = binding(raw.card);
    // Older clients may select the first step. They cannot confirm or skip one.
    if (action === 'advance' && raw.step === 0 && raw.stepRevision === undefined)
      return { action, mutationId, confirmed, source, card, step: raw.step };
    if (!revision(raw.stepRevision)) return invalidPlan();
    return { action, mutationId, confirmed, source, card, step: raw.step, stepRevision: raw.stepRevision,
      ...(raw.acceptedUnchanged === true && { acceptedUnchanged: true as const }) };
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
  const { workspaceId, projectId, memberId, entries: items, selected: detail, receipt: proof, supportsConfirmedSteps } = record(value);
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
    if (!info || info.revision !== version(detail).revision || info.name !== plan.name || info.size !== plan.tasks.length ||
      !Array.isArray(positions) || positions.length !== (info.active ? info.size : 0)) return invalidPlan();
    const cards = Array.from(positions, (value, index) => {
      const { cardId, step, progress: rawProgress } = record(value);
      if (!uuid(cardId) || !revision(step) || step > plan.tasks[index]!.steps.length) return invalidPlan();
      if (rawProgress === undefined) return { cardId, step };
      const { revision: epoch, state, cardRevision, columnId, needsRun, unchanged } = record(rawProgress);
      if (unchanged !== undefined && (unchanged !== true || needsRun || state !== 'selected'
        || plan.tasks[index]!.steps[step - 1]?.role !== 'coding')) return invalidPlan();
      if (!revision(epoch) || !revision(cardRevision) || !uuid(columnId) || typeof needsRun !== 'boolean'
        || (state !== 'waiting' && state !== 'selected' && state !== 'confirmed' && state !== 'stale')
        || ((state === 'waiting') !== (step === 0)) || (needsRun && state !== 'selected')
        || (step && state !== 'stale' && columnId !== plan.tasks[index]!.steps[step - 1]?.columnId)) return invalidPlan();
      const progress: StepProgress = { revision: epoch, state, cardRevision, columnId, needsRun,
        ...(unchanged === true && { unchanged: true as const }) };
      return { cardId, step, progress };
    });
    if (new Set(cards.map(card => card.cardId)).size !== cards.length) return invalidPlan();
    selected = { ...info, plan, cards,
      ...(record(detail).descriptionsWithheld === true && { descriptionsWithheld: true as const }) };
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
      ((op.action === 'advance' || op.action === 'confirm' || op.action === 'restart') &&
        (selected?.id !== op.source.id || selected.revision !== op.source.revision + 1 ||
          !selected.cards.some(item => item.cardId === op.card.cardId &&
            item.step === (op.action === 'advance' ? op.step + 1 : op.action === 'restart' ? 0 : op.step) &&
            item.progress?.state === (op.action === 'advance' ? 'selected' : op.action === 'restart' ? 'waiting' : 'confirmed') &&
            (item.progress.cardRevision === op.card.revision ||
              (op.action === 'advance' && item.progress.cardRevision === op.card.revision + 1)) &&
            item.progress.revision > (op.stepRevision ?? -1)))) ||
      ((op.action === 'remove' || op.action === 'archive') && entries.some(item => item.id === op.source.id)))) return invalidPlan();
    receipt = { mutationId, repeated };
  }
  return { workspaceId, projectId, memberId, entries, selected, receipt,
    ...(supportsConfirmedSteps === true ? { supportsConfirmedSteps: true } : {}) };
}
