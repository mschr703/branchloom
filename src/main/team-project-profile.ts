import type Database from 'better-sqlite3';
import { profileNameKey } from '../shared/team-profile';
import { checkedProjectProfile, checkedProjectProfileInput, projectProfileConflict, projectProfileTaken,
  validProjectLabel, type ProjectProfile } from '../shared/team-project-profile';
import { sharedTeamTitle } from './sensitive-content';
import { requireTeamProjectCapability } from './team-workspace';

export function installTeamProjectProfiles(db: Database.Database): void {
  db.exec('CREATE TABLE IF NOT EXISTS team_project_profiles (' +
    'project_id TEXT PRIMARY KEY REFERENCES team_projects(project_id) ON DELETE CASCADE,' +
    'revision INTEGER NOT NULL CHECK(revision > 0), picture TEXT)');
}

export function teamProjectProfile(db: Database.Database, credential: string, projectId: string,
  body?: Record<string, unknown>): ProjectProfile {
  const perform = db.transaction(() => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
    const scope = { projectId, workspaceId: actor.workspaceId, expectedMemberId: actor.id };
    const current = db.prepare('SELECT p.name, f.picture, COALESCE(f.revision, 0) AS revision FROM projects p ' +
      'LEFT JOIN team_project_profiles f ON f.project_id = p.id WHERE p.id = ?').get(projectId) as Omit<ProjectProfile, 'projectId'>;
    if (!body) {
      // Older local hosts accepted unbounded names. Require an explicit replacement instead of saving a placeholder.
      const name = validProjectLabel(current.name) && sharedTeamTitle(current.name) === current.name ? current.name : '';
      return checkedProjectProfile({ projectId, ...current, name }, scope);
    }
    if (actor.role !== 'owner') throw Error('Team action is not permitted.');
    const input = checkedProjectProfileInput(body, true);
    if (input.projectId !== projectId || input.workspaceId !== actor.workspaceId || input.expectedMemberId !== actor.id)
      throw Error('Team action is not permitted.');
    const { name, picture, expectedRevision } = input.change!;
    if (sharedTeamTitle(name) !== name) throw Error('Invalid request body');
    if (current.revision !== expectedRevision || (current.name === name && current.picture === picture))
      throw Error(projectProfileConflict);
    if (current.name !== name) {
      const others = db.prepare('SELECT p.name FROM projects p JOIN team_projects t ON t.project_id = p.id ' +
        'WHERE t.workspace_id = ? AND p.id <> ?').all(actor.workspaceId, projectId) as Array<{ name: string }>;
      if (others.some(other => profileNameKey(other.name) === profileNameKey(name))) throw Error(projectProfileTaken);
      db.prepare('UPDATE projects SET name = ? WHERE id = ?').run(name, projectId);
    }
    const revision = current.revision + 1;
    db.prepare('INSERT INTO team_project_profiles(project_id, revision, picture) VALUES (?, ?, ?) ' +
      'ON CONFLICT(project_id) DO UPDATE SET revision = excluded.revision, picture = excluded.picture')
      .run(projectId, revision, picture);
    return checkedProjectProfile({ projectId, name, picture, revision }, input);
  });
  return body ? perform.immediate() : perform();
}
