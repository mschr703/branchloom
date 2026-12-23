import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, closeSync, constants, copyFileSync, createReadStream, existsSync, fsyncSync, lstatSync,
  mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { Stats } from 'node:fs';
import { removeFolder } from './remove-folder';
import { prepareStagedCoordinatorCopy, verifyCoordinatorDatabaseBackup } from './team-coordinator-backup';
import { assertHostedOwnerSecret } from './team-hosted-owner-secret';
import { confirmedMemberTransfers, MEMBER_TRANSFER_DIRECTORY, unconfirmedMemberTransfer } from './team-member-transfer-store';

const MAX_FILES = 10_000;
const MAX_BYTES = 1024 * 1024 * 1024;
const DB = 'team.sqlite';
const SECRET = 'owner-bootstrap.secret';
const PROJECT = 'project';
const LOCK = '.coordinator.lock';
const TRANSFERS = MEMBER_TRANSFER_DIRECTORY;

interface BundleEntry { path: string; kind: 'file' | 'directory'; mode: number; bytes?: number; sha256?: string }
interface BundleManifest { format: 1; sourceProjectPath: string; projectId: string; entries: BundleEntry[] }
export interface HostedBundleCheck { directory: string; fileCount: number; bytes: number; sha256: string; hashScope: 'manifest' | 'restored-database' }

function absolute(path: string): string {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('Hosted bundle paths must be absolute.');
  return resolve(path);
}

function within(path: string, parent: string): boolean {
  const difference = relative(parent, path);
  return difference === '' || (difference !== '..' && !difference.startsWith(`..${sep}`) && !isAbsolute(difference));
}

function existsNoFollow(path: string): boolean {
  try { lstatSync(path); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}

function privateDirectory(path: string): string {
  const resolved = absolute(path);
  const info = lstatSync(resolved);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Hosted bundle directory must be real.');
  if (process.platform !== 'win32' && ((info.mode & 0o077) !== 0 || (process.getuid && info.uid !== process.getuid())))
    throw new Error('Hosted bundle directory must be private and owned by this user.');
  const canonical = realpathSync(resolved);
  for (let ancestor = canonical; ; ancestor = dirname(ancestor)) {
    if (existsSync(join(ancestor, '.git'))) throw new Error('Hosted data and bundles must stay outside Git checkouts.');
    if (ancestor === dirname(ancestor)) break;
  }
  return canonical;
}

function regular(path: string): Stats {
  const info = lstatSync(path);
  if (!info || !info.isFile() || info.isSymbolicLink()) throw new Error('Hosted bundle contains a non-regular file.');
  if (process.platform !== 'win32' && ((process.getuid && info.uid !== process.getuid()) || (info.mode & 0o077) !== 0))
    throw new Error('Hosted private file has unsafe ownership or mode.');
  return info;
}

async function digest(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

function sync(path: string): void {
  const handle = openSync(path, 'r+');
  try { fsyncSync(handle); } finally { closeSync(handle); }
}

function safeRelative(path: string): boolean {
  return !isAbsolute(path) && !path.includes('\\') && path.split('/').every((part) => part && part !== '.' && part !== '..') &&
    (path === DB || path === SECRET || path === PROJECT || path.startsWith(`${PROJECT}/`) ||
      path === TRANSFERS || (path.startsWith(`${TRANSFERS}/`) && /^[0-9a-f-]{36}\.bundle$/.test(path.slice(TRANSFERS.length + 1))));
}

function projectRecord(db: Database.Database, expectedPath: string): { id: string; path: string } {
  const projects = db.prepare('SELECT id, path FROM projects').all() as Array<{ id: string; path: string }>;
  if (projects.length !== 1 || resolve(projects[0]!.path) !== expectedPath)
    throw new Error('Offline bundle supports only the single bootstrap project in its private directory.');
  for (const table of ['card_attachments', 'card_worktrees', 'sessions', 'command_terminals']) {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) continue;
    if ((db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count)
      throw new Error(`Offline bundle cannot include external ${table} data.`);
  }
  return projects[0]!;
}

function listProjectFiles(directory: string, prefix = PROJECT): Array<{ source: string; path: string; kind: 'file' | 'directory'; mode: number; bytes: number }> {
  const found: ReturnType<typeof listProjectFiles> = [];
  for (const name of readdirSync(directory).sort()) {
    const source = join(directory, name);
    const path = `${prefix}/${name}`;
    const info = lstatSync(source);
    if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory()))
      throw new Error('Offline bundle rejects symlinks and special project files.');
    if (info.isDirectory()) {
      found.push({ source, path, kind: 'directory', mode: info.mode & 0o700, bytes: 0 });
      found.push(...listProjectFiles(source, path));
    } else found.push({ source, path, kind: 'file', mode: info.mode & 0o700, bytes: info.size });
    if (found.length > MAX_FILES) throw new Error('Offline bundle project has too many entries.');
  }
  return found;
}

