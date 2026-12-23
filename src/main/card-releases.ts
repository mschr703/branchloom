import type Database from 'better-sqlite3';
import { finishedColumnName } from '../shared/review-destination';

/** Work a person finished has no run and no check behind it. Their own confirmation releases the next card, for one link at a time. */
export function installCardReleases(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS card_dependency_releases (
    child_card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    prerequisite_card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    content_revision INTEGER NOT NULL, session_id TEXT, reopened INTEGER NOT NULL, released_at TEXT NOT NULL,
    PRIMARY KEY (child_card_id, prerequisite_card_id)
  );`);
}

/** `releasedAt` is null while the confirmation is missing. `again` says that an earlier one no longer fits. */
export interface HandFinish { releasedAt: string | null; again?: true }
type Link = { child_card_id: string; prerequisite_id: string; content_revision: number; created_at: string };

/** Undefined unless a person finished the card. The members of a team cannot see this confirmation, so it does not count there. */
export function handFinish(db: Database.Database, link: Link, latestSessionId: string | null): HandFinish | undefined {
  const card = db.prepare(`SELECT c.completed_at AS completed, col.name AS stage,
      EXISTS (SELECT 1 FROM team_projects WHERE project_id=c.project_id) AS shared,
      EXISTS (SELECT 1 FROM card_references WHERE id=c.id) AS reference
    FROM cards c JOIN columns col ON col.id=c.column_id WHERE c.id=?`).get(link.prerequisite_id) as
    { completed: string | null; stage: string; shared: number; reference: number };
  if (card.shared || card.reference || !card.completed && !finishedColumnName(card.stage)) return undefined;
  const release = db.prepare(`SELECT content_revision AS revision, session_id AS sessionId, reopened, released_at AS releasedAt
    FROM card_dependency_releases WHERE child_card_id=? AND prerequisite_card_id=?`).get(link.child_card_id, link.prerequisite_id) as
    { revision: number; sessionId: string | null; reopened: number; releasedAt: string } | undefined;
  if (!release) return { releasedAt: null };
  return release.revision === link.content_revision && release.sessionId === latestSessionId && release.releasedAt >= link.created_at &&
    release.reopened === timesReopened(db, link.prerequisite_id) ? { releasedAt: release.releasedAt } : { releasedAt: null, again: true };
}

/** Whoever opens a card again takes back what the confirmation was about, even if the card is finished once more. */
function timesReopened(db: Database.Database, cardId: string): number {
  const moves = db.prepare('SELECT from_column_name AS source, to_column_name AS target FROM card_column_events WHERE card_id=?')
    .all(cardId) as { source: string; target: string }[];
  return moves.filter(move => finishedColumnName(move.source) && !finishedColumnName(move.target)).length +
    (db.prepare("SELECT count(*) FROM card_schedule_events WHERE card_id=? AND kind='completion' AND after_value IS NULL").pluck().get(cardId) as number);
}

export function saveRelease(db: Database.Database, link: Link, latestSessionId: string | null): void {
  const releasedAt = new Date(Math.max(Date.now(), Date.parse(link.created_at))).toISOString();
  db.prepare(`INSERT INTO card_dependency_releases (child_card_id, prerequisite_card_id, content_revision, session_id, reopened, released_at)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(child_card_id, prerequisite_card_id) DO UPDATE SET
    content_revision=excluded.content_revision, session_id=excluded.session_id, reopened=excluded.reopened, released_at=excluded.released_at`)
    .run(link.child_card_id, link.prerequisite_id, link.content_revision, latestSessionId, timesReopened(db, link.prerequisite_id), releasedAt);
}

export function dropRelease(db: Database.Database, childId: string, prerequisiteId: string): void {
  db.prepare('DELETE FROM card_dependency_releases WHERE child_card_id=? AND prerequisite_card_id=?').run(childId, prerequisiteId);
}
