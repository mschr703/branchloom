import { execFileSync } from 'node:child_process';
import { stepUsesOwnFolder } from '../shared/card-workspace';
import type { QueueWidth } from '../shared/queue-cards';
import type { Workflow, WorkflowStep } from '../shared/types';
import { cardWorkspace } from './card-workspace';
import { projectRunCapacity } from './parallel-runs';
import type { StudioStore } from './store';

/** An own folder starts from a commit, so a project without one keeps its single folder. */
function hasCommit(path: string): boolean {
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

/** The person chose the project folder for this card. The queue does not decide otherwise. */
export function wantsProjectFolder(store: StudioStore, cardId: string, steps: readonly WorkflowStep[]): boolean {
  return cardWorkspace(store.db, cardId)?.folder === 'project' && steps.some(step => step.agentId && !step.useWorktree);
}

/** Whether the first agent the queue starts for this card gets a folder of its own. Without a route yet, only the choice for the card counts. */
export function queueUsesOwnFolder(store: StudioStore, cardId: string, routeId: string | null): boolean {
  const first = routeId ? store.workflow(routeId).steps.find(step => step.agentId) : undefined;
  const folder = cardWorkspace(store.db, cardId)?.folder;
  return first?.useWorktree === true || folder === 'own' || folder !== 'project' && queueWidth(store, store.card(cardId).projectId).cards > 1;
}

/** Such a card shares its files with everything else in the project folder, so nothing may run beside it. */
export function usesProjectFolder(store: StudioStore, workflow: Workflow): boolean {
  return workflow.steps.some(step => step.agentId
    && !stepUsesOwnFolder(step, workflow.plan, cardWorkspace(store.db, workflow.cardIds[0]!)?.folder));
}
