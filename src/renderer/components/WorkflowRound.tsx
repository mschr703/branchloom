import { useState } from 'react';
import { canLeaveFeedback } from '../trial-feedback-leave';
import type { ProjectSnapshot, Workflow } from '../../shared/types';
import { MAX_ROUND_STARTS, type WorkflowRoundPreview } from '../../shared/workflow-round';
import { languageLocale, type LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { agentRoleName } from './AgentIdentity';
import { levelName } from './AgentSetup';
import type { Mutate } from './shared';
import { workflowLabels } from './workflow-language';
import { workflowPlanLabels } from './workflow-plan-language';
import { roundLimit, workflowRoundLabels } from './workflow-round-language';
import './workflow-round.css';

type Props = {
  snapshot: ProjectSnapshot;
  flows: Workflow[];
  language: LanguagePreference;
  profileLabels: Record<'workspace' | 'full' | 'commands' | 'metadata' | 'browser' | 'args', string>;
  mutate: Mutate;
  onSelect: (id: string) => void;
};

function localDeadline() {
  const date = new Date(Date.now() + 60 * 60_000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function WorkflowRound(props: Props) {
  const { snapshot, flows } = props;
  const { workflowRound: status } = snapshot;
  const key = [snapshot.project.id, flows[0]!.plan!.runId, status?.id, status?.reason,
    status?.canReviewRemaining, status?.usageLimit?.program, status?.usageLimit?.resetsAt];
  return <Round key={JSON.stringify(key)} {...props} />;
}

function Round({ snapshot, flows, language, profileLabels, mutate, onSelect }: Props) {
  const t = workflowRoundLabels(language);
  const w = workflowLabels(language);
  const p = workflowPlanLabels(language);
  const projectId = snapshot.project.id;
  const runId = flows[0]!.plan!.runId;
  const status = snapshot.workflowRound?.runId === runId ? snapshot.workflowRound : undefined;
  const active = status?.endedAt === null;
  const [planning, setPlanning] = useState<'new' | 'remaining'>();
  const [until, setUntil] = useState(localDeadline);
  const [limit, setLimit] = useState('5');
  const [approveSteps, setApprove] = useState(false);
  const [continueIndependent, setContinue] = useState(false);
  const usage = roundLimit(language, status);
  // A preview can be blocked even when a different plan owns the latest project status.
  // Keep the same-plan check for older processes that only returned a round receipt.
  const waits = (value: WorkflowRoundPreview) => !!value.usageLimit ||
    (!!usage && usage.until !== null && usage.until > Date.now()
      && value.tasks.some(task => task.steps.some(step => step.profile.kind === usage.kind)));
  // Waiting never arms a start. The next check issues a fresh preview, even if the reset time has passed.
  const [preview, setPreview] = useState<WorkflowRoundPreview & { waiting: boolean }>();
  const blocker = preview?.usageLimit ? roundLimit(language, { reason: 'usageLimit', usageLimit: preview.usageLimit }) : usage;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const format = (value: string) => new Date(value).toLocaleString(languageLocale(language), { dateStyle: 'short', timeStyle: 'short' });
  const count = preview?.tasks.reduce((n, item) => n + item.steps.length, 0) ?? 0;
  const hasDraft = flows.some(flow => flow.state === 'draft' && flow.steps[0]?.agentId);
  const close = () => { setPlanning(undefined); setPreview(undefined); setApprove(false); setContinue(false); setError(''); };

  async function review(remaining?: string) {
    if (busy || (remaining && (!status?.canReviewRemaining || remaining !== status.id))) return;
    const time = new Date(until).getTime();
    if (!remaining && (!Number.isFinite(time) || time - Date.now() < 1000 || time - Date.now() > 86_400_000)) {
      setError(w('dateRange'));
      return;
    }
    if (remaining) setPlanning('remaining');
    setBusy(true);
    setError('');
    try {
      const value = await window.studio.workflowRound(remaining
        ? { action: 'remaining', projectId, runId, activationId: remaining }
        : { action: 'preview', projectId, runId,
          limits: { endAt: new Date(time).toISOString(), maxStarts: Number(limit), approveSteps, continueIndependent } });
      if (value) setPreview({ ...value, waiting: waits(value) });
    } catch (reason) { setError(reason instanceof Error ? reason.message : p('failed')); }
    finally { setBusy(false); }
  }

  async function apply() {
    if (busy || (!active && preview && (preview.waiting || waits(preview)))) return;
    if (!active && preview && count && !canLeaveFeedback()) return;
    setBusy(true);
    try {
      if (active) await mutate(() => window.studio.workflowRound({ action: 'stop', projectId, runId, activationId: status.id }));
      else if (preview && count) await mutate(() => window.studio.workflowRound({
        action: 'start', projectId, runId, token: preview.token, confirmed: true,
      }));
      close();
    } finally { setBusy(false); }
  }

  if (!hasDraft && !status) return null;
  return <section className="wf-round" aria-label={t('round')}>
    {status && <>
      <div className="wf-plan-tools">
        <div role="status"><strong>{t('round')} · {status.reason ? t(status.reason) : w('running')}</strong>
          {usage && <p><strong>{usage.message}</strong> {t('limitEnd')}</p>}
          <p>{status.limits ? <>{t('budgetLabel')} {status.attempts.length} / {status.limits.maxStarts} · {t('deadline')} {format(status.limits.endAt)}</>
            : t('changed')}</p>
        </div>
        {active && <button className="secondary-button" type="button" disabled={busy} onClick={() => void apply()}>{t('stop')}</button>}
      </div>
      {active && <p>{t('costs')}</p>}
      {(active || typeof window.studio.workflowRoundResults !== 'function') && !!status.attempts.length && <details>
        <summary>{t('history')} · {status.attempts.length}</summary>
        <ol>{status.attempts.map(row => {
          const flow = flows.find(item => item.id === row.workflowId);
          const session = snapshot.sessions.find(item => item.id === row.sessionId);
          return <li key={row.workflowId + '/' + row.stepIndex}>
            <button type="button" className="text-button" onClick={() => onSelect(row.workflowId)}>
              {flow?.plan?.task ?? row.workflowId} · {w('stepFor', row.stepIndex + 1)}
            </button>{row.approved && w('approveMark')} · {format(row.startedAt)} · {row.completed ? w('done')
              : row.completed === false || !row.sessionId ? t('blocked') : session?.state === 'running' ? w('running') : t('unknown')}
            {row.sessionId && <> · #{row.sessionId.slice(0, 8)}</>}
          </li>;
        })}</ol>
      </details>}
    </>}
    {!active && hasDraft && (!planning
      ? <div className="wf-plan-tools"><div><p>{usage && status?.canReviewRemaining ? t('limitPreview') : p('startHint')}</p></div>
        {status?.canReviewRemaining && <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void review(status.id)}>{t('remaining')}</button>}
        <button type="button" className={status?.canReviewRemaining ? 'text-button' : 'secondary-button'}
          onClick={() => setPlanning('new')}>{t('plan')}</button>
      </div>
      : <>
        <p>{t('scope')}</p>
        {planning === 'remaining' ? <>
          <p role="status">{t('remainingHint')}</p>
          {preview?.limits.approveSteps && <strong>{t('approve')}</strong>}
          {preview?.limits.continueIndependent && <p>{t('branch')}</p>}
        </> : <>
          <div className="wf-plan-tools">
            <label>{t('deadline')}<input type="datetime-local" value={until} disabled={busy}
              onChange={event => { setPreview(undefined); setUntil(event.target.value); setError(''); }} /></label>
            <label>{t('budgetLabel')} · 1–{MAX_ROUND_STARTS}<input type="number" value={limit} min={1} max={MAX_ROUND_STARTS} disabled={busy}
              onChange={event => { setPreview(undefined); setLimit(event.target.value); }} /></label>
          </div>
          {flows.some(flow => flow.state === 'draft' && flow.steps.some(step => step.agentId && step.requireApproval))
            && <label><input type="checkbox" checked={approveSteps} disabled={busy}
              onChange={event => { setPreview(undefined); setApprove(event.target.checked); }} />{t('approve')}</label>}
          <label><input type="checkbox" checked={continueIndependent} disabled={busy}
            onChange={event => { setPreview(undefined); setContinue(event.target.checked); }} />{t('branch')}</label>
        </>}
        {preview && <>
          <strong>{snapshot.project.name} · {preview.name} · {w('counts', preview.tasks.filter(item => item.steps.length).length, count)}</strong>
          <p>{preview.path}</p>
          <div className="wf-round-review" tabIndex={0}>
            {preview.tasks.map(task => <div key={task.workflowId}>
              <strong><bdi>{task.title}</bdi></strong>
              {task.after.length > 0 && <> · {p('after')} {task.after.map(id => preview.tasks.find(row => row.workflowId === id)?.title).join(', ')}</>}
              {!!task.steps.length && task.description && <p>{task.description}</p>}
              {!!task.steps.length && <ol>{task.steps.map(({ stage, instruction, profile, requireApproval, useWorktree }, i) =>
                <li key={i}>
                  {stage} · <bdi>{profile.name}</bdi> · {profile.kind}{profile.role && <> · {agentRoleName(profile.role, language)}</>}
                  {' · '}{profile.model ?? w('cliDefault')}{profile.effort && <> · {levelName(profile.effort, language)}</>}
                  {useWorktree && w('treeMark')}{requireApproval && <strong>{w('approveMark')}</strong>}
                  <p>{profile.access && <strong>{profileLabels[profile.access]} · </strong>}
                    {profileLabels.args} {profile.argumentCount}
                    {profile.browserOrigin && <> · {profileLabels.browser} {profile.browserOrigin}</>}
                    {profile.editMetadata && <> · {profileLabels.metadata}</>}</p>
                  {instruction && <p>{instruction}</p>}
                </li>)}</ol>}
              {task.boundary && <p>{task.boundary === 'done' || task.boundary === 'paused' ? w(task.boundary)
                : task.boundary === 'blocked' ? p('blocked') : t(task.boundary)}</p>}
            </div>)}
          </div>
          {count > 0 ? <>
            <p>{t('rights')}</p>
            {preview.tasks.some(task => task.steps.some(step => step.profile.access !== 'workspace')) && <strong>{t('outside')}</strong>}
            <strong>{t('budgetLabel')} ≤ {preview.limits.maxStarts} · {t('deadline')} {format(preview.limits.endAt)}</strong>
          </> : <p role="status">{t('none')}</p>}
        </>}
        <p>{t('costs')}</p>
        {preview?.waiting && <p role="status">
          {blocker && (blocker.kind !== usage?.kind || blocker.until !== usage?.until) &&
            <><strong>{t('usageLimit')} · {blocker.message}</strong>{' '}</>}
          {t(blocker?.until && blocker.until > Date.now() ? 'waitToReview' : 'refreshLimit')}
        </p>}
        {error && <p role="alert">{shownFailure(language, error)}</p>}
        <div className="wf-plan-tools">
          {preview?.waiting ? <button key="recheck" className="secondary-button" type="button" disabled={busy}
            onClick={() => void review(planning === 'remaining' ? status?.id : undefined)}>{t('reviewAgain')}</button>
            : preview ? <button key="start" className="primary-button" type="button" onClick={() => void apply()} disabled={busy || count === 0}>
            {t(planning === 'remaining' ? 'confirmRemaining' : 'start')}</button>
            : planning === 'new' && <button className="secondary-button" type="button" onClick={() => void review()}
              disabled={busy || !Number.isInteger(Number(limit)) || Number(limit) < 1 || Number(limit) > MAX_ROUND_STARTS}>{t('preview')}</button>}
          <button type="button" className="text-button" disabled={busy} onClick={close}>{w('cancel')}</button>
        </div>
      </>)}
  </section>;
}
