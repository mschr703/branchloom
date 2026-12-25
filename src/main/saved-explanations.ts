import type Database from 'better-sqlite3';
import type { RunExplanation, RunExplanationScope } from '../shared/run-explanation';

const KEPT = 500;

export function installRunExplanations(db: Database.Database): void {
  // A card of a team may only live on its server. Then this row is only on this device.
  db.exec(`CREATE TABLE IF NOT EXISTS run_explanations (
    run_id TEXT NOT NULL, language TEXT NOT NULL, project_id TEXT NOT NULL, workspace_id TEXT NOT NULL DEFAULT '', member_id TEXT NOT NULL DEFAULT '', card_id TEXT NOT NULL,
    answer_json TEXT NOT NULL, PRIMARY KEY (run_id, language, workspace_id, member_id)
  );
  CREATE TRIGGER IF NOT EXISTS run_explanations_card_gone AFTER DELETE ON cards BEGIN
    DELETE FROM run_explanations WHERE card_id = OLD.id AND workspace_id = '';
  END;
  CREATE TRIGGER IF NOT EXISTS run_explanations_session_gone AFTER DELETE ON sessions BEGIN
    DELETE FROM run_explanations WHERE run_id = OLD.id AND workspace_id = '';
  END`);
}

type Scope = RunExplanationScope;

export function savedExplanation(db: Database.Database, { projectId, team, runId, cardId }: Scope, language: string): RunExplanation | null {
  const found = db.prepare('SELECT answer_json FROM run_explanations WHERE run_id = ? AND language = ? AND project_id = ? AND card_id = ? AND workspace_id = ? AND member_id = ?').pluck()
    .get(runId, language, projectId, cardId, team?.workspaceId ?? '', team?.memberId ?? '') as string | undefined;
  return found ? JSON.parse(found) as RunExplanation : null;
}

/** The oldest ones make room. */
export function keepExplanation(db: Database.Database, { projectId, team, runId, cardId }: Scope, language: string, answer: RunExplanation): void {
  // The card can be gone by the time the agent answers.
  if (!team && !db.prepare('SELECT 1 FROM cards WHERE id = ?').get(cardId)) return;
  db.prepare('INSERT OR REPLACE INTO run_explanations (run_id, language, project_id, workspace_id, member_id, card_id, answer_json) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(runId, language, projectId, team?.workspaceId ?? '', team?.memberId ?? '', cardId, JSON.stringify(answer));
  db.prepare('DELETE FROM run_explanations WHERE rowid NOT IN (SELECT rowid FROM run_explanations ORDER BY rowid DESC LIMIT ?)').run(KEPT);
}
