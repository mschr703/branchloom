import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';

/**
 * Names the state of the team data a coordinator answers from. A restart keeps the name. A restored copy is a new file and gets a new one:
 * its counters run once more through numbers that other devices already saw with other content.
 */
export function teamDataState(db: Database.Database): string {
  db.exec('CREATE TABLE IF NOT EXISTS team_data_state (id TEXT NOT NULL, file TEXT NOT NULL)');
  const info = db.memory ? null : statSync(db.name, { bigint: true });
  const file = info ? `${info.ino}:${info.birthtimeNs}` : '';
  return db.transaction(() => {
    const saved = db.prepare('SELECT id FROM team_data_state WHERE file = ?').pluck().get(file) as string | undefined;
    if (saved) return saved;
    const id = randomUUID();
    db.exec('DELETE FROM team_data_state');
    db.prepare('INSERT INTO team_data_state (id, file) VALUES (?, ?)').run(id, file);
    return id;
  }).immediate();
}
