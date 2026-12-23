import type { Project, Workflow } from '../shared/types';
import type { StudioStore } from './store';

/** Session handles and this consent have the same lifetime. Never recover one from the database. */
export interface QueueDeadlineStop {
  project: Project;
  templateId: string;
  templateSteps: string;
  activationId: string;
  runUntil: string;
  /** The cards this start took, by their route. */
  claims: Map<string, { cardId: string; steps: string }>;
}

function localActivation(store: StudioStore, projectId: string, templateId: string, runUntil: string) {
  return store.db.prepare(`SELECT a.id FROM queue_activations a JOIN project_queues q ON q.project_id=a.project_id
    WHERE a.project_id=? AND a.ended_at IS NULL AND q.state='running'
      AND q.template_workflow_id=a.template_workflow_id AND a.template_workflow_id=?
      AND q.run_until=a.run_until AND a.run_until=?
      AND NOT EXISTS (SELECT 1 FROM team_projects t WHERE t.project_id=a.project_id)`)
    .get(projectId, templateId, runUntil) as { id: string } | undefined;
}

export function newDeadlineStop(store: StudioStore, template: Workflow, runUntil: string): QueueDeadlineStop {
  const activation = localActivation(store, template.projectId, template.id, runUntil);
  if (!activation || !template.steps.some(step => step.agentId)) throw Error('Local queue activation not verified.');
  return { project: store.project(template.projectId), templateId: template.id, templateSteps: JSON.stringify(template.steps),
    activationId: activation.id, runUntil, claims: new Map() };
}

export function claimedForDeadlineStop(grant: QueueDeadlineStop, flow: Workflow): void {
  grant.claims.set(flow.id, { cardId: flow.cardIds[0]!, steps: JSON.stringify(flow.steps) });
}

export function currentDeadlineStop(store: StudioStore, projectId: string) {
  const grant = store.queueDeadlineStops.get(projectId);
  if (grant && localActivation(store, projectId, grant.templateId, grant.runUntil)?.id === grant.activationId) return grant;
}

/** Never infer the target from an active session alone. The engine's own claim, the
 * current step, the usage origin and the still-open activation must agree. Another run in the same folder makes it unclear. */
export function deadlineStopTarget(store: StudioStore, projectId: string, workflow: Workflow): string | undefined {
  const grant = currentDeadlineStop(store, projectId);
  const claim = grant?.claims.get(workflow.id);
  if (!grant || !claim || Date.parse(grant.runUntil) > Date.now() ||
    JSON.stringify(store.project(projectId)) !== JSON.stringify(grant.project) ||
    JSON.stringify(store.workflow(grant.templateId).steps) !== grant.templateSteps ||
    workflow.projectId !== projectId || workflow.state !== 'running' ||
    workflow.cardIds.length !== 1 || workflow.cardIds[0] !== claim.cardId || workflow.plan ||
    JSON.stringify(workflow.steps) !== claim.steps) return;
  const agentId = workflow.steps[workflow.currentStep]?.agentId;
  if (!agentId) return;
  const target = store.db.prepare(`SELECT s.id FROM queue_runs q
    JOIN queue_activations a ON a.id=q.activation_id AND a.project_id=q.project_id
    JOIN workflow_progress p ON p.workflow_id=q.workflow_id AND p.card_id=q.card_id
    JOIN sessions s ON s.id=p.session_id AND s.project_id=q.project_id AND s.card_id=q.card_id
    JOIN cards c ON c.id=s.card_id AND c.project_id=s.project_id
    JOIN session_usage_origins o ON o.session_id=s.id AND o.workflow_id=q.workflow_id AND o.origin='queue'
    WHERE q.project_id=? AND q.activation_id=? AND q.workflow_id=? AND q.card_id=?
      AND p.step_index=? AND p.state='running' AND s.state='running'
      AND ? IN (s.agent_id, (SELECT r.step_agent_id FROM step_agent_replacements r WHERE r.session_id=s.id))
      AND c.archived_at IS NULL AND s.ended_at IS NULL AND s.started_at>=a.started_at AND s.started_at<=a.run_until
      AND NOT EXISTS (SELECT 1 FROM sessions x WHERE x.project_id=s.project_id AND x.state='running' AND x.id<>s.id AND x.worktree_path IS s.worktree_path)
      AND NOT EXISTS (SELECT 1 FROM workflow_progress x WHERE x.session_id=s.id AND x.rowid<>p.rowid)`)
    .get(projectId, grant.activationId, workflow.id, claim.cardId, workflow.currentStep, agentId) as { id: string } | undefined;
  return target?.id;
}
