import { createHash } from 'node:crypto';
import type { ProjectQueue } from '../shared/types';
import { queueStartReview, type QueueStartReview } from '../shared/queue-start-review';
import { integrationPolicy } from './integration-queue';
import { devEnvironmentProfile } from './dev-environment';
import { deviceRunLimit } from './device-runs';
import { begunQueueCards, queueOrder } from './queue-outlook';
import { queueWidth } from './queue-width';
import { validateQueueDeadline } from '../shared/queue-deadline';
import { claudeCommands } from './claude-commands';
import { projectCodexWorkflowAccess } from './project-agent-rights';
import type { ProjectQueueEngine } from './queue';
import type { StudioStore } from './store';

export interface QueueStartInput { projectId: string; templateWorkflowId: string; durationHours: 0 | 1 | 4 | 8; endAt?: string; requestStopAtDeadline?: true }

export function queueStartPreview(store: StudioStore, input: QueueStartInput): QueueStartReview {
  if (!input || typeof input.projectId !== 'string' || typeof input.templateWorkflowId !== 'string')
    throw new Error('Choose a project and workflow route before starting the queue.');
  if (![0, 1, 4, 8].includes(input.durationHours)) throw new Error('Choose a valid queue duration.');
  if (input.endAt !== undefined) {
    if (input.durationHours !== 0) throw new Error('Choose either a duration or an exact deadline.');
    validateQueueDeadline(input.endAt);
  }
  const snapshot = store.snapshot(input.projectId);
  const selectedRoute = snapshot.workflows.find((workflow) => workflow.id === input.templateWorkflowId);
  if (selectedRoute?.plan) throw new Error('Choose a standalone route for the queue.');
  if (input.durationHours === 0 && !input.endAt && selectedRoute?.steps.some((step) => step.agentId && !step.requireApproval))
    throw new Error('Für eine Route mit automatisch startenden Agentenschritten zuerst eine Queue-Endzeit wählen.');
  if (snapshot.queue.autoResumeAfterRestart && input.durationHours === 0 && !input.endAt)
    throw new Error('Für die Wiederaufnahme nach App-Neustart zuerst eine Endzeit wählen.');
  if (snapshot.queue.autoResumeIdle && input.durationHours === 0 && !input.endAt)
    throw new Error('Für die automatische Wiederaufnahme nach Netzrückkehr zuerst eine Endzeit wählen.');
  if (snapshot.queue.autoIntegrateUnreviewed && input.durationHours === 0 && !input.endAt)
    throw new Error('Für die unbeaufsichtigte Integration zuerst eine Endzeit wählen.');
  if (snapshot.queue.autoApproveRouteSteps && input.durationHours === 0 && !input.endAt)
    throw new Error('Für die automatische Freigabe von Routenschritten zuerst eine Endzeit wählen.');
  if (snapshot.queue.autoIntegrateUnreviewed && (!snapshot.queue.autoTest || integrationPolicy(store, input.projectId).mode !== 'automatic'))
    throw new Error('Unbeaufsichtigte Integration: freigegebenen Queue-Test und separate automatische Integrationsregel erneut prüfen.');
  if (snapshot.queue.autoIntegrateUnreviewed) {
    const route = snapshot.workflows.find((workflow) => workflow.id === input.templateWorkflowId);
    if (!route?.steps.at(-1)?.qualityReview)
      throw new Error('Unattended integration requires a final independent review step in the selected route. Edit the workflow draft first.');
  }
  const autoQaPolicy = store.db.prepare('SELECT auto_qa_profile_hash AS hash FROM project_queues WHERE project_id = ?')
    .get(input.projectId) as { hash: string | null } | undefined;
  const qaProfile = devEnvironmentProfile(store, input.projectId);
  if (snapshot.queue.autoQa && (!snapshot.queue.autoTest || !autoQaPolicy?.hash || qaProfile?.fingerprint !== autoQaPolicy.hash))
    throw new Error('Automatische Browser-QA: npm-Test und freigegebenes Vorschauprofil erneut prüfen.');
  const { next: candidates, waiting } = queueOrder(store, input.projectId, 6, input.templateWorkflowId);
  const codex = projectCodexWorkflowAccess(store, input.projectId);
  const integration = integrationPolicy(store, input.projectId);
  const review = queueStartReview(snapshot, input.templateWorkflowId, candidates, codex, integration, input.durationHours, '', input.endAt ?? null, {
    width: queueWidth(store, input.projectId), deviceLimit: deviceRunLimit(store.db), waiting, begun: begunQueueCards(store, input.projectId) }, claudeCommands(store.db, input.projectId).allowed);
  if (input.requestStopAtDeadline !== undefined) {
    if (input.requestStopAtDeadline !== true || !review.canRequestStopAtDeadline)
      throw new Error('A stop request requires a new time-limited local queue activation.');
    review.requestStopAtDeadline = true;
  }
  const dependencies = store.db.prepare(`SELECT d.child_card_id, d.prerequisite_card_id, d.created_at
    FROM card_run_dependencies d JOIN cards c ON c.id = d.child_card_id
    WHERE c.project_id = ? ORDER BY d.child_card_id, d.prerequisite_card_id`).all(input.projectId);
  const approvals = store.db.prepare(`SELECT a.child_card_id, a.prerequisite_card_id, a.qa_report_id, a.approved_at
    FROM card_dependency_approvals_v2 a JOIN cards c ON c.id = a.child_card_id
    WHERE c.project_id = ? ORDER BY a.child_card_id, a.prerequisite_card_id`).all(input.projectId);
  const autoTest = store.db.prepare('SELECT auto_test_script_hash AS hash FROM project_queues WHERE project_id = ?')
    .get(input.projectId) as { hash: string | null } | undefined;
  const testConfig = store.db.prepare('SELECT script_name FROM integration_test_config WHERE project_id = ?')
    .get(input.projectId) as { script_name: string } | undefined;
  // A card that is already on its way moves on while the person reads. Only what this start would take or set aside asks them again.
  const cards = store.queueableCards(input.projectId), taken = new Set(cards.map(card => card.id));
  const ofTaken = (choices?: Record<string, unknown>) => Object.entries(choices ?? {}).filter(([id]) => taken.has(id));
  const { activeWorkflowId, activeWorkflowIds, completedCount, updatedAt, ...queue } = snapshot.queue;
  const token = createHash('sha256').update(JSON.stringify({ review: { ...review, waiting: null, begun: review.begun.filter(card => card.setAside) },
    columns: snapshot.columns, cards, route: selectedRoute, agents: snapshot.agents, cardAgents: ofTaken(snapshot.cardAgents), cardWorkspaces: ofTaken(snapshot.cardWorkspaces), phaseRules: snapshot.phaseRules,
    queue, runPause: snapshot.runPause?.state, dependencies, approvals, codex, integration,
    autoTestScriptHash: autoTest?.hash ?? null, testScript: testConfig?.script_name ?? null,
    autoQaProfileHash: autoQaPolicy?.hash ?? null, qaProfile: qaProfile?.fingerprint ?? null })).digest('hex');
  return { ...review, token };
}

