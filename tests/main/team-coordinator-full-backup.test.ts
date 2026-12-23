import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { bootstrapHostedWorkspace } from '../../src/main/team-hosted-accounts';
import { createOfflineHostedBundle, restoreOfflineHostedBundle, verifyOfflineHostedBundle } from '../../src/main/team-coordinator-full-backup';
import { StudioStore } from '../../src/main/store';
import { TeamMemberTransferStore } from '../../src/main/team-member-transfer-store';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-full-hosted-recovery-'));
  roots.push(root);
  const data = join(root, 'data');
  const backups = join(root, 'backups');
  const target = join(root, 'restored');
  mkdirSync(data, { mode: 0o700 });
  mkdirSync(backups, { mode: 0o700 });
  if (process.platform !== 'win32') { chmodSync(root, 0o700); chmodSync(data, 0o700); chmodSync(backups, 0o700); }
  const store = new StudioStore(join(data, 'team.sqlite'));
  const created = bootstrapHostedWorkspace(store, { dataDirectory: data, workspaceName: 'Synthetic team',
    projectName: 'Synthetic project', ownerName: 'Owner' });
  const column = store.snapshot(created.projectId).columns[0]!;
  const card = store.createCard({ projectId: created.projectId, columnId: column.id, title: 'Saved card' });
  store.close();
  if (process.platform !== 'win32') chmodSync(join(data, 'team.sqlite'), 0o600);
  mkdirSync(join(data, 'project', 'src'), { mode: 0o700 });
  writeFileSync(join(data, 'project', 'src', 'index.txt'), 'synthetic project file');
  return { root, data, backups, target, created, card };
}

it('copies an offline bootstrap workspace and relocates its project path without changing the source', async () => {
  const f = fixture();
  const originalOwner = readFileSync(join(f.data, 'owner-bootstrap.secret'), 'utf8');
  const bundle = await createOfflineHostedBundle({ dataDirectory: f.data, backupDirectory: f.backups });
  expect(bundle.fileCount).toBe(3);
  expect((await verifyOfflineHostedBundle(bundle.directory)).sha256).toBe(bundle.sha256);
  const restored = await restoreOfflineHostedBundle({ bundleDirectory: bundle.directory, targetDirectory: f.target });
  expect(restored.directory).toBe(f.target);
  expect(readFileSync(join(f.target, 'owner-bootstrap.secret'), 'utf8')).toBe(originalOwner);
  expect(readFileSync(join(f.target, 'project', 'src', 'index.txt'), 'utf8')).toBe('synthetic project file');
  const source = new Database(join(f.data, 'team.sqlite'), { readonly: true });
  const copy = new Database(join(f.target, 'team.sqlite'), { readonly: true });
  try {
    expect((source.prepare('SELECT path FROM projects').get() as { path: string }).path).toBe(join(f.data, 'project'));
    expect((copy.prepare('SELECT path FROM projects').get() as { path: string }).path).toBe(join(f.target, 'project'));
    expect(copy.prepare('SELECT title FROM cards WHERE id = ?').get(f.card.id)).toEqual({ title: 'Saved card' });
  } finally { source.close(); copy.close(); }
  if (process.platform !== 'win32') {
    expect(statSync(f.target).mode & 0o777).toBe(0o700);
    expect(statSync(join(f.target, 'team.sqlite')).mode & 0o777).toBe(0o600);
    expect(statSync(join(f.target, 'owner-bootstrap.secret')).mode & 0o777).toBe(0o600);
  }
  await expect(restoreOfflineHostedBundle({ bundleDirectory: bundle.directory, targetDirectory: f.target }))
    .rejects.toThrow(/already exists/);
  expect(readFileSync(join(f.target, 'project', 'src', 'index.txt'), 'utf8')).toBe('synthetic project file');
});

it('rejects unknown data and a changed bundle without creating or replacing a target', async () => {
  const f = fixture();
  writeFileSync(join(f.data, 'unsupported.bin'), 'other data');
  await expect(createOfflineHostedBundle({ dataDirectory: f.data, backupDirectory: f.backups }))
    .rejects.toThrow(/only known hosted data files/);
  rmSync(join(f.data, 'unsupported.bin'));
  const bundle = await createOfflineHostedBundle({ dataDirectory: f.data, backupDirectory: f.backups });
  writeFileSync(join(bundle.directory, 'project', 'src', 'index.txt'), 'tampered');
  await expect(verifyOfflineHostedBundle(bundle.directory)).rejects.toThrow(/checksum changed/);
  await expect(restoreOfflineHostedBundle({ bundleDirectory: bundle.directory, targetDirectory: f.target })).rejects.toThrow();
  expect(existsSync(f.target)).toBe(false);
});

it('rejects overlapping backup and restore paths without changing the source bundle', async () => {
  const f = fixture();
  await expect(createOfflineHostedBundle({ dataDirectory: f.data, backupDirectory: f.data }))
    .rejects.toThrow(/must not overlap/);
  const nested = join(f.data, 'project', 'nested');
  mkdirSync(nested, { mode: 0o700 });
  await expect(createOfflineHostedBundle({ dataDirectory: f.data, backupDirectory: nested }))
    .rejects.toThrow(/must not overlap/);
  const bundle = await createOfflineHostedBundle({ dataDirectory: f.data, backupDirectory: f.backups });
  await expect(restoreOfflineHostedBundle({ bundleDirectory: bundle.directory,
    targetDirectory: join(bundle.directory, 'project', 'nested-restore') }))
    .rejects.toThrow(/outside the source bundle/);
  expect((await verifyOfflineHostedBundle(bundle.directory)).sha256).toBe(bundle.sha256);
});

