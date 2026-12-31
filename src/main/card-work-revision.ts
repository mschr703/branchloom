import type Database from 'better-sqlite3';

/** What a result has to answer. Everything else on a card only sorts it. */
const WORK = ['title', 'description', 'wireframe_required', 'next_step'];
const SORTING = ['priority', 'labels_json', 'planning_area'];
const changed = (columns: string[]) => columns.map(column => `OLD.${column} IS NOT NEW.${column}`).join(' OR ');

/** Counts an edit that no trigger sees. Use the second one when the card asks for something else, or for another card first. */
export const SORTED = 'content_revision = content_revision + 1';
export const WORK_CHANGED = `${SORTED}, work_revision = content_revision + 1`;

/**
 * `content_revision` counts every edit, so that a command based on an older view of the card is refused.
 * `work_revision` is that count at the last edit of the work itself. From there on a result fits its card,
 * however often somebody sorts the card afterwards.
 */
export function installCardRevisions(db: Database.Database): void {
  const known = (db.pragma('table_info(cards)') as { name: string }[]).map(column => column.name);
  db.transaction(() => {
    for (const name of ['content_revision', 'work_revision'])
      if (!known.includes(name)) db.exec(`ALTER TABLE cards ADD COLUMN ${name} INTEGER NOT NULL DEFAULT 0`);
    // A version without this difference may have changed the work in the meantime. Only results of today's card fit then.
    const trigger = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'card_content_revision_update'").pluck().get();
    if (typeof trigger === 'string' && !trigger.includes('work_revision')) db.exec('UPDATE cards SET work_revision = content_revision');
    // Recreated on every start, so that existing databases follow the rules of this version.
    db.exec(`DROP TRIGGER IF EXISTS card_content_revision_update;
      CREATE TRIGGER card_content_revision_update AFTER UPDATE OF ${[...WORK, ...SORTING].join(', ')} ON cards
        WHEN ${changed([...WORK, ...SORTING])}
        BEGIN UPDATE cards SET content_revision = OLD.content_revision + 1,
          work_revision = CASE WHEN ${changed(WORK)} THEN OLD.content_revision + 1 ELSE work_revision END WHERE id = NEW.id; END;
      DROP TRIGGER IF EXISTS card_criterion_revision_insert;
      CREATE TRIGGER card_criterion_revision_insert AFTER INSERT ON card_acceptance_criteria
        BEGIN UPDATE cards SET ${WORK_CHANGED} WHERE id = NEW.card_id; END;
      DROP TRIGGER IF EXISTS card_criterion_revision_update;
      CREATE TRIGGER card_criterion_revision_update AFTER UPDATE OF text, position ON card_acceptance_criteria
        WHEN OLD.text <> NEW.text OR OLD.position <> NEW.position
        BEGIN UPDATE cards SET ${WORK_CHANGED} WHERE id = NEW.card_id; END;
      DROP TRIGGER IF EXISTS card_criterion_revision_delete;
      CREATE TRIGGER card_criterion_revision_delete AFTER DELETE ON card_acceptance_criteria
        BEGIN UPDATE cards SET ${WORK_CHANGED} WHERE id = OLD.card_id; END;`);
  }).immediate();
}

/** SQL: the noted revision of this row still stands for the work its card asks for. `source` has a `card_id` and a `content_revision`. */
export const fitsCard = (source: string, card = 'card_id') => `EXISTS (SELECT 1 FROM cards work WHERE work.id = ${source}.${card}
  AND ${source}.content_revision BETWEEN work.work_revision AND work.content_revision)`;
