import type { ProjectSnapshot, Workflow } from '../../shared/types';
import type { WorkflowStepCard } from '../../shared/workflow-evidence';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { workflowLabels } from './workflow-language';
import { changedSinceCardWait, firstCardWait } from './workflow-pause';
import './workflow-step-cards.css';

interface Props {
  snapshot: ProjectSnapshot;
  workflow: Workflow;
  language: LanguagePreference;
  onOpenCard?: (id: string) => void;
  onOpenSession?: (id: string) => void;
  onOpenWorktree?: (id: string, target: 'integration') => void;
}

export function WorkflowStepCards({ snapshot, workflow, language, onOpenCard, onOpenSession, onOpenWorktree }: Props) {
  const { stepCards, cardIds, projectId, state } = workflow;
  if (snapshot.team || projectId !== snapshot.project.id || !stepCards || stepCards.length < 2 ||
      !cardIds.length || workflow.plan || workflow.adoptedAt ||
      (state !== 'running' && state !== 'paused' && state !== 'done')) return null;
  const t = workflowLabels(language);
  const byId = new Map(stepCards.map(row => [row.cardId, row]));
  const cards = new Map(snapshot.cards.filter(c => !c.archivedAt && c.projectId === projectId).map(c => [c.id, c]));
  const active = new Set(cardIds);
  if (byId.size !== stepCards.length || active.size !== cardIds.length || cardIds.some(id => !byId.has(id)) ||
      stepCards.some(row => !cards.has(row.cardId) || (!active.has(row.cardId) && !row.adoptedAt))) return null;

  const complete = stepCards.filter(row => row.state === 'complete').length;
  const inputs = new Set(stepCards.filter(row => row.state === 'pending')
    .flatMap(row => (snapshot.cardWaits?.[row.cardId] ?? []).map(wait => wait.cardId)));
  const rows = stepCards.map(row => {
    const id = row.cardId;
    const session = row.sessionId ? snapshot.sessions.find(item =>
      item.id === row.sessionId && item.projectId === projectId && item.cardId === id) : undefined;
    // Reviewing a card opens its current files. Never attribute a newer checkout
    // or an unrelated run to the session that completed this step.
    const latest = session && snapshot.sessions.find(item => item.cardId === id && item.projectId === projectId);
    const review = !row.adoptedAt && row.state === 'complete' && session?.worktreePath && session.state === 'exited' &&
      session.exitCode === 0 && latest === session && !!onOpenWorktree;
    const run = session && (row.state === 'running' || row.state === 'needs_review') ? session.id : undefined;
    return { row, review, run, title: cards.get(id)!.title, input: !!review && inputs.has(id) };
  });
  const rank = ({ row, input }: typeof rows[number]) =>
    row.state === 'needs_review' || row.state === 'manual_wait' ? 0 :
    row.state === 'running' ? 1 : input && state === 'paused' ? 2 : row.state === 'pending' ? 4 : 3;
  if (rows.length > 5) rows.sort((a, b) => rank(a) - rank(b));

  // Finishing a run is enough for its card link to say "done", although the
  // result may still be in another folder. Keep the relevant review visible
  // when a different adoption turned the last start message into history.
  const changedSinceWait = state === 'paused' && changedSinceCardWait(workflow);
  const toReview = new Set(rows.filter(item => item.input).map(item => item.row.cardId));

  function description(row: WorkflowStepCard) {
    if (row.adoptedAt) return t('stepInProject');
    if (row.state === 'running') return t('running');
    if (row.state === 'complete') return t('stepProcessed');
    if (row.state === 'needs_review') return t('stepNeedsReview');
    if (row.state === 'manual_wait') return t('stepManual');
    const waiting = snapshot.cardWaits?.[row.cardId]?.filter(wait => wait.state !== 'done' && cards.has(wait.cardId));
    if (waiting?.length) return t('stepWaitsFor', waiting.map(wait => cards.get(wait.cardId)!.title).join(' · '));
    if (changedSinceWait) {
      const remaining = snapshot.cardWaits?.[row.cardId]?.filter(wait => toReview.has(wait.cardId));
      if (remaining?.length) return t('stepCheckInput', remaining.map(wait => cards.get(wait.cardId)!.title).join(' · '));
    }
    return t('stepPending');
  }

  function list(items: typeof rows) {
    return <ul>{items.map(({ row, title, run, review }) =>
      <li key={row.cardId} data-state={row.state}>
        {onOpenCard ? <button className="text-button wf-step-title" type="button" onClick={() => onOpenCard(row.cardId)}>{title}</button> :
          <span className="wf-step-title">{title}</span>}
        <span className="wf-step-state">{description(row)}</span>
        {review ? <button className="secondary-button small wf-step-review" type="button"
          aria-label={t('stepReviewFiles') + ' · ' + title}
          onClick={() => onOpenWorktree?.(row.cardId, 'integration')}>{t('stepReviewFiles')}</button> :
          run && onOpenSession ? <button className="secondary-button small wf-step-run" type="button"
            aria-label={t('stepViewRun') + ' · ' + title} onClick={() => onOpenSession(run)}>{t('stepViewRun')}</button> : null}
      </li>)}</ul>;
  }

  const full = workflow.startError?.message;
  const olderWaits = state === 'paused' && full && (changedSinceWait || firstCardWait(full) !== full);
  return <section className="wf-step-cards" aria-label={t('cards')}>
    <strong role="status">{t('stepCardsProcessed', complete, rows.length)}</strong>
    {list(rows.slice(0, 5))}
    {rows.length > 5 && <details><summary>{t('stepMoreCards', rows.length - 5)}</summary>{list(rows.slice(5))}</details>}
    {olderWaits && <details><summary>{t('stepLastAttempt')}</summary><p>{shownFailure(language, full)}</p></details>}
  </section>;
}
