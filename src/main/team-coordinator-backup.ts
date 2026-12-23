import Database from 'better-sqlite3';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { closeSync, constants, copyFileSync, createReadStream, chmodSync, existsSync, fsyncSync, lstatSync,
  mkdirSync, openSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { removeFolder } from './remove-folder';

const DATABASE_NAME = 'team.sqlite';
const REQUIRED_TABLES = ['projects', 'cards', 'team_workspaces', 'team_members', 'team_projects'];

export interface CoordinatorDatabaseCheck {
  file: string;
  bytes: number;
  sha256: string;
}

function absolute(value: string, label: string): string {
  if (typeof value !== 'string' || !isAbsolute(value)) throw new Error(`${label} must be an absolute path.`);
  return resolve(value);
}

function lstatExisting(path: string) {
  try { return lstatSync(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function privateDirectory(path: string, create: boolean): string {
  if (create) mkdirSync(path, { recursive: true, mode: 0o700 });
  const info = lstatExisting(path);
  if (!info?.isDirectory() || info.isSymbolicLink()) throw new Error('Coordinator directory must be a real directory.');
  if (process.platform !== 'win32' && (info.mode & 0o077) !== 0)
    throw new Error('Coordinator directory must not be accessible to group or other users.');
  if (process.platform !== 'win32' && process.getuid && info.uid !== process.getuid())
    throw new Error('Run coordinator maintenance as the owner of the private directory.');
  const canonical = realpathSync(path);
  for (let ancestor = canonical; ; ancestor = dirname(ancestor)) {
    if (existsSync(join(ancestor, '.git'))) throw new Error('Coordinator data and backups must stay outside Git checkouts.');
    if (ancestor === dirname(ancestor)) break;
  }
  return canonical;
}

function privateDatabaseFile(path: string): void {
  const info = lstatExisting(path);
  if (!info?.isFile() || info.isSymbolicLink() || info.size === 0)
    throw new Error('Coordinator database must be a nonempty regular file.');
  if (process.platform !== 'win32' && (info.mode & 0o077) !== 0)
    throw new Error('Coordinator database must not be accessible to group or other users.');
  if (process.platform !== 'win32' && process.getuid && info.uid !== process.getuid())
    throw new Error('Run coordinator maintenance as the owner of the database.');
}

async function digest(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function syncFile(file: string): void {
  const handle = openSync(file, 'r+');
  try { fsyncSync(handle); } finally { closeSync(handle); }
}

/** Only for the private staging copy. Source files and previously published backups remain read-only. */
export function prepareStagedCoordinatorCopy(db: Database.Database, phase: 'backup' | 'restore'): void {
  const table = (name: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
  const joint = table('team_joint_contributions');
  const activations = table('team_review_base_activations')
    && !!db.prepare('SELECT 1 FROM team_review_base_activations LIMIT 1').get();
  const liveSupplements = table('team_run_supplements') &&
    !!db.prepare('SELECT 1 FROM team_run_supplements WHERE channel_hash IS NOT NULL OR receipt IS NOT NULL LIMIT 1').get();
  const areas = table('team_work_area_requests') && !!db.prepare('SELECT 1 FROM team_work_area_requests LIMIT 1').get();
  const deputies = table('team_manager_deputies') &&
    !!db.prepare("SELECT 1 FROM team_manager_deputies WHERE state IN ('offered','active') LIMIT 1").get();
  if (phase === 'restore' && !joint && !activations && !liveSupplements && !areas && !deputies) return;
  db.pragma('wal_checkpoint(TRUNCATE)');
  if (db.pragma('journal_mode = DELETE', { simple: true }) !== 'delete')
    throw new Error('Coordinator snapshot cannot be made self-contained.');
  if (deputies) {
    // A snapshot can predate a withdrawal or a move to a different device.
    // Never rebind an old local profile, even when restoring a legacy backup.
    db.exec("UPDATE team_manager_deputies SET state='ended',revision=revision+1 WHERE state IN ('offered','active')");
  }
  if (areas) {
    // Trigger increments survive the copy. A restored project requires new opt-ins.
    db.pragma('secure_delete = ON');
    db.exec('DELETE FROM team_work_area_requests');
  }
  if (activations) {
    db.pragma('secure_delete = ON');
    db.exec('DELETE FROM team_review_base_activations');
  }
  if (liveSupplements) {
    db.pragma('secure_delete = ON');
    db.exec('UPDATE team_run_supplements SET channel_hash=NULL, receipt=NULL WHERE channel_hash IS NOT NULL OR receipt IS NOT NULL');
  }
  if (table('team_follow_starts') && db.prepare('SELECT 1 FROM team_follow_starts WHERE revoked = 0 LIMIT 1').get())
    db.exec('UPDATE team_follow_starts SET revoked = 1 WHERE revoked = 0');
  if (table('team_manager_repairs') && db.prepare('SELECT 1 FROM team_manager_repairs WHERE revoked = 0 LIMIT 1').get())
    db.exec('UPDATE team_manager_repairs SET revoked = 1 WHERE revoked = 0');
  if (!joint) return;

  const versions = table('team_joint_versions');
  const boundRuns = table('team_manager_runs') && !!db.prepare("SELECT 1 FROM team_manager_runs WHERE origin = 'member' LIMIT 1").get();
  // Keep the byte-identical restore contract for clean snapshots with no sharing history.
  if (phase === 'restore' && versions && !boundRuns && !db.pragma('freelist_count', { simple: true })
    && !db.prepare('SELECT 1 FROM team_joint_versions LIMIT 1').get()
    && !db.prepare('SELECT 1 FROM team_joint_contributions LIMIT 1').get()) return;

  db.pragma('secure_delete = ON');
  db.transaction(() => {
    // Older snapshots can contain files but predate both the counter and the withdrawal trigger.
    if (!versions) db.exec(`CREATE TABLE team_joint_versions (
      run_id TEXT PRIMARY KEY REFERENCES team_member_runs(id) ON DELETE CASCADE,
      generation INTEGER NOT NULL
    )`);
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'advance_joint_consent'").get())
      db.exec(`INSERT INTO team_joint_versions (run_id, generation)
        SELECT run_id, 1 FROM team_joint_contributions WHERE true
        ON CONFLICT(run_id) DO UPDATE SET generation = generation + 1`);
    db.exec('DELETE FROM team_joint_contributions');
    if (db.prepare('SELECT 1 FROM team_joint_contributions LIMIT 1').get())
      throw new Error('Temporary review files could not be removed from the coordinator snapshot.');
    if (phase === 'restore') {
      // Include previews that were still local at backup time. A new counter range also separates
      // different restores of the same snapshot and later consents on the original coordinator.
      if (boundRuns) db.exec(`INSERT OR IGNORE INTO team_joint_versions (run_id, generation)
        SELECT b.run_id, 0 FROM team_manager_runs b JOIN team_member_runs r ON r.id = b.run_id WHERE b.origin = 'member'`);
      db.prepare('UPDATE team_joint_versions SET generation = generation + ?').run(randomInt(2 ** 39, 2 ** 40));
    }
    if (db.prepare(`SELECT 1 FROM team_joint_versions WHERE typeof(generation) <> 'integer'
      OR generation < 0 OR generation >= ? LIMIT 1`).get(Number.MAX_SAFE_INTEGER))
      throw new Error('Coordinator snapshot contains invalid review versions.');
  }).immediate();
  // Rebuild pages as well. A previous deletion might have left data in free blocks or overflow pages.
  db.exec('VACUUM');
}

/** Read-only validation. It does not run migrations or return workspace contents. */
export async function verifyCoordinatorDatabaseBackup(file: string): Promise<CoordinatorDatabaseCheck> {
  const path = absolute(file, 'Backup file');
  privateDatabaseFile(path);
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    const integrity = db.pragma('integrity_check') as Array<{ integrity_check: string }>;
    if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok') throw new Error('Coordinator backup integrity check failed.');
    if ((db.pragma('foreign_key_check') as unknown[]).length) throw new Error('Coordinator backup has broken references.');
    const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${REQUIRED_TABLES.map(() => '?').join(',')})`)
      .all(...REQUIRED_TABLES) as Array<{ name: string }>;
    if (tables.length !== REQUIRED_TABLES.length) throw new Error('Coordinator backup is missing required team tables.');
  } finally { db.close(); }
  return { file: path, bytes: statSync(path).size, sha256: await digest(path) };
}

/** SQLite's online backup API includes committed WAL data without copying raw -wal/-shm files. */
export async function createCoordinatorDatabaseBackup(input: {
  dataDirectory: string; backupDirectory: string;
}): Promise<CoordinatorDatabaseCheck> {
  const dataDirectory = privateDirectory(absolute(input.dataDirectory, 'Data directory'), false);
  const backupDirectory = privateDirectory(absolute(input.backupDirectory, 'Backup directory'), true);
  const source = join(dataDirectory, DATABASE_NAME);
  privateDatabaseFile(source);
  const name = `team-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}.sqlite`;
  const partial = join(backupDirectory, `.${name}.part`);
  const destination = join(backupDirectory, name);
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    await db.backup(partial);
    if (process.platform !== 'win32') chmodSync(partial, 0o600);
    const snapshot = new Database(partial, { fileMustExist: true });
    try { prepareStagedCoordinatorCopy(snapshot, 'backup'); } finally { snapshot.close(); }
    syncFile(partial);
    await verifyCoordinatorDatabaseBackup(partial);
    if (lstatExisting(destination)) throw new Error('Coordinator backup destination already exists.');
    renameSync(partial, destination);
    return await verifyCoordinatorDatabaseBackup(destination);
  } finally {
    db.close();
    if (lstatExisting(partial)) rmSync(partial, { force: true });
  }
}

/** Restore only to a new directory. The caller deliberately switches the service to it after verification. */
export async function restoreCoordinatorDatabaseBackup(input: {
  backupFile: string; targetDirectory: string;
}): Promise<CoordinatorDatabaseCheck> {
  const backup = await verifyCoordinatorDatabaseBackup(input.backupFile);
  const target = absolute(input.targetDirectory, 'Target directory');
  const parent = privateDirectory(dirname(target), false);
  if (lstatExisting(target)) throw new Error('Restore target already exists; existing coordinator data will not be overwritten.');
  const staging = join(parent, `.branchloom-restore-${randomUUID()}`);
  const stagedFile = join(staging, DATABASE_NAME);
  mkdirSync(staging, { mode: 0o700 });
  try {
    copyFileSync(backup.file, stagedFile, constants.COPYFILE_EXCL);
    if (process.platform !== 'win32') chmodSync(stagedFile, 0o600);
    syncFile(stagedFile);
    const copied = await verifyCoordinatorDatabaseBackup(stagedFile);
    if (copied.sha256 !== backup.sha256 || copied.bytes !== backup.bytes)
      throw new Error('Restored database does not match the verified backup.');
    const snapshot = new Database(stagedFile, { fileMustExist: true });
    try { prepareStagedCoordinatorCopy(snapshot, 'restore'); } finally { snapshot.close(); }
    syncFile(stagedFile);
    const restored = await verifyCoordinatorDatabaseBackup(stagedFile);
    if (lstatExisting(target)) throw new Error('Restore target appeared while copying; nothing was overwritten.');
    renameSync(staging, target);
    return { ...restored, file: join(target, DATABASE_NAME) };
  } finally {
    if (lstatExisting(staging) && dirname(resolve(staging)) === parent) {
      const info = lstatSync(staging);
      if (info.isDirectory() && !info.isSymbolicLink()) removeFolder(staging);
    }
  }
}