/** Compare and start synchronously in one main-process event turn; a changed review never claims a card. */
export function startReviewedProjectQueue(store: StudioStore, engine: ProjectQueueEngine,
  input: { projectId: string; state: ProjectQueue['state']; templateWorkflowId?: string; runUntil?: string | null;
    durationHours?: 0 | 1 | 4 | 8; endAt?: string; reviewToken?: string; requestStopAtDeadline?: true }): ProjectQueue {
  if (!input || typeof input.projectId !== 'string') throw new Error('Choose a project before changing its queue.');
  if (input.state !== 'running') return engine.setState(input);
  if (typeof input.reviewToken !== 'string' || !/^[0-9a-f]{64}$/.test(input.reviewToken) || !input.templateWorkflowId)
    throw new Error('Open the current queue start review before starting.');
  if (input.runUntil !== undefined) throw new Error('Queue duration must come from the reviewed start options.');
  if (![0, 1, 4, 8].includes(input.durationHours as number)) throw new Error('Choose a valid queue duration.');
  if (input.endAt !== undefined) {
    if (input.durationHours !== 0) throw new Error('Choose either a duration or an exact deadline.');
    validateQueueDeadline(input.endAt);
  }
  const current = queueStartPreview(store, { projectId: input.projectId, templateWorkflowId: input.templateWorkflowId,
    durationHours: input.durationHours!, endAt: input.endAt, requestStopAtDeadline: input.requestStopAtDeadline });
  if (current.token !== input.reviewToken)
    throw new Error('Project, route or queue settings changed. Reload the start review before starting.');
  if (current.queueState === 'running') throw new Error('The queue is already running. Pause it before reviewing a new start.');
  const runUntil = input.endAt ?? (input.durationHours ? new Date(Date.now() + input.durationHours * 60 * 60 * 1_000).toISOString() : null);
  return engine.setState({ projectId: input.projectId, state: 'running', templateWorkflowId: input.templateWorkflowId, runUntil,
    ...(current.requestStopAtDeadline && { requestStopAtDeadline: true }) });
}
