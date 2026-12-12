import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, copyFileSync, createReadStream, chmodSync, existsSync, fsyncSync, lstatSync,
  mkdirSync, openSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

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
    if (lstatExisting(target)) throw new Error('Restore target appeared while copying; nothing was overwritten.');
    renameSync(staging, target);
    return { ...copied, file: join(target, DATABASE_NAME) };
  } finally {
    if (lstatExisting(staging) && dirname(resolve(staging)) === parent) {
      const info = lstatSync(staging);
      if (info.isDirectory() && !info.isSymbolicLink()) rmSync(staging, { recursive: true, force: true });
    }
  }
}
