import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, ChevronUp, History } from 'lucide-react';
import type { ProjectSnapshot, Workflow, WorktreeReview } from '../../shared/types';
import type { TrialFeedbackReceipt } from '../../shared/result-batch';
import type { RoundTaskResult, WorkflowRoundResults as Report } from '../../shared/workflow-round-results';
import { languageLocale, type LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { hasManualIssue } from './WorkflowManualReview';
import { deviceRunCopy } from './device-runs-language';
import { limitSummary } from './UsageLimit';
import { workflowLabels } from './workflow-language';
import { workflowPlanLabels } from './workflow-plan-language';
import { roundLimit, workflowRoundLabels } from './workflow-round-language';
import { WorkflowRoundTrial } from './WorkflowRoundTrial';
import { ResultTrialFeedback } from './ResultTrialFeedback';
import { trialText } from './trial-feedback-language';
import { roundResultLabels } from './workflow-round-result-language';
import './workflow-round-results.css';

interface Props {
  snapshot: ProjectSnapshot;
  flows: Workflow[];
  language: LanguagePreference;
  onSelect?: (id: string) => void;
  expanded?: boolean;
  onCommenting?: (active: boolean) => void;
  onOpenCard?: (id: string) => void;
  onQuestion?: (id: string) => void;
  onOpenSession?: (id: string) => void;
  onOpenWorktree?: (id: string, target: 'basis' | 'integration') => void;
}

function gitHint(review: WorktreeReview | null, cardId: string) {
  if (!review || review.cardId !== cardId || !review.targetBranch) return 'uncertain';
  if (review.sourceStatus.length || review.overlap.length) return 'dirty';
  if (review.ahead && review.behind) return 'divergent';
  if (review.ahead) return 'ahead';
  if (review.behind) return 'behind';
  return review.sourceHead === review.targetHead ? 'aligned' : 'uncertain';
}

function Checkout({ row, language, onOpenWorktree, commenting }: Pick<Props, 'language' | 'onOpenWorktree'> & { row: RoundTaskResult; commenting: boolean }) {
  const t = roundResultLabels(language);
  const [hint, setHint] = useState<ReturnType<typeof gitHint> | 'loading'>();
  async function check() {
    setHint('loading');
    try { setHint(gitHint(await window.studio.reviewCardWorktree(row.cardId), row.cardId)); }
    catch { setHint('uncertain'); }
  }
  return <>
    {row.hasWorktree && <p role="status">{t(hint === 'loading' ? 'gitLoading' : hint ?? 'pending')}</p>}
    <div className="wf-plan-tools">
      {row.hasWorktree && <button className="text-button" type="button" disabled={hint === 'loading'}
        onClick={() => void check()}>{t('git')}</button>}
      {onOpenWorktree && row.hasWorktree &&
        <button className="text-button" type="button" disabled={commenting} onClick={() => onOpenWorktree(row.cardId, 'basis')}>{t('checkout')}</button>}
      {onOpenWorktree && <button className="text-button" type="button" disabled={commenting}
        onClick={() => onOpenWorktree(row.cardId, 'integration')}>{t('integration')}</button>}
    </div>
  </>;
}

interface CommentState {
  previous?: TrialFeedbackReceipt;
  remember: (receipt?: TrialFeedbackReceipt) => void;
}

function ResultList({ snapshot, flows, language, onOpenCard, onQuestion, onOpenSession, onSelect, onOpenWorktree,
  report, navigate, previous, remember, commenting, onEditing }: Props & CommentState & {
    report: Report; navigate(button: HTMLButtonElement, id?: string): void;
    commenting: boolean; onEditing: (active: boolean) => void;
  }) {
  const w = workflowLabels(language), t = roundResultLabels(language);
  const r = workflowRoundLabels(language), p = workflowPlanLabels(language);
  const format = (date: string) => new Date(date).toLocaleString(languageLocale(language));
  const [onlyOpen, filter] = useState(false);
  const rows = report.tasks.map(row => {
    const flow = flows.find(item => item.id === row.workflowId)!;
    const card = snapshot.cards.find(item => item.id === row.cardId);
    const step = flow.steps[flow.currentStep];
    const parents = new Set(flow.plan!.after);
    const waiting: string[] = [];
    for (const id of parents) {
      const parent = flows.find(item => item.id === id);
      const evidence = report.tasks.find(item => item.workflowId === id);
      if (parent?.state !== 'done' || evidence?.currentIssue || evidence?.savedIntegration === 'testFailed') {
        waiting.push(parent?.plan?.task ?? p('blocked'));
      } else {
        for (const ancestor of parent.plan!.after) parents.add(ancestor);
      }
    }
    const manual = hasManualIssue(snapshot, flow);
    const open = !!row.currentIssue || row.attempts.some(attempt => attempt.questions?.length) || manual || (flow.state !== 'done' && flow.state !== 'cancelled')
      || (!card?.archivedAt && (row.hasWorktree || (!!row.savedIntegration && row.savedIntegration !== 'integrated')));
    const now = row.currentIssue ? t(row.currentIssue)
      : card?.archivedAt ? t('archived')
      : manual ? t('confirm')
      : flow.slotWait ? deviceRunCopy(language).reasons[flow.slotWait]
      : flow.state === 'cancelled' || flow.state === 'done' || flow.state === 'running' ? w(flow.state)
      : waiting.length ? [p('after'), ...waiting].join(' · ')
      : flow.limitWait ? limitSummary(language, flow.limitWait)
      : flow.startError ? r('blocked')
      : flow.pauseReason === 'haltpoint' ? r('haltpoint')
      : flow.pauseReason === 'review' || flow.pauseReason === 'wireframe' ? r('blocked')
      : flow.pauseReason === 'approval' || (flow.state === 'draft' && step?.requireApproval) ? r('approval')
      : step && !step.agentId ? r('manual')
      : flow.state === 'paused' ? w('paused') : t('start');
    return { row, flow, card, open, now };
  });
  const visible = rows.filter(item => !onlyOpen || item.open);
  const { limits, trial } = report;
  const label = trialText(language), feedback = trial?.feedback;
  const usage = roundLimit(language, report);
  const attempts = rows.reduce((sum, item) => sum + item.row.attempts.length, 0);
  return <>
    <div className="wf-plan-tools">
      <strong>{format(report.startedAt)} · {r(report.reason)} · #{report.id.slice(0, 8)}</strong>
      {report.olderId && <button disabled={commenting} className="text-button" type="button" onClick={event => navigate(event.currentTarget, report.olderId!)}>{t('older')}</button>}
      {report.newerId && <button disabled={commenting} className="text-button" type="button" onClick={event => navigate(event.currentTarget, report.newerId!)}>{t('newer')}</button>}
      <button disabled={commenting} className="text-button" type="button" onClick={event => navigate(event.currentTarget, report.id)}>{t('reload')}</button>
    </div>
    {usage && <p><strong>{usage.message}</strong> {r('limitEnd')}</p>}
    {limits && <>
      <p>{r('budgetLabel')} {attempts} / {limits.maxStarts} · {r('deadline')} {format(limits.endAt)}</p>
      <p>{r('conditions')} · {r(limits.approveSteps ? 'approved' : 'notApproved')} · {r(limits.continueIndependent ? 'independent' : 'stopBlocked')}</p>
    </>}
    {report.unanswered !== undefined && <p>{r('unanswered')} · {report.unanswered}</p>}
    {trial ? <>
      <p><strong>{r('trial')} · #{trial.resultHead.slice(0, 10)}</strong> · {format(trial.testedAt)}<br />
        {rows.filter(item => trial.cardIds.includes(item.row.cardId)).map(item => item.flow.plan!.task).join(', ')} · {r('trialHint')}</p>
      <WorkflowRoundTrial key={JSON.stringify([report.id, trial.id])} report={report} language={language} />
      {feedback && (typeof feedback === 'string' ? <p>{label(feedback)}</p>
        : feedback.projectId !== report.projectId || feedback.round.runId !== report.runId ||
          feedback.round.activationId !== report.id || feedback.round.id !== trial.id ||
          feedback.round.resultHead !== trial.resultHead || feedback.round.testedAt !== trial.testedAt ||
          !feedback.cards.length || feedback.cards.some(card => !trial.cardIds.includes(card.cardId))
          ? <p>{label('changed')}</p>
          : <ResultTrialFeedback key={feedback.reportFeedbackId} language={language} trial={feedback}
            disabled={false} onEditing={onEditing} onOpenCard={onOpenCard} previous={previous} onSaved={remember} />)}
    </> : <p>{r('noTrial')}</p>}
    <p>{t('saved')}</p>
    <label><input type="checkbox" checked={onlyOpen} onChange={event => filter(event.target.checked)} />
      {t('open')} · {rows.filter(item => item.open).length} / {rows.length}</label>
    {!visible.length && <p role="status">{t('empty')}</p>}
    <ol>{visible.map(({ row, flow, card, now }) =>
      <li key={row.workflowId}>
        <div className="wf-plan-tools">
          <strong>{flow.plan!.task}</strong>
          {onSelect && <button type="button" className="text-button" onClick={() => onSelect(row.workflowId)}>{t('check')}</button>}
          {card && onOpenCard && <button className="text-button" type="button" disabled={commenting} onClick={() => onOpenCard(card.id)}>{card.title}</button>}
        </div>
        {row.attempts.length === 0 && <p>{t('noAttempt')}</p>}
        {row.attempts.map(attempt => <div key={attempt.stepIndex}>
          <div className="wf-plan-tools">
            <span>{[w('stepFor', attempt.stepIndex + 1), snapshot.columns.find(column => column.id === flow.steps[attempt.stepIndex]?.columnId)?.name]
              .filter(Boolean).join(' · ')}{attempt.approved && w('approveMark')} · {format(attempt.startedAt)} · {
              attempt.outcome === 'running' ? w('running') : attempt.outcome === 'stopped' ? r('stopped') : t(attempt.outcome)}</span>
            {onOpenSession && attempt.sessionId && <button className="text-button" type="button" disabled={commenting}
              onClick={() => onOpenSession(attempt.sessionId!)}>{t('session')} · #{attempt.sessionId.slice(0, 8)}</button>}
          </div>
          {attempt.sessionId && attempt.questions?.map(question => <div key={question.id} className="wf-plan-tools">
            <span>{question.text ?? t('hiddenQuestion')}{question.answered && ' · ' + t('unconfirmed')}</span>
            {question.inbox && onQuestion ? <button className="text-button" type="button" disabled={commenting}
              aria-label={t('openQuestion') + ' · ' + (question.text ?? '#' + question.id.slice(0, 8))}
              onClick={() => onQuestion(question.id)}>{t('openQuestion')}</button>
              : !question.inbox && <span>{t('olderQuestion')}</span>}
          </div>)}
          {attempt.sessionId && attempt.assumptions?.map(value => <p key={value}><strong>{t('assumption')}</strong> · {value}</p>)}
        </div>)}
        <p><strong>{t('current')} · {now}</strong></p>
        {flow.startError && flow.state !== 'cancelled' && flow.state !== 'done' && <p>{shownFailure(language, flow.startError.message)}</p>}
        {row.savedIntegration && <p>{t('ledger')} · {t(row.savedIntegration)}</p>}
        {card && !card.archivedAt && (row.hasWorktree || row.savedIntegration) &&
          <Checkout row={row} commenting={commenting} language={language} onOpenWorktree={onOpenWorktree} />}
      </li>)}
    </ol>
  </>;
}

/** A local project can have several applied plans. Only the last round identifies the initial plan. */
export function ProjectRoundResults(props: Pick<Props, 'snapshot' | 'language' | 'onOpenCard' | 'onQuestion'>) {
  const { snapshot, language } = props;
  const [selected, select] = useState('');
  const [commenting, setCommenting] = useState(false);
  const latest = snapshot.workflowRound;
  if (snapshot.team || !latest?.endedAt || typeof window.studio.workflowRoundResults !== 'function') return null;
  const plans = new Map<string, Workflow[]>([[latest.runId, []]]);
  for (const flow of snapshot.workflows) {
    if (!flow.plan?.runId || flow.projectId !== snapshot.project.id) continue;
    const { runId } = flow.plan;
    if (!plans.has(runId)) plans.set(runId, []);
    plans.get(runId)!.push(flow);
  }
  if (!plans.get(latest.runId)?.length) return null;
  const flows = selected ? plans.get(selected) : undefined;
  return <section className="wf-round-results">
    <button className="result-action-title" type="button" aria-expanded={!!flows} disabled={commenting}
      onClick={() => select(flows ? '' : latest.runId)}>
      <History size={16} aria-hidden />{roundResultLabels(language)('results')}<ChevronRight size={16} aria-hidden />
    </button>
    {flows && <>
      {plans.size === 1 ? <strong><bdi>{flows[0]!.plan!.name}</bdi></strong> :
        <label>{workflowPlanLabels(language)('applied')}
          <select value={selected} disabled={commenting} onChange={event => { if (!commenting) select(event.target.value); }}>
            {[...plans].map(([id, items]) => <option key={id} value={id}>
              {items[0]!.plan!.name} · {new Date(items[0]!.createdAt).toLocaleString(languageLocale(language))} · #{id.slice(0, 6)}
            </option>)}
          </select>
        </label>}
      <WorkflowRoundResults {...props} flows={flows} expanded onCommenting={setCommenting} />
    </>}
  </section>;
}

function ResultsPanel(props: Props & CommentState) {
  const { snapshot, flows, language, onCommenting, previous } = props;
  const projectId = snapshot.project.id, runId = flows[0]!.plan!.runId;
  const [commenting, setCommenting] = useState(false);
  const onEditing = useCallback((active: boolean) => {
    setCommenting(active);
    onCommenting?.(active);
  }, [onCommenting]);
  const [request, setRequest] = useState<{ activationId?: string } | undefined>(() =>
    previous?.source === 'report' && previous.round ? { activationId: previous.round.activationId } : props.expanded ? {} : undefined);
  const [report, setReport] = useState<Report | null>();
  const [failed, setFailed] = useState(false);
  const t = roundResultLabels(language), p = workflowPlanLabels(language);

  function show(next?: { activationId?: string }) {
    if (commenting) return;
    props.remember();
    setReport(undefined);
    setFailed(false);
    setRequest(next);
  }
  function navigate(button: HTMLButtonElement, activationId?: string) {
    // The pager disappears while loading. Keep the keyboard in this section before the old report leaves.
    if (button === document.activeElement)
      button.closest('.wf-round-results')?.querySelector<HTMLButtonElement>(':scope > button')?.focus();
    show(activationId ? { activationId } : {});
  }
  useEffect(() => {
    if (!request) return;
    let closed = false;
    window.studio.workflowRoundResults({ projectId, runId, ...request }).then(value => {
      if (closed) return;
      if ((request.activationId && request.activationId !== value?.id) || (value &&
        (value.projectId !== projectId || value.runId !== runId || value.tasks.length !== flows.length ||
          (value.trial && (!/^(?:[\da-f]{40}|[\da-f]{64})$/.test(value.trial.resultHead) ||
            !Number.isFinite(Date.parse(value.trial.testedAt)) || !Array.isArray(value.trial.cardIds) ||
            !value.trial.cardIds.length || value.trial.cardIds.some(id => !flows.some(flow => flow.cardIds[0] === id)))) ||
          !flows.every(flow => value.tasks.some(item => item.workflowId === flow.id && item.cardId === flow.cardIds[0]))))) {
        setFailed(true);
        return;
      }
      setReport(value);
    }).catch(() => { if (!closed) setFailed(true); });
    return () => { closed = true; };
    // Parent keys this component by the displayed membership. Polls must not issue new requests.
  }, [projectId, runId, request]);
  const content = request && (failed
    ? <p role="alert">{p('failed')} <button type="button" className="text-button" onClick={event => navigate(event.currentTarget)}>{t('reload')}</button></p>
    : report ? <ResultList {...props} report={report} navigate={navigate} commenting={commenting} onEditing={onEditing} />
    : <p role="status">{report === null ? t('noResults') : t('loading')}</p>);
  if (props.expanded) return content ?? null;
  return <section className="wf-round-results">
    <button className="text-button" type="button" aria-expanded={!!request} disabled={commenting} onClick={() => show(request ? undefined : {})}>
      {request ? <ChevronUp size={15} /> : <ChevronDown size={15} />} {t('results')}
    </button>
    {content}
  </section>;
}

// Saving feedback updates the card. Fetch the same round again before showing
// its receipt. A change to sources, membership or a session drops both.
function RoundComments({ edits, ...props }: Props & { edits: string }) {
  const [previous, remember] = useState<TrialFeedbackReceipt>();
  return <ResultsPanel key={edits} {...props} previous={previous} remember={remember} />;
}

/** Drop any pending report or Git check when the plan, card or latest session changes. */
export function WorkflowRoundResults(props: Props) {
  const { snapshot, flows } = props;
  if (snapshot.team || !snapshot.workflowRound?.endedAt || !flows.length) return null;
  // A referenced card can be edited or withdrawn independently of this round.
  const refs = new Set(snapshot.references);
  const versions = snapshot.cards.filter(card => refs.has(card.id)).map(card => [card.id, card.updatedAt, card.archivedAt]);
  const usage = [snapshot.workflowRound.reason, snapshot.workflowRound.usageLimit?.program, snapshot.workflowRound.usageLimit?.resetsAt];
  const edits: (string | undefined)[] = [];
  const scope = [snapshot.project.id, snapshot.workflowRound.id, snapshot.workflowRound.attempts, usage, [...refs], versions, flows.map(flow => {
    const card = snapshot.cards.find(item => item.id === flow.cardIds[0]);
    const session = snapshot.sessions.find(item => item.cardId === card?.id);
    edits.push(card?.updatedAt);
    return [flow.plan?.runId, flow.id, flow.currentStep, flow.state, flow.updatedAt, flow.startError?.at,
      card?.id, card?.archivedAt, session?.id, session?.state, session?.endedAt];
  })];
  return <RoundComments key={JSON.stringify(scope)} edits={JSON.stringify(edits)} {...props} />;
}
