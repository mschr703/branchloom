import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { backupDirectory, protectLocalProfile, recoverLocalCopy } from '../../src/main/local-profile-backup';
import { emptyTeamCommit } from '../../src/main/team-agent-seed';
import { saveTeamCoordination } from '../../src/main/team-coordination';
import { createCoordinatorDatabaseBackup, restoreCoordinatorDatabaseBackup,
  verifyCoordinatorDatabaseBackup } from '../../src/main/team-coordinator-backup';
import { createOfflineHostedBundle, restoreOfflineHostedBundle, verifyOfflineHostedBundle } from '../../src/main/team-coordinator-full-backup';
import { bootstrapHostedWorkspace } from '../../src/main/team-hosted-accounts';
import { jointDigest } from '../../src/main/team-joint-files';
import { jointResultRequest } from '../../src/main/team-joint-results';
import { authenticateTeamMember, changeTeamAgentBase, claimTeamMemberRun, reportTeamMemberRun, reserveTeamMemberRun } from '../../src/main/team-workspace';
import type { JointOverview } from '../../src/shared/team-joint-result';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-joint-backup-'));
  const data = join(root, 'data'), backups = join(root, 'backups'), target = join(root, 'restore');
  mkdirSync(data, { mode: 0o700 });
  mkdirSync(backups, { mode: 0o700 });
  const source = join(data, 'team.sqlite');
  const store = new StudioStore(source);
  onTestFinished(() => {
    if (store.db.open) store.close();
    rmSync(root, { force: true, recursive: true, maxRetries: 3 });
  });
  const { workspaceId, projectId, credentialFile } = bootstrapHostedWorkspace(store, {
    dataDirectory: data, workspaceName: 'Sample', projectName: 'Demo', ownerName: 'Owner' });
  if (process.platform !== 'win32') { chmodSync(root, 0o700); chmodSync(source, 0o600); }
  const credential = readFileSync(credentialFile, 'utf8').trim();
  const memberId = authenticateTeamMember(store.db, credential).id;
  const base = emptyTeamCommit(projectId);
  changeTeamAgentBase(store, credential, projectId, true, { kind: 'empty', commit: base, expectedRevision: 0 });
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const cards = ['Shared', 'Withdrawn', 'Local'].map(title => store.createCard({ title, projectId, columnId }).id);
  const group = saveTeamCoordination(store, { credential, workspaceId, projectId, groupId: null, expectedRevision: 0,
    cardId: cards[0]!, cardIds: cards, agreement: 'Compare the three reports.' }).group!;
  const scope = { workspaceId, projectId, memberId, groupId: group.id, revision: group.revision };
  const deviceId = randomUUID();
  const runs = cards.map((cardId, i) => {
    const request = { credential, projectId, deviceId };
    const { run, coordination } = reserveTeamMemberRun(store, { ...request, cardId, coordinationVersion: 1,
      expectedRevision: 0, mutationId: randomUUID() }, new Date(), true);
    const target = { ...request, runId: run.id };
    claimTeamMemberRun(store, { ...target, coordination }, true);
    reportTeamMemberRun(store, { ...target, state: 'running' });
    const path = `report-${i}.txt`;
    reportTeamMemberRun(store, { ...target, state: 'succeeded', exitCode: 0, changedPaths: [path] });
    const data = Buffer.from(`temporary file number ${i}!`.repeat(3000)).toString('base64');
    const files = [{ path, data }];
    return { ...scope, runId: run.id, deviceId, cardId, files, digest: jointDigest(scope, base, cardId, run.id, memberId, files),
      action: 'share', generation: 0, confirmed: true };
  });
  const request = (db: StudioStore, input: Record<string, unknown>) => jointResultRequest(db, credential, projectId, true, input) as JointOverview;
  const status = (db: StudioStore) => request(db, { ...scope, action: 'status' });
  const { selection } = status(store);
  const uploads = runs.map(run => ({ ...run, selection }));
  const [shared, withdrawn, pending] = [uploads[0]!, uploads[1]!, uploads[2]!];
  // Exercise old bytes in free blocks as well as a live upload. No real files, CLI or network access.
  store.db.pragma('secure_delete = OFF');
  request(store, shared);
  request(store, withdrawn);
  request(store, { ...withdrawn, action: 'withdraw' });
  const markers = [shared, withdrawn].map(upload => upload.files[0]!.data.slice(0, 48));
  const image = store.db.serialize();
  for (const marker of markers) expect(image.includes(marker)).toBe(true);
  function check(file: string) {
    const bytes = readFileSync(file);
    for (const marker of markers) expect(bytes.includes(marker)).toBe(false);
    const db = new Database(file, { readonly: true });
    try {
      expect(db.prepare('SELECT 1 FROM team_joint_contributions').get()).toBeUndefined();
      expect(db.prepare('SELECT count(*) AS n FROM team_member_runs').get()).toEqual({ n: 3 });
      expect(db.pragma('freelist_count', { simple: true })).toBe(0);
      expect(db.pragma('foreign_key_check')).toEqual([]);
      return Object.fromEntries((db.prepare('SELECT run_id, generation FROM team_joint_versions').all() as
        { run_id: string; generation: number }[]).map(row => [row.run_id, row.generation]));
    } finally { db.close(); }
  }
  return { data, source, backups, target, store, shared, withdrawn, pending, request, status, check };
}

