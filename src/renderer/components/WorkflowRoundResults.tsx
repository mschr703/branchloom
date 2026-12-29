import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { ProjectSnapshot, Workflow, WorktreeReview } from '../../shared/types';
import type { RoundTaskResult, WorkflowRoundResults as Report } from '../../shared/workflow-round-results';
import { languageLocale, type LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { hasManualIssue } from './WorkflowManualReview';
import { deviceRunCopy } from './device-runs-language';
import { limitSummary } from './UsageLimit';
import { workflowLabels } from './workflow-language';
import { workflowPlanLabels } from './workflow-plan-language';
import { workflowRoundLabels } from './workflow-round-language';
import { roundResultLabels } from './workflow-round-result-language';
import './workflow-round-results.css';

interface Props {
  snapshot: ProjectSnapshot;
  flows: Workflow[];
  language: LanguagePreference;
  onSelect: (id: string) => void;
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

function Checkout({ row, language, onOpenWorktree }: Pick<Props, 'language' | 'onOpenWorktree'> & { row: RoundTaskResult }) {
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
        <button className="text-button" type="button" onClick={() => onOpenWorktree(row.cardId, 'basis')}>{t('checkout')}</button>}
      {onOpenWorktree && <button className="text-button" type="button"
        onClick={() => onOpenWorktree(row.cardId, 'integration')}>{t('integration')}</button>}
    </div>
  </>;
}

function ResultList({ snapshot, flows, language, onOpenCard, onQuestion, onOpenSession, onSelect, onOpenWorktree,
  report, navigate }: Props & { report: Report; navigate(id: string): void }) {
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
  const attempts = rows.reduce((sum, item) => sum + item.row.attempts.length, 0);
  return <>
    <div className="wf-plan-tools">
      <strong>{format(report.startedAt)} · {r(report.reason)} · #{report.id.slice(0, 8)}</strong>
      {report.olderId && <button className="text-button" type="button" onClick={() => navigate(report.olderId!)}>{t('older')}</button>}
      {report.newerId && <button className="text-button" type="button" onClick={() => navigate(report.newerId!)}>{t('newer')}</button>}
      <button className="text-button" type="button" onClick={() => navigate(report.id)}>{t('reload')}</button>
    </div>
    {limits && <>
      <p>{r('budgetLabel')} {attempts} / {limits.maxStarts} · {r('deadline')} {format(limits.endAt)}</p>
      <p>{r('conditions')} · {r(limits.approveSteps ? 'approved' : 'notApproved')} · {r(limits.continueIndependent ? 'independent' : 'stopBlocked')}</p>
    </>}
    {report.unanswered !== undefined && <p>{r('unanswered')} · {report.unanswered}</p>}
    {trial && <p><strong>{r('trial')} · #{trial.resultHead.slice(0, 10)}</strong> · {format(trial.testedAt)}<br />
      {rows.filter(item => trial.cardIds.includes(item.row.cardId)).map(item => item.flow.plan!.task).join(', ')} · {r('trialHint')}</p>}
    <p>{t('saved')}</p>
    <label><input type="checkbox" checked={onlyOpen} onChange={event => filter(event.target.checked)} />
      {t('open')} · {rows.filter(item => item.open).length} / {rows.length}</label>
    {!visible.length && <p role="status">{t('empty')}</p>}
    <ol>{visible.map(({ row, flow, card, now }) =>
      <li key={row.workflowId}>
        <div className="wf-plan-tools">
          <strong>{flow.plan!.task}</strong>
          <button type="button" className="text-button" onClick={() => onSelect(row.workflowId)}>{t('check')}</button>
          {card && onOpenCard && <button className="text-button" type="button" onClick={() => onOpenCard(card.id)}>{card.title}</button>}
        </div>
        {row.attempts.length === 0 && <p>{t('noAttempt')}</p>}
        {row.attempts.map(attempt => <div key={attempt.stepIndex}>
          <div className="wf-plan-tools">
            <span>{[w('stepFor', attempt.stepIndex + 1), snapshot.columns.find(column => column.id === flow.steps[attempt.stepIndex]?.columnId)?.name]
              .filter(Boolean).join(' · ')}{attempt.approved && w('approveMark')} · {format(attempt.startedAt)} · {
              attempt.outcome === 'running' ? w('running') : attempt.outcome === 'stopped' ? r('stopped') : t(attempt.outcome)}</span>
            {onOpenSession && attempt.sessionId && <button className="text-button" type="button"
              onClick={() => onOpenSession(attempt.sessionId!)}>{t('session')} · #{attempt.sessionId.slice(0, 8)}</button>}
          </div>
          {attempt.sessionId && attempt.questions?.map(question => <div key={question.id} className="wf-plan-tools">
            <span>{question.text ?? t('hiddenQuestion')}{question.answered && ' · ' + t('unconfirmed')}</span>
            {question.inbox && onQuestion ? <button className="text-button" type="button"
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
          <Checkout row={row} language={language} onOpenWorktree={onOpenWorktree} />}
      </li>)}
    </ol>
  </>;
}

function ResultsPanel(props: Props) {
  const { snapshot, flows, language } = props;
  const projectId = snapshot.project.id, runId = flows[0]!.plan!.runId;
  const [request, setRequest] = useState<{ activationId?: string }>();
  const [report, setReport] = useState<Report | null>();
  const [failed, setFailed] = useState(false);
  const t = roundResultLabels(language), p = workflowPlanLabels(language);

  function show(next?: { activationId?: string }) {
    setReport(undefined);
    setFailed(false);
    setRequest(next);
  }
  useEffect(() => {
    if (!request) return;
    let closed = false;
    window.studio.workflowRoundResults({ projectId, runId, ...request }).then(value => {
      if (closed) return;
      if ((request.activationId && request.activationId !== value?.id) || (value &&
        (value.projectId !== projectId || value.runId !== runId || value.tasks.length !== flows.length ||
          (value.trial && (!value.trial.cardIds.length || value.trial.cardIds.some(id => !flows.some(flow => flow.cardIds[0] === id)))) ||
          !flows.every(flow => value.tasks.some(item => item.workflowId === flow.id && item.cardId === flow.cardIds[0]))))) {
        setFailed(true);
        return;
      }
      setReport(value);
    }).catch(() => { if (!closed) setFailed(true); });
    return () => { closed = true; };
    // Parent keys this component by the displayed membership. Polls must not issue new requests.
  }, [projectId, runId, request]);
  return <section className="wf-round-results">
    <button className="text-button" type="button" aria-expanded={!!request} onClick={() => show(request ? undefined : {})}>
      {request ? <ChevronUp size={15} /> : <ChevronDown size={15} />} {t('results')}
    </button>
    {request && (failed ? <p role="alert">{p('failed')} <button type="button" className="text-button" onClick={() => show({})}>{t('reload')}</button></p>
      : report ? <ResultList {...props} report={report} navigate={activationId => show({ activationId })} />
      : <p role="status">{report === null ? t('noResults') : t('loading')}</p>)}
  </section>;
}

/** Drop any pending report or Git check when the plan, card or latest session changes. */
export function WorkflowRoundResults(props: Props) {
  const { snapshot, flows } = props;
  if (snapshot.team || !snapshot.workflowRound?.endedAt || !flows.length) return null;
  // A referenced card can be edited or withdrawn independently of this round.
  const refs = new Set(snapshot.references);
  const versions = snapshot.cards.filter(card => refs.has(card.id)).map(card => [card.id, card.updatedAt, card.archivedAt]);
  const scope = [snapshot.project.id, snapshot.workflowRound.id, snapshot.workflowRound.attempts, [...refs], versions, flows.map(flow => {
    const card = snapshot.cards.find(item => item.id === flow.cardIds[0]);
    const session = snapshot.sessions.find(item => item.cardId === card?.id);
    return [flow.plan?.runId, flow.id, flow.currentStep, flow.state, flow.updatedAt, flow.startError?.at,
      card?.id, card?.updatedAt, card?.archivedAt, session?.id, session?.state, session?.endedAt];
  })];
  return <ResultsPanel key={JSON.stringify(scope)} {...props} />;
}
