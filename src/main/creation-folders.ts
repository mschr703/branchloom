import type Database from 'better-sqlite3';
import { BACK_SECRET, CREATION_FOLDERS, CREATION_GONE, CREATION_NAME, creationLine, FOLDER_CHANGED, FOLDER_FULL, FOLDER_LEVELS, FOLDER_TAKEN, isCreationId, type CreationFolder, type FolderChange } from '../shared/creations';
import type { StudioStore } from './store';
import { containsKnownCredential } from './team-member-content-scan';

type Store = Pick<StudioStore, 'db'>;
type Row = Pick<CreationFolder, 'id' | 'name' | 'parentId'> & { memberId: string | null };
type Owns = (memberId: string | null) => boolean;
const wrong = () => new Error('Ungültige Sammlung.');
const changed = () => new Error(FOLDER_CHANGED);
export const FOLDER_DENIED = 'Team member is not permitted for this project action.';

/** Virtual project folders. Nothing on disk is moved or renamed. */
export function installCreationFolders(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS creation_folders (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    parent_id TEXT REFERENCES creation_folders(id) ON DELETE CASCADE, name TEXT NOT NULL, member_id TEXT
  );
  CREATE INDEX IF NOT EXISTS creation_folders_project ON creation_folders(project_id);
  CREATE TABLE IF NOT EXISTS creation_locations (
    creation_id TEXT PRIMARY KEY REFERENCES project_creations(id) ON DELETE CASCADE,
    folder_id TEXT REFERENCES creation_folders(id) ON DELETE CASCADE, revision INTEGER NOT NULL
  )`);
}

export function projectFolders({ db }: Store, projectId: string, owns: Owns = () => true): CreationFolder[] {
  const folders = db.prepare('SELECT id, name, parent_id AS parentId, member_id AS memberId FROM creation_folders WHERE project_id = ? ORDER BY rowid').all(projectId) as Row[];
  const items = new Map<string, string[]>();
  for (const { id, folder } of db.prepare(`SELECT c.id, l.folder_id AS folder FROM creation_locations l JOIN project_creations c ON l.creation_id = c.id
    WHERE c.project_id = ? AND l.folder_id IS NOT NULL ORDER BY c.rowid`).all(projectId) as { id: string; folder: string }[]) {
    const ids = items.get(folder) ?? [];
    ids.push(id); items.set(folder, ids);
  }
  return folders.map(({ memberId, ...folder }) => ({ ...folder, mine: owns(memberId), creationIds: items.get(folder.id) ?? [] }));
}

/** Assign an unfiled creation atomically, after checking that item and folder belong together. */
export function fileCreation({ db }: Store, projectId: string, creationId: string, folderId: string): void {
  if (!isCreationId(folderId)) throw wrong();
  const inserted = db.prepare(`INSERT INTO creation_locations(creation_id, folder_id, revision)
    SELECT c.id, f.id, 1 FROM project_creations c JOIN creation_folders f ON c.project_id = f.project_id
    WHERE c.project_id = ? AND c.id = ? AND f.id = ?`).run(projectId, creationId, folderId);
  if (!inserted.changes) throw changed();
}

/** Check access and the exact source inside the write lock, even on a retry. */
export function changeFolders(store: Store, projectId: string, change: FolderChange, actor: string | null = null, owns: Owns = id => actor === null || id === actor): void {
  const { db } = store;
  db.transaction(() => {
    const { folderId } = change, folders = projectFolders(store, projectId, owns);
    const get = (id: string) => {
      const row = folders.find(item => item.id === id);
      if (!row) throw changed();
      return row;
    };
    if (change.action === 'moveCreation') {
      const { creationId, from } = change;
      if (!isCreationId(creationId) || folderId !== null && !isCreationId(folderId) || from !== null && !isCreationId(from)) throw wrong();
      const item = db.prepare(`SELECT c.member_id AS memberId, l.folder_id AS current, coalesce(l.revision, 0) AS revision
        FROM project_creations c LEFT JOIN creation_locations l ON l.creation_id = c.id
        WHERE c.project_id = ? AND c.id = ? AND NOT EXISTS (SELECT 1 FROM creation_versions WHERE creation_id = c.id AND archived = 1)`).get(projectId, creationId) as { memberId: string | null; current: string | null; revision: number } | undefined;
      if (!item) throw new Error(CREATION_GONE);
      if (!owns(item.memberId)) throw new Error(FOLDER_DENIED);
      if (item.current === folderId) return;
      if (item.current !== from || item.revision !== change.expectedRevision) throw changed();
      if (folderId !== null) get(folderId);
      // Retain the revision at the root so a delayed first move cannot undo a later return.
      db.prepare(`INSERT INTO creation_locations(creation_id, folder_id, revision) VALUES (?, ?, ?)
        ON CONFLICT(creation_id) DO UPDATE SET folder_id = excluded.folder_id, revision = excluded.revision`).run(creationId, folderId, item.revision + 1);
      return;
    }
    if (!isCreationId(folderId)) throw wrong();
    const previous = change.action === 'addCreationFolder' ? undefined : get(folderId);
    if (previous && !previous.mine) throw new Error(FOLDER_DENIED);
    if (change.action === 'removeCreationFolder') {
      if (!previous || previous.name !== change.previous || previous.creationIds.length || folders.some(folder => folder.parentId === folderId)) throw changed();
      db.prepare('DELETE FROM creation_folders WHERE id = ? AND project_id = ?').run(folderId, projectId);
      return;
    }
    if (change.action !== 'addCreationFolder' && change.action !== 'renameCreationFolder') throw wrong();
    const name = creationLine(change.name, CREATION_NAME);
    if (containsKnownCredential(name)) throw new Error(BACK_SECRET);
    const parentId = change.action === 'addCreationFolder' ? change.parentId : previous!.parentId;
    if (parentId !== null && !isCreationId(parentId)) throw wrong();
    if (folders.some(folder => folder.id !== folderId && folder.parentId === parentId && folder.name.toLowerCase() === name.toLowerCase())) throw new Error(FOLDER_TAKEN);
    if (change.action === 'renameCreationFolder') {
      if (previous!.name === name) return;
      if (previous!.name !== change.previous) throw changed();
      db.prepare('UPDATE creation_folders SET name = ? WHERE id = ? AND project_id = ?').run(name, folderId, projectId);
      return;
    }
    const existing = folders.find(folder => folder.id === folderId);
    if (existing?.mine && existing.parentId === parentId && existing.name === name) return;
    if (db.prepare('SELECT 1 FROM creation_folders WHERE id = ?').get(folderId)) throw wrong();
    if (folders.length >= CREATION_FOLDERS) throw new Error(FOLDER_FULL);
    let at = parentId;
    for (let depth = 1; at !== null; depth++) {
      if (depth >= FOLDER_LEVELS) throw new Error(FOLDER_FULL);
      at = get(at).parentId;
    }
    db.prepare('INSERT INTO creation_folders (id, project_id, parent_id, name, member_id) VALUES (?, ?, ?, ?, ?)').run(folderId, projectId, parentId, name, actor);
  }).immediate();
}
