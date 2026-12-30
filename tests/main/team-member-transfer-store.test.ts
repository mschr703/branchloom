import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import { TeamMemberTransferStore, type MemberTransferManifest } from '../../src/main/team-member-transfer-store';

const fixtures: Array<{ root: string; db: Database.Database }> = [];
afterEach(() => {
  for (const { root, db } of fixtures.splice(0)) {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

function fixture(limits?: { maxStoredBytes?: number; maxTransfersPerRun?: number }) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-transfer-store-'));
  const db = new Database(join(root, 'local.sqlite'));
  fixtures.push({ root, db });
  const quarantineRoot = join(root, 'app-data');
  const store = new TeamMemberTransferStore(db, quarantineRoot, limits);
  const bundle = Buffer.from('Synthetic Git bundle fixture.\n');
  const manifest: MemberTransferManifest = {
    protocolVersion: 1, transferId: randomUUID(), workspaceId: randomUUID(),
    projectId: randomUUID(), cardId: randomUUID(), runId: randomUUID(),
    memberId: randomUUID(), deviceId: randomUUID(), baseCommit: 'a'.repeat(40),
    headCommit: 'b'.repeat(40), bundleBytes: bundle.length,
    bundleSha256: createHash('sha256').update(bundle).digest('hex'),
    changedPaths: ['src/example.ts'], createdAt: new Date().toISOString(),
  };
  return { root, db, quarantineRoot, store, bundle, manifest };
}

it('persists a bounded quarantine receipt and replays the identical transfer after reopening', () => {
  const f = fixture();
  const first = f.store.receive(f.manifest, f.bundle);
  expect(first).toMatchObject({ manifest: f.manifest, state: 'quarantined' });
  expect(first.receivedAt).toBeTruthy();
  expect(JSON.stringify(first)).not.toContain(f.root);
  const reviewOnly = f.store.bundleForImport(f.manifest.transferId);
  expect(reviewOnly?.receipt).toEqual(first);
  expect(reviewOnly?.path).toBe(join(f.quarantineRoot, 'member-result-transfers', `${f.manifest.transferId}.bundle`));
  expect(readFileSync(reviewOnly!.path)).toEqual(f.bundle);
  const reopened = new TeamMemberTransferStore(f.db, f.quarantineRoot);
  expect(reopened.receipt(f.manifest.transferId)).toEqual(first);
  expect(reopened.receive(f.manifest, f.bundle)).toEqual(first);
  expect(f.db.prepare('SELECT COUNT(*) AS count FROM team_member_result_transfers').get()).toEqual({ count: 1 });
});

it('rejects changed bytes or metadata under the same transfer ID', () => {
  const f = fixture();
  f.store.receive(f.manifest, f.bundle);
  const other = Buffer.from('Another synthetic bundle.\n');
  const changed: MemberTransferManifest = { ...f.manifest, bundleBytes: other.length,
    bundleSha256: createHash('sha256').update(other).digest('hex') };
  expect(() => f.store.receive(changed, other)).toThrow('different result');
  expect(() => f.store.receive({ ...f.manifest, cardId: randomUUID() }, f.bundle)).toThrow('different result');
  expect(() => f.store.receive(f.manifest, other)).toThrow('does not match');
  expect(f.store.receipt(f.manifest.transferId)?.manifest).toEqual(f.manifest);
});

it('distinguishes a missing package from an invalid receipt before allowing a decision', () => {
  const { db, store, manifest, bundle } = fixture();
  const id = manifest.transferId;
  store.receive(manifest, bundle);
  rmSync(store.bundleForImport(id)!.path);
  expect(store.listed(id)).toMatchObject({ manifest, missing: true });
  const put = db.prepare('UPDATE team_member_result_transfers SET manifest_json=?, manifest_hash=?, received_at=? WHERE transfer_id=?');
  const same = JSON.stringify(manifest), other = JSON.stringify({ ...manifest, transferId: randomUUID() });
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  for (const [body, digest, time] of [[same, 'a'.repeat(64), manifest.createdAt],
    [same, hash(same), 'invalid'], [other, hash(other), manifest.createdAt]]) {
    put.run(body, digest, time, id);
    expect(() => store.listed(id)).toThrow('receipt is invalid');
  }
});

it('does not acknowledge an altered or missing quarantine file on replay', () => {
  const f = fixture();
  f.store.receive(f.manifest, f.bundle);
  const path = f.store.bundleForImport(f.manifest.transferId)!.path;
  writeFileSync(path, Buffer.alloc(f.bundle.length, 0x58));
  expect(() => f.store.receipt(f.manifest.transferId)).toThrow('missing or changed');
  expect(() => f.store.receive(f.manifest, f.bundle)).toThrow('missing or changed');
  rmSync(path);
  expect(() => f.store.receive(f.manifest, f.bundle)).toThrow('missing or changed');
});

it('reconciles exact orphan bytes left after file persistence but before database receipt', () => {
  const f = fixture();
  const path = join(f.quarantineRoot, 'member-result-transfers', `${f.manifest.transferId}.bundle`);
  writeFileSync(path, f.bundle);
  expect(f.store.receipt(f.manifest.transferId)).toBeNull();
  expect(f.store.receive(f.manifest, f.bundle).state).toBe('quarantined');
  expect(readFileSync(path)).toEqual(f.bundle);
});

it('fails closed for invalid identifiers, unsafe metadata, oversized data and mismatched hashes', () => {
  const f = fixture();
  expect(() => f.store.receive({ ...f.manifest, transferId: '../bad' }, f.bundle)).toThrow('Invalid');
  expect(() => f.store.receive({ ...f.manifest, changedPaths: ['../private.txt'] }, f.bundle)).toThrow('Invalid');
  expect(() => f.store.receive({ ...f.manifest, changedPaths: ['.env.local'] }, f.bundle)).toThrow('Invalid');
  expect(() => f.store.receive({ ...f.manifest, changedPaths: [`src/ghp_${'X'.repeat(25)}.txt`] }, f.bundle)).toThrow('Invalid');
  expect(() => f.store.receive({ ...f.manifest, changedPaths: ['src/example.ts', 'src/example.ts'] }, f.bundle)).toThrow('Invalid');
  expect(() => f.store.receive({ ...f.manifest, changedPaths: ['SRC/example.ts', 'src/EXAMPLE.ts'] }, f.bundle)).toThrow('Invalid');
  expect(() => f.store.receive({ ...f.manifest, unexpected: true }, f.bundle)).toThrow('Invalid');
  expect(() => f.store.receive({ ...f.manifest, bundleBytes: 32 * 1024 * 1024 + 1 }, f.bundle)).toThrow('Invalid');
  expect(() => f.store.receive({ ...f.manifest, bundleSha256: '0'.repeat(64) }, f.bundle)).toThrow('does not match');
  expect(() => f.store.receipt('../bad')).toThrow('Invalid');
  expect(f.db.prepare('SELECT COUNT(*) AS count FROM team_member_result_transfers').get()).toEqual({ count: 0 });
  expect(existsSync(join(f.quarantineRoot, 'member-result-transfers', `${f.manifest.transferId}.bundle`))).toBe(false);
});

it('receives file names with ordinary words that only resemble the start of a key', () => {
  const f = fixture(), changedPaths = ['src/task-dependency-graph-view.tsx', 'docs/risk-assessment-for-2027-draft.md'];
  expect(f.store.receive({ ...f.manifest, changedPaths }, f.bundle).manifest.changedPaths).toEqual(changedPaths);
  for (const key of [`sk-${'X'.repeat(25)}`, `old_ghp_${'X'.repeat(25)}`])
    expect(() => f.store.receive({ ...f.manifest, transferId: randomUUID(), changedPaths: [`src/${key}.txt`] }, f.bundle)).toThrow('Invalid');
});

it('bounds aggregate quarantine bytes without rejecting an exact replay', () => {
  const size = Buffer.byteLength('Synthetic Git bundle fixture.\n');
  const f = fixture({ maxStoredBytes: size * 2 });
  const first = f.store.receive(f.manifest, f.bundle);
  const second = { ...f.manifest, transferId: randomUUID(), runId: randomUUID() };
  f.store.receive(second, f.bundle);
  expect(f.store.receive(f.manifest, f.bundle)).toEqual(first);
  const third = { ...f.manifest, transferId: randomUUID(), runId: randomUUID() };
  const reopened = new TeamMemberTransferStore(f.db, f.quarantineRoot, { maxStoredBytes: size * 2 });
  expect(() => reopened.receive(third, f.bundle)).toThrow('quarantine is full');
  expect(f.db.prepare('SELECT COUNT(*) AS count FROM team_member_result_transfers').get()).toEqual({ count: 2 });
  expect(existsSync(join(f.quarantineRoot, 'member-result-transfers', `${third.transferId}.bundle`))).toBe(false);
});

it('counts orphaned bytes left by a crash against the quarantine limit', () => {
  const size = Buffer.byteLength('Synthetic Git bundle fixture.\n');
  const f = fixture({ maxStoredBytes: size * 2 });
  writeFileSync(join(f.quarantineRoot, 'member-result-transfers', `${randomUUID()}.bundle`), f.bundle);
  f.store.receive(f.manifest, f.bundle);
  const next = { ...f.manifest, transferId: randomUUID(), runId: randomUUID() };
  expect(() => f.store.receive(next, f.bundle)).toThrow('quarantine is full');
  expect(f.db.prepare('SELECT COUNT(*) AS count FROM team_member_result_transfers').get()).toEqual({ count: 1 });
});

it('bounds accepted packages for one run independently of the transfer ID', () => {
  const f = fixture({ maxTransfersPerRun: 2 });
  f.store.receive(f.manifest, f.bundle);
  f.store.receive({ ...f.manifest, transferId: randomUUID() }, f.bundle);
  const third = { ...f.manifest, transferId: randomUUID() };
  expect(() => f.store.receive(third, f.bundle)).toThrow('too many shared results');
  expect(f.db.prepare('SELECT COUNT(*) AS count FROM team_member_result_transfers').get()).toEqual({ count: 2 });
});

it('lists only bounded project receipts in newest-first order without private paths', () => {
  const f = fixture();
  const older = f.store.receive(f.manifest, f.bundle);
  const newerManifest = { ...f.manifest, transferId: randomUUID(), runId: randomUUID() };
  const newer = f.store.receive(newerManifest, f.bundle);
  const otherProject = { ...f.manifest, transferId: randomUUID(), projectId: randomUUID(), runId: randomUUID() };
  f.store.receive(otherProject, f.bundle);
  f.db.prepare('UPDATE team_member_result_transfers SET received_at = ? WHERE transfer_id = ?')
    .run('2026-11-28T10:00:00.000Z', older.manifest.transferId);
  f.db.prepare('UPDATE team_member_result_transfers SET received_at = ? WHERE transfer_id = ?')
    .run('2026-11-28T11:00:00.000Z', newer.manifest.transferId);
  const visible = f.store.listProjectReceipts(f.manifest.projectId);
  expect(visible.map((item) => item.manifest.transferId)).toEqual([newer.manifest.transferId, older.manifest.transferId]);
  expect(JSON.stringify(visible)).not.toContain(f.root);
  expect(new TeamMemberTransferStore(f.db, f.quarantineRoot).listProjectReceipts(f.manifest.projectId)).toEqual(visible);
  expect(() => f.store.listProjectReceipts('../other')).toThrow('Invalid');
});

it('keeps owner inbox discovery metadata-only while exact receipt and import access verify bytes', () => {
  const f = fixture();
  f.store.receive(f.manifest, f.bundle);
  const path = f.store.bundleForImport(f.manifest.transferId)!.path;
  writeFileSync(path, Buffer.alloc(f.bundle.length, 0x58));
  // A same-size alteration is not marked verified by simply opening the inbox.
  expect(f.store.listProjectReceipts(f.manifest.projectId)).toHaveLength(1);
  expect(() => f.store.receipt(f.manifest.transferId)).toThrow('missing or changed');
  expect(() => f.store.bundleForImport(f.manifest.transferId)).toThrow('missing or changed');
  rmSync(path);
  expect(() => f.store.listProjectReceipts(f.manifest.projectId)).toThrow('missing or changed');
});

it('caps owner discovery even when a project has more accepted transfers', () => {
  const f = fixture();
  for (let index = 0; index < 51; index += 1) {
    f.store.receive({ ...f.manifest, transferId: randomUUID(), runId: randomUUID() }, f.bundle);
  }
  expect(f.store.listProjectReceipts(f.manifest.projectId)).toHaveLength(50);
});