it('also removes active and withdrawn file shares from local desktop backups and recovered copies', async () => {
  const f = fixture();
  const profile = join(f.data, 'studio.sqlite');
  await f.store.db.backup(profile);
  const before = readFileSync(profile);
  await protectLocalProfile(f.data, 'desktop');
  const folder = backupDirectory(f.data);
  const [name] = readdirSync(folder);
  f.check(join(folder, name!));
  f.check(recoverLocalCopy(f.data)!.database);
  expect(readFileSync(profile).equals(before)).toBe(true);
});

it('cleans the online snapshot, keeps live uploads untouched and invalidates pre-restore previews', async () => {
  const f = fixture();
  const before = f.status(f.store);
  const backup = await createCoordinatorDatabaseBackup({ dataDirectory: f.data, backupDirectory: f.backups });
  expect(f.check(backup.file)).toEqual({ [f.shared.runId]: 1, [f.withdrawn.runId]: 1 });
  expect(f.status(f.store)).toEqual(before);
  expect(f.store.db.prepare('SELECT run_id FROM team_joint_contributions').all()).toEqual([{ run_id: f.shared.runId }]);
  const restored = await restoreCoordinatorDatabaseBackup({ backupFile: backup.file, targetDirectory: f.target });
  const generations = f.check(restored.file);
  expect(generations[f.shared.runId]).toBeGreaterThan(1);
  expect(generations[f.withdrawn.runId]).toBeGreaterThan(1);
  expect(generations[f.pending.runId]).toBeGreaterThan(0);
  expect(readdirSync(f.target)).toEqual(['team.sqlite']);
  expect(await verifyCoordinatorDatabaseBackup(restored.file)).toEqual(restored);
  expect(await verifyCoordinatorDatabaseBackup(backup.file)).toEqual(backup);
});

it('scrubs old database backups that predate consent generations only in the private restore copy', async () => {
  const f = fixture();
  f.store.db.exec('DROP TRIGGER advance_joint_consent; DROP TABLE team_joint_versions');
  const legacy = join(f.backups, 'legacy.sqlite');
  await f.store.db.backup(legacy);
  if (process.platform !== 'win32') chmodSync(legacy, 0o600);
  const original = readFileSync(legacy);
  const restored = await restoreCoordinatorDatabaseBackup({ backupFile: legacy, targetDirectory: f.target });
  expect(f.check(restored.file)[f.shared.runId]).toBeGreaterThan(1);
  expect(readFileSync(legacy).equals(original)).toBe(true);
  expect(await verifyCoordinatorDatabaseBackup(restored.file)).toEqual(restored);
});

