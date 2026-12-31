import type { LanguagePreference } from './language';
import { boardLabels } from './board-language';
import { reviewRefusalText } from './components/review-refusal-language';
import { usageLimitCopy } from './components/usage-limit-language';
import { triesAgain } from '../shared/queue-cards';
import type { Workflow } from '../shared/types';
import type { WorkflowRunEvidence, WorkflowProgressState } from '../shared/workflow-evidence';

/** 'limit': the step waits for the usage limit. The tile itself says when it goes on. */
export type BoardStepState = WorkflowProgressState | 'not-recorded' | 'limit';

export interface BoardWorkflowSignal {
  workflowId: string;
  workflowName: string;
  states: BoardStepState[];
  /** The agent failed or was stopped. There is no result to review. */
  failed: boolean;
  /** The independent review did not release this card. */
  refused?: true;
  summary: string;
}

/** Show only persisted progress rows for a card; never derive completion from the route index. */
export function cardWorkflowSignal(cardId: string, workflows: Workflow[], evidence: Record<string, WorkflowRunEvidence>, language: LanguagePreference = 'de', cardTitle = ''): BoardWorkflowSignal | null {
  const workflow = workflows
    .filter((item) => (item.state === 'running' || item.state === 'paused') && !item.queueReturned && item.cardIds.includes(cardId)
      && evidence[item.id] && !evidence[item.id]!.moreAvailable && evidence[item.id]!.rows.some((row) => row.cardId === cardId))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))[0];
  if (!workflow || !workflow.steps.length) return null;
  const recorded = evidence[workflow.id]!;
  const rows = recorded.rows.filter((item) => item.cardId === cardId);
  const states = workflow.steps.map((_, index): BoardStepState => {
    const state = rows.find((row) => row.stepIndex === index)?.state ?? 'not-recorded';
    return workflow.limitWait && index === workflow.currentStep && state === 'needs_review' ? 'limit' : state;
  });
  const complete = states.filter((state) => state === 'complete').length;
  const t = boardLabels(language), failed = triesAgain(workflow), refused = workflow.refused?.cards.some(card => card.cardId === cardId);
  const stateText: Record<BoardStepState, string> = {
    'not-recorded': t('unrecorded'), pending: t('pending'), running: t('workflowRunning'),
    complete: t('workflowDone'), needs_review: refused ? reviewRefusalText.text(language, 'Nicht freigegeben') : t(failed ? 'notFinished' : 'reviewNeeded'), manual_wait: t('workflowWait'),
    limit: usageLimitCopy(language).reached,
  };
  const summary = t('progress', workflow.name, complete, states.length,
    states.map((state, index) => t('workflowStep', index + 1, stateText[state])).join(language === 'de' ? '; ' : ' · '));
  // The queue names each run after its card. On the card itself only the route is news.
  const workflowName = workflow.cardIds.length === 1 && cardTitle && workflow.name.endsWith(`: ${cardTitle}`) ? workflow.name.slice(0, -cardTitle.length - 2) : workflow.name;
  return { workflowId: workflow.id, workflowName, states, failed, ...(refused && { refused }), summary };
}
