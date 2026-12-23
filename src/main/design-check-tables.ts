import type Database from 'better-sqlite3';

/** Both stay on this device. A project package and a team never carry them. */
export function installDesignChecks(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS project_design_checks (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, revision INTEGER NOT NULL, settings_json TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS card_design_choices (
    card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE, declined_at TEXT NOT NULL);`);
}
