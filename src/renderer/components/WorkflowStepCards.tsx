import type { WorkflowStepCard } from '../../shared/workflow-evidence';
import { changedSinceCardWait, type workflowStepProgress } from '../workflow-step-progress';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { reviewRefusalText } from './review-refusal-language';
import { workflowLabels } from './workflow-language';
import { firstCardWait } from './workflow-pause';
import './workflow-step-cards.css';

interface Props {
  progress: NonNullable<ReturnType<typeof workflowStepProgress>>;
  language: LanguagePreference;
  onOpenCard?: (id: string) => void;
  onOpenSession?: (id: string) => void;
  onOpenWorktree?: (id: string, target: 'integration') => void;
}

/** Keep the same target after the asynchronous folder check. The article
 * retains focus so pressing Enter cannot start the next step. */
export function revealWorkflowStep(article: Element) {
  const review = article.querySelector('.wf-step-review.primary-button, .wf-step-current.primary-button')?.closest('li');
  if (review) {
    review.scrollIntoView?.({ block: 'center' });
    return;
  }
  article.scrollIntoView?.({ block: 'center' });
  if (article.querySelector('.wf-step-cards')) {
    article.querySelector(':scope > .workflow-actions')?.scrollIntoView?.({ block: 'nearest' });
  }
}

export function WorkflowStepCards({ progress, language, onOpenCard, onOpenSession, onOpenWorktree }: Props) {
  const { snapshot, workflow, rows, complete, adopted, cards, next } = progress;
  const { state } = workflow;
  const t = workflowLabels(language);

  // A prerequisite can be marked done while its files are still outside
  // the project. Every direct successor needs the same review hint.
  const changedSinceWait = changedSinceCardWait(workflow);
  const toReview = new Set(rows.filter(item => item.input).map(item => item.row.cardId));

  function description(row: WorkflowStepCard, recording: boolean, followUp: typeof rows[number]['followUp']) {
    if (row.adoptedAt) return t('stepInProject');
    if (row.revisedCardAdoptedAt) return t('stepRevisionInProject');
    if (followUp?.state === 'running') return t('stepFollowUpActive');
    if (followUp?.state === 'stopped') return t('stepFollowUpStopped');
    if (followUp) return t(followUp.state === 'failed' || (followUp.exitCode !== null && followUp.exitCode !== 0)
      ? 'stepFollowUpFailed' : 'stepFollowUp');
    if (row.state === 'running') return t(recording ? 'stepRecording' : 'running');
    if (row.state === 'complete') return t('stepProcessed');
    if (row.state === 'needs_review') return workflow.refused?.cards.some(card => card.cardId === row.cardId)
      ? reviewRefusalText.text(language, 'Nicht freigegeben') : t('stepNeedsReview');
    if (row.state === 'manual_wait') return t('stepManual');
    const waiting = snapshot.cardWaits?.[row.cardId]?.filter(wait => wait.state !== 'done' && cards.has(wait.cardId));
    if (waiting?.length) return t('stepWaitsFor', waiting.map(wait => cards.get(wait.cardId)!.title).join(' · '));
    if (state === 'paused' && next) {
      const remaining = snapshot.cardWaits?.[row.cardId]?.filter(wait => toReview.has(wait.cardId));
      if (remaining?.length) return t('stepCheckInput', remaining.map(wait => cards.get(wait.cardId)!.title).join(' · '));
    }
    return t('stepPending');
  }

  function list(items: typeof rows) {
    return <ul>{items.map(({ row, title, run, review, recording, followUp }) =>
      <li key={row.cardId} data-state={row.state}>
        {onOpenCard ? <button className="text-button wf-step-title" type="button" onClick={() => onOpenCard(row.cardId)}>{title}</button> :
          <span className="wf-step-title">{title}</span>}
        <span className="wf-step-state">{description(row, recording, followUp)}</span>
        {review ? <button className={row.cardId === next ? 'primary-button small wf-step-review' : 'secondary-button small wf-step-review'} type="button"
          aria-label={t('stepReviewFiles') + ' · ' + title}
          onClick={() => onOpenWorktree?.(row.cardId, 'integration')}>{t('stepReviewFiles')}</button> :
          followUp && followUp.state !== 'running' && onOpenWorktree ? <button type="button"
            className={row.cardId === next ? 'primary-button small wf-step-current' : 'secondary-button small wf-step-current'}
            aria-label={t('stepViewCurrent') + ' · ' + title}
            onClick={() => onOpenWorktree(row.cardId, 'integration')}>{t('stepViewCurrent')}</button> :
          run && onOpenSession ? <button className="secondary-button small wf-step-run" type="button"
            aria-label={t('stepViewRun') + ' · ' + title} onClick={() => onOpenSession(run)}>{t('stepViewRun')}</button> : null}
      </li>)}</ul>;
  }

  const full = workflow.startError?.message;
  const olderWaits = state === 'paused' && full && (changedSinceWait || firstCardWait(full) !== full);
  return <section className="wf-step-cards" aria-label={t('cards')}>
    <strong role="status">{t('stepCardsProcessed', complete, rows.length)}
      {adopted > 0 && <span> · {t('stepCardsAdopted', adopted)}</span>}</strong>
    {list(rows.slice(0, 5))}
    {rows.length > 5 && <details><summary>{t('stepMoreCards', rows.length - 5)}</summary>{list(rows.slice(5))}</details>}
    {olderWaits && <details><summary>{t('stepLastAttempt')}</summary><p>{shownFailure(language, full)}</p></details>}
  </section>;
}
