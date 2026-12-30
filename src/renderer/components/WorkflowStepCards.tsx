import type { ProjectSnapshot, Workflow } from '../../shared/types';
import { stepCardAdoption, type WorkflowStepCard } from '../../shared/workflow-evidence';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { workflowLabels } from './workflow-language';
import { changedSinceCardWait, firstCardWait } from './workflow-pause';
import './workflow-step-cards.css';

interface Props {
  progress: NonNullable<ReturnType<typeof workflowStepProgress>>;
  language: LanguagePreference;
  onOpenCard?: (id: string) => void;
  onOpenSession?: (id: string) => void;
  onOpenWorktree?: (id: string, target: 'integration') => void;
}

/** Use the same persisted step and current session for the badge, instructions
 * and button. A finished process alone never confirms an adoption. */
export function workflowStepProgress(snapshot: ProjectSnapshot, workflow: Workflow, canReview: boolean) {
  const { stepCards, cardIds, projectId, state } = workflow;
  if (snapshot.team || projectId !== snapshot.project.id || !stepCards || stepCards.length < 2 ||
      !cardIds.length || workflow.plan || workflow.adoptedAt ||
      (state !== 'running' && state !== 'paused' && state !== 'done')) return null;
  const byId = new Map(stepCards.map(row => [row.cardId, row]));
  const cards = new Map(snapshot.cards.filter(c => !c.archivedAt && c.projectId === projectId).map(c => [c.id, c]));
  const active = new Set(cardIds);
  if (byId.size !== stepCards.length || active.size !== cardIds.length || cardIds.some(id => !byId.has(id)) ||
      stepCards.some(row => !cards.has(row.cardId) || (!active.has(row.cardId) && !stepCardAdoption(row)))) return null;

  const complete = stepCards.filter(row => row.state === 'complete').length;
  const dependencies = stepCards.filter(row => row.state === 'pending')
    .map(row => snapshot.cardWaits?.[row.cardId] ?? []);
  const inputs = new Set(dependencies.flatMap(group => group.map(wait => wait.cardId)));
  const readyInputs = new Set(dependencies.filter(group => group.every(wait => wait.state === 'done'))
    .flatMap(group => group.map(wait => wait.cardId)));
  const rows = stepCards.map(row => {
    const id = row.cardId;
    const session = row.sessionId ? snapshot.sessions.find(item =>
      item.id === row.sessionId && item.projectId === projectId && item.cardId === id) : undefined;
    // Reviewing a card opens its current files. Never attribute a newer checkout
    // or an unrelated run to the session that completed this step.
    const latest = session && snapshot.sessions.find(item => item.cardId === id && item.projectId === projectId);
    const finishedCopy = !stepCardAdoption(row) && row.state === 'complete' && session?.worktreePath &&
      session.state === 'exited' && session.exitCode === 0;
    const review = finishedCopy && latest === session && canReview;
    // The later run can be a manual conflict repair. Open the current card
    // without replacing the session saved in the workflow or approving it.
    const followUp = finishedCopy && session.endedAt && latest && latest !== session &&
      latest.worktreePath === session.worktreePath && Date.parse(latest.startedAt) >= Date.parse(session.endedAt) ? latest : undefined;
    const run = followUp?.state === 'running' ? followUp.id :
      session && (row.state === 'running' || row.state === 'needs_review') ? session.id : undefined;
    const recording = row.state === 'running' && session?.state === 'exited';
    return { row, review, followUp, run, recording, title: cards.get(id)!.title, input: !!review && inputs.has(id) };
  });
  // A parallel branch can be ready on its own while another branch is
  // waiting on several inputs. Lead with the review that can unblock work.
  const next = rows.find(({ row, review, followUp }) => {
    if (state !== 'done') return review && state === 'paused' && workflow.startError?.message.startsWith('Karte „') && readyInputs.has(row.cardId);
    const waiting = snapshot.finishedRuns?.[row.cardId];
    if (!waiting) return false;
    if (review) return waiting.sessionId === row.sessionId;
    // A later review belongs to the current copy, never to the original step run.
    return canReview && followUp?.state === 'exited' && followUp.exitCode === 0 &&
      waiting.sessionId === followUp.id && waiting.at === followUp.endedAt &&
      Date.parse(waiting.at) >= Date.parse(followUp.startedAt);
  })?.row.cardId;
  const rank = ({ row, input, followUp }: typeof rows[number]) =>
    row.cardId === next ? -1 : row.state === 'needs_review' || row.state === 'manual_wait' ? 0 :
    row.state === 'running' || followUp?.state === 'running' ? 1 :
      followUp || (input && state === 'paused') ? 2 : stepCardAdoption(row) ? 5 : row.state === 'pending' ? 4 : 3;
  if (rows.length > 5) rows.sort((a, b) => rank(a) - rank(b));
  const adopted = rows.filter(({ row }) => row.state === 'complete' && stepCardAdoption(row)).length;
  const inProject = state === 'done' && adopted === rows.length;
  return { snapshot, workflow, cards, rows, complete, adopted, next, inProject, needsReview: state === 'done' && !!next };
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
  const changedSinceWait = state === 'paused' && changedSinceCardWait(workflow);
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
    if (row.state === 'needs_review') return t('stepNeedsReview');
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
