import type Database from 'better-sqlite3';
import { profileNameKey } from '../shared/team-profile';
import { checkedProjectProfile, checkedProjectProfileInput, matchesProjectProfileEdit, projectProfileConflict, projectProfileTaken,
  containsPrivateProjectName, validProjectDescription, validProjectLabel, validProjectProfileDetails, type ProjectProfile } from '../shared/team-project-profile';
import { sharedTeamTitle } from './sensitive-content';
import { requireTeamProjectCapability } from './team-workspace';

export function installTeamProjectProfiles(db: Database.Database): void {
  db.exec('CREATE TABLE IF NOT EXISTS team_project_profiles (' +
    'project_id TEXT PRIMARY KEY REFERENCES team_projects(project_id) ON DELETE CASCADE,' +
    'revision INTEGER NOT NULL CHECK(revision > 0), picture TEXT, description TEXT, color TEXT, goal TEXT, standards TEXT)');
  const columns = db.pragma('table_info(team_project_profiles)') as Array<{ name: string }>;
  for (const name of ['description', 'color', 'goal', 'standards']) {
    if (!columns.some(column => column.name === name)) db.exec(`ALTER TABLE team_project_profiles ADD COLUMN ${name} TEXT`);
  }
}

type StoredProfile = Pick<ProjectProfile, 'name' | 'picture' | 'revision'> & {
  description: string | null; color: string | null; goal: string | null; standards: string | null;
};

// Local projects created before sharing can have names that the profile editor would reject.
export function sharedProjectTitle(name: string): string {
  return containsPrivateProjectName(name) ? '[Sensitive title hidden]' : sharedTeamTitle(name);
}

function sharedProfile(projectId: string, row: StoredProfile): ProjectProfile {
  // Older local hosts accepted unbounded names. Require an explicit replacement instead of saving a placeholder.
  const name = validProjectLabel(row.name) && sharedTeamTitle(row.name) === row.name ? row.name : '';
  const profile: ProjectProfile = { projectId, name, picture: row.picture, revision: row.revision };
  if (validProjectDescription(row.description) && sharedTeamTitle(row.description) === row.description)
    profile.description = row.description;
  const details = { color: row.color, goal: row.goal, standards: row.standards };
  if (validProjectProfileDetails(details) && sharedTeamTitle(details.goal) === details.goal &&
      sharedTeamTitle(details.standards) === details.standards) profile.details = details;
  return profile;
}

export function teamProjectProfile(db: Database.Database, credential: string, projectId: string,
  body?: Record<string, unknown>): ProjectProfile {
  const perform = db.transaction(() => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
    const scope = { projectId, workspaceId: actor.workspaceId, expectedMemberId: actor.id };
    const select = db.prepare('SELECT p.name, f.picture, f.description, f.color, f.goal, f.standards, ' +
      'COALESCE(f.revision, 0) AS revision FROM projects p LEFT JOIN team_project_profiles f ON f.project_id = p.id WHERE p.id = ?');
    const read = () => sharedProfile(projectId, select.get(projectId) as StoredProfile);
    const current = read();
    if (!body) return checkedProjectProfile(current, scope);
    if (actor.role !== 'owner') throw Error('Team action is not permitted.');
    const input = checkedProjectProfileInput(body, true);
    if (input.projectId !== projectId || input.workspaceId !== actor.workspaceId || input.expectedMemberId !== actor.id)
      throw Error('Team action is not permitted.');
    const edit = input.change!;
    const { name, picture, expectedRevision, description, details } = edit;
    if (sharedTeamTitle(name) !== name || (description !== undefined && sharedTeamTitle(description) !== description) ||
        (details && (sharedTeamTitle(details.goal) !== details.goal || sharedTeamTitle(details.standards) !== details.standards)))
      throw Error('Invalid request body');
    if (current.revision !== expectedRevision || matchesProjectProfileEdit(current, edit)) throw Error(projectProfileConflict);
    if (current.name !== name) {
      const others = db.prepare('SELECT p.name FROM projects p JOIN team_projects t ON t.project_id = p.id ' +
        'WHERE t.workspace_id = ? AND p.id <> ?').all(actor.workspaceId, projectId) as Array<{ name: string }>;
      if (others.some(other => profileNameKey(other.name) === profileNameKey(name))) throw Error(projectProfileTaken);
      db.prepare('UPDATE projects SET name = ? WHERE id = ?').run(name, projectId);
    }
    // Omitted fields keep their stored values, even when unsafe legacy text was hidden on read.
    // An explicit clear uses empty strings, never NULL.
    db.prepare(`INSERT INTO team_project_profiles(project_id, revision, picture, description, color, goal, standards)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET
      revision = excluded.revision, picture = excluded.picture,
      description = COALESCE(excluded.description, description), color = COALESCE(excluded.color, color),
      goal = COALESCE(excluded.goal, goal), standards = COALESCE(excluded.standards, standards)`)
      .run(projectId, current.revision + 1, picture, description ?? null,
        details?.color ?? null, details?.goal ?? null, details?.standards ?? null);
    return checkedProjectProfile(read(), input);
  });
  return body ? perform.immediate() : perform();
}
