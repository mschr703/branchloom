import type Database from 'better-sqlite3';
import type { CardWorkspaceChoice } from '../shared/card-workspace';

export function installCardWorkspaces(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS card_workspaces (
    card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    folder TEXT CHECK (folder IN ('own','project')),
    base_ref TEXT,
    chosen_at TEXT NOT NULL
  )`);
}

type Row = CardWorkspaceChoice & { cardId: string; branch: string | null; commit: string | null; by: string | null; byName: string | null; at: string | null };

/**
 * What applies to a start here. A base that the team fixed needs an own folder, because the project folder stands on its branch.
 * A base from before the project was shared applies to nobody any more, except to a folder that already started from it.
 */
const read = `SELECT c.id AS cardId, CASE WHEN x.card_id IS NULL THEN w.folder ELSE 'own' END AS folder,
    CASE WHEN x.card_id IS NULL AND (t.project_id IS NULL OR EXISTS (SELECT 1 FROM card_worktrees f WHERE f.card_id = c.id)) THEN w.base_ref END AS baseRef,
    x.branch, x.commit_id AS "commit", x.chosen_by AS "by", x.chosen_at AS "at", (SELECT m.display_name FROM team_members m WHERE m.id = x.chosen_by) AS byName
  FROM cards c LEFT JOIN card_workspaces w ON w.card_id = c.id LEFT JOIN team_projects t ON t.project_id = c.project_id
    LEFT JOIN team_card_bases x ON x.card_id = c.id AND t.project_id IS NOT NULL
  WHERE (w.card_id IS NOT NULL OR x.card_id IS NOT NULL)`;
const choice = ({ folder, baseRef, branch, commit, by, byName, at }: Row): CardWorkspaceChoice =>
  ({ folder, baseRef, ...(branch && commit && by && at && { team: { branch, commit, by, byName, at } }) });

export function cardWorkspace(db: Database.Database, cardId: string): CardWorkspaceChoice | null {
  const row = db.prepare(read + ' AND c.id = ?').get(cardId) as Row | undefined;
  return row ? choice(row) : null;
}

export function cardWorkspaces(db: Database.Database, projectId: string): Record<string, CardWorkspaceChoice> {
  const rows = db.prepare(read + ' AND c.project_id = ?').all(projectId) as Row[];
  return Object.fromEntries(rows.map(row => [row.cardId, choice(row)]));
}

/** The saved choice of this device, whether it applies or not. */
export function savedCardWorkspace(db: Database.Database, cardId: string): CardWorkspaceChoice | null {
  return db.prepare('SELECT folder, base_ref AS baseRef FROM card_workspaces WHERE card_id = ?').get(cardId) as CardWorkspaceChoice | undefined ?? null;
}

export function saveCardWorkspace(db: Database.Database, cardId: string, choice: CardWorkspaceChoice): void {
  if (!choice.folder && !choice.baseRef) db.prepare('DELETE FROM card_workspaces WHERE card_id = ?').run(cardId);
  else db.prepare(`INSERT INTO card_workspaces (card_id, folder, base_ref, chosen_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(card_id) DO UPDATE SET folder = excluded.folder, base_ref = excluded.base_ref, chosen_at = excluded.chosen_at`)
    .run(cardId, choice.folder, choice.baseRef, new Date().toISOString());
}
