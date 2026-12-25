import { execFileSync } from 'node:child_process';
import { stepUsesOwnFolder } from '../shared/card-workspace';
import type { QueueWidth } from '../shared/queue-cards';
import { isQueueRoute } from '../shared/queue-route';
import type { Workflow, WorkflowStep } from '../shared/types';
import { cardWorkspace } from './card-workspace';
import { projectRunCapacity } from './parallel-runs';
import type { StudioStore } from './store';

/** An own folder starts from a commit, so a project without one keeps its single folder. */
export function hasCommit(path: string): boolean {
  try {
    execFileSync('git', ['rev-parse', '--quiet', '--verify', 'HEAD^{commit}'], { cwd: path, windowsHide: true, timeout: 10_000, stdio: 'ignore' });
    return true;
  } catch { return false; }
}

/** The number of the project also counts for its queue. Above one, every card works in its own folder. */
export function queueWidth(store: StudioStore, projectId: string): QueueWidth {
  const set = projectRunCapacity(store, projectId);
  if (set === 1) return { cards: 1, set, reason: null };
  if (store.projectQueue(projectId).autoIntegrateUnreviewed) return { cards: 1, set, reason: 'integrates' };
  return hasCommit(store.project(projectId).path) ? { cards: set, set, reason: null } : { cards: 1, set, reason: 'no-git' };
}

/** The queue works with one card at a time and has one, so nothing else may start in this project. */
export const queueKeepsAlone = (store: StudioStore, projectId: string): boolean => store.projectQueue(projectId).state === 'running'
  && Boolean(store.activeSessionForProject(projectId)) && queueWidth(store, projectId).cards === 1;

/** The person chose the project folder for this card. The queue does not decide otherwise. */
export function wantsProjectFolder(store: StudioStore, cardId: string, steps: readonly WorkflowStep[]): boolean {
  return cardWorkspace(store.db, cardId)?.folder === 'project' && steps.some(step => step.agentId && !step.useWorktree);
}

/** With the plain switch the next card starts before a person has looked at the last one, so even one card at a time gets its own folder. */
export function queueGivesOwnFolder(store: StudioStore, projectId: string, routeId: string | null, width = queueWidth(store, projectId).cards): boolean {
  return width > 1 || routeId !== null && isQueueRoute(store.workflow(routeId)) && hasCommit(store.project(projectId).path);
}

/** Whether the first agent the queue starts for this card gets a folder of its own. Without a route yet, only the choice for the card counts. */
export function queueUsesOwnFolder(store: StudioStore, cardId: string, routeId: string | null): boolean {
  const first = routeId ? store.workflow(routeId).steps.find(step => step.agentId) : undefined;
  const folder = cardWorkspace(store.db, cardId)?.folder;
  return first?.useWorktree === true || folder === 'own' || folder !== 'project' && queueGivesOwnFolder(store, store.card(cardId).projectId, routeId);
}

/** Such a card shares its files with everything else in the project folder, so nothing may run beside it. */
export function usesProjectFolder(store: StudioStore, workflow: Workflow): boolean {
  return workflow.steps.some(step => step.agentId
    && !stepUsesOwnFolder(step, workflow.plan, cardWorkspace(store.db, workflow.cardIds[0]!)?.folder));
}
