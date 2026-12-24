import { checkedLocalProjectEdit, checkedLocalProjectProfile, type LocalProjectEdit,
  type LocalProjectProfileInput } from '../shared/local-project-profile';
import { projectProfileConflict, type ProjectProfile } from '../shared/team-project-profile';
import type { StudioStore } from './store';

const key = (projectId: string) => 'local.project-profile/' + projectId;

/** Name, picture and color of a project that belongs to no team. They never leave this device. */
export class LocalProjectProfiles {
  constructor(private readonly store: Pick<StudioStore, 'db' | 'project'>) {}

  handle({ projectId, change }: LocalProjectProfileInput): ProjectProfile {
    const { db } = this.store;
    return db.transaction(() => {
      const { name } = this.store.project(projectId);
      // The team's profile applies to a shared project, including its rights.
      if (db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(projectId)) throw Error('Project belongs to a team.');
      const current = this.read(projectId, name);
      if (!change) return current;
      const edit = checkedLocalProjectEdit(change, name);
      if (edit.expectedRevision !== current.revision) throw Error(projectProfileConflict);
      const saved = { revision: current.revision + 1, picture: edit.picture, color: edit.color };
      if (edit.name !== name) db.prepare('UPDATE projects SET name = ? WHERE id = ?').run(edit.name, projectId);
      db.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json')
        .run(key(projectId), JSON.stringify(saved));
      return this.read(projectId, edit.name);
    }).immediate();
  }

  private read(projectId: string, name: string): ProjectProfile {
    const row = this.store.db.prepare('SELECT value_json FROM settings WHERE key = ?').get(key(projectId)) as { value_json: string } | undefined;
    const profile = ({ revision, picture, color }: Partial<LocalProjectEdit> & { revision?: number }) =>
      checkedLocalProjectProfile({ projectId, name, revision, picture, details: { color } }, { projectId });
    // A damaged entry only costs the picture and the color.
    try { if (row) return profile(JSON.parse(row.value_json)); } catch { /* Start over below. */ }
    return profile({ revision: 0, picture: null, color: 'none' });
  }
}
