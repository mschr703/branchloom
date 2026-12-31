import { triesAgain } from '../shared/queue-cards';
import type { Session, Workflow } from '../shared/types';
import { queueCardsText } from './components/queue-cards-language';
import { workflowPauseDescription } from './components/workflow-pause';
import type { LanguagePreference } from './language';
import { shownFailure } from './phrase-book';

/** Why the queue did not finish this card, in plain words. The stored reason is written for the page of the workflow. */
export function queueReason(workflow: Workflow, runs: Pick<Session, 'cardId' | 'state' | 'exitCode' | 'startedAt'>[], language: LanguagePreference): string {
  if (workflow.question) return queueCardsText.text(language, 'Der Agent fragt: {0}', workflow.question.text);
  if (workflow.startError) return shownFailure(language, workflow.startError.message);
  if (triesAgain(workflow) && workflow.pauseReason === 'review') {
    const last = runs.filter(run => workflow.cardIds.includes(run.cardId)).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
    if (last?.state === 'stopped') return queueCardsText.text(language, 'Der Lauf wurde unterbrochen.');
    if (last?.state === 'failed' || last?.exitCode) return queueCardsText.text(language, 'Der Lauf des Agenten ist fehlgeschlagen.');
  }
  return workflow.queueHold ? shownFailure(language, workflow.queueHold.reason) : workflowPauseDescription(workflow, language);
}
