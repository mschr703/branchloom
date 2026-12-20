import { createHash } from 'node:crypto';
import type { Workflow } from '../shared/types';
import { MAX_ROUND_STARTS, type WorkflowRoundLimits, type WorkflowRoundTask } from '../shared/workflow-round';
import { validateQueueDeadline } from '../shared/queue-deadline';
import { cardRunGate, runDependencyRows } from './parallel-runs';
import { projectRunPause } from './project-pause';
import { profileReader } from './workflow-plan';
import { workflowRoundGeneration } from './workflow-round-ledger';
import { reviewCardWorktree, assertCleanWorktreeBase } from './git-worktree';
import { wireframeStartBlockReason } from './card-wireframe-gate';
import type { StudioStore } from './store';

export function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function roundLimits(input: WorkflowRoundLimits): WorkflowRoundLimits {
  if (!input || typeof input.endAt !== 'string' || typeof input.approveSteps !== 'boolean'
    || typeof input.continueIndependent !== 'boolean' || !Number.isSafeInteger(input.maxStarts)
    || input.maxStarts < 1 || input.maxStarts > MAX_ROUND_STARTS) throw new Error('Ungültige Grenzen für die Arbeitsrunde.');
  return { endAt: validateQueueDeadline(input.endAt), maxStarts: input.maxStarts,
    approveSteps: input.approveSteps, continueIndependent: input.continueIndependent };
}

export function checkRoundProject(store: StudioStore, projectId: string): void {
  const db = store.db;
  if (db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(projectId))
    throw new Error('Arbeitsrunden sind nur für lokale Projekte verfügbar.');
  if (store.projectQueue(projectId).state !== 'off') throw new Error('Schalte zuerst die Projektwarteschlange aus.');
  const pause = projectRunPause(store, projectId);
  if (pause.state !== 'active' || pause.running.length || db.prepare(
    "SELECT 1 FROM command_terminals WHERE project_id = ? AND state = 'running'").get(projectId))
    throw new Error('Das Projekt ist pausiert oder noch beschäftigt.');
  if (store.interruptedSessions(projectId).length) throw new Error('Prüfe zuerst die unterbrochenen Sitzungen.');
}

/** Expected automatic column changes are checked separately from the authorized task content. */
export function taskScope(store: StudioStore, flow: Workflow): string {
  const card = store.card(flow.cardIds[0]!);
  if (card.projectId !== flow.projectId || flow.cardIds.length !== 1 || !flow.plan)
    throw new Error('Die Karte gehört nicht zu diesem Ablauf.');
  const revision = store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(card.id);
  // Finishing and reopening a card does not change content_revision. Never revive the old approval.
  const completionEvent = store.db.prepare(`SELECT id FROM card_schedule_events WHERE card_id=? AND kind='completion'
    ORDER BY rowid DESC LIMIT 1`).pluck().get(card.id);
  const profiles = store.db.prepare(`SELECT step_index, digest FROM workflow_plan_step_profiles
    WHERE workflow_id = ? ORDER BY step_index`).all(flow.id);
  return digest([flow.id, flow.projectId, flow.name, flow.plan, flow.steps, profiles,
    card.id, card.archivedAt, card.completedAt, completionEvent, card.plannedDueDate, card.assigneeMemberId, revision,
    runDependencyRows(store, [card.id])]);
}

export function reviewRound(store: StudioStore, projectId: string, runId: string, limits: WorkflowRoundLimits) {
  checkRoundProject(store, projectId);
  if (store.db.prepare("SELECT 1 FROM workflows WHERE project_id = ? AND state = 'running'").get(projectId))
    throw new Error('Warte, bis der laufende Workflow beendet ist.');
  const rows = store.db.prepare(`SELECT workflow_id, card_id FROM workflow_plan_members
    WHERE run_id = ? ORDER BY rowid`).all(runId) as Array<{ workflow_id: string; card_id: string }>;
  if (!rows.length) throw new Error('Wähle einen übernommenen Ablauf.');
  const readProfile = profileReader(store, projectId);
  const tasks: WorkflowRoundTask[] = [];
  const state = new Map<string, { scope: string; columnId: string; updatedAt: string; cardUpdatedAt: string }>();
  const bindings = store.db.prepare('SELECT digest FROM workflow_plan_step_profiles WHERE workflow_id = ? AND step_index = ?').pluck();
  let stopping = false;
  for (const row of rows) {
    const flow = store.workflow(row.workflow_id);
    if (flow.projectId !== projectId || flow.cardIds[0] !== row.card_id || flow.plan?.runId !== runId
      || flow.plan.after.some(id => !state.has(id))) throw new Error('Der Ablauf ist nicht mehr vollständig.');
    const card = store.card(row.card_id);
    state.set(flow.id, { scope: taskScope(store, flow), columnId: card.columnId, updatedAt: flow.updatedAt, cardUpdatedAt: card.updatedAt });
    const task: WorkflowRoundTask = { workflowId: flow.id, cardId: card.id, title: card.title, description: card.description,
      after: flow.plan.after, boundary: null, steps: [] };
    tasks.push(task);
    // Never call a resume path here. Resume can approve a manual action or repeat prior work.
    if (flow.state === 'done') task.boundary = 'done';
    else if (stopping) task.boundary = 'blocked';
    else if (flow.state !== 'draft' || flow.currentStep !== 0 || card.archivedAt || card.completedAt
      || store.db.prepare('SELECT 1 FROM workflow_progress WHERE workflow_id = ?').get(flow.id)) task.boundary = 'paused';
    else if (flow.plan.after.some(id => {
      const parent = tasks.find(item => item.workflowId === id)!;
      return parent.boundary && parent.boundary !== 'done';
    })) task.boundary = 'blocked';
    else for (const [index, step] of flow.steps.entries()) {
      if (!step.agentId) { task.boundary = 'manual'; break; }
      if (step.requireApproval && !limits.approveSteps) { task.boundary = 'approval'; break; }
      const profile = readProfile(step);
      if (!profile || profile.digest !== bindings.get(flow.id, index))
        throw new Error('Prüfe zuerst die Profilzuordnung für „' + card.title + '“.');
      task.steps.push({ stage: store.column(step.columnId).name, profile, instruction: flow.plan.instructions[index] ?? '',
        useWorktree: !!step.useWorktree, requireApproval: step.requireApproval });
      if (flow.haltpoint?.afterStepIndex === index) { task.boundary = 'haltpoint'; break; }
    }
    if (task.boundary === 'haltpoint' || (!limits.continueIndependent && task.boundary && task.boundary !== 'done')) stopping = true;
  }
  const preview = { name: store.workflow(rows[0]!.workflow_id).plan!.name, path: store.project(projectId).path, tasks, limits };
  return { preview, state, seal: digest([projectId, runId, workflowRoundGeneration(store.db, projectId), preview, [...state]]) };
}

