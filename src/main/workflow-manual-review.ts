import { basisFingerprint, basisWorkflowBlocker } from './worktree-basis-receipts';
import { createHash, randomUUID } from 'node:crypto';
import type { Workflow } from '../shared/types';
import type { WorkflowManualConfirmation, WorkflowManualIssue } from '../shared/workflow-plan';
import type { StudioStore } from './store';
import { busyCards, teamCoordinationBlocker } from './team-coordination';
import { projectPauseRequested } from './project-pause';
import { openWorkflowRound, workflowRoundGeneration } from './workflow-round-ledger';

const boot = new WeakMap<StudioStore, string>();
const stale = 'Prüfe den manuellen Abschluss in „Übernommene Abläufe“ erneut. Der Kartenstand hat sich geändert.';
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const manual = (flow: Workflow) => !!flow.plan && flow.steps.length > 0 && flow.steps.every(step => !step.agentId);

/** Manual-only routes have no session_card_revisions. Bind the final human decision to the card,
 * including its movement and completion history. An edit followed by undo must invalidate it too. */
function evidence(store: StudioStore, flow: Workflow) {
  const { db } = store;
  const cardId = flow.cardIds[0]!;
  const card = db.prepare(`SELECT c.content_revision AS revision, c.column_id, c.archived_at,
      c.updated_at, c.assignee_member_id, c.completed_at, c.planned_due_date,
      (SELECT id FROM card_column_events WHERE card_id=c.id ORDER BY rowid DESC LIMIT 1) AS movement,
      (SELECT id FROM card_schedule_events WHERE card_id=c.id ORDER BY rowid DESC LIMIT 1) AS schedule,
      (SELECT json_array(id,state,ended_at,exit_code) FROM sessions WHERE card_id=c.id ORDER BY rowid DESC LIMIT 1) AS session,
      (SELECT json_array(id,state,updated_at) FROM team_member_runs WHERE card_id=c.id ORDER BY rowid DESC LIMIT 1) AS memberSession
    FROM cards c WHERE c.id=? AND c.project_id=?`).get(cardId, flow.projectId) as { revision: number } | undefined;
  if (!card || flow.cardIds.length !== 1 || !flow.plan) throw Error(stale);
  const inputs = db.prepare(`SELECT r.workflow_id,r.digest FROM workflow_plan_manual_results r
    JOIN json_each(?) dependency ON dependency.value=r.workflow_id ORDER BY r.workflow_id`)
    .all(JSON.stringify(flow.plan.after));
  const digest = hash([flow.projectId, flow.id, flow.plan, flow.steps, cardId, card, inputs, ...basisFingerprint(store, cardId)]);
  return { digest, revision: card.revision };
}

function save(store: StudioStore, workflowId: string, digest: string) {
  store.db.prepare(`INSERT INTO workflow_plan_manual_results (workflow_id, digest, confirmed_at) VALUES (?,?,?)
    ON CONFLICT(workflow_id) DO UPDATE SET digest=excluded.digest, confirmed_at=excluded.confirmed_at`)
    .run(workflowId, digest, new Date().toISOString());
}

/** Called inside the same transaction as the actual manual completion. Never grant an agent receipt. */
export function recordManualPlanResult(store: StudioStore, flow: Workflow): void {
  if (!manual(flow) || flow.currentStep !== flow.steps.length - 1) return;
  if (store.card(flow.cardIds[0]!).columnId !== flow.steps[flow.currentStep]!.columnId)
    throw Error('Verschiebe die Karte vor dem Bestätigen zurück in die vorgesehene Spalte.');
  save(store, flow.id, evidence(store, flow).digest);
}

/** Plan routes of this card whose confirmation by a person still counts. */
export function manualResults(store: StudioStore, cardId: string): string[] {
  const ids = store.db.prepare(`SELECT m.workflow_id FROM workflow_plan_members m JOIN workflows w ON w.id=m.workflow_id
    WHERE m.card_id=? AND w.state='done'`).pluck().all(cardId) as string[];
  return ids.filter(id => { const flow = store.workflow(id); return manual(flow) && !issue(store, flow); });
}

/** The card only moved because its result was adopted. Nobody has to confirm the same work again for that. */
export function renewManualResults(store: StudioStore, ids: Iterable<string>): void {
  for (const id of ids) {
    const flow = store.workflow(id);
    if (manual(flow) && flow.state === 'done') save(store, id, evidence(store, flow).digest);
  }
}

function issue(store: StudioStore, flow: Workflow): WorkflowManualIssue | undefined {
  if (!manual(flow) || flow.state !== 'done') return;
  const { digest, revision } = evidence(store, flow);
  const old = store.db.prepare('SELECT digest FROM workflow_plan_manual_results WHERE workflow_id=?').pluck().get(flow.id);
  if (digest === old) return;
  const cardId = flow.cardIds[0]!;
  const criteria = store.db.prepare('SELECT text FROM card_acceptance_criteria WHERE card_id=? ORDER BY position, created_at, id')
    .pluck().all(cardId) as string[];
  if (!boot.has(store)) boot.set(store, randomUUID());
  const stamp = hash([boot.get(store), digest, old, criteria, busyCards(store.db, new Set([cardId])),
    workflowRoundGeneration(store.db, flow.projectId)]);
  return { workflowId: flow.id, runId: flow.plan!.runId, cardId, revision, stamp, criteria };
}

