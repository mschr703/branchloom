import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';

/** A person confirmed the state of a card with a passage of its own text. That is neither a run nor a check result. */
export function installCardStateSources(db: Database.Database): void {
  const fields = db.pragma('table_info(card_column_events)') as { name: string }[];
  if (!fields.some(field => field.name === 'passage')) db.exec('ALTER TABLE card_column_events ADD COLUMN passage TEXT');
}

/** Belongs to the move that was just recorded in the same transaction. */
export function recordStateSource(db: Database.Database, cardId: string, passage: string): void {
  db.prepare('UPDATE card_column_events SET passage=? WHERE rowid=(SELECT MAX(rowid) FROM card_column_events WHERE card_id=?)').run(passage, cardId);
}

/** A new card was confirmed right in this column. It has no earlier one, so the event names the same column twice. */
export function recordFirstState(db: Database.Database, cardId: string, passage: string): void {
  db.prepare(`INSERT INTO card_column_events (id, card_id, from_column_id, to_column_id, from_column_name, to_column_name, recorded_at, passage)
    SELECT ?, c.id, k.id, k.id, k.name, k.name, c.updated_at, ? FROM cards c JOIN columns k ON k.id=c.column_id WHERE c.id=?`).run(randomUUID(), passage, cardId);
}

/** Only for cards that still stand where the person confirmed them. Every later move ends it. */
export function stateSources(db: Database.Database, projectId: string): Record<string, { passage: string; at: string }> {
  const rows = db.prepare(`SELECT e.card_id AS id, e.passage, e.recorded_at AS at FROM card_column_events e
    JOIN cards c ON c.id=e.card_id AND c.column_id=e.to_column_id
    WHERE c.project_id=? AND e.passage IS NOT NULL AND e.rowid=(SELECT MAX(rowid) FROM card_column_events WHERE card_id=e.card_id)`)
    .all(projectId) as { id: string; passage: string; at: string }[];
  return Object.fromEntries(rows.map(({ id, ...source }) => [id, source]));
}
