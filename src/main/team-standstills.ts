import type { StudioStore } from './store';

/** An agent of this device that the team chat was told about because it may not get on. */
export interface TeamStandstill { runId: string; workspaceId: string; projectId: string; memberId: string; title: string; at: string }
type Database = StudioStore['db'];

/** The bell reads this table. No run survives the app, so it begins empty. Apart from the chat, because the store and with it the team server load this file. */
export function installTeamStandstills(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_chat_agent_stuck (
    run_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, project_id TEXT NOT NULL, member_id TEXT NOT NULL, title TEXT NOT NULL, at TEXT NOT NULL
  );
  DELETE FROM team_chat_agent_stuck;`);
}
export function teamStandstills(db: Database): TeamStandstill[] {
  // Only a device that ever knew a team has this table.
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'team_chat_agent_stuck'").get()) return [];
  return db.prepare('SELECT run_id AS runId, workspace_id AS workspaceId, project_id AS projectId, member_id AS memberId, title, at FROM team_chat_agent_stuck ORDER BY at DESC').all() as TeamStandstill[];
}
export function keepTeamStandstill(db: Database, { runId, workspaceId, projectId, memberId, title, at }: TeamStandstill): void {
  db.prepare('INSERT OR REPLACE INTO team_chat_agent_stuck(run_id, workspace_id, project_id, member_id, title, at) VALUES (?, ?, ?, ?, ?, ?)').run(runId, workspaceId, projectId, memberId, title, at);
}
export function forgetTeamStandstill(db: Database, runId: string): void {
  db.prepare('DELETE FROM team_chat_agent_stuck WHERE run_id = ?').run(runId);
}
