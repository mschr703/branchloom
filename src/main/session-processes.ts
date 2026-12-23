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
  const columns = db.prepare('PRAGMA table_info(session_processes)').all() as Array<{ name: string }>;
  for (const name of ['identified_at', 'seen_at']) if (!columns.some(item => item.name === name)) db.exec(`ALTER TABLE session_processes ADD COLUMN ${name} TEXT`);
  // This app was closed or crashed during these runs. Their last output is the last proof that the process was alive.
  db.exec(`UPDATE session_processes SET seen_at = (SELECT coalesce(s.last_output_at, session_processes.identified_at) FROM sessions s WHERE s.id = session_id)
    WHERE seen_at IS NULL AND session_id IN (SELECT id FROM sessions WHERE state = 'running')`);
}

export function recordSessionProcess(db: Database.Database, input: SessionProcess): void {
  const pid = Number.isInteger(input.pid) && input.pid! > 0 ? input.pid : null;
  // The process holds its ID at this moment. Whoever gets the same ID later must have started after it.
  db.prepare(`INSERT INTO session_processes (session_id, pid, executable, cwd, spawned_at, identified_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET pid = excluded.pid, identified_at = excluded.identified_at WHERE session_processes.pid IS NULL`)
    .run(input.sessionId, pid, input.executable, input.cwd, input.spawnedAt, pid && new Date().toISOString());
}

export function sessionProcess(db: Database.Database, sessionId: string): SessionProcess | null {
  return db.prepare('SELECT session_id AS sessionId, pid, executable, cwd, spawned_at AS spawnedAt FROM session_processes WHERE session_id = ?')
    .get(sessionId) as SessionProcess | undefined ?? null;
}
