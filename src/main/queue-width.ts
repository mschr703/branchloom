import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { stepUsesOwnFolder } from '../shared/card-workspace';
import { queueWorkflowIds, type QueueWidth } from '../shared/queue-cards';
import { isQueueRoute } from '../shared/queue-route';
import type { Workflow, WorkflowStep } from '../shared/types';
import { cardWorkspace } from './card-workspace';
import { commitOf } from './git-defaults';
import { projectRunCapacity } from './parallel-runs';
import type { StudioStore } from './store';

const begun = new Map<string, string>();

/** The repository of this folder and what its HEAD names. Null when only Git can tell. */
function headMark(path: string): string | null {
  try {
    for (let folder = path, above = dirname(folder); ; folder = above, above = dirname(folder)) {
      const entry = join(folder, '.git'), found = statSync(entry, { bigint: true, throwIfNoEntry: false });
      if (found) {
        const directory = found.isDirectory() ? entry : resolve(folder, /^gitdir: (.+)$/m.exec(readFileSync(entry, 'utf8'))![1]!.trim());
        return [entry, found.ino, found.birthtimeNs, readFileSync(join(directory, 'HEAD'), 'utf8')].join('\0');
      }
      if (above === folder) return null;
    }
  } catch { return null; }
}

/**
 * An own folder starts from a commit, so a project without one keeps its single folder. A branch that has one keeps it.
 * This is asked all the time, so Git is only asked again once HEAD names something else.
 */
export function hasCommit(path: string): boolean {
  const mark = headMark(path);
  if (mark && begun.get(path) === mark) return true;
  const found = commitOf(path, 'HEAD') !== null;
  if (found && mark) begun.set(path, mark); else begun.delete(path);
  return found;
}

/** The number of the project also counts for its queue. Above one, every card works in its own folder. */
export function queueWidth(store: StudioStore, projectId: string): QueueWidth {
  const set = projectRunCapacity(store, projectId);
  if (set === 1) return { cards: 1, set, reason: null };
  if (store.projectQueue(projectId).autoIntegrateUnreviewed) return { cards: 1, set, reason: 'integrates' };
  return hasCommit(store.project(projectId).path) ? { cards: set, set, reason: null } : { cards: 1, set, reason: 'no-git' };
}

/** The queue works with one card at a time and has one, so nothing else may start in this project. */
export function queueKeepsAlone(store: StudioStore, projectId: string): boolean {
  const queue = store.projectQueue(projectId);
  return queue.state === 'running' && queueWorkflowIds(queue).length < 2 && Boolean(store.activeSessionForProject(projectId)) && queueWidth(store, projectId).cards === 1;
}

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
