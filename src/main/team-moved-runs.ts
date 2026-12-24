import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import type { RunHandoff } from '../shared/run-handoff';
import type { AgentContextRun } from '../shared/team-agent-context';

/** Runs the owner made on their own device before the project moved to this hosted team server. */
export function installTeamMovedRuns(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_moved_runs (
    run_id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    started_at TEXT NOT NULL, run_json TEXT NOT NULL, task_digest TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_team_moved_runs ON team_moved_runs(card_id, started_at DESC);`);
}

type Kept = Omit<AgentContextRun, 'cardId' | 'runId' | 'startedAt'>;
interface Task { title: string; description: string }
const taskDigest = ({ title, description }: Task) => createHash('sha256').update(JSON.stringify([title, description])).digest('hex');

/** `task`: what the card says at the move, to notice later that it became a different one. False if the run is known already. */
export const keepMovedRun = (db: Database.Database, { cardId, runId, startedAt, ...run }: AgentContextRun, task: Task): boolean =>
  db.prepare('INSERT INTO team_moved_runs (run_id, card_id, started_at, run_json, task_digest) VALUES (?, ?, ?, ?, ?) ON CONFLICT(run_id) DO NOTHING')
    .run(runId, cardId, startedAt, JSON.stringify(run satisfies Kept), taskDigest(task)).changes > 0;

/** Newest first. */
export function movedRuns(db: Database.Database, cardId: string, limit: number): RunHandoff[] {
  const rows = db.prepare(`SELECT r.run_id AS sessionId, r.card_id AS cardId, r.started_at AS startedAt, r.run_json AS run, c.project_id AS projectId FROM team_moved_runs r JOIN cards c ON c.id = r.card_id
    WHERE r.card_id = ? ORDER BY r.started_at DESC, r.rowid DESC LIMIT ?`).all(cardId, limit) as Array<Pick<RunHandoff, 'sessionId' | 'cardId' | 'projectId' | 'startedAt'> & { run: string }>;
  return rows.map(({ run, ...row }) => {
    const { endedAt, finished, stopped, edited, notes, git } = JSON.parse(run) as Kept;
    return { ...row, agentName: '', endedAt, state: stopped ? 'stopped' : 'exited', finished, notes, editedAt: edited ? endedAt : null, moved: true, git: git && { ...git, preexisting: false, lines: null } };
  });
}

export function movedRunChanged(db: Database.Database, runId: string): boolean {
  const row = db.prepare('SELECT r.run_json AS run, r.task_digest AS digest, c.title, c.description FROM team_moved_runs r JOIN cards c ON c.id = r.card_id WHERE r.run_id = ?').get(runId) as
    Task & { run: string; digest: string } | undefined;
  return row !== undefined && ((JSON.parse(row.run) as Kept).changed || row.digest !== taskDigest(row));
}

/** False if the project has no such run. The facts from Git stay. */
export const forgetMovedNotes = (db: Database.Database, projectId: string, runId: string): boolean =>
  db.prepare(`UPDATE team_moved_runs SET run_json = json_set(run_json, '$.notes', json('null'), '$.edited', json('false'))
    WHERE run_id = ? AND card_id IN (SELECT id FROM cards WHERE project_id = ?)`).run(runId, projectId).changes > 0;
