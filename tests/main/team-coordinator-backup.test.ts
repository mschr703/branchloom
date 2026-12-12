import { copyFileSync, chmodSync, existsSync, mkdtempSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createCoordinatorDatabaseBackup, restoreCoordinatorDatabaseBackup,
  verifyCoordinatorDatabaseBackup } from '../../src/main/team-coordinator-backup';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-coordinator-backup-'));
  roots.push(root);
  const data = join(root, 'source');
  const backups = join(root, 'backups');
  const restored = join(root, 'restored');
  const projectPath = join(root, 'project');
  mkdirSync(data, { mode: 0o700 });
  mkdirSync(backups, { mode: 0o700 });
  mkdirSync(projectPath);
  if (process.platform !== 'win32') { chmodSync(root, 0o700); chmodSync(data, 0o700); chmodSync(backups, 0o700); }
  const store = new StudioStore(join(data, 'team.sqlite'));
  store.db.pragma('wal_autocheckpoint = 0');
  const project = store.createProject({ name: 'Synthetic', path: projectPath });
  const workspace = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id,
    ownerName: 'Owner' });
  const column = store.snapshot(project.id).columns[0]!;
  const card = store.createCard({ projectId: project.id, columnId: column.id, title: 'Before backup' });
  if (process.platform !== 'win32') chmodSync(join(data, 'team.sqlite'), 0o600);
  return { root, data, backups, restored, store, project, workspace, card };
}

it('captures committed WAL changes while the coordinator database is open and restores the exact snapshot', async () => {
  const f = fixture();
  try {
    expect(existsSync(join(f.data, 'team.sqlite-wal'))).toBe(true);
    const backup = await createCoordinatorDatabaseBackup({ dataDirectory: f.data, backupDirectory: f.backups });
    expect(backup.bytes).toBeGreaterThan(0);
    expect(backup.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(await verifyCoordinatorDatabaseBackup(backup.file)).toEqual(backup);
    f.store.updateCard({ id: f.card.id, title: 'After backup' });
    const restored = await restoreCoordinatorDatabaseBackup({ backupFile: backup.file, targetDirectory: f.restored });
    expect(restored.sha256).toBe(backup.sha256);
    const copy = new StudioStore(restored.file);
    try {
      expect(copy.card(f.card.id).title).toBe('Before backup');
      expect(copy.db.prepare('SELECT 1 FROM team_workspaces WHERE id = ?').get(f.workspace.workspaceId)).toBeTruthy();
    } finally { copy.close(); }
    expect(f.store.card(f.card.id).title).toBe('After backup');
  } finally { f.store.close(); }
});

it('rejects corrupt backups and never overwrites an existing restore destination', async () => {
  const f = fixture();
  try {
    const backup = await createCoordinatorDatabaseBackup({ dataDirectory: f.data, backupDirectory: f.backups });
    const corrupt = join(f.backups, 'corrupt.sqlite');
    copyFileSync(backup.file, corrupt);
    writeFileSync(corrupt, Buffer.from('not a SQLite database'));
    if (process.platform !== 'win32') chmodSync(corrupt, 0o600);
    await expect(verifyCoordinatorDatabaseBackup(corrupt)).rejects.toThrow();
    await expect(restoreCoordinatorDatabaseBackup({ backupFile: corrupt, targetDirectory: f.restored })).rejects.toThrow();
    expect(existsSync(f.restored)).toBe(false);
    mkdirSync(f.restored);
    writeFileSync(join(f.restored, 'keep.txt'), 'existing data');
    await expect(restoreCoordinatorDatabaseBackup({ backupFile: backup.file, targetDirectory: f.restored }))
      .rejects.toThrow(/already exists/);
    expect(existsSync(join(f.restored, 'keep.txt'))).toBe(true);
    writeFileSync(join(f.backups, '.git'), 'synthetic git marker');
    await expect(createCoordinatorDatabaseBackup({ dataDirectory: f.data, backupDirectory: f.backups }))
      .rejects.toThrow(/outside Git checkouts/);
  } finally { f.store.close(); }
});

it.skipIf(process.platform === 'win32')('protects Linux backup and restored file modes and rejects shared paths', async () => {
  const f = fixture();
  try {
    const backup = await createCoordinatorDatabaseBackup({ dataDirectory: f.data, backupDirectory: f.backups });
    expect(statSync(backup.file).mode & 0o777).toBe(0o600);
    const restored = await restoreCoordinatorDatabaseBackup({ backupFile: backup.file, targetDirectory: f.restored });
    expect(statSync(f.restored).mode & 0o777).toBe(0o700);
    expect(statSync(restored.file).mode & 0o777).toBe(0o600);
    chmodSync(f.backups, 0o755);
    await expect(createCoordinatorDatabaseBackup({ dataDirectory: f.data, backupDirectory: f.backups }))
      .rejects.toThrow(/group or other users/);
  } finally { f.store.close(); }
});
