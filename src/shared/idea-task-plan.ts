import type { CardPriority } from './types';
import type { PlanningRole } from './project-planning';
import { STARTER_TITLE, type StarterScope } from './starter-pack';
import { CARD_PRIORITIES } from './card-metadata';

export const TASK_IDEA_LIMIT = 80;
/** A single editable response, independent of fixed starter templates. Longer projects continue in saved stages. */
export const TASK_BATCH_LIMIT = 64;
export const TASK_SOURCE_LIMIT = 32_000;
export const TASK_MESSAGE_LIMIT = 2_000;
export const TASK_RESULT_LIMIT = 600;
export const TASK_TEST_LIMIT = 400;
/** Stands in a draft where the answer looked like a password or a private path. */
export const LEFT_OUT = '[…]';
export const taskRoles = ['manual', 'general', 'code', 'design', 'test', 'planning'] as const;
export type TaskNode = {
  key: string; title: string; result: string; test: string;
  priority: CardPriority; role: PlanningRole | 'manual'; after: string[]; later: boolean;
};
export const planDepths = ['quick', 'balanced', 'full'] as const;
export type PlanDepth = typeof planDepths[number];
export type TaskPlan = {
  concept: string; question: string; tasks: TaskNode[];
  stage?: string; next?: string[]; gaps?: string[]; assumptions?: string[];
};
export type TaskIdentity = {
  transferId: string; bound: boolean; reserved: string[];
  /** A local receipt for exactly the selected tasks. This does not grant access to the cards. */
  applied?: { key: string; cardId: string; currentTitle?: string; revision?: number }[];
};
export type TaskSection = { id: string; transferId: string; label: string; count: number; bound: boolean };
export type SectionContent = { text: string; depth: PlanDepth; plan: TaskPlan; ancestors?: import('./idea-task-ancestors').TaskAncestor[] };
/** The original confirmation stays in the main process. Reading never creates cards. */
export type TaskTransferRequest = StarterScope & ({ action: 'read' } | { action: 'resume' | 'acknowledge'; planId: string; deliveryId?: string }
  | { action: 'setAside'; planId: string; confirmed: true; deliveryId: string }
  | { action: 'keepCards'; planId: string; confirmed: true; deliveryId: string });
export type AsideStatus = 'stopped' | 'uncertain' | 'unsupported';
export type TaskTransfer = { appended?: true } & (
  | { state: 'aside'; planId: string; appended: true; status: AsideStatus }
  | { state: 'pending'; planId: string; titles: string[]; failure?: string; deliveryId?: string; orderPending?: true }
  | { state: 'complete'; planId: string; cardIds: string[]; deferredCount?: number; teamDraft?: import('./team-task-workflow').TeamTaskDraft });
export type TaskRequest =
  | { action: 'prepareTasks'; source: 'ideas'; ideaIds: string[]; checkPlan?: TaskPlan; checkAncestors?: SectionContent['ancestors'] }
  | { action: 'draftTasks'; source: 'ideas'; confirmed: true; requestId: string; digest: string; ideaIds: string[];
      depth?: PlanDepth; agentId: string; recipient: string; remember?: true; text: string; message: string; plan?: TaskPlan }
  | { action: 'taskSection'; source: 'ideas'; ideaIds: string[]; id: string; selection: string } & (
    { operation: 'open' } | { operation: 'remove' | 'clearOthers'; confirmed: true } |
    { operation: 'save'; confirmed: true; section: SectionContent })
  | { action: 'stopTasks'; source: 'ideas'; requestId: string };

/** A stable topological sort. Edges remain explicit even when tasks change order. */
export function taskLayers(tasks: TaskNode[]): TaskNode[][] {
  const layers: TaskNode[][] = [], visited = new Set<string>();
  if (new Set(tasks.map(task => task.key)).size !== tasks.length) throw Error('Duplicate task.');
  while (visited.size < tasks.length) {
    const next = tasks.filter(task => !visited.has(task.key) && task.after.every(key => visited.has(key)));
    if (!next.length) throw Error('Missing or circular prerequisite.');
    layers.push(next);
    for (const task of next) visited.add(task.key);
  }
  return layers;
}

/** Parking a prerequisite parks its dependants. Bringing a task back never silently selects other work. */
export function deferTasks(tasks: TaskNode[]): TaskNode[] {
  const later = new Set<string>();
  return taskLayers(tasks).flat().map(task => {
    if (!task.later && !task.after.some(key => later.has(key))) return task;
    later.add(task.key);
    return task.later ? task : { ...task, later: true };
  });
}
export function missingTasks(tasks: TaskNode[]): TaskNode[] {
  const needed = new Set(tasks.filter(task => !task.later).flatMap(task => task.after));
  return tasks.filter(task => task.later && needed.has(task.key));
}

export function taskTitleKey(title: string): string {
  return title.trim().normalize('NFKC').toLowerCase();
}

export function checkedTaskPlan(value: unknown): TaskPlan {
  const invalid = () => { throw Error('Invalid task draft.'); };
  const clean = (s: string, limit: number, optional = false) => {
    if (typeof s !== 'string' || s.length > limit || /[\x00-\x1f\x7f]/.test(s) || !optional && !s.trim()) invalid();
    return s.trim();
  };
  const { concept, question, tasks, stage, next, gaps, assumptions } = (value ?? {}) as TaskPlan;
  const list = (items: string[]) => {
    if (!Array.isArray(items) || items.length > 16) throw Error('Invalid task stage.');
    return [...new Set(items.map(item => clean(item, 240)))];
  };
  if (!Array.isArray(tasks) || tasks.length > TASK_BATCH_LIMIT || !tasks.length && !clean(question, TASK_RESULT_LIMIT, true)) invalid();
  const names = new Set<string>();
  const nodes = tasks.map(({ key, title, result, test, after, priority, role, later }) => {
    if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{1,40}$/.test(key) ||
        !taskRoles.includes(role) || !CARD_PRIORITIES.some(p => p.value === priority) ||
        !Array.isArray(after) || after.length > 8 || new Set(after).size !== after.length ||
        typeof later !== 'boolean') invalid();
    const name = taskTitleKey(clean(title, STARTER_TITLE));
    if (names.has(name)) invalid();
    names.add(name);
    return { key, title: title.trim(), result: clean(result, TASK_RESULT_LIMIT), test: clean(test, TASK_TEST_LIMIT),
      priority, role, after: [...after], later };
  });
  return { concept: clean(concept, TASK_RESULT_LIMIT, true), question: clean(question, TASK_RESULT_LIMIT, true),
    tasks: deferTasks(nodes),
    ...(stage !== undefined && { stage: clean(stage, 160, true) }),
    ...(next !== undefined && { next: list(next) }),
    ...(gaps !== undefined && { gaps: list(gaps) }),
    ...(assumptions !== undefined && { assumptions: list(assumptions) }) };
}
