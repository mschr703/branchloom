import type Database from 'better-sqlite3';
import type { StudioStore } from './store';

const MAX_CARDS = 1_000;

/** Cards a person does not want on the whiteboard, such as pure information. Nothing about the card itself changes. */
export function installHiddenWhiteboardCards(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS whiteboard_hidden_cards (
    card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    hidden_at TEXT NOT NULL
  )`);
}

export function hiddenWhiteboardCards(store: StudioStore, projectId: string): string[] {
  return (store.db.prepare('SELECT h.card_id AS id FROM whiteboard_hidden_cards h JOIN cards c ON c.id = h.card_id WHERE c.project_id = ? ORDER BY h.rowid')
    .all(projectId) as Array<{ id: string }>).map(({ id }) => id);
}

export function hideWhiteboardCards(store: StudioStore, input: { projectId: string; cardIds: string[]; hidden: boolean }): void {
  const { projectId, cardIds, hidden } = input ?? {};
  if (typeof hidden !== 'boolean' || !Array.isArray(cardIds) || !cardIds.length || cardIds.length > MAX_CARDS
    || !cardIds.every(id => typeof id === 'string' && id)) throw new Error('Ungültige Kartenauswahl für das Whiteboard.');
  store.db.transaction(() => {
    if (store.db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(projectId))
      throw new Error('Board-Karten lassen sich nur in lokalen Projekten ergänzen.');
    const own = store.db.prepare('SELECT 1 FROM cards WHERE id = ? AND project_id = ?');
    if (!cardIds.every(id => own.get(id, projectId))) throw new Error('Karte fehlt in diesem Projekt. Bitte das Board erneut prüfen.');
    markHiddenWhiteboardCards(store, cardIds, hidden);
  }).immediate();
}

/** The caller holds the transaction and has checked that these cards belong to the project. */
export function markHiddenWhiteboardCards(store: StudioStore, cardIds: readonly string[], hidden: boolean): void {
  const change = hidden ? store.db.prepare('INSERT OR IGNORE INTO whiteboard_hidden_cards (card_id, hidden_at) VALUES (?, ?)')
    : store.db.prepare('DELETE FROM whiteboard_hidden_cards WHERE card_id = ?');
  const stamp = new Date().toISOString();
  for (const id of cardIds) if (hidden) change.run(id, stamp); else change.run(id);
}