it('rebuilds pages even if every upload was withdrawn before the snapshot', async () => {
  const f = fixture();
  f.request(f.store, { ...f.shared, action: 'withdraw' });
  expect(f.store.db.prepare('SELECT 1 FROM team_joint_contributions').get()).toBeUndefined();
  expect(f.store.db.serialize().includes(f.shared.files[0]!.data.slice(0, 48))).toBe(true);
  const backup = await createCoordinatorDatabaseBackup({ dataDirectory: f.data, backupDirectory: f.backups });
  expect(f.check(backup.file)).toEqual({ [f.shared.runId]: 1, [f.withdrawn.runId]: 1 });
});

it.each([false, true])('excludes temporary files from hosted bundles and rejects old upload retries on restore (legacy %s)', async legacy => {
  const f = fixture();
  f.store.close();
  const original = readFileSync(f.source);
  const bundle = await createOfflineHostedBundle({ dataDirectory: f.data, backupDirectory: f.backups });
  const file = join(bundle.directory, 'team.sqlite');
  expect(f.check(file)).toEqual({ [f.shared.runId]: 1, [f.withdrawn.runId]: 1 });
  expect(readFileSync(f.source).equals(original)).toBe(true);
  if (legacy) {
    // Reproduce an old, correctly checksummed bundle where uploads were still included.
    copyFileSync(f.source, file);
    const database = new Database(file);
    try { database.pragma('journal_mode = DELETE'); } finally { database.close(); }
    const manifestFile = join(bundle.directory, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
    const bytes = readFileSync(file);
    const entry = manifest.entries.find((item: { path: string }) => item.path === 'team.sqlite');
    entry.bytes = bytes.length;
    entry.sha256 = createHash('sha256').update(bytes).digest('hex');
    writeFileSync(manifestFile, JSON.stringify(manifest));
  }
  const verified = await verifyOfflineHostedBundle(bundle.directory);
  const restored = await restoreOfflineHostedBundle({ bundleDirectory: bundle.directory, targetDirectory: f.target });
  expect(await verifyOfflineHostedBundle(bundle.directory)).toEqual(verified);
  const dbPath = join(restored.directory, 'team.sqlite');
  const counters = f.check(dbPath);
  expect((await verifyCoordinatorDatabaseBackup(dbPath)).sha256).toBe(restored.sha256);
  const copy = new StudioStore(dbPath);
  try {
    const status = f.status(copy);
    expect(status.fingerprint).toBeNull();
    expect(status.parts.every(part => part.digest === null)).toBe(true);
    for (const upload of [f.shared, f.withdrawn, f.pending])
      expect(() => f.request(copy, upload)).toThrow('changed');
    expect(copy.db.prepare('SELECT 1 FROM team_joint_contributions').get()).toBeUndefined();
    const next = f.request(copy, { ...f.pending, generation: counters[f.pending.runId] });
    expect(next.parts.find(p => p.runId === f.pending.runId)?.digest).toBe(f.pending.digest);
  } finally { copy.close(); }
});

it('publishes nothing when cleanup cannot be verified', async () => {
  const f = fixture();
  f.store.db.exec('CREATE TRIGGER keep_upload BEFORE DELETE ON team_joint_contributions BEGIN SELECT RAISE(IGNORE); END');
  await expect(createCoordinatorDatabaseBackup({ dataDirectory: f.data, backupDirectory: f.backups }))
    .rejects.toThrow('could not be removed');
  expect(readdirSync(f.backups)).toEqual([]);
  expect(f.store.db.prepare('SELECT run_id FROM team_joint_contributions').all()).toEqual([{ run_id: f.shared.runId }]);
});
