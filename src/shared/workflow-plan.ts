import { AGENT_ROLES, type AgentPreset, type AgentRole, type ColumnEffort } from './types';

/** Custom one-shot launches deliver the task only through an argument containing {prompt}. */
export function workflowPlanAgentReady(agent: AgentPreset): boolean {
  return agent.enabled && (agent.kind !== 'custom' || agent.args.some(arg => arg.includes('{prompt}')));
}

/** Match a suggestion only when there is one unambiguous local choice. Shared plans keep just the role. */
export function workflowPlanAssignment(role: AgentRole | null, agents?: AgentPreset[]) {
  const matches = role && agents?.filter(item => workflowPlanAgentReady(item) && item.role === role);
  const agent = matches && matches.length === 1 ? matches[0] : undefined;
  const assigned = agents && !agent ? null : role;
  return { role: assigned, requireApproval: !!assigned, ...(agent ? { agentId: agent.id } : {}) };
}

export const WORKFLOW_GOAL_LIMIT = 6000;
export type WorkflowSuggestionScope = {
  projectId: string;
  team?: { workspaceId: string; expectedMemberId: string };
};
export type WorkflowSuggestionInput = WorkflowSuggestionScope & {
  requestId: string;
  request: string;
  /** Separate explicit consent for the workflow profile, independent of any previous chat. */
  includeTitles?: true;
  language: 'de' | 'en' | 'fr' | 'zh-CN' | 'ru';
};
export interface SuggestedRole { taskId: string; step: number; role: AgentRole }
export interface SuggestedCard { taskId: string; cardId: string; title: string }
export type WorkflowSuggestion =
  | { status: 'ready'; plan: WorkflowPlan; usage?: import('./usage').AdvisoryUsage; unassigned?: SuggestedRole[];
      board?: { matches: SuggestedCard[]; partial: boolean; count: number } }
  | { status: 'profile' | 'invalid' | 'changed' | 'failed' | 'cancelled' };

export interface WorkflowPlan {
  name: string;
  tasks: WorkflowPlanTask[];
}

export interface WorkflowPlanTask {
  id: string;
  title: string;
  description: string;
  /** All named tasks must finish their entire route. Empty means independent. */
  after: string[];
  steps: WorkflowPlanStep[];
}

export interface WorkflowPlanStep {
  columnId: string;
  role: AgentRole | null;
  /** Local plans bind an actual preset. A shared role alone never grants local execution. */
  agentId?: string | null;
  /** A portable template must be deliberately assigned a local profile or changed to manual. */
  unassigned?: true;
  useWorktree?: boolean;
  requireApproval: boolean;
  instruction: string;
}

export const PLAN_LIMITS = { name: 90, title: 100, description: 6000, instruction: 2000, tasks: 30, steps: 30, after: 8 } as const;

export interface SavedWorkflowPlan extends WorkflowPlan {
  id: string;
  projectId: string;
  revision: number;
  profileReviewRequired?: true;
  /** Suggestions for the review screen only. Applying always needs fresh, explicit bindings. */
  importedCards?: Array<{ taskId: string; cardId: string }>;
}

/** Rebinding is local to this exact step. A digest compares settings and grants no right to start. */
export type WorkflowProfileRequest = { projectId: string; workflowId: string; stepIndex: number; updatedAt: string } & (
  | { action: 'preview' }
  | { action: 'confirm'; digest: string; confirmed: true }
);

export interface WorkflowProfileReview {
  digest: string;
  name: string;
  kind: AgentPreset['kind'];
  role: AgentRole | null;
  model: string | null;
  effort: ColumnEffort | null;
  /** `commands`: Claude Code may also run commands in this project. */
  access: import('./project-agent-rights').CodexWorkflowAccessMode | 'commands' | null;
  browserOrigin: string | null;
  editMetadata: boolean;
  argumentCount: number;
}

export interface WorkflowPlanRef {
  projectId: string;
  id: string;
  revision: number;
}

export interface SaveWorkflowPlan {
  projectId: string;
  previous: { id: string; revision: number } | null;
  plan: WorkflowPlan;
}

