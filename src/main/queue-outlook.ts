import type { BegunQueueCard, QueueCardWait, QueueOutlook, QueueWaiting } from '../shared/queue-cards';
import { answersWait } from './agent-questions';
import { queueWorkflowIds, WAITING_FOR_GIT } from '../shared/queue-cards';
import type { Card, Workflow } from '../shared/types';
import { waitedNeeds } from './card-needs';
import { deviceRunLimit } from './device-runs';
import { SlowGit, withBranchLook } from './git-defaults';
import { cardRunGate } from './parallel-runs';
import { queueMissingCode, type QueueMissingCode } from './queue-git-dependencies';
import { hasCommit, queueWidth } from './queue-width';
import type { StudioStore } from './store';
import { limitedWorkflows } from './usage-limit-route';

const SHOWN = 5;

export const needsPerson = (workflow: Workflow) => workflow.state === 'paused' && ['approval', 'manual', 'review', 'wireframe'].includes(workflow.pauseReason ?? '');

/** Several cards share the queue. Then a card that needs a person never stops the others. */
export function queueTakesSeveral(store: StudioStore, projectId: string, width?: number): boolean {
  const taken = queueWorkflowIds(store.projectQueue(projectId));
  if (taken.length > 1) return true;
  try { return (width ?? queueWidth(store, projectId).cards) > 1; }
  catch (error) {
    if (!(error instanceof SlowGit)) throw error;
    // Stopping a card cannot wait for Git. A folder of its own started from a commit, so the project has one.
    return taken.some(id => store.workflow(id).steps.some(step => step.useWorktree));
  }
}

/** A card that waits for a release before its first agent keeps its place. Otherwise the queue would take card after card. */
export function keepsQueuePlace(store: StudioStore, flow: Workflow): boolean {
  return flow.state === 'paused' && (flow.pauseReason === 'approval' || flow.pauseReason === 'manual')
    && !store.db.prepare('SELECT 1 FROM workflow_progress WHERE workflow_id = ? AND session_id IS NOT NULL').get(flow.id);
}

/** Whether a new start of a queue with several cards goes on with this one instead of setting it aside. */
export function goesOnWithQueue(store: StudioStore, flow: Workflow): boolean {
  return flow.state !== 'paused' || flow.pauseReason === 'user' || keepsQueuePlace(store, flow) || !flow.startError && answersWait(store.db, flow.id)
    || (store.db.prepare(limitedWorkflows).pluck().all() as string[]).includes(flow.id);
}

/** The cards from before the pause and what a new start does with them. */
export function begunQueueCards(store: StudioStore, projectId: string): BegunQueueCard[] {
  const queue = store.projectQueue(projectId), several = queueTakesSeveral(store, projectId);
  // A paused queue keeps the place of a card that finished meanwhile. Without a test of its own nothing is left to do for it.
  return queueWorkflowIds(queue).map(id => store.workflow(id)).filter(flow => !flow.queueReturned && (flow.state !== 'done' || queue.autoTest)).map((flow) => {
    const card = store.card(flow.cardIds[0]!);
    return { id: card.id, title: card.title, setAside: several ? !goesOnWithQueue(store, flow)
      : queue.continueBlocked === true && needsPerson(flow) && !store.activeSessionForProject(projectId) };
  });
}

function waitsFor(store: StudioStore, cardId: string, code: QueueMissingCode[]): QueueCardWait[] {
  const missing = new Map<string, QueueCardWait['state']>(code.map(({ cardId: id, reason }) => [id, reason === 'apart' || reason === 'uncommitted' || reason === 'held' ? 'result' : reason]));
  const needed = (waitedNeeds(store.db, [cardId]).get(cardId) ?? []).map((title): QueueCardWait => ({ title, state: 'material' }));
  return [...needed, ...cardRunGate(store, cardId).dependencies.flatMap((item): QueueCardWait[] => {
    const state = item.status === 'blocked' ? item.hand ? 'release' : 'open' : missing.get(item.prerequisiteCardId);
    return state ? [{ title: item.prerequisiteTitle, state }] : [];
  })];
}

/** The first free cards, and the first ones that the queue leaves in To Do because they wait for others. */
export const queueOrder = (...input: Parameters<typeof readOrder>): ReturnType<typeof readOrder> => withBranchLook(() => readOrder(...input));
function readOrder(store: StudioStore, projectId: string, limit: number, routeId = store.projectQueue(projectId).templateWorkflowId): { next: Card[]; waiting: QueueWaiting } {
  const next: Card[] = [], waiting: QueueWaiting = { cards: [], more: false };
  for (const { card, waits, missing } of store.queueLine(projectId, routeId)) {
    if (!waits) { if (next.length < limit) next.push(card); }
    else if (waiting.cards.length === SHOWN) waiting.more = true;
    else waiting.cards.push({ id: card.id, title: card.title, waitsFor: waitsFor(store, card.id, missing ?? queueMissingCode(store, card.id, routeId)) });
    if (next.length === limit && waiting.more) break;
  }
  return { next, waiting };
}

/** Nobody is asked to set Git up only because it is slow right now. */
function begun(path: string): boolean {
  try { return hasCommit(path); } catch (error) { if (error instanceof SlowGit) return true; throw error; }
}

/** Only reads. What the queue would do now, without claiming anything. */
export function queueOutlook(store: StudioStore, projectId: string): QueueOutlook {
  // The queue asks beside the app whether Git answers again. Until then the app would only wait once more.
  if (store.projectQueue(projectId).pauseReason === WAITING_FOR_GIT) throw new SlowGit();
  const { next, waiting } = queueOrder(store, projectId, SHOWN), width = queueWidth(store, projectId);
  return { width, commit: width.cards > 1 || width.reason !== 'no-git' && begun(store.project(projectId).path), deviceLimit: deviceRunLimit(store.db), next: next.map(({ id, title }) => ({ id, title })), waiting,
    leftOut: store.queueLeavesOut(projectId), divided: store.queueDividedCards(projectId).map(({ id, title }) => ({ id, title })) };
}
