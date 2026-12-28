import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { backupDirectory, protectLocalProfile, pruneLocalBackups, recoverLocalCopy, recoveryOverview } from '../../src/main/local-profile-backup';
import { showProfileRecovery } from '../../src/main/local-profile-recovery';

const ui = vi.hoisted(() => ({
  showMessageBox: vi.fn(), showErrorBox: vi.fn(), openPath: vi.fn(), showItemInFolder: vi.fn(),
}));
vi.mock('electron', () => ({ app: { getLocale: () => 'de' }, dialog: ui, shell: ui }));

const roots: string[] = [];
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-profile-'));
  roots.push(root);
  return { root, file: join(root, 'studio.sqlite') };
}
function start() {
  const f = fixture();
  const store = new StudioStore(f.file);
  const project = store.createProject({ name: 'Synthetic train', path: f.root });
  const column = store.snapshot(project.id).columns[0]!;
  const card = store.createCard({ projectId: project.id, columnId: column.id, title: 'Platform', description: 'First draft' });
  return { ...f, store, card };
}
const today = new Date(2026, 8, 1, 10);
const copies = (root: string) => readdirSync(backupDirectory(root)).filter(name => name.endsWith('.sqlite')).sort();

afterEach(() => {
  vi.resetAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true, maxRetries: 3 });
});

it('does not create a database on first launch', async () => {
  const { root } = fixture();
  await protectLocalProfile(root, 'a');
  expect(readdirSync(root)).toEqual([]);
  writeFileSync(join(root, 'studio.sqlite-wal'), 'previous session');
  await expect(protectLocalProfile(root, 'a')).rejects.toThrow('missing');
});

it('does not recreate missing tables or a missing database over an existing profile', async () => {
  const { root, file, store } = start();
  store.close();
  await protectLocalProfile(root, 'a', today);
  const broken = new Database(file);
  try { broken.pragma('foreign_keys = OFF'); broken.exec('DROP TABLE cards'); } finally { broken.close(); }
  await expect(protectLocalProfile(root, 'a', today)).rejects.toThrow('missing');
  rmSync(file);
  await expect(protectLocalProfile(root, 'a', today)).rejects.toThrow('missing');
  expect(existsSync(file)).toBe(false);
  expect(recoverLocalCopy(root)?.cards).toBe(1);
});

it('captures committed WAL frames before startup recovery and never starts the backup as a profile', async () => {
  const { root, file, store, card } = start();
  try {
    store.db.pragma('wal_checkpoint(TRUNCATE)');
    store.db.pragma('wal_autocheckpoint = 0');
    store.updateCard({ id: card.id, description: 'Committed in the log' });
    store.createSession({ cardId: card.id, agentId: store.agents()[0]!.id });
    store.db.exec("BEGIN IMMEDIATE; UPDATE cards SET description='Not committed'");
    await protectLocalProfile(root, 'a', today);
    store.db.exec('ROLLBACK');
  } finally { store.close(); }
  const live = new StudioStore(file);
  try {
    expect(live.db.prepare('SELECT state FROM sessions').pluck().get()).toBe('failed');
    const recovered = recoverLocalCopy(root)!;
    expect(recovered).toMatchObject({ projects: 1, cards: 1, savedAt: today });
    expect(recovered.database).not.toBe(file);
    const db = new Database(recovered.database, { readonly: true });
    try {
      expect(db.prepare('SELECT state FROM sessions').pluck().get()).toBe('running');
      expect(db.prepare('SELECT description FROM cards').pluck().get()).toBe('Committed in the log');
      expect(db.pragma('journal_mode', { simple: true })).toBe('delete');
    } finally { db.close(); }
    const overview = recoveryOverview(recovered, false);
    expect(readFileSync(overview, 'utf8')).toContain('Committed in the log');
    expect(() => recoveryOverview(recovered, false)).toThrow();
    expect(readdirSync(backupDirectory(root))).toEqual(copies(root));
  } finally { live.close(); }
});

it('keeps one snapshot per day and build, including a same-day downgrade', async () => {
  const { root, store } = start();
  store.close();
  await protectLocalProfile(root, 'a', today);
  await protectLocalProfile(root, 'a', new Date(+today + 100));
  expect(copies(root)).toHaveLength(1);
  await protectLocalProfile(root, 'b', new Date(+today + 200));
  await protectLocalProfile(root, 'a', new Date(+today + 300));
  expect(copies(root)).toHaveLength(3);
  const folder = backupDirectory(root);
  writeFileSync(join(folder, 'other.sqlite'), 'untouched');
  for (let day = 1; day <= 9; day++) await protectLocalProfile(root, 'a', new Date(2026, 8, 1 + day));
  expect(copies(root)).toHaveLength(13);
  pruneLocalBackups(root);
  expect(copies(root)).toHaveLength(11);
  expect(readFileSync(join(folder, 'other.sqlite'), 'utf8')).toBe('untouched');
});

it('keeps a damaged profile untouched and opens the previous good snapshot when the newest is bad', async () => {
  const { root, file, store } = start();
  store.close();
  await protectLocalProfile(root, 'a', today);
  await protectLocalProfile(root, 'b', new Date(+today + 1));
  writeFileSync(join(backupDirectory(root), copies(root)[1]!), 'broken snapshot');
  writeFileSync(file, 'damaged profile');
  await expect(protectLocalProfile(root, 'b', new Date(+today + 2))).rejects.toThrow();
  await expect(protectLocalProfile(root, 'c', new Date(+today + 3))).rejects.toThrow();
  expect(readdirSync(backupDirectory(root))).toHaveLength(2);
  ui.showMessageBox.mockResolvedValueOnce({ response: 0 }).mockResolvedValueOnce({ response: 1 });
  await showProfileRecovery(root);
  expect(ui.showErrorBox).not.toHaveBeenCalled();
  expect(ui.openPath).toHaveBeenCalledOnce();
  const text = ui.openPath.mock.calls[0]![0];
  expect(readFileSync(text, 'utf8')).toContain('First draft');
  expect(readFileSync(file, 'utf8')).toBe('damaged profile');
  expect(recoverLocalCopy(root)?.savedAt).toEqual(today);
});

it('refuses an empty file, an unrelated database or an unusable backup folder before migration', async () => {
  const { root, file } = fixture();
  writeFileSync(file, '');
  await expect(protectLocalProfile(root, 'a')).rejects.toThrow();
  const other = new Database(file);
  other.exec('CREATE TABLE unrelated (id INTEGER)');
  other.close();
  await expect(protectLocalProfile(root, 'a')).rejects.toThrow();
  expect(readdirSync(backupDirectory(root))).toEqual([]);
  const fresh = start();
  fresh.store.close();
  writeFileSync(join(fresh.root, 'database-backups'), 'unavailable');
  await expect(protectLocalProfile(fresh.root, 'a')).rejects.toThrow();
});

it('offers a clear exit when no recovery is possible and never exports on cancellation', async () => {
  const { root, file } = fixture();
  ui.showMessageBox.mockResolvedValueOnce({ response: 0 });
  await showProfileRecovery(root);
  expect(ui.showErrorBox).toHaveBeenCalledOnce();
  expect(existsSync(file)).toBe(false);
  const fresh = start();
  fresh.store.close();
  await protectLocalProfile(fresh.root, 'a');
  ui.showMessageBox.mockResolvedValueOnce({ response: 2 });
  await showProfileRecovery(fresh.root);
  expect(ui.openPath).not.toHaveBeenCalled();
  expect(readdirSync(fresh.root).filter(name => name.startsWith('recovery-'))).toHaveLength(0);
});
