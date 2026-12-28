import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, closeSync, constants, copyFileSync, existsSync, fsyncSync, lstatSync, mkdirSync,
  mkdtempSync, openSync, readdirSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { prepareStagedCoordinatorCopy } from './team-coordinator-backup';

const MAX_COPIES = 10;
const snapshotName = /^studio-(\d{13})-([a-f0-9]{16})-[a-f0-9-]{36}\.sqlite$/;

export function backupDirectory(directory: string): string {
  const path = join(directory, 'database-backups');
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (process.platform !== 'win32' && (stat.mode & 0o077))) {
    throw new Error('Expected a private database backup directory.');
  }
  return path;
}

function snapshots(folder: string) {
  return readdirSync(folder, { withFileTypes: true })
    .filter(entry => entry.isFile() && snapshotName.test(entry.name))
    .map(entry => entry.name).sort().reverse();
}

function checkDatabase(db: Database.Database, full: boolean) {
  db.pragma('trusted_schema = OFF');
  const result = db.pragma(full ? 'integrity_check' : 'quick_check', { simple: true });
  if (result !== 'ok') throw new Error('Local database integrity check failed.');
  checkTables(db);
}

function checkTables(db: Database.Database) {
  // A valid but empty SQLite file cannot be used to recover this profile.
  const count = db.prepare("SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('projects','cards','columns')").pluck().get();
  if (count !== 3) throw new Error('Local database is missing project data tables.');
}

function prepareCopy(file: string, phase: 'backup' | 'restore') {
  const copy = new Database(file, { fileMustExist: true });
  try {
    copy.pragma('trusted_schema = OFF');
    checkTables(copy);
    // The local host uses this database too. Never retain temporary file shares or
    // resurrect access approvals from a previous installation.
    prepareStagedCoordinatorCopy(copy, phase);
    checkDatabase(copy, phase === 'restore');
  } finally { copy.close(); }
}

function readonly(file: string) {
  const info = lstatSync(file);
  if (info.isSymbolicLink() || !info.isFile() || !info.size) throw new Error('Expected a local database file.');
  return new Database(file, { readonly: true, fileMustExist: true });
}

function verify(file: string, full = false) {
  const db = readonly(file);
  try { checkDatabase(db, full); } finally { db.close(); }
}

/** Called only by the profile owner, before the first write or startup migration. */
export async function protectLocalProfile(directory: string, build: string, now = new Date()): Promise<void> {
  const source = join(directory, 'studio.sqlite');
  if (!lstatSync(source, { throwIfNoEntry: false })) {
    const hasHistory = existsSync(join(directory, 'database-backups')) && snapshots(backupDirectory(directory)).length;
    if (hasHistory || ['-wal', '-journal', '-shm'].some(suffix => existsSync(source + suffix))) {
      throw new Error('The local database is missing from an existing profile.');
    }
    return;
  }
  const folder = backupDirectory(directory);
  const latest = snapshots(folder)[0];
  const fingerprint = createHash('sha256').update(build).digest('hex').slice(0, 16);
  const last = latest ? snapshotName.exec(latest) : null;
  if (latest && last && last[2] === fingerprint && new Date(Number(last[1])).toDateString() === now.toDateString()) {
    // Even on a fast restart, refuse an empty, linked or unreadable source.
    const current = readonly(source);
    try { checkTables(current); } finally { current.close(); }
    try { verify(join(folder, latest)); return; } catch { /* replace a damaged snapshot */ }
  }

  const name = 'studio-' + now.getTime() + '-' + fingerprint + '-' + randomUUID() + '.sqlite';
  const staged = join(folder, name + '.partial');
  const db = readonly(source);
  try {
    // Online backup includes committed WAL frames even before a checkpoint.
    await db.backup(staged);
    if (process.platform !== 'win32') chmodSync(staged, 0o600);
    prepareCopy(staged, 'backup');
    const fd = openSync(staged, 'r+');
    try { fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(staged, join(folder, name));
  } finally {
    db.close();
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      try { unlinkSync(staged + suffix); } catch { /* no staged file left */ }
    }
  }
}

/** Never rotate out a good snapshot as a result of a failed migration. */
export function pruneLocalBackups(directory: string): void {
  const folder = backupDirectory(directory);
  for (const name of snapshots(folder).slice(MAX_COPIES)) unlinkSync(join(folder, name));
}

export interface RecoveredProfile {
  database: string;
  savedAt: Date;
  projects: number;
  cards: number;
}

/** Never activate a restored profile. In particular, never restart an old queue or team connection. */
export function recoverLocalCopy(directory: string): RecoveredProfile | null {
  const folder = backupDirectory(directory);
  for (const name of snapshots(folder)) {
    const source = join(folder, name);
    try { verify(source, true); } catch { continue; }
    const database = join(mkdtempSync(join(directory, 'recovery-')), 'recovered.sqlite');
    copyFileSync(source, database, constants.COPYFILE_EXCL);
    prepareCopy(database, 'restore');
    const db = readonly(database);
    try {
      db.pragma('trusted_schema = OFF');
      return {
        database, savedAt: new Date(Number(snapshotName.exec(name)![1])),
        projects: Number(db.prepare('SELECT count(*) FROM projects').pluck().get()),
        cards: Number(db.prepare('SELECT count(*) FROM cards').pluck().get()),
      };
    } finally { db.close(); }
  }
  return null;
}

/** Generate plain text only on request, alongside the separate database. No HTML, scripts or profile startup. */
export function recoveryOverview(recovered: RecoveredProfile, de: boolean): string {
  const file = recovered.database + '.txt';
  const db = readonly(recovered.database);
  try {
    const fd = openSync(file, 'wx', 0o600);
    try {
      const line = (value: string) => writeSync(fd, value + '\n');
      db.pragma('trusted_schema = OFF');
      line('Branchloom · ' + recovered.savedAt.toLocaleString());
      line(de ? 'Lokale Kopie. Anhänge und Projektdateien sind separat gespeichert.'
        : 'Local copy. Attachments and project files are stored separately.');
      const cards = db.prepare('SELECT title, description FROM cards WHERE project_id = ? ORDER BY column_id, position');
      const tables = ['ideas', 'notes'].filter(table =>
        db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
      for (const project of db.prepare('SELECT id, name FROM projects ORDER BY name').iterate() as Iterable<{ id: string; name: string }>) {
        line('\n■ ' + project.name);
        line(de ? 'Karten' : 'Cards');
        for (const card of cards.iterate(project.id) as Iterable<{title: string; description: string}>) {
          line('\n• ' + card.title + '\n' + card.description);
        }
        for (const table of tables) {
          line('\n' + (table === 'ideas' ? (de ? 'Ideen' : 'Ideas') : (de ? 'Notizen' : 'Notes')));
          const items = db.prepare('SELECT title, body FROM ' + table + ' WHERE project_id = ?');
          for (const item of items.iterate(project.id) as Iterable<{title: string; body: string}>) {
            line('\n• ' + item.title + '\n' + item.body);
          }
        }
      }
    } finally { closeSync(fd); }
  } finally { db.close(); }
  return file;
}