it('repeats a backup of the same directory but refuses a log that still has content', async () => {
  const f = fixture();
  const create = () => createOfflineHostedBundle({ dataDirectory: f.data, backupDirectory: f.backups });
  await create();
  await create();
  expect(readdirSync(f.backups)).toHaveLength(2);
  const running = new Database(join(f.data, 'team.sqlite'));
  try {
    running.prepare('UPDATE cards SET title = ? WHERE id = ?').run('Still being written', f.card.id);
    await expect(create()).rejects.toThrow(/requires stopped service/);
  } finally { running.close(); }
  expect(readdirSync(f.backups)).toHaveLength(2);
});

it('keeps shared member results and skips uploads without a receipt', async () => {
  const f = fixture();
  const bytes = Buffer.from('SYNTHETIC-BUNDLE-CONTENT');
  const manifest = { protocolVersion: 1, transferId: randomUUID(), workspaceId: f.created.workspaceId,
    projectId: f.created.projectId, cardId: f.card.id, runId: randomUUID(), memberId: randomUUID(), deviceId: randomUUID(),
    baseCommit: 'a'.repeat(40), headCommit: 'b'.repeat(40), bundleBytes: bytes.length,
    bundleSha256: createHash('sha256').update(bytes).digest('hex'), changedPaths: ['src/view.ts'],
    createdAt: new Date().toISOString() };
  const open = <T>(directory: string, read: (transfers: TeamMemberTransferStore) => T): T => {
    const db = new Database(join(directory, 'team.sqlite'));
    try { return read(new TeamMemberTransferStore(db, directory)); } finally { db.close(); }
  };
  const receipt = open(f.data, (transfers) => transfers.receive(manifest, bytes));
  const folder = join(f.data, 'member-result-transfers');
  const file = join(folder, `${manifest.transferId}.bundle`);
  for (const name of [`${randomUUID()}.bundle`, `.${randomUUID()}.${randomUUID()}.partial`])
    writeFileSync(join(folder, name), 'interrupted', { mode: 0o600 });
  const create = () => createOfflineHostedBundle({ dataDirectory: f.data, backupDirectory: f.backups });

  const bundle = await create();
  expect(bundle.fileCount).toBe(4);
  expect(readdirSync(join(bundle.directory, 'member-result-transfers'))).toEqual([`${manifest.transferId}.bundle`]);
  await restoreOfflineHostedBundle({ bundleDirectory: bundle.directory, targetDirectory: f.target });
  expect(open(f.target, (transfers) => transfers.receipt(manifest.transferId))).toEqual(receipt);

  const saved = join(bundle.directory, 'member-result-transfers', `${manifest.transferId}.bundle`);
  writeFileSync(saved, 'SYNTHETIC-CHANGED-CONTENT'.slice(0, bytes.length));
  await expect(verifyOfflineHostedBundle(bundle.directory)).rejects.toThrow(/checksum changed/);
  rmSync(saved);
  await expect(verifyOfflineHostedBundle(bundle.directory)).rejects.toThrow(/inventory differs/);

  const changed = Buffer.from(bytes);
  changed[0]! ^= 1;
  writeFileSync(file, changed);
  await expect(create()).rejects.toThrow(/shared member result is missing or changed/);
  rmSync(file);
  await expect(create()).rejects.toThrow(/shared member result is missing or changed/);
  expect(readdirSync(f.backups)).toHaveLength(1);
});

it('allows an empty coordinator quarantine directory and rejects external transfer files', async () => {
  const f = fixture();
  const quarantine = join(f.data, 'member-result-transfers');
  mkdirSync(quarantine, { mode: 0o700 });
  const bundle = await createOfflineHostedBundle({ dataDirectory: f.data, backupDirectory: f.backups });
  expect((await verifyOfflineHostedBundle(bundle.directory)).fileCount).toBe(3);
  writeFileSync(join(quarantine, 'external.bin'), 'synthetic transfer');
  await expect(createOfflineHostedBundle({ dataDirectory: f.data, backupDirectory: f.backups }))
    .rejects.toThrow(/quarantine files/);
});

it.skipIf(process.platform === 'win32')('restores a read-only project file with its mode', async () => {
  const f = fixture();
  const file = join(f.data, 'project', 'src', 'index.txt');
  chmodSync(file, 0o444);
  const bundle = await createOfflineHostedBundle({ dataDirectory: f.data, backupDirectory: f.backups });
  const restored = await restoreOfflineHostedBundle({ bundleDirectory: bundle.directory, targetDirectory: f.target });
  expect(restored.hashScope).toBe('restored-database');
  expect(statSync(join(f.target, 'project', 'src', 'index.txt')).mode & 0o777).toBe(0o400);
  expect(readFileSync(join(f.target, 'project', 'src', 'index.txt'), 'utf8')).toBe('synthetic project file');
});

it.skipIf(process.platform === 'win32')('rejects a project symlink instead of following outside files', async () => {
  const f = fixture();
  symlinkSync(join(f.root, 'outside.txt'), join(f.data, 'project', 'outside.txt'));
  await expect(createOfflineHostedBundle({ dataDirectory: f.data, backupDirectory: f.backups }))
    .rejects.toThrow(/symlinks and special/);
});
