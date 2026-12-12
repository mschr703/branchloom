import type Database from 'better-sqlite3';
import type { StudioStore } from './store';

export type CodexObservedKind = 'turn-started' | 'turn-completed' | 'command-started' | 'command-finished' | 'file-change' | 'error';
export type CodexObservedResult = 'completed' | 'failed' | 'unknown';

/** Metadata decoded from one-shot Codex JSONL. It contains no prompt, command, path, output or error text. */
export interface CodexMachineEvent {
  kind: CodexObservedKind;
  result?: CodexObservedResult;
  exitCode?: number | null;
  fileCount?: number | null;
}

const MAX_SAVED_PER_SESSION = 200;
const allowedKinds = new Set<CodexObservedKind>(['turn-started', 'turn-completed', 'command-started', 'command-finished', 'file-change', 'error']);
const allowedResults = new Set<CodexObservedResult>(['completed', 'failed', 'unknown']);

export function installCodexObservedEvents(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS codex_observed_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('turn-started','turn-completed','command-started','command-finished','file-change','error')),
    result TEXT CHECK(result IS NULL OR result IN ('completed','failed','unknown')),
    exit_code INTEGER, file_count INTEGER, observed_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_codex_observed_events_session ON codex_observed_events(session_id, id DESC);
  CREATE INDEX IF NOT EXISTS idx_codex_observed_events_time ON codex_observed_events(observed_at DESC, id DESC);`);
}

/** Keep the latest observed events for this exact stored session; never persist raw JSONL fields. */
export function recordCodexObservedEvents(store: StudioStore, sessionId: string, events: CodexMachineEvent[]): number {
  if (!events.length) return 0;
  store.session(sessionId);
  if (events.length > 100) throw new Error('Zu viele Codex-Ereignisse in einem Paket.');
  const insert = store.db.prepare(`INSERT INTO codex_observed_events
    (session_id, kind, result, exit_code, file_count, observed_at) VALUES (?, ?, ?, ?, ?, ?)`);
  const trim = store.db.prepare(`DELETE FROM codex_observed_events WHERE session_id = ? AND id NOT IN
    (SELECT id FROM codex_observed_events WHERE session_id = ? ORDER BY id DESC LIMIT ?)`);
  return store.db.transaction(() => {
    const observedAt = new Date().toISOString();
    for (const event of events) {
      if (!allowedKinds.has(event.kind) || event.result !== undefined && !allowedResults.has(event.result))
        throw new Error('Ungültiges Codex-Ereignis.');
      const exitCode = event.exitCode === undefined || event.exitCode === null ? null : event.exitCode;
      const fileCount = event.fileCount === undefined || event.fileCount === null ? null : event.fileCount;
      if (exitCode !== null && (!Number.isInteger(exitCode) || exitCode < -32768 || exitCode > 65535)
        || fileCount !== null && (!Number.isInteger(fileCount) || fileCount < 0 || fileCount > 999))
        throw new Error('Ungültige Codex-Ereignisdaten.');
      insert.run(sessionId, event.kind, event.result ?? null, exitCode, fileCount, observedAt);
    }
    trim.run(sessionId, sessionId, MAX_SAVED_PER_SESSION);
    return events.length;
  })();
}
