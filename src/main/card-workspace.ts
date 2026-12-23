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

export function cardWorkspace(db: Database.Database, cardId: string): CardWorkspaceChoice | null {
  return db.prepare('SELECT folder, base_ref AS baseRef FROM card_workspaces WHERE card_id = ?').get(cardId) as CardWorkspaceChoice | undefined ?? null;
}

export function cardWorkspaces(db: Database.Database, projectId: string): Record<string, CardWorkspaceChoice> {
  const rows = db.prepare(`SELECT w.card_id AS cardId, w.folder, w.base_ref AS baseRef FROM card_workspaces w JOIN cards c ON c.id = w.card_id WHERE c.project_id = ?`)
    .all(projectId) as Array<CardWorkspaceChoice & { cardId: string }>;
  return Object.fromEntries(rows.map(({ cardId, ...choice }) => [cardId, choice]));
}

export function saveCardWorkspace(db: Database.Database, cardId: string, choice: CardWorkspaceChoice): void {
  if (!choice.folder && !choice.baseRef) db.prepare('DELETE FROM card_workspaces WHERE card_id = ?').run(cardId);
  else db.prepare(`INSERT INTO card_workspaces (card_id, folder, base_ref, chosen_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(card_id) DO UPDATE SET folder = excluded.folder, base_ref = excluded.base_ref, chosen_at = excluded.chosen_at`)
    .run(cardId, choice.folder, choice.baseRef, new Date().toISOString());
}
