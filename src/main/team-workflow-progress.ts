import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { checkedPlanRequest, type PlanDetail, type PlanPosition, type StepProgress } from '../shared/team-workflow-plan';
import { teamMemberHasProjectCapability } from './team-workspace';

/** The cursor in cards_json remains readable by older clients. It conveys no proof. */
export function installTeamWorkflowProgress(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_workflow_progress (
    card_id TEXT PRIMARY KEY REFERENCES team_workflow_bindings(card_id) ON DELETE CASCADE,
    plan_id TEXT NOT NULL REFERENCES team_workflow_plans(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL DEFAULT 0, step INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL,
    state TEXT NOT NULL DEFAULT 'waiting' CHECK(state IN ('waiting','selected','confirmed','stale')),
    card_revision INTEGER, column_id TEXT, local_id TEXT, member_id TEXT, confirmation TEXT,
    manual INTEGER NOT NULL, created_edges TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS team_workflow_progress_plan ON team_workflow_progress(plan_id);
  CREATE TABLE IF NOT EXISTS team_workflow_step_events (
    plan_id TEXT NOT NULL REFERENCES team_workflow_plans(id) ON DELETE CASCADE,
    plan_revision INTEGER NOT NULL, card_id TEXT NOT NULL, step INTEGER NOT NULL, step_revision INTEGER NOT NULL,
    card_revision INTEGER NOT NULL, column_id TEXT NOT NULL, action TEXT NOT NULL,
    actor_id TEXT NOT NULL, mutation_id TEXT NOT NULL, local_id TEXT, member_id TEXT, recorded_at TEXT NOT NULL,
    actor_revision INTEGER NOT NULL,
    PRIMARY KEY (plan_id, plan_revision)
  );
  CREATE TABLE IF NOT EXISTS team_workflow_handoffs (
    run_id TEXT NOT NULL REFERENCES team_member_runs(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL, plan_id TEXT NOT NULL, confirmation TEXT NOT NULL, manual INTEGER NOT NULL,
    PRIMARY KEY (run_id, card_id)
  );
  CREATE VIEW IF NOT EXISTS team_workflow_confirmations AS
    SELECT s.* FROM team_workflow_progress s
    JOIN team_workflow_plans p ON p.id=s.plan_id
    JOIN team_projects t ON t.project_id=p.project_id AND t.workspace_id=p.workspace_id
    JOIN cards c ON c.id=s.card_id AND c.project_id=p.project_id AND c.archived_at IS NULL
      AND c.column_id=s.column_id AND c.content_revision=s.card_revision AND c.completed_at IS NULL
    JOIN team_workflow_step_events e ON e.plan_id=s.plan_id AND e.card_id=s.card_id AND e.action='confirm'
      AND e.step=s.step AND e.step_revision=s.revision AND e.mutation_id=s.confirmation
      AND e.card_revision=c.content_revision AND e.column_id=c.column_id
    JOIN team_members m ON m.id=e.actor_id AND m.workspace_id=p.workspace_id
      AND m.revoked_at IS NULL AND m.role_revision=e.actor_revision
    LEFT JOIN hosted_accounts h ON h.id=m.hosted_account_id AND h.disabled_at IS NULL
    LEFT JOIN team_project_permissions a ON a.project_id=p.project_id AND a.member_id=m.id
    LEFT JOIN team_project_defaults d ON d.project_id=p.project_id
    WHERE s.state='confirmed' AND (m.hosted_account_id IS NULL OR h.id IS NOT NULL)
      AND (m.role='owner' OR (m.role='admin' AND COALESCE(a.access,d.access,'edit')='edit'));
  CREATE TRIGGER IF NOT EXISTS team_workflow_card_change
    AFTER UPDATE OF column_id, content_revision, planned_due_date, completed_at, archived_at ON cards
    WHEN OLD.column_id IS NOT NEW.column_id OR OLD.content_revision IS NOT NEW.content_revision
      OR OLD.planned_due_date IS NOT NEW.planned_due_date OR OLD.completed_at IS NOT NEW.completed_at
      OR OLD.archived_at IS NOT NEW.archived_at BEGIN
    UPDATE team_workflow_progress SET revision=revision+1, state=CASE WHEN step=0 THEN 'waiting' ELSE 'stale' END,
      confirmation=NULL WHERE card_id=NEW.id;
  END;
  CREATE TRIGGER IF NOT EXISTS team_workflow_invalidate_successors AFTER UPDATE OF state ON team_workflow_progress
    WHEN OLD.state='confirmed' AND NEW.state<>'confirmed' BEGIN
    UPDATE team_workflow_progress SET state='stale', revision=revision+1, confirmation=NULL
      WHERE plan_id=NEW.plan_id AND step>0 AND state<>'stale' AND card_id IN (
        WITH RECURSIVE descendants(id) AS (
          SELECT NEW.card_id UNION SELECT b.card_id FROM team_workflow_bindings b, json_each(b.after_json) edge
            JOIN descendants d ON d.id=edge.value WHERE b.plan_id=NEW.plan_id
        ) SELECT id FROM descendants WHERE id<>NEW.card_id
      );
  END;`);
  for (const table of ['team_member_runs', 'sessions']) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS team_workflow_start_${table} AFTER INSERT ON ${table} BEGIN
      UPDATE team_workflow_progress SET revision=revision+1, confirmation=NULL,
        state=CASE WHEN state='confirmed' THEN 'selected' ELSE state END WHERE card_id=NEW.card_id;
    END;`);
  }
  // Old selections are not completions. Never infer ownership of pre-existing edges.
  db.exec(`INSERT OR IGNORE INTO team_workflow_progress (card_id,plan_id,step,total,state,manual,created_edges)
    SELECT b.card_id,p.id,json_extract(item.value,'$.step'),
      json_array_length(p.plan_json,'$.tasks['||item.key||'].steps'),
      CASE WHEN json_extract(item.value,'$.step')=0 THEN 'waiting' ELSE 'stale' END,0,'[]'
    FROM team_workflow_bindings b JOIN team_workflow_plans p ON p.id=b.plan_id
      JOIN json_each(p.cards_json) item ON json_extract(item.value,'$.cardId')=b.card_id
    WHERE NOT EXISTS (SELECT 1 FROM team_workflow_progress s WHERE s.card_id=b.card_id)`);
}

export function initializeProgress(db: Database.Database, id: string, plan: PlanDetail['plan'],
  cards: PlanPosition[], created: Map<string, string[]>) {
  const insert = db.prepare(`INSERT INTO team_workflow_progress (plan_id,card_id,total,manual,created_edges) VALUES (?,?,?,?,?)`);
  plan.tasks.forEach((task, index) => {
    const { cardId } = cards[index]!;
    insert.run(id, cardId, task.steps.length, Number(task.steps.every(step => !step.role)), JSON.stringify(created.get(cardId) ?? []));
  });
}

export function latestStepRuns(db: Database.Database, cardId: string) {
  return db.prepare(`SELECT
    (SELECT id FROM sessions WHERE card_id=? ORDER BY started_at DESC, rowid DESC LIMIT 1) AS local,
    (SELECT id FROM team_member_runs WHERE card_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1) AS member`)
    .get(cardId, cardId) as { local: string | null; member: string | null };
}

/** A host run receives the card, never a separate team step instruction. A completed
 * capture includes failed captures, so check the result, attribution and scope as well. */
export function provedHostStep(db: Database.Database, cardId: string, sessionId: string, coding: boolean) {
  return !!db.prepare(`SELECT 1 FROM sessions s
    JOIN cards c ON c.id=s.card_id AND c.project_id=s.project_id AND c.archived_at IS NULL AND c.completed_at IS NULL
    JOIN team_workflow_progress p ON p.card_id=c.id AND p.state='selected' AND p.card_revision=c.content_revision
      AND p.column_id=c.column_id AND p.local_id IS NOT s.id
    JOIN session_card_revisions v ON v.session_id=s.id AND v.card_id=c.id AND v.content_revision=c.content_revision
    JOIN session_finalizations f ON f.session_id=s.id
    JOIN session_run_evidence l ON l.session_id=s.id
    JOIN session_run_git_result g ON g.session_id=s.id
    WHERE s.id=? AND s.card_id=? AND s.state='exited' AND s.exit_code=0 AND s.interrupted_at IS NULL
      AND f.stop_requested_at IS NULL AND f.process_exit_code=0 AND f.git_capture_state='captured'
      AND l.mode IN ('interactive','one-shot') AND l.prompt_delivery IN ('argv','pty-written')
      AND EXISTS (SELECT 1 FROM json_each(l.sources_json) WHERE value='card-text')
      AND EXISTS (SELECT 1 FROM team_workflow_step_events e WHERE e.plan_id=p.plan_id AND e.card_id=p.card_id
        AND e.step=p.step AND e.step_revision<p.revision AND e.action IN ('advance','confirm')
        AND e.local_id IS p.local_id AND e.recorded_at<=l.git_checked_at AND e.plan_revision=(
          SELECT max(last.plan_revision) FROM team_workflow_step_events last
          WHERE last.plan_id=p.plan_id AND last.card_id=p.card_id))
      AND l.git_checked_at<=s.started_at AND s.started_at<=f.process_exited_at AND f.process_exited_at<=s.ended_at
      AND s.ended_at<=g.git_checked_at AND g.git_checked_at<=f.git_capture_finished_at
      AND length(l.git_head) IN (40,64) AND length(g.git_head)=length(l.git_head)
      AND l.git_head NOT GLOB '*[^0-9a-f]*' AND g.git_head NOT GLOB '*[^0-9a-f]*'
      AND g.git_scope=l.git_scope AND l.git_scope=CASE WHEN s.worktree_path IS NULL THEN 'project' ELSE 'card-worktree' END
      AND (s.worktree_path IS NULL OR EXISTS (SELECT 1 FROM card_worktrees w
        WHERE w.card_id=c.id AND w.project_id=c.project_id AND w.path=s.worktree_path))
      AND (?=0 OR (l.git_dirty=0 AND g.preexisting_changes=0 AND g.file_count>0
        AND json_array_length(g.files_json)=min(g.file_count,8)
        AND (g.git_dirty=1 OR (g.git_dirty=0 AND l.git_head<>g.git_head))
        AND NOT EXISTS (SELECT 1 FROM sessions peer WHERE peer.id<>s.id AND peer.project_id=s.project_id
          AND peer.worktree_path IS s.worktree_path AND peer.started_at<f.git_capture_finished_at
          AND (peer.ended_at IS NULL OR peer.ended_at>l.git_checked_at))
        AND NOT EXISTS (SELECT 1 FROM command_terminals t WHERE t.project_id=s.project_id
          AND t.worktree_path IS s.worktree_path AND t.started_at<f.git_capture_finished_at
          AND (t.ended_at IS NULL OR t.ended_at>l.git_checked_at))))`).get(sessionId, cardId, Number(coding));
}

/** A zero-path report is still useful for a reading task. For implementation steps
 * prove the exact opt-in from the command ledger, including after a later manual step.
 * The ordinary success status, a different edge or an archived plan is insufficient. */
export function unchangedStepAllowed(db: Database.Database, cardId: string, runId: string,
  plan?: { child: string; planId: string; confirmation: string | null }, automatic = false): boolean {
  const bound = db.prepare(`SELECT w.plan_id AS planId, w.step, w.step_revision AS revision,
      json_extract(p.plan_json,'$.tasks['||item.key||'].steps['||(w.step-1)||'].role') AS role
    FROM team_workflow_worker_steps w JOIN team_member_runs r ON r.id=w.run_id
    LEFT JOIN team_workflow_plans p ON p.id=w.plan_id AND p.project_id=r.project_id AND p.workspace_id=r.workspace_id
    LEFT JOIN json_each(p.cards_json) item ON json_extract(item.value,'$.cardId')=r.card_id
    WHERE w.run_id=? AND r.card_id=?`).get(runId, cardId) as
      { planId: string; role: string | null; step: number; revision: number } | undefined;
  // Only a known read/plan step may trigger automatic follow-up without file evidence.
  // Preserve ordinary, manually started text-only dependencies outside a workflow.
  if (!bound) return !automatic && !db.prepare('SELECT 1 FROM team_workflow_progress WHERE card_id=? AND step>0').get(cardId);
  if (!bound.role) return false;
  if (bound.role !== 'coding') return !automatic || ['planning', 'review', 'research', 'testing'].includes(bound.role);
  if (automatic || !plan?.confirmation || plan.planId !== bound.planId) return false;
  const row = db.prepare(`SELECT p.project_id, p.workspace_id, e.plan_revision, e.mutation_id, e.actor_id, e.card_revision, cmd.digest
    FROM team_workflow_confirmations s JOIN team_workflow_plans p ON p.id=s.plan_id
    JOIN team_workflow_bindings b ON b.plan_id=s.plan_id AND b.card_id=?
      AND EXISTS(SELECT 1 FROM json_each(b.after_json) edge WHERE edge.value=s.card_id)
    JOIN team_workflow_step_events e ON e.card_id=s.card_id AND e.plan_id=s.plan_id AND e.action='confirm'
      AND e.step=? AND e.step_revision=? AND e.member_id=s.member_id AND e.local_id IS s.local_id
    JOIN team_workflow_commands cmd ON cmd.workspace_id=p.workspace_id AND cmd.project_id=p.project_id
      AND cmd.actor_id=e.actor_id AND cmd.action='confirm' AND cmd.result_id=s.plan_id AND cmd.mutation_id=e.mutation_id
    JOIN team_members m ON m.id=e.actor_id AND m.role_revision=e.actor_revision AND m.role IN ('owner','admin')
    WHERE s.plan_id=? AND s.card_id=? AND s.confirmation=? AND s.member_id=? AND s.step=s.total
      AND (s.step>e.step OR s.confirmation=e.mutation_id)`).get(plan.child, bound.step, bound.revision + 1, plan.planId, cardId,
        plan.confirmation, runId) as { project_id: string; workspace_id: string; plan_revision: number; mutation_id: string;
        actor_id: string; card_revision: number; digest: string } | undefined;
  if (!row || !teamMemberHasProjectCapability(db, row.actor_id, row.project_id, 'accept_plan') ||
    !teamMemberHasProjectCapability(db, row.actor_id, row.project_id, 'manage_task')) return false;
  try {
    const command = checkedPlanRequest({ projectId: row.project_id, workspaceId: row.workspace_id, expectedMemberId: row.actor_id,
      operation: { action: 'confirm', source: { id: plan.planId, revision: row.plan_revision - 1 }, mutationId: row.mutation_id,
        card: { cardId, revision: row.card_revision }, step: bound.step, stepRevision: bound.revision,
        confirmed: true, acceptedUnchanged: true } });
    return createHash('sha256').update(JSON.stringify(command)).digest('hex') === row.digest;
  } catch { return false; }
}

export function stepProgress(db: Database.Database, plan: PlanDetail, index: number): StepProgress | undefined {
  const position = plan.cards[index]!;
  const row = db.prepare(`SELECT s.revision, s.step, s.state, c.content_revision AS cardRevision, c.column_id AS columnId,
      s.local_id, s.member_id, s.card_revision AS boundRevision, s.column_id AS boundColumn
    FROM team_workflow_progress s JOIN cards c ON c.id=s.card_id
    JOIN team_workflow_plans p ON p.id=s.plan_id AND p.project_id=c.project_id
    WHERE s.card_id=? AND s.plan_id=?`).get(position.cardId, plan.id) as (Omit<StepProgress, 'needsRun'> & {
      step: number; local_id: string | null; member_id: string | null; boundRevision: number; boundColumn: string;
    }) | undefined;
  if (!row) return undefined;
  const { step, revision, cardRevision, columnId } = row;
  const task = plan.plan.tasks[index]!;
  let state = row.state;
  if (step !== position.step || (step && (row.boundRevision !== cardRevision || row.boundColumn !== columnId
    || task.steps[step - 1]?.columnId !== columnId))) state = 'stale';
  if (state === 'confirmed' && !db.prepare('SELECT 1 FROM team_workflow_confirmations WHERE card_id=?')
    .get(position.cardId)) state = 'stale';
  let needsRun = false;
  let unchanged = false;
  const assignment = task.steps[step - 1];
  if (state === 'selected' && assignment?.role) {
    const current = latestStepRuns(db, position.cardId);
    if (current.member !== row.member_id) {
      const completed = db.prepare(`SELECT json_array_length(r.changed_paths_json) AS paths
        FROM team_member_runs r JOIN team_workflow_worker_steps w ON w.run_id=r.id
        WHERE r.id=? AND r.card_id=? AND r.card_revision=? AND w.plan_id=? AND w.step=? AND w.step_revision=?
          AND r.state='succeeded' AND r.exit_code=0 AND r.stop_requested_at IS NULL`)
        .get(current.member, position.cardId, cardRevision, plan.id, step, revision) as { paths: number } | undefined;
      needsRun = !completed;
      unchanged = assignment.role === 'coding' && completed?.paths === 0;
    } else {
      // An ordinary host session never received this member's frozen step instruction.
      needsRun = !!assignment.instruction || !current.local || current.local === row.local_id ||
        !provedHostStep(db, position.cardId, current.local, assignment.role === 'coding');
    }
  }
  return { revision, state, cardRevision, columnId, needsRun, ...(unchanged && { unchanged: true }) };
}

export function recordStep(db: Database.Database, plan: PlanDetail, position: PlanPosition, actorId: string,
  action: 'advance' | 'confirm' | 'restart', mutationId: string) {
  const { cardId, step } = position;
  const { local, member } = latestStepRuns(db, cardId);
  const state = action === 'confirm' ? 'confirmed' : action === 'restart' ? 'waiting' : 'selected';
  db.prepare(`UPDATE team_workflow_progress SET revision=revision+1, step=?, state=?, local_id=?, member_id=?, confirmation=?,
      (card_revision,column_id)=(SELECT content_revision,column_id FROM cards WHERE id=?)
    WHERE plan_id=? AND card_id=?`).run(step, state, local, member, action === 'confirm' ? mutationId : null, cardId, plan.id, cardId);
  db.prepare(`INSERT INTO team_workflow_step_events
    SELECT plan_id,?,card_id,step,revision,card_revision,column_id,?,?,?,local_id,member_id,?,
      (SELECT role_revision FROM team_members WHERE id=?)
    FROM team_workflow_progress WHERE plan_id=? AND card_id=?`)
    .run(plan.revision + 1, action, actorId, mutationId, new Date().toISOString(), actorId, plan.id, cardId);
}

/** An existing board edge does not belong to the producer's template. It must
 * wait for that route, but cannot borrow any of its special release rules. */
export function producerWorkflows(db: Database.Database, ids: readonly string[]) {
  return db.prepare(`SELECT b.card_id AS parent, b.plan_id AS planId, s.confirmation
    FROM team_workflow_bindings b LEFT JOIN team_workflow_confirmations s
      ON s.card_id=b.card_id AND s.plan_id=b.plan_id AND s.step=s.total
    WHERE b.card_id IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify(ids)) as { parent: string; planId: string; confirmation: string | null }[];
}

/** Only an edge actually introduced by an entirely manual predecessor may rely
 * on a human receipt alone. Retained QA, split and whiteboard gates stay intact. */
export function workflowPrerequisites(db: Database.Database, cardIds: readonly string[]) {
  const targets = JSON.stringify(cardIds);
  if (!cardIds.length || !db.prepare("SELECT 1 FROM team_workflow_bindings WHERE card_id IN (SELECT value FROM json_each(?)) AND after_json<>'[]' LIMIT 1")
    .get(targets)) return [];
  return db.prepare(`SELECT b.card_id AS child, edge.value AS parent, b.plan_id AS planId,
    CASE WHEN s.step=s.total THEN s.confirmation END AS confirmation,
    s.manual=1 AND s.local_id IS NULL AND s.member_id IS NULL
      AND EXISTS(SELECT 1 FROM json_each(child.created_edges) WHERE value=edge.value)
      AND NOT EXISTS(SELECT 1 FROM team_coordination_cards WHERE card_id=edge.value) AS manual
    FROM team_workflow_bindings b JOIN json_each(b.after_json) edge
    LEFT JOIN team_workflow_progress child ON child.card_id=b.card_id AND child.plan_id=b.plan_id
    LEFT JOIN team_workflow_confirmations s ON s.card_id=edge.value AND s.plan_id=b.plan_id
    WHERE b.card_id IN (SELECT value FROM json_each(?))`)
    .all(targets) as { child: string; parent: string; planId: string; confirmation: string | null; manual: number }[];
}
