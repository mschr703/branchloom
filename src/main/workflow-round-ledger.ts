import type Database from 'better-sqlite3';
import { MAX_ROUND_STARTS, type RoundUsageLimit, type WorkflowRoundEnd, type WorkflowRoundPreview, type WorkflowRoundStatus } from '../shared/workflow-round';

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
  CREATE TABLE IF NOT EXISTS workflow_round_usage_limits (
    activation_id TEXT PRIMARY KEY REFERENCES workflow_rounds(id) ON DELETE CASCADE,
    program TEXT NOT NULL, resets_at TEXT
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

/** A provider may end a command without preserving a conversation. This is a stop, never a continuation grant. */
export function recordRoundLimit(db: Database.Database, sessionId: string, limit: RoundUsageLimit) {
  db.transaction(() => {
    const id = db.prepare(`SELECT a.activation_id FROM workflow_round_attempts a
      JOIN workflow_rounds r ON r.id=a.activation_id
      JOIN sessions s ON s.id=a.session_id AND s.project_id=r.project_id
      WHERE s.id=? AND s.state='failed'`).pluck().get(sessionId) as string | undefined;
    if (!id) return;
    // A command may exit after an offline pause. Record its own receipt without rewriting the earlier stop reason.
    db.prepare('INSERT OR IGNORE INTO workflow_round_usage_limits(activation_id,program,resets_at) VALUES (?,?,?)')
      .run(id, limit.program, limit.resetsAt);
    closeWorkflowRound(db, id, 'usageLimit');
  }).immediate();
}

export function roundUsageLimit(db: Database.Database, id: string): RoundUsageLimit | undefined {
  const row = db.prepare('SELECT program, resets_at AS resetsAt FROM workflow_round_usage_limits WHERE activation_id=?')
    .get(id) as RoundUsageLimit | undefined;
  if (!row || (row.program !== 'Codex' && row.program !== 'Claude Code')) return;
  return { program: row.program, resetsAt: row.resetsAt && Number.isFinite(Date.parse(row.resetsAt)) ? row.resetsAt : null };
}

/** A reset in this plan applies to the reported provider only. Never infer one from a generic failure. */
export function waitingForProvider(db: Database.Database, projectId: string, runId: string,
  preview: Pick<WorkflowRoundPreview, 'tasks'>): RoundUsageLimit | undefined {
  const limits = db.prepare(`SELECT l.program, MAX(l.resets_at) AS resetsAt FROM workflow_rounds r
    JOIN workflow_round_usage_limits l ON l.activation_id=r.id
    WHERE r.project_id=? AND r.run_id=? AND l.resets_at>? GROUP BY l.program ORDER BY resetsAt DESC`)
    .all(projectId, runId, new Date(Date.now()).toISOString()) as RoundUsageLimit[];
  return limits.find(limit => preview.tasks.some(task => task.steps.some(({ profile: { kind } }) =>
    (kind === 'claude' && limit.program === 'Claude Code') || (kind === 'codex' && limit.program === 'Codex'))));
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
  const usageLimit = row.endedAt && roundUsageLimit(db, row.id);
  if (usageLimit) status.usageLimit = usageLimit;
  const interrupted = row.endedAt && (row.reason === 'offline' || row.reason === 'restart'
    || (row.reason === 'usageLimit' && limits?.continueIndependent));
  return { ...status, limits, ...(scoped && interrupted && limits && attempts.length < limits.maxStarts
    && Date.parse(limits.endAt) > Date.now() ? { canReviewRemaining: true as const } : {}), attempts: attempts.map(item => ({
    ...item, approved: !!item.approved, completed: item.completed === null ? null : !!item.completed,
  })) };
}
