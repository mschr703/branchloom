import type { BegunQueueCard, QueueCardWait, QueueOutlook, QueueWaiting } from '../shared/queue-cards';
import { queueWorkflowIds } from '../shared/queue-cards';
import type { Workflow } from '../shared/types';
import { deviceRunLimit } from './device-runs';
import { cardRunGate } from './parallel-runs';
import { unintegratedPredecessors } from './queue-git-dependencies';
import { queueWidth } from './queue-width';
import type { StudioStore } from './store';
import { limitedWorkflows } from './usage-limit-route';

const SHOWN = 5;

export const needsPerson = (workflow: Workflow) => workflow.state === 'paused' && ['approval', 'manual', 'review', 'wireframe'].includes(workflow.pauseReason ?? '');

/** Several cards share the queue. Then a card that needs a person never stops the others. */
export function queueTakesSeveral(store: StudioStore, projectId: string, width = queueWidth(store, projectId).cards): boolean {
  return width > 1 || queueWorkflowIds(store.projectQueue(projectId)).length > 1;
}

/** A card that waits for a release before its first agent keeps its place. Otherwise the queue would take card after card. */
export function keepsQueuePlace(store: StudioStore, flow: Workflow): boolean {
  return flow.state === 'paused' && (flow.pauseReason === 'approval' || flow.pauseReason === 'manual')
    && !store.db.prepare('SELECT 1 FROM workflow_progress WHERE workflow_id = ? AND session_id IS NOT NULL').get(flow.id);
}

/** Whether a new start of a queue with several cards goes on with this one instead of setting it aside. */
export function goesOnWithQueue(store: StudioStore, flow: Workflow): boolean {
  return flow.state !== 'paused' || flow.pauseReason === 'user' || keepsQueuePlace(store, flow)
    || (store.db.prepare(limitedWorkflows).pluck().all() as string[]).includes(flow.id);
}

/** The cards from before the pause and what a new start does with them. */
export function begunQueueCards(store: StudioStore, projectId: string): BegunQueueCard[] {
  const queue = store.projectQueue(projectId), several = queueTakesSeveral(store, projectId);
  return queueWorkflowIds(queue).map((id) => {
    const flow = store.workflow(id), card = store.card(flow.cardIds[0]!);
    return { id: card.id, title: card.title, setAside: several ? !goesOnWithQueue(store, flow)
      : queue.continueBlocked === true && needsPerson(flow) && !store.activeSessionForProject(projectId) };
  });
}

function waitsFor(store: StudioStore, cardId: string): QueueCardWait[] {
  const results = new Set(unintegratedPredecessors(store, cardId).map(item => item.cardId));
  return cardRunGate(store, cardId).dependencies.flatMap((item): QueueCardWait[] => {
    const state = item.status === 'blocked' ? item.hand ? 'release' : 'open' : results.has(item.prerequisiteCardId) ? 'result' : null;
    return state ? [{ title: item.prerequisiteTitle, state }] : [];
  });
}

/** The first cards that the queue leaves in To Do because they wait for others. */
export function waitingQueueCards(store: StudioStore, projectId: string): QueueWaiting {
  const cards = store.waitingQueueCandidates(projectId, SHOWN + 1);
  return { more: cards.length > SHOWN, cards: cards.slice(0, SHOWN).map(({ id, title }) => ({ id, title, waitsFor: waitsFor(store, id) })) };
}

/** Only reads. What the queue would do now, without claiming anything. */
export function queueOutlook(store: StudioStore, projectId: string): QueueOutlook {
  return { width: queueWidth(store, projectId), deviceLimit: deviceRunLimit(store.db),
    next: store.runnableQueueCandidates(projectId, SHOWN).map(({ id, title }) => ({ id, title })),
    waiting: waitingQueueCards(store, projectId) };
}
