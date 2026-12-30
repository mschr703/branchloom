import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { MemberTransferManifest } from '../../src/main/team-member-transfer-store';
import { TeamMemberBundleOutboxStore } from '../../src/main/team-member-bundle-outbox';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${Buffer.from(value).toString('base64')}`),
  decryptStringAsync: async (value: Buffer) => ({
    result: Buffer.from(value.toString().slice(7), 'base64').toString(), shouldReEncrypt: false,
  }),
};

function fixture() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'branchloom-member-bundle-outbox-')));
  roots.push(root);
  const folder = join(root, 'team-member-bundles', `bundle-${randomUUID()}`);
  mkdirSync(folder, { recursive: true });
  const bundlePath = join(folder, 'result.bundle');
  const bytes = Buffer.from('Synthetic member Git bundle bytes.\n');
  writeFileSync(bundlePath, bytes);
  const manifest: MemberTransferManifest = {
    protocolVersion: 1, transferId: randomUUID(), workspaceId: randomUUID(), projectId: randomUUID(),
    cardId: randomUUID(), runId: randomUUID(), memberId: randomUUID(), deviceId: randomUUID(),
    baseCommit: 'a'.repeat(40), headCommit: 'b'.repeat(40), bundleBytes: bytes.length,
    bundleSha256: createHash('sha256').update(bytes).digest('hex'),
    changedPaths: ['src/example.ts'], createdAt: new Date().toISOString(),
  };
  const identity = { transferId: manifest.transferId, workspaceId: manifest.workspaceId,
    projectId: manifest.projectId, cardId: manifest.cardId, runId: manifest.runId,
    memberId: manifest.memberId, deviceId: manifest.deviceId };
  return { root, bundlePath, bytes, manifest, identity, file: join(root, 'team-member-bundle-outbox.bin') };
}

it('retains the exact encrypted transfer intent across restart without storing bundle bytes', async () => {
  const f = fixture();
  const first = new TeamMemberBundleOutboxStore(f.root, secure);
  await first.enqueue({ manifest: f.manifest, bundlePath: f.bundlePath });
  await first.enqueue({ manifest: { ...f.manifest, changedPaths: [...f.manifest.changedPaths] }, bundlePath: f.bundlePath });
  const sealed = readFileSync(f.file).toString();
  expect(sealed).not.toContain(f.bundlePath);
  expect(sealed).not.toContain(f.manifest.transferId);
  expect(sealed).not.toContain(f.bytes.toString());
  const reopened = new TeamMemberBundleOutboxStore(f.root, secure);
  expect(await reopened.list({ workspaceId: f.manifest.workspaceId, projectId: f.manifest.projectId,
    memberId: f.manifest.memberId, deviceId: f.manifest.deviceId }))
    .toEqual([{ manifest: f.manifest, bundlePath: f.bundlePath }]);
  expect(await reopened.get(f.identity)).toEqual({ manifest: f.manifest, bundlePath: f.bundlePath });
  expect(await reopened.get({ ...f.identity, deviceId: randomUUID() })).toBeNull();
  await reopened.acknowledge({ ...f.identity, memberId: randomUUID() });
  expect(await reopened.get(f.identity)).not.toBeNull();
  await reopened.acknowledge(f.identity);
  expect(existsSync(f.file)).toBe(false);
  // The caller discards the exact package only after confirming the remote receipt.
  expect(existsSync(f.bundlePath)).toBe(true);
});

it('accepts a profile alias but rejects an outside bundle root pointing to the same file', async () => {
  const other = realpathSync.native(mkdtempSync(join(tmpdir(), 'branchloom-outbox-other-')));
  roots.push(other);
  const f = fixture();
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  const alias = join(other, 'profile');
  symlinkSync(f.root, alias, linkType);
  const outbox = new TeamMemberBundleOutboxStore(alias, secure);

  // The trusted profile may have an alias. An untrusted package path must still be exact.
  const outside = join(other, 'team-member-bundles');
  symlinkSync(join(f.root, 'team-member-bundles'), outside, linkType);
  const wrong = join(outside, basename(dirname(f.bundlePath)), 'result.bundle');
  expect(realpathSync.native(wrong)).toBe(f.bundlePath);
  await expect(outbox.enqueue({ manifest: f.manifest, bundlePath: wrong })).rejects.toThrow('unsafe');
  expect(existsSync(f.file)).toBe(false);

  const prepared = { manifest: f.manifest, bundlePath: f.bundlePath };
  await outbox.enqueue(prepared);
  expect(await new TeamMemberBundleOutboxStore(f.root, secure).get(f.identity)).toEqual(prepared);
});

it('rejects a second package for the same run and keeps the original intent', async () => {
  const f = fixture();
  const outbox = new TeamMemberBundleOutboxStore(f.root, secure);
  await outbox.enqueue({ manifest: f.manifest, bundlePath: f.bundlePath });
  await expect(outbox.enqueue({ manifest: { ...f.manifest, transferId: randomUUID() },
    bundlePath: f.bundlePath })).rejects.toThrow('different pending bundle');
  await expect(outbox.enqueue({ manifest: { ...f.manifest, headCommit: 'c'.repeat(40) },
    bundlePath: f.bundlePath })).rejects.toThrow('different pending bundle');
  expect((await outbox.get(f.identity))?.manifest).toEqual(f.manifest);
});

it('fails closed on a changed package, unsafe location or damaged encrypted metadata', async () => {
  const f = fixture();
  const outbox = new TeamMemberBundleOutboxStore(f.root, secure);
  await expect(outbox.enqueue({ manifest: f.manifest, bundlePath: join(f.root, 'outside.bundle') }))
    .rejects.toThrow('unsafe');
  await outbox.enqueue({ manifest: f.manifest, bundlePath: f.bundlePath });
  writeFileSync(f.bundlePath, Buffer.alloc(f.bytes.length, 0x58));
  await expect(outbox.get(f.identity)).rejects.toThrow('missing or changed');
  expect(existsSync(f.file)).toBe(true);
  expect(await outbox.list({ workspaceId: f.manifest.workspaceId, projectId: f.manifest.projectId,
    memberId: f.manifest.memberId, deviceId: f.manifest.deviceId })).toHaveLength(1);
  await outbox.acknowledge(f.identity);
  expect(existsSync(f.file)).toBe(false);
  await outbox.enqueue({ manifest: { ...f.manifest,
    bundleSha256: createHash('sha256').update(readFileSync(f.bundlePath)).digest('hex') }, bundlePath: f.bundlePath });
  writeFileSync(f.file, 'corrupt');
  await expect(new TeamMemberBundleOutboxStore(f.root, secure).list({
    workspaceId: f.manifest.workspaceId, projectId: f.manifest.projectId,
    memberId: f.manifest.memberId, deviceId: f.manifest.deviceId,
  })).rejects.toThrow('could not be decrypted');
});

it('requires protected storage and exact identity before acknowledging', async () => {
  const f = fixture();
  const unavailable = { ...secure, isAsyncEncryptionAvailable: async () => false };
  const outbox = new TeamMemberBundleOutboxStore(f.root, unavailable);
  await expect(outbox.enqueue({ manifest: f.manifest, bundlePath: f.bundlePath }))
    .rejects.toThrow('Protected member bundle storage is unavailable');
  expect(existsSync(f.file)).toBe(false);
  const working = new TeamMemberBundleOutboxStore(f.root, secure);
  await working.enqueue({ manifest: f.manifest, bundlePath: f.bundlePath });
  await expect(working.acknowledge({ ...f.identity, transferId: '../other' })).rejects.toThrow('Invalid');
  expect(await working.get(f.identity)).not.toBeNull();
});