/** Walk past completed intermediate cards. Their original approvals never silently bless an edited input. */
export function planInputBlocker(store: StudioStore, flow: Workflow): string | undefined {
  if (!flow.plan?.after.length) return;
  const pending = new Set(flow.plan.after);
  for (const id of pending) {
    const parent = store.workflow(id);
    if (!parent.plan || parent.plan.runId !== flow.plan.runId || parent.projectId !== flow.projectId)
      return stale;
    const basis = basisWorkflowBlocker(store, parent.id);
    if (basis) return basis;
    if (issue(store, parent)) return '„' + parent.plan.task + '“ · ' + stale;
    if (manual(parent) && parent.state === 'done') {
      const cardId = parent.cardIds[0]!;
      if (busyCards(store.db, new Set([cardId]))) return 'Auf der Vorgängerkarte läuft noch eine Aufgabe.';
      const reason = teamCoordinationBlocker(store, cardId);
      if (reason) return reason;
    }
    for (const next of parent.plan.after) pending.add(next);
  }
}

const neededInputs = `WITH RECURSIVE needed(id, run) AS (
    SELECT parent.value,m.run_id FROM workflows w JOIN workflow_plan_members m ON m.workflow_id=w.id
      JOIN json_each(m.after_json) parent WHERE w.project_id=? AND w.state NOT IN ('done','cancelled')
    UNION SELECT parent.value,m.run_id FROM needed n JOIN workflow_plan_members m ON m.workflow_id=n.id AND m.run_id=n.run
      JOIN json_each(m.after_json) parent)`;

/** Applying results for one plan must not silently change the basis of pending
 * descendants. Include indirect predecessors, but leave finished runs alone. */
export function pendingPlanUses(store: StudioStore, projectId: string, cardId: string): string[] {
  return store.db.prepare(`${neededInputs}
    SELECT m.workflow_id FROM workflow_plan_members m JOIN needed n ON n.id=m.workflow_id AND n.run=m.run_id
    WHERE m.card_id=?`).pluck().all(projectId, cardId) as string[];
}

/** Only ancestors of unfinished steps can need a new decision. Leave unrelated historical runs alone. */
export function workflowManualIssues(store: StudioStore, projectId: string): WorkflowManualIssue[] {
  const rows = store.db.prepare(`${neededInputs}
    SELECT w.id FROM needed n JOIN workflows w ON w.id=n.id
      JOIN workflow_plan_members m ON w.id=m.workflow_id AND m.run_id=n.run
      WHERE w.project_id=? AND w.state='done' AND NOT EXISTS (
        SELECT 1 FROM json_each(w.steps_json) step WHERE json_extract(step.value, '$.agentId') IS NOT NULL)
      ORDER BY m.rowid`).pluck().all(projectId, projectId) as string[];
  return rows.flatMap(id => issue(store, store.workflow(id)) ?? []);
}

export function confirmManualPlanResult(store: StudioStore, input: WorkflowManualConfirmation): boolean {
  if (!input || input.confirmed !== true || !Array.isArray(input.criteria) ||
    ![input.workflowId, input.projectId, input.runId, input.cardId, input.stamp].every(id => typeof id === 'string' && id))
    throw Error(stale);
  return store.db.transaction(() => {
    const { projectId, workflowId, cardId, runId } = input;
    const flow = store.workflow(workflowId);
    const issues = workflowManualIssues(store, projectId);
    const current = issues.find(item => item.workflowId === workflowId);
    if (!current || current.cardId !== cardId || current.runId !== runId || current.stamp !== input.stamp ||
      current.revision !== input.revision || JSON.stringify(current.criteria) !== JSON.stringify(input.criteria) ||
      flow.projectId !== projectId || flow.currentStep !== flow.steps.length || store.card(cardId).archivedAt ||
      flow.steps.some((_, i) => {
        const rows = store.workflowProgress(workflowId, i);
        return rows.length !== 1 || rows[0]?.cardId !== cardId || rows[0].state !== 'complete' || rows[0].sessionId;
      }) || planInputBlocker(store, flow)) throw Error(stale);
    const cards = store.db.prepare('SELECT card_id FROM workflow_plan_members WHERE run_id=?').pluck().all(runId) as string[];
    if (busyCards(store.db, new Set(cards)) || teamCoordinationBlocker(store, cardId) ||
      openWorkflowRound(store.db, projectId) || projectPauseRequested(store, projectId) ||
      store.projectQueue(projectId).state !== 'off' ||
      store.db.prepare(`SELECT 1 FROM workflows w JOIN workflow_plan_members m ON m.workflow_id=w.id
        WHERE m.run_id=? AND w.state='running' LIMIT 1`).get(runId)) throw Error(stale);
    save(store, workflowId, evidence(store, flow).digest);
    return true;
  }).immediate();
}
