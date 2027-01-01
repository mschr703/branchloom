import type { Card, ProjectQueue, Workflow } from './types';

/** The routes the queue is working on, in the order in which it took their cards. */
export function queueWorkflowIds(queue: Pick<ProjectQueue, 'activeWorkflowId' | 'activeWorkflowIds'>): string[] {
  return queue.activeWorkflowIds ?? (queue.activeWorkflowId ? [queue.activeWorkflowId] : []);
}

/** The agents did their part. The route only waits until a person has looked at its card in the last column. */
export const waitsForALook = (workflow: Workflow): boolean => workflow.state === 'paused' && workflow.pauseReason === 'manual' && !workflow.startError
  && workflow.cardIds.length === 1 && workflow.currentStep === workflow.steps.length - 1 && !workflow.steps[workflow.currentStep]!.agentId;

/** An agent has worked on the card and moving it on ends the route. `src/main/global-inbox.ts` asks the same in SQL. */
export const finishedCard = (workflow: Workflow): boolean => waitsForALook(workflow) && !workflow.plan && workflow.currentStep > 0;

/** The agent failed, was stopped or never began, so a person may start its step again. A card at its usage limit goes on by itself. */
export const triesAgain = (workflow: Workflow): boolean => !workflow.queueSkip && !workflow.limitWait && !workflow.queueReturned
  && (workflow.state === 'draft' ? Boolean(workflow.queueHold)
    : workflow.state === 'paused' && (workflow.pauseReason === 'review' || workflow.pauseReason === 'user' && Boolean(workflow.startError ?? workflow.queueHold)));

/** `expected` is what the person saw. A second click then finds that something has changed. `correct` only comes from a person, see `setWorkflowState`. */
export interface QueueRetry { projectId: string; workflowId: string; correct?: true; expected: Pick<Workflow, 'state' | 'currentStep' | 'pauseReason' | 'updatedAt'> }

export const queueRetry = ({ id, projectId, state, currentStep, pauseReason, updatedAt }: Workflow): QueueRetry =>
  ({ projectId, workflowId: id, expected: { state, currentStep, pauseReason, updatedAt } });

/** How many cards the queue keeps running at once. */
export interface QueueWidth {
  cards: number;
  /** The number set for the project. */
  set: number;
  /** Why only one card is possible. 'no-git': there is nothing an own folder could start from. 'integrates': every finished card changes the project for the next one. */
  reason: 'no-git' | 'integrates' | null;
}

/**
 * `open`: the other card is not finished. `release`: a person finished it and has not let this card go yet.
 * The others say why this card would not find its code: `result`: it is not part of the project yet. `project`: it lies in the project folder
 * without a commit. `material`: something is missing that its agent has to wait for. `behind`: the folder of this card is older. `unknown`: Git cannot tell.
 */
export interface QueueCardWait { title: string; state: 'open' | 'release' | 'result' | 'project' | 'behind' | 'unknown' | 'material' }

/** The first cards in To Do that wait for others. */
export interface QueueWaiting {
  cards: Array<Pick<Card, 'id' | 'title'> & { waitsFor: QueueCardWait[] }>;
  more: boolean;
}

export interface QueueOutlook {
  width: QueueWidth;
  /** Folders of their own and an independent review need a first commit. */
  commit: boolean;
  /** All runs of this computer together. Null: no limit. */
  deviceLimit: number | null;
  /** The next cards in their order. */
  next: Array<Pick<Card, 'id' | 'title'>>;
  waiting: QueueWaiting;
  /** Cards in To Do that the queue never takes: they have a workflow of their own or were skipped for good. */
  leftOut: number;
  /** Cards in To Do that were split. Their parts are built, the card itself would be the same work once more. */
  divided: Array<Pick<Card, 'id' | 'title'>>;
}

/** A card the queue had taken before it was paused. `setAside`: a new start leaves it to the person, because its run would be repeated. */
export interface BegunQueueCard { id: string; title: string; setAside: boolean }

/** What a running queue waits for. The texts are stored, views translate them. */
export const WAITING_FOR_CARDS = 'Die übrigen Karten warten auf andere Karten.';
export const WAITING_FOR_APPROVAL = 'Die begonnenen Karten warten auf deine Freigabe.';
export const WAITING_FOR_LIMIT = 'Der Anbieter hat sein Nutzungslimit erreicht. Neue Karten mit ihm starten erst danach.';
export const WAITING_FOR_GIT = 'Git antwortet gerade nicht. Neue Karten starten von selbst, sobald es wieder antwortet.';
export const PROJECT_FOLDER_BUSY = 'Im Projektordner arbeitet eine Karte. Daneben startet keine weitere.';
export const PROJECT_FOLDER_NEXT = 'Die nächste Karte arbeitet im Projektordner. Sie startet, sobald keine andere mehr läuft.';