/** Every confirmed shared result, and nothing the coordinator does not know. */
function sharedResults(source: string, db: Database.Database): Array<{ source: string; path: string; bytes: number; sha256: string }> {
  const results = confirmedMemberTransfers(db);
  const directory = join(source, TRANSFERS);
  if (!existsNoFollow(directory)) {
    if (results.length) throw new Error('A shared member result is missing or changed.');
    return [];
  }
  privateDirectory(directory);
  const confirmed = new Set(results.map((item) => item.file));
  for (const name of readdirSync(directory)) {
    if (!confirmed.has(name) && !unconfirmedMemberTransfer(name))
      throw new Error('Offline bundle cannot include unknown member-result quarantine files.');
    regular(join(directory, name));
  }
  return results.map((item) => {
    const file = join(directory, item.file);
    if (!existsNoFollow(file) || regular(file).size !== item.bytes)
      throw new Error('A shared member result is missing or changed.');
    return { source: file, path: `${TRANSFERS}/${item.file}`, bytes: item.bytes, sha256: item.sha256 };
  });
}

function manifestFile(directory: string): BundleManifest {
  const file = join(directory, 'manifest.json');
  const info = regular(file);
  if (info.size > 2 * 1024 * 1024) throw new Error('Hosted bundle manifest is too large.');
  const value = JSON.parse(readFileSync(file, 'utf8')) as BundleManifest;
  if (value?.format !== 1 || !isAbsolute(value.sourceProjectPath) || typeof value.projectId !== 'string' ||
    !Array.isArray(value.entries) || value.entries.length > 2 * MAX_FILES + 4)
    throw new Error('Hosted bundle manifest is invalid.');
  return value;
}

/** Verify the complete, private directory bundle; hashes are integrity checks, not signatures. */
export async function verifyOfflineHostedBundle(directory: string): Promise<HostedBundleCheck> {
  const root = privateDirectory(directory);
  const manifest = manifestFile(root);
  const expected = new Map<string, BundleEntry>();
  for (const entry of manifest.entries) {
    if (!entry || !safeRelative(entry.path) || expected.has(entry.path) ||
      (entry.kind !== 'file' && entry.kind !== 'directory') || !Number.isInteger(entry.mode) || entry.mode < 0 || entry.mode > 0o700)
      throw new Error('Hosted bundle manifest has unsafe entries.');
    expected.set(entry.path, entry);
  }
  if (!expected.has(DB) || !expected.has(SECRET) || expected.get(PROJECT)?.kind !== 'directory')
    throw new Error('Hosted bundle is missing required files.');
  const shared = expected.has(TRANSFERS) ? [TRANSFERS] : [];
  if (shared.length) shared.push(...readdirSync(privateDirectory(join(root, TRANSFERS))).map((name) => `${TRANSFERS}/${name}`));
  const actual = [DB, SECRET, PROJECT, ...listProjectFiles(join(root, PROJECT)).map((item) => item.path), ...shared];
  const rootNames = readdirSync(root).sort();
  if (rootNames.join('|') !== [DB, SECRET, PROJECT, 'manifest.json', ...shared.slice(0, 1)].sort().join('|') ||
    actual.length !== expected.size || actual.some((path) => !expected.has(path)))
    throw new Error('Hosted bundle inventory differs from its manifest.');
  let bytes = 0;
  for (const [path, entry] of expected) {
    const file = join(root, ...path.split('/'));
    const info = lstatSync(file);
    if (info.isSymbolicLink() || (entry.kind === 'file' ? !info.isFile() : !info.isDirectory()))
      throw new Error('Hosted bundle entry type changed.');
    if (entry.kind === 'directory') {
      if (process.platform !== 'win32' && ((process.getuid && info.uid !== process.getuid()) || (info.mode & 0o077) !== 0))
        throw new Error('Hosted bundle directory has unsafe ownership or mode.');
      continue;
    }
    regular(file);
    if (info.size !== entry.bytes || await digest(file) !== entry.sha256) throw new Error('Hosted bundle file checksum changed.');
    bytes += info.size;
    if (bytes > MAX_BYTES) throw new Error('Hosted bundle exceeds size limit.');
  }
  const database = new Database(join(root, DB), { readonly: true, fileMustExist: true });
  try {
    await verifyCoordinatorDatabaseBackup(join(root, DB));
    projectRecord(database, resolve(manifest.sourceProjectPath));
    assertHostedOwnerSecret(database, join(root, SECRET));
    const results = confirmedMemberTransfers(database);
    if (results.length !== Math.max(shared.length - 1, 0) || results.some((item) => {
      const entry = expected.get(`${TRANSFERS}/${item.file}`);
      return entry?.kind !== 'file' || entry.bytes !== item.bytes || entry.sha256 !== item.sha256;
    })) throw new Error('Hosted bundle and its database name different member results.');
  } finally { database.close(); }
  return { directory: root, fileCount: [...expected.values()].filter((entry) => entry.kind === 'file').length,
    bytes, sha256: await digest(join(root, 'manifest.json')), hashScope: 'manifest' };
}

