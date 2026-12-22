import type Database from 'better-sqlite3';

export const REFERENCE_LOCKED = 'Diese Karte ist eine Referenz. Mach sie zuerst wieder zu einer Aufgabe.';
const sharing = 'Das Team kann Referenzen noch nicht sperren. Mach sie vor der Teamfreigabe wieder zu Aufgaben.';

/**
 * The marker is enforced in SQLite, so every start path and an older desktop on the same file meet the same lock.
 * It is deliberately not a foreign key: previewCardDeletion treats each linked row as history, and a reference
 * without any other history may still go to the trash.
 */
export function installCardReferences(db: Database.Database) {
  const locked = (list: string) => `EXISTS (SELECT 1 FROM card_references WHERE id IN (${list}))
      BEGIN SELECT RAISE(ABORT, '${REFERENCE_LOCKED}'); END;`;
  const route = `NEW.state NOT IN ('done','cancelled') AND ${locked('SELECT value FROM json_each(NEW.card_ids_json)')}`;
  db.exec(`
    CREATE TABLE IF NOT EXISTS card_references (id TEXT PRIMARY KEY NOT NULL, stamp TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS reference_card_deleted AFTER DELETE ON cards
      BEGIN DELETE FROM card_references WHERE id=OLD.id; END;
    CREATE TRIGGER IF NOT EXISTS reference_before_session BEFORE INSERT ON sessions WHEN ${locked('NEW.card_id')}
    CREATE TRIGGER IF NOT EXISTS reference_before_queue BEFORE INSERT ON queue_runs WHEN ${locked('NEW.card_id')}
    CREATE TRIGGER IF NOT EXISTS reference_before_route BEFORE INSERT ON workflows WHEN ${route}
    CREATE TRIGGER IF NOT EXISTS reference_before_route_change BEFORE UPDATE OF card_ids_json ON workflows WHEN ${route}
    CREATE TRIGGER IF NOT EXISTS reference_before_team_share BEFORE INSERT ON team_projects
      WHEN EXISTS (SELECT 1 FROM card_references r JOIN cards c ON c.id=r.id WHERE c.project_id=NEW.project_id)
      BEGIN SELECT RAISE(ABORT, '${sharing}'); END;
  `);
}

export const isCardReference = (db: Database.Database, id: string) =>
  !!db.prepare('SELECT 1 FROM card_references WHERE id=?').get(id);

/** References that are visible on the board. Cards in the trash keep their marker for a later restore. */
export function referenceIds(db: Database.Database, projectId: string): string[] {
  return db.prepare(`SELECT c.id FROM card_references r JOIN cards c ON c.id=r.id
    WHERE c.project_id=? AND c.id NOT IN (SELECT card_id FROM local_card_trash) ORDER BY c.id`).pluck().all(projectId) as string[];
}
