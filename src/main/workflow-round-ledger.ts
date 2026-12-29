import type Database from 'better-sqlite3';
import { MAX_ROUND_STARTS, type WorkflowRoundEnd, type WorkflowRoundStatus } from '../shared/workflow-round';

/** Durable receipts only. A receipt can never authorize a launch after reopening the database. */
export function installWorkflowRounds(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS workflow_rounds (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL, started_at TEXT NOT NULL, limits_json TEXT NOT NULL,
    ended_at TEXT, reason TEXT, remainder_json TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS workflow_round_open ON workflow_rounds(project_id) WHERE ended_at IS NULL;
  CREATE INDEX IF NOT EXISTS workflow_round_project ON workflow_rounds(project_id);
  CREATE TABLE IF NOT EXISTS workflow_round_revocations (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    generation INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS workflow_round_attempts (
    activation_id TEXT NOT NULL REFERENCES workflow_rounds(id) ON DELETE CASCADE,
    workflow_id TEXT NOT NULL, step_index INTEGER NOT NULL, approved INTEGER NOT NULL,
    started_at TEXT NOT NULL, session_id TEXT UNIQUE, completed INTEGER,
    PRIMARY KEY (activation_id, workflow_id, step_index)
  );`);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('workflow_rounds') WHERE name='remainder_json'").get())
    db.exec('ALTER TABLE workflow_rounds ADD COLUMN remainder_json TEXT');
  db.prepare("UPDATE workflow_rounds SET ended_at = ?, reason = 'restart' WHERE ended_at IS NULL")
    .run(new Date().toISOString());
}

/** Bind a preview to the most recent pause, even if a resume immediately removes the pause row. */
export function workflowRoundGeneration(db: Database.Database, projectId: string): number {
  return (db.prepare('SELECT generation FROM workflow_round_revocations WHERE project_id=?').pluck().get(projectId) as number | undefined) ?? 0;
}

/** Called inside the same transaction that pauses the project. This never stores a launch token. */
export function revokeWorkflowRounds(db: Database.Database, projectId: string): void {
  db.prepare(`INSERT INTO workflow_round_revocations(project_id,generation) VALUES (?,1)
    ON CONFLICT(project_id) DO UPDATE SET generation=generation+1`).run(projectId);
  const current = openWorkflowRound(db, projectId);
  if (current) closeWorkflowRound(db, current, 'stopped');
}

/** A finished round cannot grant further starts to independent background schedulers. */
export function workflowRoundAttempt(db: Database.Database, sessionId: string): boolean {
  return !!db.prepare('SELECT 1 FROM workflow_round_attempts WHERE session_id=?').get(sessionId);
}

export function openWorkflowRound(db: Database.Database, projectId: string): string | undefined {
  return db.prepare('SELECT id FROM workflow_rounds WHERE project_id = ? AND ended_at IS NULL')
    .pluck().get(projectId) as string | undefined;
}

export function assertNoWorkflowRound(db: Database.Database, projectId: string): void {
  if (openWorkflowRound(db, projectId)) throw new Error('Zuerst die laufende Arbeitsrunde im Workflow beenden.');
}

/** Stop automatic work atomically. Live processes are deliberately left alone. */
export function closeWorkflowRound(db: Database.Database, id: string, reason: WorkflowRoundEnd): void {
  db.transaction(() => {
    const row = db.prepare(`UPDATE workflow_rounds SET ended_at = ?, reason = ?
      WHERE id = ? AND ended_at IS NULL RETURNING project_id, run_id`)
      .get(new Date().toISOString(), reason, id) as { project_id: string; run_id: string } | undefined;
    if (row) db.prepare(`UPDATE workflows SET state = 'paused', updated_at = ?
      WHERE project_id = ? AND state = 'running' AND id IN (
        SELECT workflow_id FROM workflow_plan_members WHERE run_id = ?)`)
      .run(new Date().toISOString(), row.project_id, row.run_id);
  }).immediate();
}

export function savedRoundLimits(json: string): WorkflowRoundStatus['limits'] {
  try {
    const { endAt, maxStarts, approveSteps, continueIndependent } = JSON.parse(json);
    if (typeof endAt === 'string' && new Date(endAt).toISOString() === endAt
      && Number.isSafeInteger(maxStarts) && maxStarts >= 1 && maxStarts <= MAX_ROUND_STARTS
      && typeof approveSteps === 'boolean' && typeof continueIndependent === 'boolean')
      return { endAt, maxStarts, approveSteps, continueIndependent };
  } catch { /* Older or damaged receipts cannot authorize anything. */ }
  return null;
}

export function latestWorkflowRound(db: Database.Database, projectId: string): WorkflowRoundStatus | undefined {
  const row = db.prepare(`SELECT id, run_id AS runId, started_at AS startedAt, ended_at AS endedAt,
    reason, limits_json AS limits, remainder_json IS NOT NULL AS scoped
    FROM workflow_rounds WHERE project_id = ? ORDER BY rowid DESC LIMIT 1`)
    .get(projectId) as (Omit<WorkflowRoundStatus, 'limits' | 'attempts'> & { limits: string; scoped: number }) | undefined;
  if (!row) return undefined;
  const attempts = db.prepare(`SELECT workflow_id AS workflowId, step_index AS stepIndex, approved,
    session_id AS sessionId, started_at AS startedAt, completed FROM workflow_round_attempts
    WHERE activation_id = ? ORDER BY rowid`).all(row.id) as WorkflowRoundStatus['attempts'];
  const { scoped, ...status } = row;
  const limits = savedRoundLimits(row.limits);
  const interrupted = row.endedAt && (row.reason === 'offline' || row.reason === 'restart');
  return { ...status, limits, ...(scoped && interrupted && limits && attempts.length < limits.maxStarts
    && Date.parse(limits.endAt) > Date.now() ? { canReviewRemaining: true as const } : {}), attempts: attempts.map(item => ({
    ...item, approved: !!item.approved, completed: item.completed === null ? null : !!item.completed,
  })) };
}
