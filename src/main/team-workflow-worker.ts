import type Database from 'better-sqlite3';
import { STEP_CHANGED, checkedStepRef, workerStepForCard, type StepRef } from '../shared/team-worker-step';
import { assertSafeModelContext } from './sensitive-content';
import { workflowStepDigest } from './workflow-step-digest';
import { teamPlanDetail } from './team-workflow-detail';

export function installWorkerSteps(db: Database.Database): void {
  // Keep the reservation independent of private instructions and device profiles.
  db.exec(`CREATE TABLE IF NOT EXISTS team_workflow_worker_steps (
    run_id TEXT PRIMARY KEY REFERENCES team_member_runs(id) ON DELETE CASCADE,
    plan_id TEXT NOT NULL, plan_revision INTEGER NOT NULL,
    step INTEGER NOT NULL, step_revision INTEGER NOT NULL, reopen INTEGER NOT NULL, digest TEXT NOT NULL
  )`);
}

/** Only an authenticated card's selected cursor travels with the board. The
 * device reads the instruction through the already scoped workflow endpoint. */
export function selectedWorkerSteps(db: Database.Database, workspaceId: string, projectId: string, ids: string[]) {
  const result = new Map<string, StepRef>();
  if (!ids.length) return result;
  const rows = db.prepare(`SELECT s.card_id, p.id AS planId, p.revision AS planRevision, s.step, s.revision AS stepRevision, s.state
    FROM team_workflow_progress s JOIN team_workflow_plans p ON p.id=s.plan_id
    JOIN cards c ON c.id=s.card_id AND c.project_id=p.project_id
    WHERE p.workspace_id=? AND p.project_id=? AND p.cards_json IS NOT NULL AND s.state IN ('selected','confirmed')
      AND c.archived_at IS NULL AND s.card_id IN (${ids.map(() => '?').join(',')})`)
    .all(workspaceId, projectId, ...ids) as (StepRef & { card_id: string; state: string })[];
  rows.forEach(row => result.set(row.card_id, checkedStepRef(row.state === 'confirmed' ? { ...row, reopen: true } : row)));
  return result;
}

export function selectedWorkerStep(db: Database.Database, workspaceId: string, projectId: string,
  memberId: string, cardId: string, revision: number) {
  const ref = selectedWorkerSteps(db, workspaceId, projectId, [cardId]).get(cardId);
  if (!ref) return;
  const detail = teamPlanDetail(db, { workspaceId, projectId, expectedMemberId: memberId }, ref.planId);
  return workerStepForCard(detail, ref, cardId, revision);
}

type Scope = { workspace_id: string; project_id: string; actor_id: string; card_id: string; card_revision: number; id: string };

/** Read the consented cursor inside the same transaction, before the run insert
 * increments its revision and reopens any previously confirmed step. */
export function prepareWorkerStep(db: Database.Database, run: Scope, expected?: string) {
  const step = selectedWorkerStep(db, run.workspace_id, run.project_id, run.actor_id, run.card_id, run.card_revision);
  const digest = step && workflowStepDigest(step);
  if (expected !== digest) throw Error(STEP_CHANGED);
  if (step) assertSafeModelContext([{ field: 'Workflow step', text: step.instruction }]);
  return () => {
    if (step && digest) db.prepare(`INSERT INTO team_workflow_worker_steps
      (run_id,plan_id,plan_revision,step,step_revision,reopen,digest) VALUES (?,?,?,?,?,?,?)`)
      .run(run.id, step.planId, step.planRevision, step.step, step.stepRevision + 1, step.reopen ? 1 : 0, digest);
    return checkWorkerStep(db, run, 'repeat', expected);
  };
}

export function checkWorkerStep(db: Database.Database, run: Scope, action: 'repeat' | 'claim', expected?: string) {
  const saved = db.prepare('SELECT digest, reopen FROM team_workflow_worker_steps WHERE run_id=?')
    .get(run.id) as { digest: string; reopen: number } | undefined;
  const step = selectedWorkerStep(db, run.workspace_id, run.project_id, run.actor_id, run.card_id, run.card_revision);
  if (step?.reopen || (action === 'repeat' && expected !== saved?.digest)) throw Error(STEP_CHANGED);
  if (!step && !saved) return {};
  if (!saved || !step || saved.digest !== workflowStepDigest({ ...step, stepRevision: step.stepRevision - 1,
    ...(saved.reopen === 1 && { reopen: true }) })) throw Error(STEP_CHANGED);
  return { stepDigest: saved.digest };
}

/** A sibling can advance after launch. Only the same active step and its
 * immutable assignment can satisfy the selected card. */
export function matchesSelectedStep(db: Database.Database, memberRunId: string, cardId: string): boolean {
  return !!db.prepare(`SELECT 1 FROM team_workflow_worker_steps w JOIN team_workflow_progress s
    ON s.plan_id=w.plan_id AND s.step=w.step AND s.revision=w.step_revision
    JOIN team_member_runs r ON r.id=w.run_id AND r.card_id=s.card_id AND r.card_revision=s.card_revision
    WHERE w.run_id=? AND s.card_id=? AND s.state='selected'`).get(memberRunId, cardId);
}
