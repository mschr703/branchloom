import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';

export const visualAttemptLimit = 3;
export const visualAttemptWindow = 86_400_000;

/** Identical pixels on the same card revision and viewport can share an opinion. */
export function visualSourceKey(projectId: string, cardId: string, revision: number | null,
  width: number, height: number, png: Buffer): string {
  return createHash('sha256').update(JSON.stringify([projectId, cardId, revision, width, height]))
    .update(png).digest('hex');
}

/** Inbox readers also need the local receipts before any reviewer is constructed. */
export function installVisualChecks(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS visual_check_attempts (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    started_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS visual_check_budget ON visual_check_attempts(project_id, started_at);
  CREATE TABLE IF NOT EXISTS visual_check_reservations (
    source_key TEXT PRIMARY KEY, attempt_id TEXT NOT NULL REFERENCES visual_check_attempts(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS visual_check_results (
    source_key TEXT PRIMARY KEY, report_id TEXT NOT NULL REFERENCES card_qa_reports(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    reviewer_id TEXT NOT NULL, reviewer_name TEXT NOT NULL, model TEXT,
    observation TEXT NOT NULL, question TEXT, finished_at TEXT NOT NULL
  );`);
}
