import type Database from 'better-sqlite3';

/** Targets and dispatched edits outlive the collection entry. Removing, changing or
 * unsharing a model cannot give another device permission to send that edit again. */
export function installTeamStudio(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_studio_targets (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL, game_id TEXT NOT NULL, place_id TEXT NOT NULL,
    owner_id TEXT NOT NULL, confirmed_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS team_studio_deliveries (
    project_id TEXT NOT NULL REFERENCES team_studio_targets(project_id) ON DELETE CASCADE,
    creation_id TEXT NOT NULL, series_id TEXT, content_hash TEXT NOT NULL, model_hash TEXT NOT NULL,
    anchor_hash TEXT NOT NULL, evidence TEXT NOT NULL, placement TEXT NOT NULL UNIQUE,
    member_id TEXT NOT NULL, dispatched_at INTEGER NOT NULL,
    PRIMARY KEY(project_id,creation_id), UNIQUE(project_id,series_id), UNIQUE(project_id,content_hash)
  );
  -- An initial model only obtains a series ID when its first successor is saved.
  CREATE TRIGGER IF NOT EXISTS studio_first_version AFTER INSERT ON creation_versions BEGIN
    UPDATE OR IGNORE team_studio_deliveries SET series_id=NEW.series_id
      WHERE NEW.number=1 AND creation_id=NEW.creation_id AND series_id IS NULL AND project_id=(
        SELECT project_id FROM project_creations WHERE id=NEW.creation_id);
  END;
  CREATE TABLE IF NOT EXISTS team_studio_previews (
    seal TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    member_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
    creation_id TEXT NOT NULL REFERENCES project_creations(id) ON DELETE CASCADE, issued_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS studio_previews_member ON team_studio_previews(project_id,member_id);
  CREATE TRIGGER IF NOT EXISTS studio_pause AFTER INSERT ON project_run_pauses BEGIN
    DELETE FROM team_studio_previews WHERE project_id=NEW.project_id;
  END;
  CREATE TRIGGER IF NOT EXISTS studio_review AFTER INSERT ON creation_checks BEGIN
    DELETE FROM team_studio_previews WHERE creation_id=NEW.creation_id;
  END;
  CREATE TRIGGER IF NOT EXISTS studio_grant AFTER DELETE ON team_project_capability_grants BEGIN
    DELETE FROM team_studio_previews WHERE project_id=OLD.project_id AND member_id=OLD.member_id;
  END;`);
  // A temporary loss of project access must invalidate an old preview even after restoration.
  for (const table of ['team_project_permissions', 'team_project_defaults']) {
    for (const operation of ['INSERT', 'UPDATE', 'DELETE']) {
      const row = operation === 'DELETE' ? 'OLD' : 'NEW';
      db.exec(`CREATE TRIGGER IF NOT EXISTS studio_${table}_${operation} AFTER ${operation} ON ${table} BEGIN
        DELETE FROM team_studio_previews WHERE project_id=${row}.project_id
          ${table === 'team_project_permissions' ? 'AND member_id=' + row + '.member_id' : ''};
      END;`);
    }
  }
}