/** Must run under the same OS flock as the hosted service, after that service is stopped. */
export async function createOfflineHostedBundle(input: { dataDirectory: string; backupDirectory: string }): Promise<HostedBundleCheck> {
  const source = privateDirectory(input.dataDirectory);
  const parent = privateDirectory(input.backupDirectory);
  if (within(parent, source) || within(source, parent))
    throw new Error('Hosted data and backup directories must not overlap.');
  // Reading a stopped database, for example during the previous backup, leaves an empty log behind.
  // A log with content still belongs to a running or crashed service.
  const log = join(source, `${DB}-wal`);
  const settled = existsNoFollow(log) && regular(log).size === 0 ? [`${DB}-wal`, `${DB}-shm`] : [];
  const rootNames = readdirSync(source).filter((name) => ![LOCK, TRANSFERS, ...settled].includes(name)).sort();
  if (rootNames.join('|') !== [DB, SECRET, PROJECT].sort().join('|'))
    throw new Error('Offline bundle requires stopped service and only known hosted data files.');
  const projectPath = join(source, PROJECT);
  const projectInfo = lstatSync(projectPath);
  if (!projectInfo.isDirectory() || projectInfo.isSymbolicLink()) throw new Error('Hosted project directory must be real.');
  const dbPath = join(source, DB);
  regular(dbPath);
  const database = new Database(dbPath, { readonly: true, fileMustExist: true });
  let project: { id: string; path: string };
  let results: ReturnType<typeof sharedResults>;
  try {
    project = projectRecord(database, projectPath);
    assertHostedOwnerSecret(database, join(source, SECRET));
    results = sharedResults(source, database);
  } finally { database.close(); }
  const files = listProjectFiles(projectPath);
  if ([...files, ...results].reduce((sum, item) => sum + item.bytes, 0) > MAX_BYTES) throw new Error('Hosted project exceeds bundle size limit.');
  const name = `hosted-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`;
  const staging = join(parent, `.${name}.part`);
  const destination = join(parent, name);
  mkdirSync(staging, { mode: 0o700 });
  try {
    const stagedDb = join(staging, DB);
    const db = new Database(dbPath, { readonly: true, fileMustExist: true });
    try { await db.backup(stagedDb); } finally { db.close(); }
    if (process.platform !== 'win32') chmodSync(stagedDb, 0o600);
    const snapshot = new Database(stagedDb, { fileMustExist: true });
    try { prepareStagedCoordinatorCopy(snapshot, 'backup'); } finally { snapshot.close(); }
    sync(stagedDb);
    copyFileSync(join(source, SECRET), join(staging, SECRET), constants.COPYFILE_EXCL);
    if (process.platform !== 'win32') chmodSync(join(staging, SECRET), 0o600);
    sync(join(staging, SECRET));
    mkdirSync(join(staging, PROJECT), { mode: 0o700 });
    const entries: BundleEntry[] = [
      { path: DB, kind: 'file', mode: 0o600, bytes: statSync(stagedDb).size, sha256: await digest(stagedDb) },
      { path: SECRET, kind: 'file', mode: 0o600, bytes: statSync(join(staging, SECRET)).size, sha256: await digest(join(staging, SECRET)) },
      { path: PROJECT, kind: 'directory', mode: 0o700 },
    ];
    for (const item of files) {
      const target = join(staging, ...item.path.split('/'));
      if (item.kind === 'directory') { mkdirSync(target, { mode: 0o700 }); entries.push({ path: item.path, kind: 'directory', mode: item.mode }); }
      else {
        copyFileSync(item.source, target, constants.COPYFILE_EXCL);
        if (process.platform !== 'win32') chmodSync(target, 0o600);
        sync(target);
        const sha256 = await digest(target);
        if (sha256 !== await digest(item.source)) throw new Error('Hosted project file changed during offline backup.');
        entries.push({ path: item.path, kind: 'file', mode: item.mode, bytes: item.bytes, sha256 });
      }
    }
    if (results.length) {
      mkdirSync(join(staging, TRANSFERS), { mode: 0o700 });
      entries.push({ path: TRANSFERS, kind: 'directory', mode: 0o700 });
    }
    for (const item of results) {
      const target = join(staging, ...item.path.split('/'));
      copyFileSync(item.source, target, constants.COPYFILE_EXCL);
      if (process.platform !== 'win32') chmodSync(target, 0o600);
      sync(target);
      if (await digest(target) !== item.sha256) throw new Error('A shared member result is missing or changed.');
      entries.push({ path: item.path, kind: 'file', mode: 0o600, bytes: item.bytes, sha256: item.sha256 });
    }
    const manifest: BundleManifest = { format: 1, sourceProjectPath: projectPath, projectId: project.id, entries };
    writeFileSync(join(staging, 'manifest.json'), JSON.stringify(manifest), { mode: 0o600, flag: 'wx' });
    sync(join(staging, 'manifest.json'));
    await verifyOfflineHostedBundle(staging);
    if (existsNoFollow(destination)) throw new Error('Hosted bundle destination appeared while copying.');
    renameSync(staging, destination);
    return await verifyOfflineHostedBundle(destination);
  } finally {
    removeFolder(staging);
  }
}

