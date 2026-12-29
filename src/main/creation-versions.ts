import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { isCreationId, VERSION_CHANGED, type CreationKind } from '../shared/creations';
import { moveNeeds } from './card-needs';

/** A version reuses the saved item and its file id. No additional copy of the file or the original prompt. */
export function installCreationVersions(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS creation_versions (
    creation_id TEXT PRIMARY KEY REFERENCES project_creations(id) ON DELETE CASCADE,
    series_id TEXT NOT NULL, number INTEGER NOT NULL, previous_id TEXT,
    archived INTEGER NOT NULL DEFAULT 0, UNIQUE(series_id, number)
  )`);
}

const changed = () => new Error(VERSION_CHANGED);

/** Inside the same write transaction as the new item. Legacy clients only replace a returned item. */
export function recordCreationVersion(db: Database.Database, projectId: string, next: string, kind: CreationKind,
  versionOf: string | undefined, instead: string | undefined): void {
  const source = versionOf ?? instead, strict = versionOf !== undefined;
  if (!isCreationId(source) || instead !== undefined && instead !== source) throw new Error('Ungültige Sammlung.');
  const old = db.prepare(`SELECT c.kind, w.creation_id IS NOT NULL AS waiting, w.not_yet IS NOT NULL AS returned,
    v.series_id AS seriesId, v.number, EXISTS(SELECT 1 FROM creation_cards WHERE creation_id = c.id) AS linked
    FROM project_creations c LEFT JOIN creation_checks w ON w.creation_id = c.id LEFT JOIN creation_versions v ON v.creation_id = c.id
    WHERE c.id = ? AND c.project_id = ? AND coalesce(v.archived, 0) = 0`).get(source, projectId) as
    { kind: CreationKind; waiting: number; returned: number; linked: number; seriesId: string | null; number: number | null } | undefined;
  if (!strict && !old?.returned) return;
  if (!old || !!old.returned !== (instead !== undefined) || old.waiting && !old.returned) throw changed();
  if (old.kind !== kind || kind === 'sound') throw new Error('Ungültige Sammlung.');
  const seriesId = old.seriesId ?? randomUUID(), number = old.number ?? 1;
  const latest = db.prepare(`SELECT max(number) AS highest, max(CASE WHEN archived = 0 THEN number END) AS active
    FROM creation_versions WHERE series_id = ?`).get(seriesId) as { highest: number | null; active: number | null };
  if (latest.active !== null && latest.active !== number) throw changed();
  const add = db.prepare('INSERT INTO creation_versions(creation_id, series_id, number, previous_id) VALUES (?, ?, ?, ?)');
  if (!old.seriesId) add.run(source, seriesId, 1, null);
  add.run(next, seriesId, (latest.highest ?? number) + 1, source);
  db.prepare(`INSERT INTO creation_locations(creation_id, folder_id, revision)
    SELECT ?, folder_id, 1 FROM creation_locations WHERE creation_id = ? AND folder_id IS NOT NULL`).run(next, source);
  if (old.returned) {
    db.prepare('UPDATE creation_cards SET creation_id = ? WHERE creation_id = ?').run(next, source);
    moveNeeds({ db }, source, next);
    archive(db, source);
  }
  standForSeries(db, next);
}

function archive(db: Database.Database, id: string): void {
  db.prepare('DELETE FROM creation_checks WHERE creation_id = ?').run(id);
  db.prepare('DELETE FROM creation_locations WHERE creation_id = ?').run(id);
  db.prepare('UPDATE creation_versions SET archived = 1 WHERE creation_id = ?').run(id);
}

/** As soon as nobody has to look at a version any more, it alone stands for its series. A pending version never hides an approved one, and an approved card keeps exactly the version its author chose. */
export function standForSeries(db: Database.Database, id: string): void {
  const waits = 'EXISTS (SELECT 1 FROM creation_checks WHERE creation_id = v.creation_id)';
  const own = db.prepare(`SELECT series_id AS seriesId, number FROM creation_versions v WHERE creation_id = ? AND archived = 0 AND NOT ${waits}`).get(id) as { seriesId: string; number: number } | undefined;
  if (own) for (const earlier of db.prepare(`SELECT creation_id FROM creation_versions v WHERE series_id = ? AND number < ? AND archived = 0 AND NOT ${waits}
    AND NOT EXISTS (SELECT 1 FROM creation_cards WHERE creation_id = v.creation_id)`).pluck().all(own.seriesId, own.number) as string[]) archive(db, earlier);
}

/** Removing the last visible item also removes its private-to-this-series previews. */
export function removeCreationVersion(db: Database.Database, projectId: string, id: string): void {
  const series = db.prepare('SELECT series_id FROM creation_versions WHERE creation_id = ?').pluck().get(id);
  db.prepare('DELETE FROM project_creations WHERE id = ? AND project_id = ?').run(id, projectId);
  if (series && !db.prepare('SELECT 1 FROM creation_versions WHERE series_id = ? AND archived = 0').get(series))
    db.prepare(`DELETE FROM project_creations WHERE project_id = ? AND id IN (
      SELECT creation_id FROM creation_versions WHERE series_id = ? AND archived = 1
    )`).run(projectId, series);
}
