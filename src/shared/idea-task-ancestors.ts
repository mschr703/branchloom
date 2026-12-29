import { taskLayers, taskTitleKey, type TaskIdentity, type TaskNode, type TaskPlan } from './idea-task-plan';

/** Local to the ideas draft. The (transferId, key) pair identifies the earlier task,
 * never its label. An unresolved requirement stays visible without a cardId. */
export type TaskAncestor = {
  child: string; key: string; title: string; transferId: string; cardId?: string;
  currentTitle?: string; revision?: number;
};

export function deferSection(plan: TaskPlan, taken: readonly TaskNode[], identity?: TaskIdentity,
  previous: readonly TaskAncestor[] = []): { plan: TaskPlan; ancestors: TaskAncestor[] } {
  const prior = new Set(taken.map(item => item.key));
  const selected = taskLayers(plan.tasks).flat().filter(item => !item.later);
  const pairs = identity?.applied ?? [];
  // Reservations can overlap an older selection, but they prove no card identity.
  const exact = identity?.bound && identity.transferId && pairs.length === selected.length &&
    new Set(pairs.map(item => item.cardId.toLowerCase())).size === pairs.length &&
    new Set(plan.tasks.map(item => taskTitleKey(item.title))).size === plan.tasks.length &&
    selected.every((item, index) => prior.has(item.key) && item.key === pairs[index]?.key);
  const earlier = new Map(plan.tasks.filter(item => prior.has(item.key)).map(item => [item.key, item.title]));
  const ancestors = previous.filter(item => !earlier.has(item.child));
  const tasks = plan.tasks.filter(item => !earlier.has(item.key)).map(task => {
    const after = task.after.filter(key => {
      const title = earlier.get(key);
      if (title === undefined) return true;
      const proof: Pick<TaskAncestor, 'key' | 'cardId' | 'currentTitle' | 'revision'> | undefined =
        exact ? pairs.find(item => item.key === key) : undefined;
      ancestors.push({ child: task.key, key, title, transferId: identity?.transferId ?? '',
        ...(proof && { cardId: proof.cardId, currentTitle: proof.currentTitle, revision: proof.revision }) });
      return false;
    });
    return { ...task, after, later: true };
  });
  return { plan: { ...plan, tasks }, ancestors };
}
