import type Database from 'better-sqlite3';

/** What this app knew about the process of a run when it was started here. */
export interface SessionProcess { sessionId: string; pid: number | null; executable: string; cwd: string; spawnedAt: string }

export function installSessionProcesses(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS session_processes (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    pid INTEGER CHECK (pid IS NULL OR pid > 0),
    executable TEXT NOT NULL,
    cwd TEXT NOT NULL,
    spawned_at TEXT NOT NULL,
    gone_at TEXT
  );`);
}

export function recordSessionProcess(db: Database.Database, input: SessionProcess): void {
  db.prepare(`INSERT INTO session_processes (session_id, pid, executable, cwd, spawned_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET pid = coalesce(session_processes.pid, excluded.pid)`)
    .run(input.sessionId, Number.isInteger(input.pid) && input.pid! > 0 ? input.pid : null, input.executable, input.cwd, input.spawnedAt);
}

export function sessionProcess(db: Database.Database, sessionId: string): SessionProcess | null {
  return db.prepare('SELECT session_id AS sessionId, pid, executable, cwd, spawned_at AS spawnedAt FROM session_processes WHERE session_id = ?')
    .get(sessionId) as SessionProcess | undefined ?? null;
}
