import { useUiLanguage } from '../ui-language';
import { deadlineError, workflowLabels } from './workflow-language';
import { activityText } from './activity-language';
import { deviceRunCopy } from './device-runs-language';
import { onlyWaitingForSlot, workflowPauseAction, workflowPauseDescription } from './workflow-pause';
import { QueueSwitchDialog, runningQueueCards } from './QueueSwitch';
import { queueSwitchText } from './queue-switch-language';
import { canOnlyRead } from '../../shared/phase-rules';
import { isQueueRoute } from '../../shared/queue-route';
import { stepCardAdoption } from '../../shared/workflow-evidence';
import { queueWorkflowIds, waitsForALook, type QueueOutlook } from '../../shared/queue-cards';
import { queueStoppedAtLimit } from '../../shared/usage-limit';
import { FixedCardAgents } from './CardAgentChoice';
import { FlowWorkspaces } from './CardWorkspace';
import { AgentIdentity } from './AgentIdentity';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, GitBranch, Pause, Pencil, Play, Plus, Trash2, X } from 'lucide-react';
import type { Column, ColumnEffort, ProjectSnapshot, Workflow, WorkflowStep } from '../../shared/types';
import type { QueueResults } from '../../shared/queue-results';
import { languageLocale, type LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { useEscape } from '../use-escape';
import type { Mutate } from './shared';
import { WorkflowPlanner } from './WorkflowPlanner';
import { WorkflowManualReview, hasManualIssue, reviewedStep } from './WorkflowManualReview';
import { WorkflowPlanLibrary, waitingForTasks } from './WorkflowPlanLibrary';
import { workflowPlanLabels } from './workflow-plan-language';
import { levelName, levelNeedsProof, useCodexModels } from './AgentSetup';
import { useWorkflowGit } from './use-workflow-git';
import { WorkflowDraftDialog } from './WorkflowDraftDialog';
import { useWorkflowProfiles } from './use-workflow-profiles';
import { useWorkflowCards, type TaskCardSelection } from './ConversationPlan';
import { WorkflowStepRows, stepColumn } from './WorkflowStepRows';
import { WorkflowRunEvidencePanel } from './WorkflowRunEvidencePanel';
import { WorkflowStepCards, revealWorkflowStep } from './WorkflowStepCards';
import { workflowStepProgress } from '../workflow-step-progress';
import { openRefusal } from '../review-refusal';
import { RefusalWays, ReviewRefusal } from './ReviewRefusal';
import { WorkflowDraftCards } from './WorkflowDraftCards';
import { WorkflowStepHaltpointControl } from './WorkflowStepHaltpointControl';
import { QueueResultsPanel } from './QueueResultsPanel';
import { QueueNextCards, QueueTakenCards, QueueWidthField } from './QueueCards';
import { QueueStartPreview } from './QueueStartPreview';
import { queueCardsText } from './queue-cards-language';
import { parseQueueDeadline, queueDurationHours } from '../../shared/queue-deadline';
import '../queue-preview.css';
import './workflow-workbench.css';

interface Props { registerLeaveGuard?: (guard: () => boolean) => () => void; snapshot: ProjectSnapshot; mutate: Mutate; openWorkflow?: { id: string; token: number; fromCardId?: string } | null; openPlan?: { id: string; token: number } | null; queueCommand?: { text: string; token: number } | null; onQueueCommandHandled?: () => void; onOpenCard?: (cardId: string) => void; onQuestion?: (id: string) => void; onOpenSession?: (sessionId: string) => void; onOpenWorktree?: (cardId: string, target: 'basis' | 'integration') => void;
  onShowProject?: () => void;
  onOpenProfile?: (workflowId: string, agentId?: string) => void;
  onOpenStepSession?: (sessionId: string, workflowId: string) => void;
  onOpenStepCard?: (cardId: string, workflowId: string, target?: 'integration') => void; language?: LanguagePreference }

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

/** The sentence that matters stays in sight beside its switch. The long version opens on request. */
function QueueRule({ short, children, all }: { short: string; children: string; all?: boolean }) {
  return <details className={all ? 'queue-rule is-general' : 'queue-rule'}><summary>{short}</summary><p>{children}</p></details>;
}

export function WorkflowView({ snapshot, mutate, registerLeaveGuard, openWorkflow, openPlan, queueCommand, onQueueCommandHandled, onOpenCard, onQuestion, onOpenSession, onOpenWorktree, onOpenStepCard, onOpenStepSession, onShowProject, onOpenProfile, language: preference }: Props) {
  const plannerSection = useRef<HTMLDetailsElement>(null);
  const queueSection = useRef<HTMLDetailsElement>(null);
  const [rulesProject, setRulesProject] = useState<string>();
  // The disabled queue has no live summary. Its hidden preview can otherwise
  // block unrelated work on synchronous Git checks on every board update.
  const readQueue = snapshot.queue.state !== 'off' || rulesProject === snapshot.project.id;
  useLayoutEffect(() => {
    if (queueSection.current && (snapshot.queue.state !== 'off' || queueCommand)) queueSection.current.open = true;
    setRulesProject(queueSection.current?.open ? snapshot.project.id : undefined);
  }, [snapshot.project.id, snapshot.queue.state, queueCommand?.token]);
  useLayoutEffect(() => {
    if (openPlan && plannerSection.current) plannerSection.current.open = true;
  }, [openPlan?.token, openPlan?.id]);
  const currentLanguage = useUiLanguage();
  const language = preference ?? currentLanguage;
  const t = workflowLabels(language);
  const draftNames = useMemo(() => new Map(snapshot.cards
    .filter(card => !card.archivedAt && card.projectId === snapshot.project.id)
    .map(card => [card.id, card.title])), [snapshot.cards, snapshot.project.id]);
  const columns = useMemo(() => [...snapshot.columns].sort((a, b) => a.position - b.position), [snapshot.columns]);
  const hasTodoColumn = columns.some((column) => column.name.trim().toLocaleLowerCase('de-DE') === 'to do');
  const [showForm, setShowForm] = useState(false);
  const [fromPlan, setFromPlan] = useState<TaskCardSelection>();
  const [savedDraft, setSavedDraft] = useState<{ projectId: string; id: string }>();
  useEffect(() => {
    if (!savedDraft || showForm) return;
    if (savedDraft.projectId === snapshot.project.id) {
      const row = document.getElementById('workflow-' + savedDraft.id);
      if (!row) return;
      row.focus({ preventScroll: true });
      row.scrollIntoView?.({ block: 'center' });
    }
    setSavedDraft(undefined);
  }, [savedDraft, showForm, snapshot.project.id, snapshot.workflows]);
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
  // In a chosen Roblox game only one card works at a time, whatever a step allows. Until that is known, nothing is promised.
  const [inTurns, setInTurns] = useState(true), team = Boolean(snapshot.team);
  useEffect(() => {
    setInTurns(true);
    if (!showForm || team) return;
    let active = true;
    void Promise.resolve(window.studio.projectStudio?.({ projectId: snapshot.project.id, look: false }))
      .then(known => { if (active) setInTurns(Boolean(known?.place)); }, () => undefined);
    return () => { active = false; };
  }, [showForm, team, snapshot.project.id]);
  const [queueTemplateId, setQueueTemplateId] = useState(snapshot.queue.templateWorkflowId ?? '');
  const [queueHours, setQueueHours] = useState(0);
  const [queueUntilText, setQueueUntilText] = useState('');
  const [queueUntilError, setQueueUntilError] = useState('');
  const [queueStartRequest, setQueueStartRequest] = useState<{ projectId: string; templateId: string; hours: number; endAt?: string } | null>(null);
  const [skipWorkflowId, setSkipWorkflowId] = useState<string | null>(null);
  const [skipReason, setSkipReason] = useState('');
  const [deleteWorkflowId, setDeleteWorkflowId] = useState<string | null>(null);
  const [outlookAnswer, setOutlookAnswer] = useState<{ projectId: string; outlook: QueueOutlook | null; error: string | null } | null>(null);
  const outlook = outlookAnswer?.projectId === snapshot.project.id ? outlookAnswer.outlook : null;
  const severalCards = (outlook?.width.cards ?? 1) > 1;
  const activeIds = queueWorkflowIds(snapshot.queue);
  const [queueReport, setQueueReport] = useState<{ projectId: string; results: QueueResults | null; error: string | null } | null>(null);
  const [queueReportRetry, setQueueReportRetry] = useState(0);
  const skipWorkflow = snapshot.workflows.find((item) => item.id === skipWorkflowId);
  const skipCardTitle = snapshot.cards.find((item) => item.id === skipWorkflow?.cardIds[0])?.title ?? skipWorkflow?.name ?? t('unknown');
  const deleteWorkflow = snapshot.workflows.find((item) => item.id === deleteWorkflowId);
  useEscape(skipWorkflowId !== null || deleteWorkflow !== undefined, () => { setShowForm(false); setSkipWorkflowId(null); setDeleteWorkflowId(null); });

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
    if (!readQueue) { setOutlookAnswer(null); return; }
    let active = true;
    const projectId = snapshot.project.id;
    void window.studio.queueOutlook(projectId).then(
      (value) => { if (active) setOutlookAnswer({ projectId, outlook: value, error: null }); },
      (error: unknown) => { if (active) setOutlookAnswer({ projectId, outlook: null, error: error instanceof Error ? error.message : t('previewMissing') }); },
    );
    return () => { active = false; };
  }, [snapshot, readQueue]);
  useEffect(() => {
    if (!readQueue) { setQueueReport(null); return; }
    let active = true;
    const projectId = snapshot.project.id;
    void window.studio.queueResults(projectId).then(
      (results) => { if (active) setQueueReport({ projectId, results, error: null }); },
      (error: unknown) => { if (active) setQueueReport({ projectId, results: null, error: error instanceof Error ? error.message : t('resultsMissing') }); },
    );
    return () => { active = false; };
  }, [snapshot, queueReportRetry, readQueue]);

  useEffect(() => {
    if (!openWorkflow) return;
    const card = document.getElementById(`workflow-${openWorkflow.id}`);
    if (!card) return;
    if (openWorkflow.fromCardId) {
      const row = Array.from(card.querySelectorAll<HTMLButtonElement>('.wf-draft-cards button[data-card-id]'))
        .find(button => button.dataset.cardId === openWorkflow.fromCardId);
      if (row) {
        const more = row.closest('details');
        if (more) more.open = true;
        row.focus({ preventScroll: true });
        row.scrollIntoView?.({ block: 'center' });
        return;
      }
    }
    card.focus({ preventScroll: true });
    revealWorkflowStep(card);
  }, [openWorkflow?.id, openWorkflow?.token, openWorkflow?.fromCardId, snapshot.project.id]);

  function toggle(id: string, values: string[], update: (next: string[]) => void) {
    update(values.includes(id) ? values.filter((value) => value !== id) : [...values, id]);
  }

  function newDraft(selection?: TaskCardSelection) {
    setFromPlan(selection);
    setEditingWorkflowId(null);
    setName(selection ? snapshot.project.name.slice(0, 100) : '');
    setCardIds(selection?.cardIds ?? []);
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

  useWorkflowCards({ projectId: snapshot.project.id }, selection => {
    if (!snapshot.team) newDraft(selection);
  });

  function editDraft(workflow: Workflow) {
    setFromPlan(undefined);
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
  const listed = snapshot.workflows.filter(item => !isQueueRoute(item));
  const { programs, advice } = useWorkflowProfiles(snapshot, listed, showForm, language);
  const unavailable = showForm && !snapshot.team ? columns.filter(column => stepIds.includes(column.id))
    .map(column => snapshot.agents.find(agent => agent.id === stepAgentId(column, agentByColumn)))
    .find(agent => agent && (!agent.enabled || programs.status(agent) === 'missing' || programs.status(agent) === 'unresolved')) : undefined;
  const unprovenStep = columns.some((column) => {
    if (!stepIds.includes(column.id)) return false;
    const agentId = stepAgentId(column, agentByColumn);
    const saved = snapshot.workflows.find((workflow) => workflow.id === editingWorkflowId)?.steps.find((step) => step.columnId === column.id);
    return levelNeedsProof(snapshot.agents.find((agent) => agent.id === agentId), { model: modelByColumn[column.id] ?? '', effort: effortByColumn[column.id] ?? '' },
      saved && { agentId: saved.agentId, model: saved.model ?? null, effort: saved.effort ?? null }, codex.models, 'card-run', stepColumn(column, agentId));
  });

  const previousSteps = editingWorkflowId ? snapshot.workflows.find(flow => flow.id === editingWorkflowId)?.steps ?? [] : [];
  const order = showForm ? orderedStepColumns(columns, stepIds, previousSteps) : [];
  const reviewer = order.find(column => reviewIds.includes(column.id));
  const precedingAgents = reviewer ? order.slice(0, -1).map(column => stepAgentId(column, agentByColumn)).filter(Boolean) : [];
  const reviewProblem = !reviewer ? undefined : reviewer !== order.at(-1) ? t('reviewLast') :
    !precedingAgents.length ? t('reviewAfterWork') : precedingAgents.includes(stepAgentId(reviewer, agentByColumn)) ? t('reviewSeparate') : undefined;

  async function create() {
    const steps = stepsFromForm(columns, stepIds, previousSteps, agentByColumn, modelByColumn, effortByColumn, approvalIds, worktreeIds, parallelIds, reviewIds);
    // Keep the refresh, but deliver a rejected save to the open form. A
    // separate app banner would cover its controls on short screens.
    const result = await mutate(async () => {
      try {
        const created = editingWorkflowId
          ? await window.studio.updateDraftWorkflow({ id: editingWorkflowId, name: name.trim(), cardIds, steps })
          : await window.studio.createWorkflow({ projectId: snapshot.project.id, name: name.trim(), cardIds, steps,
            ...(fromPlan?.cardIds.some(id => cardIds.includes(id)) && { taskPlanId: fromPlan.planId }) });
        return { created };
      } catch (reason) { return { reason }; }
    });
    if (result && 'reason' in result) throw result.reason;
    const created = result?.created;
    if (created?.id) { git.select(created.id); setSavedDraft({ projectId: snapshot.project.id, id: created.id }); }
    if (created) { setShowForm(false); setEditingWorkflowId(null); setName(''); setCardIds([]); setStepIds([]); setApprovalIds([]); setWorktreeIds([]); setParallelIds([]); setReviewIds([]); setAgentByColumn({}); setModelByColumn({}); setEffortByColumn({}); }
    return !!created;
  }

  async function skipQueuedCard(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!skipWorkflowId) return;
    const result = await mutate(() => window.studio.skipQueuedCard({ projectId: snapshot.project.id, workflowId: skipWorkflowId, reason: skipReason }));
    if (result) { setSkipWorkflowId(null); setSkipReason(''); }
  }

  function openRules() {
    const rules = queueSection.current!;
    rules.open = true;
    rules.scrollIntoView({ block: 'start' });
    rules.querySelector('summary')!.focus();
  }

  async function deleteDraftWorkflow() {
    if (!deleteWorkflowId || deleteWorkflow?.state !== 'draft') return;
    const result = await mutate(() => window.studio.deleteDraftWorkflow(deleteWorkflowId));
    if (result) setDeleteWorkflowId(null);
  }

  const [switchOpen, setSwitchOpen] = useState(false);
  const q = queueSwitchText.speak(language);
  const git = useWorkflowGit(snapshot, listed, showForm, language);
  const queueWaitsForLimit = queueStoppedAtLimit(snapshot.queue.pauseReason)
    && snapshot.workflows.some(workflow => activeIds.includes(workflow.id) && workflow.limitWait);
  const queueActions = (
      <div className="workflow-actions"><span>{snapshot.queue.state === 'running' ? t('runningHint') : snapshot.queue.state === 'paused' ? t('waitingHint') : t('offHint')}</span>
        {queueWaitsForLimit ? null : snapshot.queue.state !== 'running' ? <button className="primary-button small" type="button" disabled={!queueTemplateId || !hasTodoColumn} onClick={openQueueStart}><Play size={14} /> {snapshot.queue.state === 'paused' ? t('resumeQueue') : t('enableQueue')}</button> : <button className="secondary-button small" type="button" onClick={() => void mutate(() => window.studio.setProjectQueue({ projectId: snapshot.project.id, state: 'paused' }))}><Pause size={14} /> {t('pauseQueue')}</button>}
        {snapshot.queue.state !== 'off' ? <button className="secondary-button small" type="button" onClick={() => void mutate(() => window.studio.setProjectQueue({ projectId: snapshot.project.id, state: 'off' }))}>{t('disable')}</button> : null}
      </div>
  );

  // Keep the open route in view. A separate queue that is already on or
  // paused stays first so the person can always find its stop controls.
  const sorted = [...listed].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const localSteps = snapshot.team || snapshot.queue.state !== 'off' ? [] : sorted.filter(flow =>
    flow.projectId === snapshot.project.id && !flow.plan && !flow.adoptedAt && !flow.queueHold && !flow.queueSkip && !flow.queueReturned &&
    (flow.stepCards?.length ?? flow.cardIds.length) > 1);
  const canReviewStep = !!(onOpenStepCard || onOpenWorktree);
  const current = localSteps.find(flow => flow.id === openWorkflow?.id)
    ?? localSteps.find(flow => flow.state === 'paused' || flow.state === 'running')
    ?? localSteps.find(flow => flow.state === 'done' && flow.stepCards?.some(row => snapshot.finishedRuns?.[row.cardId]) &&
      workflowStepProgress(snapshot, flow, canReviewStep)?.needsReview)
    ?? localSteps.find(flow => flow.state === 'draft')
    ?? localSteps.find(flow => flow.state === 'done' && flow.stepCards?.every(stepCardAdoption));
  const remaining = current ? sorted.filter(flow => flow.id !== current.id) : sorted;

  function renderWorkflow(workflow: Workflow) {
    const stepSession = onOpenStepSession ? (id: string) => onOpenStepSession(id, workflow.id) : onOpenSession;
    const stepCard = onOpenStepCard ? (id: string) => {
      if (snapshot.cards.some(card => card.id === id && !card.archivedAt)) onOpenStepCard(id, workflow.id);
      else onOpenCard?.(id);
    } : onOpenCard;
    const progress = workflowStepProgress(snapshot, workflow, canReviewStep);
    const help = !git.blocked(workflow) && !progress?.next && !hasManualIssue(snapshot, workflow)
      && !waitingForTasks(workflow, snapshot.workflows).length ? advice(workflow) : undefined;
    const showProfile = help?.check && onOpenProfile;
    const refusal = help ? undefined : openRefusal(workflow, columns, language);
    const completed = progress?.needsReview ? t('stepReviewHint') : progress?.inProject ? t('stepAllInProject')
      : t(workflow.adoptedAt ? 'adoptedHint' : 'completeHint');
    return <article className={openWorkflow?.id === workflow.id ? 'workflow-card search-target' : 'workflow-card'} id={`workflow-${workflow.id}`} tabIndex={-1} key={workflow.id}><div className="workflow-card-top"><div><span className="workflow-kicker"><GitBranch size={14} /> {t('workflow')}</span><h3>{workflow.name}</h3><p>{t('counts', workflow.stepCards?.length ?? workflow.cardIds.length, workflow.steps.length)}</p></div><span className={`state-badge ${progress?.needsReview ? 'paused' : onlyWaitingForSlot(workflow) ? 'draft' : workflow.state}`}>{progress?.needsReview ? t('stepReviewOpen') : onlyWaitingForSlot(workflow) ? activityText[language].slotWait : workflow.state === 'running' ? t('running') : workflow.queueSkip ? t('skipped') : workflow.queueReturned ? queueCardsText.text(language, 'Zurück in To Do') : workflow.queueHold ? queueCardsText.text(language, waitsForALook(workflow) ? 'Fertig, wartet auf dich' : 'Nicht fertig geworden') : workflow.state === 'paused' ? t('paused') : workflow.state === 'done' ? t('done') : workflow.state === 'cancelled' ? t('cancelled') : t('draft')}</span></div><div className="workflow-route">{workflow.steps.map((step, index) => {
      const agent = snapshot.agents.find((item) => item.id === step.agentId);
      return <div className={index === workflow.currentStep && workflow.state === 'paused' ? 'route-step paused' : index === workflow.currentStep && workflow.state === 'running' ? 'route-step current' : 'route-step'} aria-current={index === workflow.currentStep && (workflow.state === 'paused' || workflow.state === 'running') ? 'step' : undefined} key={step.id}><span className="route-number">{index + 1}</span><span><strong>{columns.find((column) => column.id === step.columnId)?.name ?? t('removedColumn')}</strong><small>{agent ? <AgentIdentity agent={agent} /> : t('noAgent')}{step.model ? ` · ${step.model}` : ''}{step.effort ? ` · ${levelName(step.effort, language)}` : ''}{step.useWorktree ? t('treeMark') : ''}{step.parallel ? t('parallelMark') : ''}{step.qualityReview ? t('reviewMark') : ''}{step.requireApproval ? t('approveMark') : ''}{workflow.plan?.instructions[index] && <span className="wf-plan-instruction">{workflow.plan.instructions[index]}</span>}{index === workflow.currentStep && workflow.state === 'paused' ? t('pausedMark') : ''}</small></span>{index < workflow.steps.length - 1 ? <ArrowRight size={16} /> : null}</div>;
    })}</div>
    <FixedCardAgents language={language} snapshot={snapshot} workflow={workflow} />
    <FlowWorkspaces language={language} snapshot={snapshot} workflow={workflow} />
    {workflow.plan && (workflow.state === 'draft' || workflow.state === 'paused') &&
      <WorkflowManualReview snapshot={snapshot} flow={workflow} language={language} mutate={mutate} />}
    {workflow.state === 'draft' && !workflow.plan && !workflow.queueSkip && !snapshot.team &&
      workflow.projectId === snapshot.project.id && workflow.cardIds.length > 1 &&
      <WorkflowDraftCards ids={workflow.cardIds} names={draftNames} waits={snapshot.cardWaits}
        language={language} onOpenCard={stepCard} current={current?.id === workflow.id} />}
    {git.panel(workflow)}
    {progress && <WorkflowStepCards progress={progress} language={language} onOpenSession={stepSession}
      onOpenCard={stepCard}
      onOpenWorktree={onOpenStepCard ? (id, target) => onOpenStepCard(id, workflow.id, target) : onOpenWorktree} />}
    {refusal && <ReviewRefusal refusal={refusal} snapshot={snapshot} language={language} onOpenCard={stepCard} />}
    <div className="workflow-actions"><span>{help ? help.message : git.blocked(workflow) ? git.hint(workflow) : git.readyAfterSetup(workflow) ? <span role="status">{t('gitFound')}</span> : workflow.state === 'cancelled' ? t('cancelled') + ' · ' + new Date(workflow.updatedAt).toLocaleString(languageLocale(language)) : workflow.queueSkip ? t('skippedAt', new Date(workflow.queueSkip.at).toLocaleString(languageLocale(language)), workflow.queueSkip.reason) : workflow.queueReturned ? queueCardsText.text(language, 'Die Automatik beginnt diese Karte von vorn, sobald sie an der Reihe ist.') : refusal ? refusal.note : workflow.queueHold ? shownFailure(language, workflow.queueHold.reason) : workflow.state === 'paused' ? workflowPauseDescription(workflow, language) : workflow.state === 'draft' ? hasManualIssue(snapshot, workflow) || waitingForTasks(workflow, snapshot.workflows).length ? workflowPlanLabels(language)('blocked') : t('ready') : workflow.state === 'running' ? (workflow.slotWait ? `${deviceRunCopy(language).reasons[workflow.slotWait]} · ` : '') + t('workflowProgress', Math.min(workflow.currentStep + 1, workflow.steps.length), workflow.steps.length) : completed}</span>
      {showProfile && <button className="wf-profile-help primary-button small" type="button"
        onClick={() => onOpenProfile(workflow.id, help.profileId)}>{t('checkProfile')}</button>}
      {progress?.inProject && onShowProject && <button className="wf-show-project primary-button small" type="button" onClick={onShowProject}>
        {t('stepViewProject')}<ArrowRight size={14} aria-hidden /></button>}
      {workflow.state === 'running' ? <button className="secondary-button small" type="button" onClick={() => void mutate(() => window.studio.setWorkflowState({ id: workflow.id, state: 'paused' }))}><Pause size={14} /> {t('pause')}</button> : refusal ? <RefusalWays refusal={refusal} workflow={workflow} snapshot={snapshot} mutate={mutate} disabled={git.blocked(workflow) || hasManualIssue(snapshot, workflow)} /> : (workflow.state === 'draft' || workflow.state === 'paused') && !workflow.queueSkip ? <button key={workflow.cardReview?.stamp} className={progress?.next || showProfile ? 'secondary-button small' : 'primary-button small'} type="button" disabled={workflow.waitingForExit || git.blocked(workflow) || hasManualIssue(snapshot, workflow) || waitingForTasks(workflow, snapshot.workflows).length > 0} onClick={() => void mutate(() => window.studio.setWorkflowState({ id: workflow.id, state: 'running', expected: reviewedStep(workflow) }))}><Play size={14} /> {workflow.state === 'paused' ? workflowPauseAction(workflow, language) : t('start')}</button> : null}{workflow.state === 'draft' && !workflow.plan ? <button className="secondary-button small" type="button" disabled={git.saving} onClick={() => editDraft(workflow)}><Pencil size={14} /> {t('edit')}</button> : null}{workflow.state === 'draft' && !workflow.plan ? <button className="secondary-button small" type="button" disabled={git.saving} onClick={() => setDeleteWorkflowId(workflow.id)}><Trash2 size={14} /> {t('delete')}</button> : null}</div><WorkflowStepHaltpointControl workflow={workflow} columns={columns} mutate={mutate} /><WorkflowRunEvidencePanel projectId={snapshot.project.id} workflow={workflow} columns={columns} onOpenCard={stepCard} onOpenSession={stepSession} /></article>;
  }

  return <div className="standard-page workflow-workbench">
    <WorkflowPlanLibrary heading below={<>
      {current && <div className="workflow-list current-workflow">{renderWorkflow(current)}</div>}
      <section className="queue-summary" aria-label={q('Karten automatisch abarbeiten')} data-state={snapshot.queue.state}>
      <div><h3>{q('Karten automatisch abarbeiten')}</h3>
        <p>{snapshot.queue.state === 'off' ? q('Wird eine Karte fertig, startet die nächste aus To Do.')
          : snapshot.queue.state === 'paused' ? q('Automatik pausiert')
            : outlook ? q('{0} von {1} Karten laufen', runningQueueCards(snapshot), outlook.width.cards) : t('active')}</p></div>
      <button type="button" className="secondary-button" aria-haspopup="dialog" onClick={() => setSwitchOpen(true)}>
        {snapshot.queue.state === 'off' ? <Play size={15} aria-hidden="true" /> : null}{q(snapshot.queue.state === 'off' ? 'Einschalten' : 'Ansehen')}</button>
    </section></>} key={snapshot.project.id} snapshot={snapshot} mutate={mutate} language={language}
      registerLeaveGuard={registerLeaveGuard} onOpenCard={onOpenCard} onQuestion={onQuestion} onOpenSession={onOpenSession} onOpenWorktree={onOpenWorktree} pauseCopy={flow => ({
        action: workflowPauseAction(flow, language), description: workflowPauseDescription(flow, language),
      })} />
    <details ref={plannerSection} className="wf-planner-disclosure" key={'planner-' + snapshot.project.id}>
      <summary>{t('plan')}</summary>
      <WorkflowPlanner language={language} snapshot={snapshot} mutate={mutate} openPlan={openPlan} onOpenCard={onOpenCard} />
    </details>

    {switchOpen ? <QueueSwitchDialog key={'switch-' + snapshot.project.id} snapshot={snapshot} mutate={mutate} language={language} onOpenCard={onOpenCard}
      onOpenRules={openRules} onClose={() => setSwitchOpen(false)} /> : null}
    {skipWorkflowId ? <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSkipWorkflowId(null); }}><form className="dialog" onSubmit={(event) => void skipQueuedCard(event)}><div className="dialog-heading"><h2>{t('skip')}</h2><button className="icon-button" type="button" onClick={() => setSkipWorkflowId(null)} aria-label={t('close')}><X size={18} aria-hidden /></button></div><p><strong>{skipCardTitle}</strong></p><p>{t('skipInfo')}</p><label>{t('reason')}<textarea autoFocus required minLength={3} maxLength={500} rows={3} value={skipReason} onChange={(event) => setSkipReason(event.target.value)} placeholder={t('reasonHint')} /></label><div className="dialog-actions"><button className="secondary-button" type="button" onClick={() => setSkipWorkflowId(null)}>{t('cancel')}</button><button className="primary-button" type="submit" disabled={skipReason.trim().length < 3}>{t('skip')}</button></div></form></div> : null}
    {queueStartRequest?.projectId === snapshot.project.id ? <QueueStartPreview {...queueStartRequest} language={language} mutate={mutate} onClose={closeQueueStart} /> : null}
    {deleteWorkflow ? <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setDeleteWorkflowId(null); }}><div className="dialog" role="dialog" aria-modal="true" aria-label={t('deleteTitle')}><div className="dialog-heading"><h2>{t('deleteQuestion')}</h2><button className="icon-button" type="button" onClick={() => setDeleteWorkflowId(null)} aria-label={t('close')}><X size={18} aria-hidden /></button></div><p><strong>{deleteWorkflow.name}</strong></p><p>{t('deleteHint')}</p><div className="dialog-actions"><button className="secondary-button" type="button" onClick={() => setDeleteWorkflowId(null)}>{t('cancel')}</button><button className="danger-button" type="button" onClick={() => void deleteDraftWorkflow()}>{t('deleteForever')}</button></div></div></div> : null}

    <details ref={queueSection} id="workflow-queue" key={'queue-' + snapshot.project.id} className="wf-queue-disclosure" aria-label={t('queue')}
      onToggle={event => setRulesProject(event.currentTarget.open ? snapshot.project.id : undefined)}>
      <summary>{q('Tests und weitere Regeln')}</summary>
      <section className="workflow-card">
        <p>{t('queueHint')}</p>
        {snapshot.queue.state === 'running' && queueActions}
        <QueueTakenCards snapshot={snapshot} language={language} mutate={mutate} onOpenCard={onOpenCard} onSkip={setSkipWorkflowId} />
      <label className="field-label">{t('route')}<select value={queueTemplateId} disabled={snapshot.queue.state === 'running' || activeIds.length > 0} onChange={(event) => setQueueTemplateId(event.target.value)}><option value="">{t('chooseRoute')}</option>{snapshot.workflows.filter((workflow) => !workflow.plan && !activeIds.includes(workflow.id)).map((workflow) => <option key={workflow.id} value={workflow.id}>{workflow.name}</option>)}</select></label>
      <QueueWidthField projectId={snapshot.project.id} outlook={outlook} language={language} mutate={mutate} />
      <label className="field-label">{t('stopAfter')}<select value={queueHours} disabled={snapshot.queue.state === 'running'} onChange={(event) => { setQueueHours(Number(event.target.value)); setQueueUntilError(''); }}><option value={0}>{t('unlimited')}</option><option value={1}>{t('hour')}</option><option value={4}>{t('fourHours')}</option><option value={8}>{t('eightHours')}</option><option value={-1}>{t('setTime')}</option></select></label>
      {queueHours === -1 && snapshot.queue.state !== 'running' ? <label className="field-label">{t('until')}<input value={queueUntilText} onChange={(event) => { setQueueUntilText(event.target.value); setQueueUntilError(''); }} placeholder={t('exampleTime')} aria-describedby="queue-until-help" /><small id="queue-until-help">{t('timeHint')}</small></label> : null}
      {queueUntilError ? <p className="inline-error" role="alert">{queueUntilError}</p> : null}
      {snapshot.queue.state === 'running' ? <p className="section-copy" role="status">{snapshot.queue.runUntil ? t('cutoff', new Date(snapshot.queue.runUntil).toLocaleString(languageLocale(language))) : t('noDeadline')} {t(snapshot.queue.requestStopAtDeadline ? 'deadlineStopHint' : 'noInterrupt')}</p> : <p className="section-copy">{t('duration')}</p>}
      <label className="queue-policy"><input type="checkbox" checked={severalCards || snapshot.queue.continueBlocked === true} disabled={severalCards || snapshot.queue.state === 'running'} onChange={(event) => { const enabled = event.currentTarget.checked; void mutate(() => window.studio.setQueueContinueBlocked({ projectId: snapshot.project.id, enabled })); }} /><span>{t('continueBlocked')}{severalCards ? ` (${queueCardsText.text(language, 'bei mehreren Karten gleichzeitig immer an')})` : ''}</span></label>
      <label className="queue-policy"><input type="checkbox" checked={snapshot.queue.autoResumeIdle === true} disabled={snapshot.queue.state === 'running'} onChange={(event) => { const enabled = event.currentTarget.checked; void mutate(() => window.studio.setQueueAutoResumeIdle({ projectId: snapshot.project.id, enabled })); }} /><span>{t('autoNetwork')}</span></label>
      <label className="queue-policy"><input type="checkbox" checked={snapshot.queue.autoResumeAfterRestart === true} disabled={snapshot.queue.state === 'running'} onChange={(event) => { const enabled = event.currentTarget.checked; void mutate(() => window.studio.setQueueAutoResumeAfterRestart({ projectId: snapshot.project.id, enabled })); }} /><span>{t('autoRestart')}</span></label>
      <QueueRule short={t('resumeShort')}>{t('resumeHint')}</QueueRule>
      <label className="queue-policy"><input type="checkbox" checked={snapshot.queue.autoTest === true} disabled={snapshot.queue.state === 'running'} onChange={(event) => { const enabled = event.currentTarget.checked; void mutate(() => window.studio.setQueueAutoTest({ projectId: snapshot.project.id, enabled, confirm: enabled })); }} /><span>{t('autoTest')}</span></label>
      <QueueRule short={t('testsShort')}>{t('testsHint')}</QueueRule>
      <label className="queue-policy"><input type="checkbox" checked={snapshot.queue.autoQa === true} disabled={snapshot.queue.state === 'running'} onChange={(event) => { const enabled = event.currentTarget.checked; void mutate(() => window.studio.setQueueAutoQa({ projectId: snapshot.project.id, enabled, confirm: enabled })); }} /><span>{t('autoPreview')}</span></label>
      <QueueRule short={t('browserShort')}>{t('browserHint')}</QueueRule>
      <label className="queue-policy"><input type="checkbox" checked={snapshot.queue.autoApproveRouteSteps === true} disabled={snapshot.queue.state === 'running'} onChange={(event) => { const enabled = event.currentTarget.checked; if (enabled && !window.confirm(t('preapproveQuestion'))) { event.currentTarget.checked = false; return; } void mutate(() => window.studio.setQueueAutoApproveRouteSteps({ projectId: snapshot.project.id, enabled, confirm: enabled })); }} /><span>{t('preapprove')}</span></label>
      <label className="queue-policy"><input type="checkbox" checked={snapshot.queue.autoIntegrateUnreviewed === true} disabled={snapshot.queue.state === 'running'} onChange={(event) => { const enabled = event.currentTarget.checked; if (enabled && !window.confirm(t('integrateQuestion'))) { event.currentTarget.checked = false; return; } void mutate(() => window.studio.setQueueAutoIntegrateUnreviewed({ projectId: snapshot.project.id, enabled, confirm: enabled })); }} /><span>{t('integrate')}</span></label>
      <QueueRule all short={t('completedShort', snapshot.queue.completedCount)}>{t('completedHint', snapshot.queue.completedCount)}</QueueRule>
      <QueueNextCards outlook={outlook} error={outlookAnswer?.projectId === snapshot.project.id ? outlookAnswer.error : null} language={language} />
      {!hasTodoColumn ? <p className="inline-note" role="status">{t('requiresTodo')}</p> : null}
      {snapshot.queue.pauseReason ? <p className="inline-note" role="status">{shownFailure(language, snapshot.queue.pauseReason)}</p> : null}
        {snapshot.queue.state !== 'running' && queueActions}
      <QueueResultsPanel results={queueReport?.projectId === snapshot.project.id ? queueReport.results : null} error={queueReport?.projectId === snapshot.project.id ? queueReport.error : null} onRetry={() => setQueueReportRetry((value) => value + 1)} onOpenCard={onOpenCard} onOpenSession={onOpenSession} />
      </section>
    </details>

    <div className="workflow-list-heading">
      {(!current || remaining.length > 0) && <><h3>{t(current ? 'otherSaved' : 'saved')}</h3><span>{remaining.length}</span></>}
      <button className="secondary-button" type="button" disabled={git.saving} onClick={() => newDraft()}>
        <Plus size={16} />{t('manual')}</button>
    </div>
    {remaining.length > 0 && <div className="workflow-list">{remaining.map(renderWorkflow)}</div>}

    {showForm && <WorkflowDraftDialog key={'draft-' + snapshot.project.id} snapshot={snapshot} editing={!!editingWorkflowId}
      language={language} name={name} onName={setName} cardIds={cardIds} onCards={setCardIds}
      planCardIds={fromPlan?.cardIds}
      steps={stepIds.length} needsProof={unprovenStep} reviewProblem={reviewProblem} programs={programs} unavailable={unavailable?.name}
      onPrepare={(id, agentId, together) => {
        setStepIds([id]);
        setAgentByColumn({ [id]: agentId });
        setWorktreeIds([id]);
        setParallelIds(together ? [id] : []);
      }}
      withCopies={stepIds.some(id => worktreeIds.includes(id))} onClose={() => setShowForm(false)} onSave={create}>
      {editingWorkflowId && stepIds.length > 0 && <p className="inline-note">{t('order')} {
        order.map(column => column.name).join(' → ')}</p>}
      <WorkflowStepRows language={language} columns={columns} agents={snapshot.agents} programs={programs}
        selectedIds={stepIds} approvalIds={approvalIds} worktreeIds={worktreeIds} parallelIds={parallelIds} reviewIds={reviewIds} agentByColumn={agentByColumn} modelByColumn={modelByColumn} effortByColumn={effortByColumn}
        codex={codex} toggleStep={(id) => toggle(id, stepIds, setStepIds)}
        toggleApproval={(id) => toggle(id, approvalIds, setApprovalIds)}
        toggleWorktree={(id) => { toggle(id, worktreeIds, setWorktreeIds); if (worktreeIds.includes(id)) { setParallelIds((old) => old.filter((item) => item !== id)); setReviewIds((old) => old.filter((item) => item !== id)); } }}
        toggleParallel={(id) => { toggle(id, parallelIds, setParallelIds); if (!parallelIds.includes(id)) setReviewIds((old) => old.filter((item) => item !== id)); }}
        toggleReview={(id) => toggle(id, reviewIds, setReviewIds)}
        free={team || inTurns ? 0 : cardIds.filter(id => !snapshot.cardWaits?.[id]?.some(wait => wait.state !== 'done')).length}
        sideBySide={(id) => { setWorktreeIds(old => [...new Set([...old, id])]); setParallelIds(old => [...new Set([...old, id])]); }}
        changeAgent={(id, agentId) => {
          if (agentId && reviewIds.includes(id) && !snapshot.agents.some(agent => agent.id === agentId && canOnlyRead(agent.kind))) return;
          setAgentByColumn(old => ({ ...old, [id]: agentId }));
          setModelByColumn(old => ({ ...old, [id]: '' }));
          setEffortByColumn(old => ({ ...old, [id]: '' }));
          // Switching profiles must never redirect a previously isolated step into the project folder.
          if (!agentId) {
            setWorktreeIds(old => old.filter(item => item !== id));
            setParallelIds(old => old.filter(item => item !== id));
            setReviewIds(old => old.filter(item => item !== id));
          }
        }}
        changeModel={(id, model) => setModelByColumn((old) => ({ ...old, [id]: model }))}
        changeEffort={(id, effort) => setEffortByColumn((old) => ({ ...old, [id]: effort }))} />
    </WorkflowDraftDialog>}
  </div>;
}