export function openRoundQuestion(store: StudioStore, sessionId: string): boolean {
  return !!store.db.prepare(`SELECT 1 FROM agent_questions WHERE session_id = ?
    AND (answer_id IS NULL OR delivery <> 'delivered')`).get(sessionId);
}

/** A done route alone cannot establish that the current task and checkout still match the evidence. */
function verifyParent(store: StudioStore, parent: Workflow): string {
  const cardId = parent.cardIds[0]!;
  const steps = store.db.prepare(`SELECT p.step_index, p.state, p.session_id, s.exit_code, s.state AS session_state,
    s.worktree_path, r.content_revision = c.content_revision AS current
    FROM workflow_progress p JOIN cards c ON c.id = p.card_id
    LEFT JOIN sessions s ON s.id = p.session_id AND s.card_id = p.card_id
    LEFT JOIN session_card_revisions r ON r.session_id = s.id AND r.card_id = c.id
    WHERE p.workflow_id = ? AND p.card_id = ? ORDER BY p.step_index`).all(parent.id, cardId) as Array<{
      step_index: number; state: string; session_id: string | null; exit_code: number | null;
      session_state: string | null; worktree_path: string | null; current: number | null;
    }>;
  const latest = steps.filter(step => step.session_id).at(-1)?.session_id;
  const tree = store.cardWorktree(cardId);
  if (parent.state !== 'done' || parent.currentStep !== parent.steps.length || steps.length !== parent.steps.length
    || store.card(cardId).archivedAt || (latest && store.latestSession(cardId)?.id !== latest)
    || steps.some((row, i) => row.step_index !== i || row.state !== 'complete' || (parent.steps[i]!.agentId
      && (!row.session_id || row.session_state !== 'exited' || row.exit_code !== 0 || !row.current
        || (row.worktree_path && tree?.path !== row.worktree_path) || openRoundQuestion(store, row.session_id))))) {
    throw new Error('Prüfe den aktuellen Abschluss von „' + parent.name + '“.');
  }
  return cardId;
}

/** Reuse the project checkout as the join point. Never merge, push or run a repository script here. */
export function checkRoundInputs(store: StudioStore, flow: Workflow): void {
  const cardId = flow.cardIds[0]!;
  const gate = cardRunGate(store, cardId);
  if (!gate.canStart) throw new Error(gate.blockers[0]);
  const wireframe = wireframeStartBlockReason(store, cardId);
  if (wireframe) throw new Error(wireframe);
  const parents = new Set(gate.dependencies.map(item => item.prerequisiteCardId));
  for (const id of flow.plan!.after) parents.add(verifyParent(store, store.workflow(id)));
  const isolated = !!flow.steps[flow.currentStep]!.useWorktree;
  if (!isolated && (flow.steps[flow.currentStep - 1]?.useWorktree || store.cardWorktree(cardId))) parents.add(cardId);
  for (const id of parents) {
    const review = reviewCardWorktree(store, id);
    if (review && (review.ahead > 0 || review.sourceStatus.length))
      throw new Error('Prüfe und integriere zuerst den Worktree von „' + store.card(id).title + '“.');
  }
  if (isolated && (parents.size || (flow.currentStep > 0 && !flow.steps[flow.currentStep - 1]!.useWorktree))) {
    assertCleanWorktreeBase(store.project(flow.projectId).path);
    const review = reviewCardWorktree(store, cardId);
    if (review && (review.behind > 0 || (!flow.currentStep && (review.ahead > 0 || review.sourceStatus.length))))
      throw new Error('Prüfe zuerst die gemeinsame Git-Basis der Folgeaufgabe.');
  }
}
