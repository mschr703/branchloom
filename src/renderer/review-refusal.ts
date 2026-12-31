import { queueWorkflowIds, triesAgain } from '../shared/queue-cards';
import type { ReviewRefusal } from '../shared/review-refusal';
import type { Column, ProjectSnapshot, Workflow } from '../shared/types';
import { designReviewText } from './components/design-review-language';
import { reviewRefusalText } from './components/review-refusal-language';
import type { LanguagePreference } from './language';

export interface RefusalWay { label: string; correct?: true }
export interface OpenRefusal { cards: ReviewRefusal[]; /** Null when this agent is gone. */ reviewerId: string | null; note: string; /** The better one comes first. */ ways: RefusalWay[] }

/** A review that did not release its cards, and how it can go on from there. */
export function openRefusal(workflow: Workflow, columns: readonly Column[], language: LanguagePreference): OpenRefusal | undefined {
  const { refused, state, limitWait, waitingForExit, queueSkip, queueReturned } = workflow;
  if (!refused || state !== 'paused' || limitWait || waitingForExit || queueSkip || queueReturned) return undefined;
  const again = { label: designReviewText.text(language, 'Erneut prüfen') };
  const shared = { cards: refused.cards, reviewerId: workflow.steps[workflow.currentStep]?.agentId ?? null };
  if (refused.step === null)
    return { ...shared, note: reviewRefusalText.text(language, 'Vor der Prüfung darf hier kein Agent Dateien ändern. Bessere selbst nach und lass dann erneut prüfen.'), ways: [again] };
  const correct = { label: designReviewText.text(language, 'Nachbessern lassen'), correct: true as const };
  if (refused.cards.some(card => card.later))
    return { ...shared, note: designReviewText.text(language, 'Seit dieser Prüfung wurde an der Karte weitergearbeitet.'), ways: [again, correct] };
  const step = columns.find(column => column.id === workflow.steps[refused.step!]?.columnId)?.name ?? '…';
  return { ...shared, note: reviewRefusalText.text(language, 'Der Agent aus „{0}“ bekommt diese Punkte. Danach wird die neue Fassung geprüft.', step), ways: [correct, again] };
}

/** The queue took this card and looks after it again once it goes on. */
export const goesBackToQueue = ({ queue }: Pick<ProjectSnapshot, 'queue'>, workflow: Workflow): boolean =>
  triesAgain(workflow) && Boolean(workflow.queueHold || queueWorkflowIds(queue).includes(workflow.id));

/** The same for one card, with the workflow it belongs to. */
export function cardRefusal(snapshot: ProjectSnapshot, cardId: string, language: LanguagePreference): { workflow: Workflow; refusal: OpenRefusal } | undefined {
  const workflow = snapshot.workflows.find(flow => flow.refused?.cards.some(card => card.cardId === cardId));
  const refusal = workflow && openRefusal(workflow, snapshot.columns, language);
  return refusal && { workflow, refusal };
}
