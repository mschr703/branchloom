import type Database from 'better-sqlite3';
import type { StudioStore } from './store';

/** Neither a failure row nor a stop request proves that a checkout is idle.
 * These records are local observations only, never review or integration evidence. */
export function installLaunchObservations(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS local_unstarted_sessions (
      session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
      recorded_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS local_terminal_observations (
      terminal_id TEXT PRIMARY KEY REFERENCES command_terminals(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('unstarted', 'exited')),
      recorded_at TEXT NOT NULL
    );`);
}

export function recordUnstartedSession(store: StudioStore, id: string) {
  return store.db.transaction(() => {
    const changed = store.db.prepare("UPDATE sessions SET state='failed',ended_at=? WHERE id=? AND state='running' AND exit_code IS NULL")
      .run(new Date().toISOString(), id).changes;
    if (changed) store.db.prepare('INSERT INTO local_unstarted_sessions (session_id, recorded_at) VALUES (?,?)')
      .run(id, new Date().toISOString());
    return store.session(id);
  }).immediate();
}

/** A generic PTY exception may happen after a process was created. Stay conservative. */
export function rejectedBeforeLaunch(error: unknown): boolean {
  const err = error as NodeJS.ErrnoException | undefined;
  return !!err && typeof err.syscall === 'string' && /^spawn(?: |$)/.test(err.syscall)
    && ['ENOENT','EACCES','ENOEXEC','ENOTDIR','E2BIG','ENAMETOOLONG'].includes(err.code ?? '');
}

// The stopped row records a request. This PTY still owns its folder until
// onExit, even if another connection has opened the database in the meantime.
// Old receipts are not process handles and must not permanently lock a project.
const closingTerminals = new Set<string>();
export function holdTerminalUntilExit(id: string) { closingTerminals.add(id); }
export function releaseExitedTerminal(id: string) { return closingTerminals.delete(id); }
export function terminalExitPending(id: string) { return closingTerminals.has(id); }

/** A worker cannot see the main thread's PTY handles. Check those at dispatch,
 * then follow only new stops in SQLite. Older stops may predate this app run. */
const workerSince = new WeakMap<Database.Database, number>();
export function batchTerminalBoundary(db: Database.Database, projectId: string): number | undefined {
  if (terminalOccupied(db, projectId)) return;
  return db.prepare('SELECT coalesce(max(rowid),0) FROM command_terminals').pluck().get() as number;
}
export function observeWorkerTerminals(db: Database.Database, since: number) { workerSince.set(db, since); }
function occupiedInWorker(db: Database.Database, projectId: string, cardId?: string | null) {
  const since = workerSince.get(db);
  return since !== undefined && !!db.prepare(`SELECT 1 FROM command_terminals t
    WHERE t.project_id=? AND (? OR t.card_id IS ?) AND (t.state='running' OR (t.rowid>? AND t.state='stopped'
      AND NOT EXISTS (SELECT 1 FROM local_terminal_observations o WHERE o.terminal_id=t.id AND o.kind='exited')))
    LIMIT 1`).get(projectId, Number(cardId === undefined), cardId ?? null, since);
}

/** A stop request only blocks the folder it came from. A round can use
 * several folders, so its project-wide check stays separate. */
export function requireExitedTerminal(db: Database.Database, projectId: string, cardId?: string | null) {
  if (occupiedInWorker(db, projectId, cardId ?? null) || closingTerminals.size && db.prepare(`SELECT 1 FROM command_terminals
    WHERE project_id=? AND card_id IS ? AND id IN (SELECT value FROM json_each(?)) LIMIT 1`)
    .get(projectId, cardId ?? null, JSON.stringify([...closingTerminals]))) {
    throw new Error('Das Prozessende ist noch nicht bestätigt.');
  }
}
export function terminalOccupied(db: Database.Database, projectId: string): boolean {
  if (workerSince.has(db)) return occupiedInWorker(db, projectId);
  return !!db.prepare(`SELECT 1 FROM command_terminals WHERE project_id=? AND
    (state='running' OR id IN (SELECT value FROM json_each(?))) LIMIT 1`)
    .get(projectId, JSON.stringify([...closingTerminals]));
}

export function recordTerminalObservation(store: StudioStore, id: string, type: 'unstarted' | 'exited', exitCode: number | null) {
  const db = store.db;
  if (!db.open) return;
  db.transaction(() => {
    const now = new Date().toISOString();
    const changed = type === 'exited'
      ? db.prepare("UPDATE command_terminals SET ended_at=?, exit_code=? WHERE id=? AND state='stopped' AND exit_code IS NULL")
        .run(now, Number.isInteger(exitCode) ? exitCode : null, id).changes
      : db.prepare("UPDATE command_terminals SET state='failed', ended_at=? WHERE id=? AND state='running' AND exit_code IS NULL")
        .run(now, id).changes;
    if (changed) db.prepare('INSERT OR IGNORE INTO local_terminal_observations (terminal_id, kind, recorded_at) VALUES (?,?,?)')
      .run(id, type, now);
  }).immediate();
}
