import type Database from 'better-sqlite3';

/** All of it stays on this device and is in no project package. The team of a shared project only sees what the reviewer said. */
export function installDesignChecks(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS project_design_checks (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, revision INTEGER NOT NULL, settings_json TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS card_design_choices (
    card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE, declined_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS design_reviewer_levels (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, agent_id TEXT NOT NULL, model TEXT, effort TEXT);
  CREATE TABLE IF NOT EXISTS design_reviews (
    id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    state TEXT NOT NULL CHECK (state IN ('running', 'done', 'failed')), problem TEXT, started_at TEXT NOT NULL, finished_at TEXT,
    reviewer_json TEXT NOT NULL, surface TEXT, files_json TEXT NOT NULL, images_json TEXT NOT NULL, answer_json TEXT);
  CREATE INDEX IF NOT EXISTS design_reviews_card ON design_reviews(card_id, started_at);`);
  const known = new Set((db.pragma('table_info(design_reviews)') as { name: string }[]).map(column => column.name));
  // `session_id` is the run that was reviewed, `rework_session` the one that got the points.
  for (const [name, type] of [['origin', "TEXT NOT NULL DEFAULT 'person'"], ['follows', 'TEXT'], ['session_id', 'TEXT'], ['rework_session', 'TEXT'], ['page', 'TEXT'],
    ['kind', "TEXT NOT NULL DEFAULT 'design'"], ['test_json', 'TEXT']] as const)
    if (!known.has(name)) db.exec(`ALTER TABLE design_reviews ADD COLUMN ${name} ${type}`);
}
