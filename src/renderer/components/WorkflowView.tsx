import { useUiLanguage } from '../ui-language';
import { deadlineError, workflowLabels } from './workflow-language';
import { activityText } from './activity-language';
import { deviceRunCopy } from './device-runs-language';
import { QUEUE_AT_LIMIT } from '../../shared/usage-limit';
import { limitDescription } from './UsageLimit';
import { usageLimitCopy } from './usage-limit-language';
import { FixedCardAgents } from './CardAgentChoice';
import { FlowWorkspaces } from './CardWorkspace';
import { AgentIdentity } from './AgentIdentity';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, GitBranch, Pause, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import type { Card, Column, ColumnEffort, ProjectSnapshot, Workflow, WorkflowStep } from '../../shared/types';
import type { QueueResults } from '../../shared/queue-results';
import { languageLocale, type LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import type { Mutate } from './shared';
import { WorkflowPlanner } from './WorkflowPlanner';
import { WorkflowManualReview, hasManualIssue, reviewedStep } from './WorkflowManualReview';
import { WorkflowPlanLibrary, waitingForTasks } from './WorkflowPlanLibrary';
import { workflowPlanLabels } from './workflow-plan-language';
import { levelName, levelNeedsProof, useCodexModels } from './AgentSetup';
import { WorkflowStepRows, stepColumn } from './WorkflowStepRows';
import { WorkflowRunEvidencePanel } from './WorkflowRunEvidencePanel';
import { WorkflowStepHaltpointControl } from './WorkflowStepHaltpointControl';
import { QueueResultsPanel } from './QueueResultsPanel';
import { QueueStartPreview } from './QueueStartPreview';
import { ProjectViewTabs, type PlanningView } from './ProjectViewTabs';
import { parseQueueDeadline, queueDurationHours } from '../../shared/queue-deadline';
import '../queue-preview.css';
import './workflow-workbench.css';

interface Props { registerLeaveGuard?: (guard: () => boolean) => () => void; snapshot: ProjectSnapshot; mutate: Mutate; openWorkflow?: { id: string; token: number } | null; openPlan?: { id: string; token: number } | null; queueCommand?: { text: string; token: number } | null; onQueueCommandHandled?: () => void; onOpenCard?: (cardId: string) => void; onOpenSession?: (sessionId: string) => void; onOpenWorktree?: (cardId: string, target: 'basis' | 'integration') => void; onNavigate?: (view: PlanningView) => void; language?: LanguagePreference }

export function workflowPauseCopy(reason: Workflow['pauseReason'], language: LanguagePreference = 'de'): { description: string; action: string } {
  const t = workflowLabels(language);
  if (reason === 'haltpoint') return { description: t('haltpoint'), action: t('resumeAfter') };
  if (reason === 'approval') return { description: t('approvalRequired'), action: t('approve') };
  if (reason === 'manual') return { description: t('manualPending'), action: t('complete') };
  if (reason === 'review') return { description: t('reviewPending'), action: t('restart') };
  if (reason === 'wireframe') return { description: t('wireframe'), action: t('resumeDesign') };
  return { description: t('pausedHint'), action: t('resume') };
}

/** What the button of a paused workflow does. */
export function workflowPauseAction(workflow: Workflow, language: LanguagePreference = 'de'): string {
  return workflow.limitWait ? usageLimitCopy(language).now : workflowPauseCopy(workflow.pauseReason, language).action;
}

export function workflowPauseDescription(workflow: Workflow, language: LanguagePreference = 'de'): string {
  const t = workflowLabels(language);
  if (workflow.limitWait) return limitDescription(language, workflow.limitWait);
  if (workflow.startError && /Team-(?:Absprache|Memory)/i.test(workflow.startError.message))
    return shownFailure(language, workflow.startError.message) + t('checkMemory');
  if (workflow.startError && (workflow.pauseReason === 'review' || workflow.pauseReason === 'manual'))
    return shownFailure(language, workflow.startError.message);
  return workflow.startError
    ? t('startError', shownFailure(language, workflow.startError.message))
    : workflowPauseCopy(workflow.pauseReason, language).description;
}

export function QueuePreview({ language: preference, cards, loading, error, skipBlocked = false }: { language?: LanguagePreference; cards: Card[]; loading: boolean; error: string | null; skipBlocked?: boolean }) {
  const currentLanguage = useUiLanguage();
  const language = preference ?? currentLanguage;
  const t = workflowLabels(language);
  return <div className="queue-preview" aria-label={t('candidates')}>
    <strong>{skipBlocked ? t('readyCandidates') : t('candidates')}</strong>
    {loading ? <p className="section-copy" role="status">{t('loading')}</p>
      : error ? <p className="inline-note" role="status">{shownFailure(language, error)}</p>
        : cards.length ? <ol>{cards.map((card) => <li key={card.id}>{card.title}</li>)}</ol>
          : <p className="section-copy">{skipBlocked ? t('blocked') : t('emptyQueue')}</p>}
    <p className="section-copy">{t('previewHint')}</p>
  </div>;
}

export function orderedStepColumns(columns: Column[], selectedIds: string[], previousSteps: WorkflowStep[] = []): Column[] {
  const previous = new Map(previousSteps.map((step, index) => [step.columnId, index]));
  return columns.filter((column) => selectedIds.includes(column.id)).sort((a, b) => {
    const first = previous.get(a.id);
    const second = previous.get(b.id);
    if (first !== undefined && second !== undefined) return first - second;
    if (first !== undefined) return -1;
    if (second !== undefined) return 1;
    return a.position - b.position;
  });
}

export function stepAgentId(column: Column, overrides: Record<string, string>): string | null {
  return (overrides[column.id] ?? column.agentId) || null;
}

export function stepsFromForm(
  columns: Column[], selectedIds: string[], previousSteps: WorkflowStep[],
  agentByColumn: Record<string, string>, modelByColumn: Record<string, string>,
  effortByColumn: Record<string, ColumnEffort | ''>, approvalIds: string[], worktreeIds: string[] = [],
  parallelIds: string[] = [],
  reviewIds: string[] = [],
): WorkflowStep[] {
  return orderedStepColumns(columns, selectedIds, previousSteps).map((column) => ({
    id: previousSteps.find((step) => step.columnId === column.id)?.id ?? crypto.randomUUID(),
    columnId: column.id,
    agentId: stepAgentId(column, agentByColumn),
    model: modelByColumn[column.id]?.trim() || null,
    effort: effortByColumn[column.id] || null,
    requireApproval: approvalIds.includes(column.id),
    useWorktree: Boolean(stepAgentId(column, agentByColumn)) && worktreeIds.includes(column.id),
    parallel: Boolean(stepAgentId(column, agentByColumn)) && worktreeIds.includes(column.id) && parallelIds.includes(column.id),
    qualityReview: Boolean(stepAgentId(column, agentByColumn)) && worktreeIds.includes(column.id) && reviewIds.includes(column.id),
  }));
}

export function WorkflowView({ snapshot, mutate, registerLeaveGuard, openWorkflow, openPlan, queueCommand, onQueueCommandHandled, onOpenCard, onOpenSession, onOpenWorktree, onNavigate, language: preference }: Props) {
  const plannerSection = useRef<HTMLDetailsElement>(null);
  const queueSection = useRef<HTMLDetailsElement>(null);
  useLayoutEffect(() => {
    if (queueSection.current && (snapshot.queue.state !== 'off' || queueCommand)) queueSection.current.open = true;
  }, [snapshot.project.id, snapshot.queue.state, queueCommand?.token]);
  useLayoutEffect(() => {
    if (openPlan && plannerSection.current) plannerSection.current.open = true;
  }, [openPlan?.token, openPlan?.id]);
  const currentLanguage = useUiLanguage();
  const language = preference ?? currentLanguage;
  const t = workflowLabels(language);
  const columns = useMemo(() => [...snapshot.columns].sort((a, b) => a.position - b.position), [snapshot.columns]);
  const hasTodoColumn = columns.some((column) => column.name.trim().toLocaleLowerCase('de-DE') === 'to do');
  const [showForm, setShowForm] = useState(false);
  const [editingWorkflowId, setEditingWorkflowId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [cardIds, setCardIds] = useState<string[]>([]);
  const [stepIds, setStepIds] = useState<string[]>([]);
  const [approvalIds, setApprovalIds] = useState<string[]>([]);
  const [worktreeIds, setWorktreeIds] = useState<string[]>([]);
  const [parallelIds, setParallelIds] = useState<string[]>([]);
  const [reviewIds, setReviewIds] = useState<string[]>([]);
  const [agentByColumn, setAgentByColumn] = useState<Record<string, string>>({});
  const [modelByColumn, setModelByColumn] = useState<Record<string, string>>({});
  const [effortByColumn, setEffortByColumn] = useState<Record<string, ColumnEffort | ''>>({});
  const [queueTemplateId, setQueueTemplateId] = useState(snapshot.queue.templateWorkflowId ?? '');
  const [queueHours, setQueueHours] = useState(0);
  const [queueUntilText, setQueueUntilText] = useState('');
  const [queueUntilError, setQueueUntilError] = useState('');
  const [queueStartRequest, setQueueStartRequest] = useState<{ projectId: string; templateId: string; hours: number; endAt?: string } | null>(null);
  const [skipWorkflowId, setSkipWorkflowId] = useState<string | null>(null);
  const [skipReason, setSkipReason] = useState('');
  const [deleteWorkflowId, setDeleteWorkflowId] = useState<string | null>(null);
  const [queuePreview, setQueuePreview] = useState<{ projectId: string; cards: Card[]; error: string | null } | null>(null);
  const [queueReport, setQueueReport] = useState<{ projectId: string; results: QueueResults | null; error: string | null } | null>(null);
  const [queueReportRetry, setQueueReportRetry] = useState(0);
  const skipWorkflow = snapshot.workflows.find((item) => item.id === skipWorkflowId);
  const skipCardTitle = snapshot.cards.find((item) => item.id === skipWorkflow?.cardIds[0])?.title ?? skipWorkflow?.name ?? t('unknown');
  const deleteWorkflow = snapshot.workflows.find((item) => item.id === deleteWorkflowId);

  useEffect(() => { setQueueTemplateId(snapshot.queue.templateWorkflowId ?? ''); }, [snapshot.project.id, snapshot.queue.templateWorkflowId]);
  useEffect(() => { setSkipWorkflowId(null); setSkipReason(''); setDeleteWorkflowId(null); setShowForm(false); setEditingWorkflowId(null); setQueueHours(0); setQueueUntilText(''); setQueueUntilError(''); setQueueStartRequest(null); }, [snapshot.project.id]);
  const closeQueueStart = useCallback(() => setQueueStartRequest(null), []);
  useEffect(() => {
    if (!queueCommand) return;
    try {
      const hours = queueDurationHours(queueCommand.text);
      const endAt = hours === null ? parseQueueDeadline(queueCommand.text) : undefined;
      setQueueHours(hours ?? -1); setQueueUntilText(endAt ? queueCommand.text : ''); setQueueUntilError('');
      if (queueTemplateId && hasTodoColumn && snapshot.queue.state !== 'running')
        setQueueStartRequest({ projectId: snapshot.project.id, templateId: queueTemplateId, hours: hours ?? 0, endAt });
      else setQueueUntilError(snapshot.queue.state === 'running' ? t('alreadyRunning') : t('routeRequired'));
    } catch (reason) { setQueueUntilError(deadlineError(reason, language)); }
    onQueueCommandHandled?.();
  }, [queueCommand?.token]);
  function openQueueStart() {
    try {
      const endAt = queueHours === -1 ? parseQueueDeadline(queueUntilText) : undefined;
      setQueueUntilError('');
      setQueueStartRequest({ projectId: snapshot.project.id, templateId: queueTemplateId, hours: endAt ? 0 : queueHours, endAt });
    } catch (reason) { setQueueUntilError(deadlineError(reason, language)); }
  }
  useEffect(() => {
    let active = true;
    const projectId = snapshot.project.id;
    void window.studio.queueCandidates(projectId).then(
      (cards) => { if (active) setQueuePreview({ projectId, cards, error: null }); },
      (error: unknown) => { if (active) setQueuePreview({ projectId, cards: [], error: error instanceof Error ? error.message : t('previewMissing') }); },
    );
    return () => { active = false; };
  }, [snapshot]);
  useEffect(() => {
    let active = true;
    const projectId = snapshot.project.id;
    void window.studio.queueResults(projectId).then(
      (results) => { if (active) setQueueReport({ projectId, results, error: null }); },
      (error: unknown) => { if (active) setQueueReport({ projectId, results: null, error: error instanceof Error ? error.message : t('resultsMissing') }); },
    );
    return () => { active = false; };
  }, [snapshot, queueReportRetry]);

  useEffect(() => { if (openWorkflow) document.getElementById(`workflow-${openWorkflow.id}`)?.scrollIntoView({ block: 'center' }); }, [openWorkflow?.id, openWorkflow?.token, snapshot.project.id]);

  function toggle(id: string, values: string[], update: (next: string[]) => void) {
    update(values.includes(id) ? values.filter((value) => value !== id) : [...values, id]);
  }

  function newDraft() {
    setEditingWorkflowId(null);
    setName('');
    setCardIds([]);
    setStepIds([]);
    setApprovalIds([]);
    setWorktreeIds([]);
    setParallelIds([]);
    setReviewIds([]);
    setAgentByColumn({});
    setModelByColumn({});
    setEffortByColumn({});
    setShowForm(true);
  }

  function editDraft(workflow: Workflow) {
    setEditingWorkflowId(workflow.id);
    setName(workflow.name);
    setCardIds([...workflow.cardIds]);
    setStepIds(workflow.steps.map((step) => step.columnId));
    setApprovalIds(workflow.steps.filter((step) => step.requireApproval).map((step) => step.columnId));
    setWorktreeIds(workflow.steps.filter((step) => step.useWorktree).map((step) => step.columnId));
    setParallelIds(workflow.steps.filter((step) => step.parallel).map((step) => step.columnId));
    setReviewIds(workflow.steps.filter((step) => step.qualityReview).map((step) => step.columnId));
    setAgentByColumn(Object.fromEntries(workflow.steps.map((step) => [step.columnId, step.agentId ?? ''])));
    setModelByColumn(Object.fromEntries(workflow.steps.map((step) => [step.columnId, step.model ?? ''])));
    setEffortByColumn(Object.fromEntries(workflow.steps.map((step) => [step.columnId, step.effort ?? ''])));
    setShowForm(true);
  }

  const codex = useCodexModels(showForm);
  const unprovenStep = columns.some((column) => {
    if (!stepIds.includes(column.id)) return false;
    const agentId = stepAgentId(column, agentByColumn);
    const saved = snapshot.workflows.find((workflow) => workflow.id === editingWorkflowId)?.steps.find((step) => step.columnId === column.id);
    return levelNeedsProof(snapshot.agents.find((agent) => agent.id === agentId), { model: modelByColumn[column.id] ?? '', effort: effortByColumn[column.id] ?? '' },
      saved && { agentId: saved.agentId, model: saved.model ?? null, effort: saved.effort ?? null }, codex.models, 'card-run', stepColumn(column, agentId));
  });

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const previousSteps = snapshot.workflows.find((workflow) => workflow.id === editingWorkflowId)?.steps ?? [];
    const steps = stepsFromForm(columns, stepIds, previousSteps, agentByColumn, modelByColumn, effortByColumn, approvalIds, worktreeIds, parallelIds, reviewIds);
    const created = editingWorkflowId
      ? await mutate(() => window.studio.updateDraftWorkflow({ id: editingWorkflowId, name: name.trim(), cardIds, steps }))
      : await mutate(() => window.studio.createWorkflow({ projectId: snapshot.project.id, name: name.trim(), cardIds, steps }));
    if (created) { setShowForm(false); setEditingWorkflowId(null); setName(''); setCardIds([]); setStepIds([]); setApprovalIds([]); setWorktreeIds([]); setParallelIds([]); setReviewIds([]); setAgentByColumn({}); setModelByColumn({}); setEffortByColumn({}); }
  }

  async function skipQueuedCard(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!skipWorkflowId) return;
    const result = await mutate(() => window.studio.skipQueuedCard({ projectId: snapshot.project.id, workflowId: skipWorkflowId, reason: skipReason }));
    if (result) { setSkipWorkflowId(null); setSkipReason(''); }
  }

  async function deleteDraftWorkflow() {
    if (!deleteWorkflowId || deleteWorkflow?.state !== 'draft') return;
    const result = await mutate(() => window.studio.deleteDraftWorkflow(deleteWorkflowId));
    if (result) setDeleteWorkflowId(null);
  }

  const queueWaitsForLimit = snapshot.queue.pauseReason?.startsWith(QUEUE_AT_LIMIT)
    && snapshot.workflows.some(workflow => workflow.id === snapshot.queue.activeWorkflowId && workflow.limitWait);
  const queueActions = (
      <div className="workflow-actions"><span>{snapshot.queue.state === 'running' ? t('runningHint') : snapshot.queue.state === 'paused' ? t('waitingHint') : t('offHint')}</span>
        {queueWaitsForLimit ? null : snapshot.queue.state !== 'running' ? <button className="primary-button small" type="button" disabled={!queueTemplateId || !hasTodoColumn} onClick={openQueueStart}><Play size={14} /> {snapshot.queue.state === 'paused' ? t('resumeQueue') : t('enableQueue')}</button> : <button className="secondary-button small" type="button" onClick={() => void mutate(() => window.studio.setProjectQueue({ projectId: snapshot.project.id, state: 'paused' }))}><Pause size={14} /> {t('pauseQueue')}</button>}
        {snapshot.queue.state !== 'off' ? <button className="secondary-button small" type="button" onClick={() => void mutate(() => window.studio.setProjectQueue({ projectId: snapshot.project.id, state: 'off' }))}>{t('disable')}</button> : null}
      </div>
  );

  return <div className="standard-page workflow-workbench">
    <ProjectViewTabs active="workflows" onNavigate={(view) => onNavigate?.(view)} disabled={!onNavigate} language={language} />
    <WorkflowPlanLibrary heading key={snapshot.project.id} snapshot={snapshot} mutate={mutate} language={language}
      registerLeaveGuard={registerLeaveGuard} onOpenCard={onOpenCard} onOpenSession={onOpenSession} onOpenWorktree={onOpenWorktree} pauseCopy={flow => ({
        action: workflowPauseAction(flow, language), description: workflowPauseDescription(flow, language),
      })} />
    <details ref={plannerSection} className="wf-planner-disclosure" key={'planner-' + snapshot.project.id}>
      <summary>{t('plan')}</summary>
      <WorkflowPlanner language={language} snapshot={snapshot} mutate={mutate} openPlan={openPlan} />
    </details>

    {skipWorkflowId ? <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSkipWorkflowId(null); }}><form className="dialog" onSubmit={(event) => void skipQueuedCard(event)}><div className="dialog-heading"><div><small>{t('queueDecision')}</small><h2>{t('skip')}</h2></div><button className="icon-button" type="button" onClick={() => setSkipWorkflowId(null)} aria-label={t('close')}>×</button></div><p><strong>{skipCardTitle}</strong></p><p>{t('skipInfo')}</p><label>{t('reason')}<textarea autoFocus required minLength={3} maxLength={500} rows={3} value={skipReason} onChange={(event) => setSkipReason(event.target.value)} placeholder={t('reasonHint')} /></label><div className="dialog-actions"><button className="secondary-button" type="button" onClick={() => setSkipWorkflowId(null)}>{t('cancel')}</button><button className="primary-button" type="submit" disabled={skipReason.trim().length < 3}>{t('skip')}</button></div></form></div> : null}
    {queueStartRequest?.projectId === snapshot.project.id ? <QueueStartPreview {...queueStartRequest} language={language} mutate={mutate} onClose={closeQueueStart} /> : null}
    {deleteWorkflow ? <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setDeleteWorkflowId(null); }}><div className="dialog" role="dialog" aria-modal="true" aria-label={t('deleteTitle')}><div className="dialog-heading"><div><small>{t('deleteHeading')}</small><h2>{t('deleteQuestion')}</h2></div><button className="icon-button" type="button" onClick={() => setDeleteWorkflowId(null)} aria-label={t('close')}>×</button></div><p><strong>{deleteWorkflow.name}</strong></p><p>{t('deleteHint')}</p><div className="dialog-actions"><button className="secondary-button" type="button" onClick={() => setDeleteWorkflowId(null)}>{t('cancel')}</button><button className="danger-button" type="button" onClick={() => void deleteDraftWorkflow()}>{t('deleteForever')}</button></div></div></div> : null}

    <details ref={queueSection} id="workflow-queue" key={snapshot.project.id} className="wf-queue-disclosure" aria-label={t('queue')}>
      <summary>{t('queue')} <span className={`state-badge ${snapshot.queue.state === 'off' ? 'draft' : snapshot.queue.state}`}>{snapshot.queue.state === 'running' ? t('active') : snapshot.queue.state === 'paused' ? t('paused') : t('off')}</span></summary>
      <section className="workflow-card">
        <p>{t('queueHint')}</p>
        {snapshot.queue.state === 'running' && queueActions}
      <label className="field-label">{t('route')}<select value={queueTemplateId} disabled={snapshot.queue.state === 'running' || Boolean(snapshot.queue.activeWorkflowId)} onChange={(event) => setQueueTemplateId(event.target.value)}><option value="">{t('chooseRoute')}</option>{snapshot.workflows.filter((workflow) => !workflow.plan && workflow.id !== snapshot.queue.activeWorkflowId).map((workflow) => <option key={workflow.id} value={workflow.id}>{workflow.name}</option>)}</select></label>
      <label className="field-label">{t('stopAfter')}<select value={queueHours} disabled={snapshot.queue.state === 'running'} onChange={(event) => { setQueueHours(Number(event.target.value)); setQueueUntilError(''); }}><option value={0}>{t('unlimited')}</option><option value={1}>{t('hour')}</option><option value={4}>{t('fourHours')}</option><option value={8}>{t('eightHours')}</option><option value={-1}>{t('setTime')}</option></select></label>
      {queueHours === -1 && snapshot.queue.state !== 'running' ? <label className="field-label">{t('until')}<input value={queueUntilText} onChange={(event) => { setQueueUntilText(event.target.value); setQueueUntilError(''); }} placeholder={t('exampleTime')} aria-describedby="queue-until-help" /><small id="queue-until-help">{t('timeHint')}</small></label> : null}
      {queueUntilError ? <p className="inline-error" role="alert">{queueUntilError}</p> : null}
      {snapshot.queue.state === 'running' ? <p className="section-copy" role="status">{snapshot.queue.runUntil ? t('cutoff', new Date(snapshot.queue.runUntil).toLocaleString(languageLocale(language))) : t('noDeadline')} {t(snapshot.queue.requestStopAtDeadline ? 'deadlineStopHint' : 'noInterrupt')}</p> : <p className="section-copy">{t('duration')}</p>}
      <label className="queue-policy"><input type="checkbox" checked={snapshot.queue.continueBlocked === true} disabled={snapshot.queue.state === 'running'} onChange={(event) => { const enabled = event.currentTarget.checked; void mutate(() => window.studio.setQueueContinueBlocked({ projectId: snapshot.project.id, enabled })); }} /><span>{t('continueBlocked')}</span></label>
      <label className="queue-policy"><input type="checkbox" checked={snapshot.queue.autoResumeIdle === true} disabled={snapshot.queue.state === 'running'} onChange={(event) => { const enabled = event.currentTarget.checked; void mutate(() => window.studio.setQueueAutoResumeIdle({ projectId: snapshot.project.id, enabled })); }} /><span>{t('autoNetwork')}</span></label>
      <label className="queue-policy"><input type="checkbox" checked={snapshot.queue.autoResumeAfterRestart === true} disabled={snapshot.queue.state === 'running'} onChange={(event) => { const enabled = event.currentTarget.checked; void mutate(() => window.studio.setQueueAutoResumeAfterRestart({ projectId: snapshot.project.id, enabled })); }} /><span>{t('autoRestart')}</span></label>
      <label className="queue-policy"><input type="checkbox" checked={snapshot.queue.autoTest === true} disabled={snapshot.queue.state === 'running'} onChange={(event) => { const enabled = event.currentTarget.checked; void mutate(() => window.studio.setQueueAutoTest({ projectId: snapshot.project.id, enabled, confirm: enabled })); }} /><span>{t('autoTest')}</span></label>
      <label className="queue-policy"><input type="checkbox" checked={snapshot.queue.autoQa === true} disabled={snapshot.queue.state === 'running'} onChange={(event) => { const enabled = event.currentTarget.checked; void mutate(() => window.studio.setQueueAutoQa({ projectId: snapshot.project.id, enabled, confirm: enabled })); }} /><span>{t('autoPreview')}</span></label>
      <label className="queue-policy"><input type="checkbox" checked={snapshot.queue.autoApproveRouteSteps === true} disabled={snapshot.queue.state === 'running'} onChange={(event) => { const enabled = event.currentTarget.checked; if (enabled && !window.confirm(t('preapproveQuestion'))) { event.currentTarget.checked = false; return; } void mutate(() => window.studio.setQueueAutoApproveRouteSteps({ projectId: snapshot.project.id, enabled, confirm: enabled })); }} /><span>{t('preapprove')}</span></label>
      <label className="queue-policy"><input type="checkbox" checked={snapshot.queue.autoIntegrateUnreviewed === true} disabled={snapshot.queue.state === 'running'} onChange={(event) => { const enabled = event.currentTarget.checked; if (enabled && !window.confirm(t('integrateQuestion'))) { event.currentTarget.checked = false; return; } void mutate(() => window.studio.setQueueAutoIntegrateUnreviewed({ projectId: snapshot.project.id, enabled, confirm: enabled })); }} /><span>{t('integrate')}</span></label>
      <p className="section-copy">{t('testsHint')}</p>
      <p className="section-copy">{t('browserHint')}</p>
      <p className="section-copy">{t('resumeHint')}</p>
      <p className="section-copy">{t('completedHint', snapshot.queue.completedCount)}</p>
      <QueuePreview language={language} cards={queuePreview?.projectId === snapshot.project.id ? queuePreview.cards : []} loading={queuePreview?.projectId !== snapshot.project.id} error={queuePreview?.projectId === snapshot.project.id ? queuePreview.error : null} skipBlocked={snapshot.queue.continueBlocked === true} />
      {!hasTodoColumn ? <p className="inline-note" role="status">{t('requiresTodo')}</p> : null}
      {snapshot.queue.activeWorkflowId ? <p className="section-copy">{t('activeRoute')} <a href={`#workflow-${snapshot.queue.activeWorkflowId}`}>{snapshot.workflows.find((workflow) => workflow.id === snapshot.queue.activeWorkflowId)?.name ?? t('openWorkflow')}</a>{t('reviewInterrupted')}</p> : null}
      {snapshot.queue.pauseReason ? <p className="inline-note" role="status">{shownFailure(language, snapshot.queue.pauseReason)}</p> : null}
      {snapshot.queue.state !== 'running' && snapshot.queue.activeWorkflowId && snapshot.workflows.find((item) => item.id === snapshot.queue.activeWorkflowId)?.state === 'paused' ? <div className="workflow-actions"><span>{t('skipBlocked')}</span><button className="secondary-button small" type="button" onClick={() => setSkipWorkflowId(snapshot.queue.activeWorkflowId)}>{t('skipActive')}</button></div> : null}
        {snapshot.queue.state !== 'running' && queueActions}
      <QueueResultsPanel results={queueReport?.projectId === snapshot.project.id ? queueReport.results : null} error={queueReport?.projectId === snapshot.project.id ? queueReport.error : null} onRetry={() => setQueueReportRetry((value) => value + 1)} onOpenCard={onOpenCard} onOpenSession={onOpenSession} />
      </section>
    </details>

    <div className="workflow-list-heading"><h3>{t('saved')}</h3><span>{snapshot.workflows.length}</span>
      <button className="secondary-button" type="button" onClick={newDraft}>
        <Plus size={16} />{t('manual')}</button>
    </div>
    {snapshot.workflows.length > 0 && <div className="workflow-list">{[...snapshot.workflows].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((workflow) => <article className={openWorkflow?.id === workflow.id ? 'workflow-card search-target' : 'workflow-card'} id={`workflow-${workflow.id}`} tabIndex={-1} key={workflow.id}><div className="workflow-card-top"><div><span className="workflow-kicker"><GitBranch size={14} /> {t('workflow')}</span><h3>{workflow.name}</h3><p>{t('counts', workflow.cardIds.length, workflow.steps.length)}</p></div><span className={`state-badge ${workflow.slotWait ? 'draft' : workflow.state}`}>{workflow.slotWait ? activityText[language].slotWait : workflow.state === 'running' ? t('running') : workflow.queueSkip ? t('skipped') : workflow.state === 'paused' ? t('paused') : workflow.state === 'done' ? t('done') : workflow.state === 'cancelled' ? t('cancelled') : t('draft')}</span></div><div className="workflow-route">{workflow.steps.map((step, index) => {
      const agent = snapshot.agents.find((item) => item.id === step.agentId);
      return <div className={index === workflow.currentStep && workflow.state === 'paused' ? 'route-step paused' : index === workflow.currentStep && workflow.state === 'running' ? 'route-step current' : 'route-step'} aria-current={index === workflow.currentStep && (workflow.state === 'paused' || workflow.state === 'running') ? 'step' : undefined} key={step.id}><span className="route-number">{index + 1}</span><span><strong>{columns.find((column) => column.id === step.columnId)?.name ?? t('removedColumn')}</strong><small>{agent ? <AgentIdentity agent={agent} /> : t('noAgent')}{step.model ? ` · ${step.model}` : ''}{step.effort ? ` · ${levelName(step.effort, language)}` : ''}{step.useWorktree ? t('treeMark') : ''}{step.parallel ? t('parallelMark') : ''}{step.qualityReview ? t('reviewMark') : ''}{step.requireApproval ? t('approveMark') : ''}{workflow.plan?.instructions[index] && <span className="wf-plan-instruction">{workflow.plan.instructions[index]}</span>}{index === workflow.currentStep && workflow.state === 'paused' ? t('pausedMark') : ''}</small></span>{index < workflow.steps.length - 1 ? <ArrowRight size={16} /> : null}</div>;
    })}</div>
    <FixedCardAgents language={language} snapshot={snapshot} workflow={workflow} />
    <FlowWorkspaces language={language} snapshot={snapshot} workflow={workflow} />
    {workflow.plan && (workflow.state === 'draft' || workflow.state === 'paused') &&
      <WorkflowManualReview snapshot={snapshot} flow={workflow} language={language} mutate={mutate} />}
    <div className="workflow-actions"><span>{workflow.state === 'cancelled' ? t('cancelled') + ' · ' + new Date(workflow.updatedAt).toLocaleString(languageLocale(language)) : workflow.queueSkip ? t('skippedAt', new Date(workflow.queueSkip.at).toLocaleString(languageLocale(language)), workflow.queueSkip.reason) : workflow.state === 'paused' ? workflowPauseDescription(workflow, language) : workflow.state === 'draft' ? hasManualIssue(snapshot, workflow) || waitingForTasks(workflow, snapshot.workflows).length ? workflowPlanLabels(language)('blocked') : t('ready') : workflow.state === 'running' ? (workflow.slotWait ? `${deviceRunCopy(language).reasons[workflow.slotWait]} · ` : '') + t('workflowProgress', Math.min(workflow.currentStep + 1, workflow.steps.length), workflow.steps.length) : t('completeHint')}</span>{workflow.state === 'running' ? <button className="secondary-button small" type="button" onClick={() => void mutate(() => window.studio.setWorkflowState({ id: workflow.id, state: 'paused' }))}><Pause size={14} /> {t('pause')}</button> : (workflow.state === 'draft' || workflow.state === 'paused') && !workflow.queueSkip ? <button key={workflow.cardReview?.stamp} className="primary-button small" type="button" disabled={hasManualIssue(snapshot, workflow) || waitingForTasks(workflow, snapshot.workflows).length > 0} onClick={() => void mutate(() => window.studio.setWorkflowState({ id: workflow.id, state: 'running', expected: reviewedStep(workflow) }))}><Play size={14} /> {workflow.state === 'paused' ? workflowPauseAction(workflow, language) : t('start')}</button> : null}{workflow.state === 'draft' && !workflow.plan ? <button className="secondary-button small" type="button" onClick={() => editDraft(workflow)}><Pencil size={14} /> {t('edit')}</button> : null}{workflow.state === 'draft' && !workflow.plan ? <button className="secondary-button small" type="button" onClick={() => setDeleteWorkflowId(workflow.id)}><Trash2 size={14} /> {t('delete')}</button> : null}</div><WorkflowStepHaltpointControl workflow={workflow} columns={columns} mutate={mutate} /><WorkflowRunEvidencePanel projectId={snapshot.project.id} workflow={workflow} columns={columns} onOpenCard={onOpenCard} onOpenSession={onOpenSession} /></article>)}</div>}

    {showForm ? <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowForm(false); }}><form className="dialog wide" onSubmit={(event) => void create(event)}><div className="dialog-heading"><div><small>{t('newRoute')}</small><h2>{editingWorkflowId ? t('editWorkflow') : t('createTitle')}</h2></div><button className="icon-button" type="button" onClick={() => setShowForm(false)} aria-label={t('close')}>×</button></div><label>{t('name')}<input autoFocus required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} placeholder={t('nameHint')} /></label><div className="form-section"><strong>{t('cards')}</strong><p>{t('selectCards')}</p><div className="option-grid">{snapshot.cards.length ? snapshot.cards.map((card) => <label className="check-option" key={card.id}><input type="checkbox" checked={cardIds.includes(card.id)} onChange={() => toggle(card.id, cardIds, setCardIds)} /><span>{card.title}</span></label>) : <span className="field-help">{t('firstCard')}</span>}</div></div><div className="form-section"><strong>{t('steps')}</strong><p>{t('stepHelp')} {editingWorkflowId ? t('append') : t('initialOrder')}</p>{editingWorkflowId && stepIds.length ? <p className="inline-note">{t('order')} {orderedStepColumns(columns, stepIds, snapshot.workflows.find((workflow) => workflow.id === editingWorkflowId)?.steps).map((column) => column.name).join(' → ')}</p> : null}<WorkflowStepRows language={language} columns={columns} agents={snapshot.agents} selectedIds={stepIds} approvalIds={approvalIds} worktreeIds={worktreeIds} parallelIds={parallelIds} reviewIds={reviewIds} agentByColumn={agentByColumn} modelByColumn={modelByColumn} effortByColumn={effortByColumn} codex={codex} toggleStep={(id) => toggle(id, stepIds, setStepIds)} toggleApproval={(id) => toggle(id, approvalIds, setApprovalIds)} toggleWorktree={(id) => { toggle(id, worktreeIds, setWorktreeIds); if (worktreeIds.includes(id)) { setParallelIds((old) => old.filter((item) => item !== id)); setReviewIds((old) => old.filter((item) => item !== id)); } }} toggleParallel={(id) => { toggle(id, parallelIds, setParallelIds); if (!parallelIds.includes(id)) setReviewIds((old) => old.filter((item) => item !== id)); }} toggleReview={(id) => toggle(id, reviewIds, setReviewIds)} changeAgent={(id, agentId) => { setAgentByColumn((old) => ({ ...old, [id]: agentId })); setModelByColumn((old) => ({ ...old, [id]: '' })); setEffortByColumn((old) => ({ ...old, [id]: '' })); setWorktreeIds((old) => old.filter((item) => item !== id)); setParallelIds((old) => old.filter((item) => item !== id)); setReviewIds((old) => old.filter((item) => item !== id)); }} changeModel={(id, model) => setModelByColumn((old) => ({ ...old, [id]: model }))} changeEffort={(id, effort) => setEffortByColumn((old) => ({ ...old, [id]: effort }))} /></div><div className="dialog-actions"><button className="secondary-button" type="button" onClick={() => setShowForm(false)}>{t('cancel')}</button><button className="primary-button" type="submit" disabled={cardIds.length === 0 || stepIds.length === 0 || unprovenStep}>{editingWorkflowId ? t('save') : t('add')}</button></div></form></div> : null}
  </div>;
}
