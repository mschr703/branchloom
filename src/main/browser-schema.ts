import type Database from 'better-sqlite3';

// Initialize shared storage without loading a desktop browser or replay engine.
export function installDesignInspection(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS design_selections (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    source_url TEXT NOT NULL, selector TEXT NOT NULL, tag TEXT NOT NULL,
    text_snippet TEXT NOT NULL, styles_json TEXT NOT NULL, tokens_json TEXT NOT NULL,
    captured_at TEXT NOT NULL
  ); CREATE INDEX IF NOT EXISTS design_selections_project ON design_selections(project_id, captured_at DESC);`);
}

export function installBugReplay(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS bug_scenarios (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    url TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL,
    actions_json TEXT NOT NULL, diagnostics_json TEXT NOT NULL DEFAULT '[]', expectation_json TEXT NOT NULL, card_revision INTEGER NOT NULL,
    environment_profile TEXT NOT NULL, created_at TEXT NOT NULL
  ); CREATE INDEX IF NOT EXISTS bug_scenarios_card ON bug_scenarios(card_id, created_at DESC);
  CREATE TABLE IF NOT EXISTS bug_scenario_runs (
    id TEXT PRIMARY KEY, scenario_id TEXT NOT NULL REFERENCES bug_scenarios(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    status TEXT NOT NULL, observed TEXT NOT NULL, requested_url TEXT NOT NULL,
    environment_run_id TEXT NOT NULL, checked_at TEXT NOT NULL, viewport_width INTEGER NOT NULL,
    viewport_height INTEGER NOT NULL, git_evidence_json TEXT NOT NULL
  ); CREATE INDEX IF NOT EXISTS bug_scenario_runs_scenario ON bug_scenario_runs(scenario_id, checked_at DESC);`);
  const columns = db.prepare('PRAGMA table_info(bug_scenarios)').all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === 'diagnostics_json')) db.exec("ALTER TABLE bug_scenarios ADD COLUMN diagnostics_json TEXT NOT NULL DEFAULT '[]'");
}
