import type Database from 'better-sqlite3';
import type { PlanDetail, PlanPosition, StepProgress } from '../shared/team-workflow-plan';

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
  if (state === 'selected' && task.steps[step - 1]?.role) {
    const current = latestStepRuns(db, position.cardId);
    needsRun = current.member !== row.member_id
      ? !db.prepare("SELECT 1 FROM team_member_runs WHERE id=? AND state='succeeded' AND exit_code=0 AND stop_requested_at IS NULL")
        .get(current.member)
      : current.local === row.local_id || !db.prepare("SELECT 1 FROM sessions WHERE id=? AND state='exited' AND exit_code=0").get(current.local);
  }
  return { revision, state, cardRevision, columnId, needsRun };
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