export interface WorkflowManualIssue {
  workflowId: string;
  runId: string;
  cardId: string;
  stamp: string;
  revision: number;
  criteria: string[];
}

export interface WorkflowManualConfirmation extends WorkflowManualIssue {
  projectId: string;
  confirmed: true;
}

export interface ApplyWorkflowPlan extends WorkflowPlanRef {
  /** Only explicitly reviewed existing direct prerequisites can be used by a route. */
  reuseLinks?: import('./parallel-runs').WorkflowEdge[];
  confirmReuse?: true;
  requestId: string;
  /** One explicit choice for each task. Existing cards keep their content and column. */
  bindings: Array<{ taskId: string; card: { id: string; updatedAt: string } | null }>;
}

export interface WorkflowPlanMember {
  runId: string;
  name: string;
  task: string;
  /** IDs of the applied workflows, independent of later template revisions. */
  after: string[];
  instructions: string[];
}

/** Longest-path levels, stable in author order within each level. */
export function workflowPlanLevels(tasks: WorkflowPlanTask[]): WorkflowPlanTask[][] {
  const remaining = new Set(tasks.map(task => task.id));
  if (remaining.size !== tasks.length || tasks.some(task => task.after.some(id => !remaining.has(id)))) {
    throw new Error('Invalid workflow task reference.');
  }
  const levels: WorkflowPlanTask[][] = [];
  while (remaining.size) {
    const next = tasks.filter(task => remaining.has(task.id) && task.after.every(id => !remaining.has(id)));
    if (!next.length) throw new Error('Workflow dependencies contain a cycle.');
    levels.push(next);
    for (const task of next) remaining.delete(task.id);
  }
  return levels;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Invalid workflow data.');
  return value as Record<string, unknown>;
}

function identifier(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_:.-]{1,160}$/.test(value)) throw new Error('Invalid workflow identifier.');
  return value;
}

function text(value: unknown, limit: number, multiline = false): string {
  if (typeof value !== 'string' || value.length > limit || value.includes('\0')
    || (!multiline && (!value.trim() || /[\r\n]/.test(value)))) throw new Error('Invalid workflow text.');
  return value.trim();
}

function list(value: unknown, limit: number, min = 1): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > limit) throw new Error('Invalid workflow list length.');
  return Array.from(value);
}

/** Build a clean copy. Local and team storage must additionally resolve columns and permissions. */
export function validateWorkflowPlan(raw: unknown, options?: { allowUnassigned: true }): WorkflowPlan {
  const plan = record(raw);
  const name = text(plan.name, PLAN_LIMITS.name);
  const tasks = list(plan.tasks, PLAN_LIMITS.tasks).map((value): WorkflowPlanTask => {
    const task = record(value);
    const after = list(task.after, PLAN_LIMITS.after, 0).map(identifier);
    if (new Set(after).size !== after.length) throw new Error('Duplicate workflow dependency.');
    const steps = list(task.steps, PLAN_LIMITS.steps).map((item): WorkflowPlanStep => {
      const step = record(item);
      if ((step.role !== null && !AGENT_ROLES.includes(step.role as AgentRole))
        || (step.unassigned !== undefined && (!options?.allowUnassigned || step.unassigned !== true || step.agentId != null))
        || typeof step.requireApproval !== 'boolean'
        || (step.useWorktree !== undefined && typeof step.useWorktree !== 'boolean')
        || (step.useWorktree && !step.agentId)) throw new Error('Invalid workflow step.');
      return {
        columnId: identifier(step.columnId), role: step.role as AgentRole | null,
        ...(step.agentId == null ? {} : { agentId: identifier(step.agentId) }),
        ...(step.unassigned === true ? { unassigned: true } : {}),
        ...(step.useWorktree === true ? { useWorktree: true } : {}),
        requireApproval: step.requireApproval, instruction: text(step.instruction, PLAN_LIMITS.instruction, true),
      };
    });
    return { id: identifier(task.id), title: text(task.title, PLAN_LIMITS.title),
      description: text(task.description, PLAN_LIMITS.description, true), steps, after };
  });
  workflowPlanLevels(tasks);
  return { name, tasks };
}