/** Restores only to a new directory and relocates the single bootstrap project path. */
export async function restoreOfflineHostedBundle(input: { bundleDirectory: string; targetDirectory: string }): Promise<HostedBundleCheck> {
  const bundle = await verifyOfflineHostedBundle(input.bundleDirectory);
  const manifest = manifestFile(bundle.directory);
  const requestedTarget = absolute(input.targetDirectory);
  const parent = privateDirectory(dirname(requestedTarget));
  const target = join(parent, basename(requestedTarget));
  if (within(target, bundle.directory)) throw new Error('Hosted restore target must stay outside the source bundle.');
  if (existsNoFollow(target)) throw new Error('Hosted restore target already exists.');
  const staging = join(parent, `.branchloom-full-restore-${randomUUID()}`);
  mkdirSync(staging, { mode: 0o700 });
  try {
    for (const entry of manifest.entries) {
      const source = join(bundle.directory, ...entry.path.split('/'));
      const destination = join(staging, ...entry.path.split('/'));
      if (entry.kind === 'directory') mkdirSync(destination, { mode: 0o700 });
      else {
        copyFileSync(source, destination, constants.COPYFILE_EXCL);
        sync(destination);
        if (process.platform !== 'win32') chmodSync(destination, entry.mode & 0o700);
        if (await digest(destination) !== entry.sha256) throw new Error('Hosted restore file differs from bundle.');
      }
    }
    const db = new Database(join(staging, DB));
    try {
      const previous = projectRecord(db, resolve(manifest.sourceProjectPath));
      if (previous.id !== manifest.projectId) throw new Error('Hosted bundle project identity changed.');
      prepareStagedCoordinatorCopy(db, 'restore');
      const changed = db.prepare('UPDATE projects SET path = ? WHERE id = ? AND path = ?')
        .run(join(target, PROJECT), previous.id, previous.path);
      if (changed.changes !== 1) throw new Error('Hosted project path could not be relocated.');
      assertHostedOwnerSecret(db, join(staging, SECRET));
    } finally { db.close(); }
    sync(join(staging, DB));
    await verifyCoordinatorDatabaseBackup(join(staging, DB));
    if (existsNoFollow(target)) throw new Error('Hosted restore target appeared while copying.');
    renameSync(staging, target);
    const restoredDatabase = await verifyCoordinatorDatabaseBackup(join(target, DB));
    const otherBytes = manifest.entries.filter((entry) => entry.kind === 'file' && entry.path !== DB)
      .reduce((sum, entry) => sum + statSync(join(target, ...entry.path.split('/'))).size, 0);
    return { directory: target, fileCount: bundle.fileCount, bytes: restoredDatabase.bytes + otherBytes,
      sha256: restoredDatabase.sha256, hashScope: 'restored-database' };
  } finally { removeFolder(staging); }
}
