import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamConnectionStore, checkedCoordinatorUrl, teamCoordinatorTransport } from '../../src/main/team-connection-store';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const fixture = () => { const root = mkdtempSync(join(tmpdir(), 'branchloom-team-connection-')); roots.push(root); return root; };
const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${[...value].reverse().join('')}`),
  decryptStringAsync: async (value: Buffer) => {
    if (!value.toString().startsWith('sealed:')) throw new Error('Invalid ciphertext');
    return { result: [...value.toString().slice(7)].reverse().join(''), shouldReEncrypt: false };
  },
};

it('roundtrips the fixed HTTPS account endpoint while rejecting arbitrary coordinator paths', async () => {
  const root = fixture();
  const store = new TeamConnectionStore(root, secure);
  const base = { workspaceId: randomUUID(), memberId: randomUUID(), role: 'developer' as const,
    displayName: 'Member', credential: randomBytes(32).toString('base64url') };
  const value = { ...base, coordinatorUrl: 'https://service.example.org/cloud' };
  await store.save(value);
  expect(await new TeamConnectionStore(root, secure).get(base.workspaceId)).toEqual(value);
  for (const coordinatorUrl of ['https://service.example.org/r/cloud', 'http://127.0.0.1:4010/cloud', 'https://service.example.org/path']) {
    await expect(store.save({ ...base, coordinatorUrl })).rejects.toThrow();
  }
});

it('invalidates pending local writes on logout or replacement even when the member signs back in', async () => {
  const store = new TeamConnectionStore(fixture(), secure);
  const input = { workspaceId: randomUUID(), memberId: randomUUID(), displayName: 'Colleague',
    role: 'editor' as const, coordinatorUrl: 'https://team.example.com', credential: randomBytes(32).toString('base64url') };
  await store.save(input);
  const original = store.sessionGuard(input.workspaceId);
  const other = { ...input, workspaceId: randomUUID(), memberId: randomUUID() };
  await store.save(other);
  await expect(store.remove(input.workspaceId, 'unexpected')).rejects.toThrow('CLOUD_CONFLICT');
  expect(original()).toBe(true);
  await store.remove(input.workspaceId);
  expect(original()).toBe(false);
  await store.save(input);
  expect(original()).toBe(false);
  const next = store.sessionGuard(input.workspaceId);
  await store.save({ ...input, credential: randomBytes(32).toString('base64url') });
  expect(next()).toBe(false);
  expect(store.sessionGuard(input.workspaceId)()).toBe(true);
});

it('saves a team credential encrypted outside the repository and restores it after restart', async () => {
  const root = fixture();
  const input = { workspaceId: randomUUID(), memberId: randomUUID(), displayName: 'Colleague',
    role: 'editor' as const, coordinatorUrl: 'https://team.example.com', credential: randomBytes(32).toString('base64url') };
  const first = new TeamConnectionStore(root, secure);
  expect(await first.save(input)).toEqual({ workspaceId: input.workspaceId, memberId: input.memberId,
    displayName: input.displayName, role: input.role, coordinatorUrl: input.coordinatorUrl });
  const raw = readFileSync(join(root, 'team-connections.bin'));
  expect(raw.includes(Buffer.from(input.credential))).toBe(false);
  expect(raw.includes(Buffer.from(input.displayName))).toBe(false);
  const reopened = new TeamConnectionStore(root, secure);
  expect(await reopened.get(input.workspaceId)).toEqual(input);
  expect(await reopened.list()).toEqual([{ workspaceId: input.workspaceId, memberId: input.memberId,
    displayName: input.displayName, role: input.role, coordinatorUrl: input.coordinatorUrl }]);
  await reopened.remove(input.workspaceId);
  expect(await reopened.list()).toEqual([]);
});

it('rejects unprotected storage, untrusted HTTP origins, and corrupt encrypted data', async () => {
  const root = fixture();
  const input = { workspaceId: randomUUID(), memberId: randomUUID(), displayName: 'Member', role: 'viewer' as const,
    coordinatorUrl: 'http://127.0.0.1:4567', credential: randomBytes(32).toString('base64url') };
  const unavailable = new TeamConnectionStore(root, { ...secure, isAsyncEncryptionAvailable: async () => false });
  await expect(unavailable.save(input)).rejects.toThrow('unavailable');
  expect(checkedCoordinatorUrl('http://127.0.0.1:4567')).toBe('http://127.0.0.1:4567');
  expect(teamCoordinatorTransport('http://127.0.0.1:4567')).toBe('loopback');
  expect(teamCoordinatorTransport('https://team.example.com')).toBe('remote-https');
  expect(checkedCoordinatorUrl('http://100.64.1.2:4567')).toBe('http://100.64.1.2:4567');
  expect(teamCoordinatorTransport('http://100.127.1.2:4567')).toBe('tailnet');
  expect(() => teamCoordinatorTransport('http://team.example.com')).toThrow();
  for (const url of ['http://example.com:4567', 'https://team.example.com/path',
    'https://user:pass@team.example.com', 'http://127.0.0.1', 'http://100.128.1.2:4567',
    'http://192.168.1.2:4567', 'http://100.64.1.2:4567/path', 'http://user:pass@100.64.1.2:4567']) {
    expect(() => checkedCoordinatorUrl(url)).toThrow();
  }
  writeFileSync(join(root, 'team-connections.bin'), 'invalid ciphertext');
  await expect(new TeamConnectionStore(root, secure).list()).rejects.toThrow('could not be decrypted');
});

it('keeps two connections saved at the same time without losing either one', async () => {
  const root = fixture();
  const store = new TeamConnectionStore(root, secure);
  const connection = (displayName: string) => ({ workspaceId: randomUUID(), memberId: randomUUID(), displayName,
    role: 'developer' as const, coordinatorUrl: 'https://team.example.com', credential: randomBytes(32).toString('base64url') });
  const first = connection('First');
  const second = connection('Second');
  await Promise.all([store.save(first), store.save(second)]);
  expect((await store.list()).map((item) => item.workspaceId).sort()).toEqual([first.workspaceId, second.workspaceId].sort());
  expect((await new TeamConnectionStore(root, secure).get(second.workspaceId))?.credential).toBe(second.credential);
});

it('does not drop the next session when a previous sign-out completes late', async () => {
  const store = new TeamConnectionStore(fixture(), secure);
  const row = { workspaceId: randomUUID(), memberId: randomUUID(), role: 'editor' as const,
    coordinatorUrl: 'https://service.example.org/cloud', displayName: 'Kim', credential: randomBytes(32).toString('base64url') };
  await store.save(row);
  const replacement = { ...row, credential: randomBytes(32).toString('base64url') };
  await store.save(replacement);
  await expect(store.remove(row.workspaceId, row.credential)).rejects.toThrow('CLOUD_CONFLICT');
  expect(await store.get(row.workspaceId)).toEqual(replacement);
});

it.each(['list', 'get'])('serializes a legacy %s migration with sign-out and replacement', async (method) => {
  const root = fixture();
  const row = { workspaceId: randomUUID(), memberId: randomUUID(), role: 'editor' as const,
    coordinatorUrl: 'https://service.example.org/cloud', displayName: 'Kim', credential: randomBytes(32).toString('base64url') };
  await new TeamConnectionStore(root, secure).save(row);
  let started!: () => void, resume!: () => void;
  const migrating = new Promise<void>(resolve => { started = resolve; });
  const release = new Promise<void>(resolve => { resume = resolve; });
  let legacy = true;
  const store = new TeamConnectionStore(root, {
    ...secure,
    async decryptStringAsync(value) {
      const current = await secure.decryptStringAsync(value);
      if (!legacy) return current;
      legacy = false;
      started();
      await release;
      return { ...current, shouldReEncrypt: true };
    },
  });
  const reading = method === 'list' ? store.list() : store.get(row.workspaceId);
  await migrating;
  const removed = store.remove(row.workspaceId, row.credential);
  const afterRemoval = store.get(row.workspaceId);
  const replacement = { ...row, credential: randomBytes(32).toString('base64url') };
  const saved = store.save(replacement);
  const afterSave = store.list();
  resume();
  await Promise.all([reading, removed, saved]);
  expect(await afterRemoval).toBeNull();
  expect(await afterSave).toEqual([expect.objectContaining({ workspaceId: row.workspaceId })]);
  expect(await new TeamConnectionStore(root, secure).get(row.workspaceId)).toEqual(replacement);
});

it('reports each saved, replaced or removed connection once it can be read, and nothing for a refused change', async () => {
  const store = new TeamConnectionStore(fixture(), secure);
  const input = { workspaceId: randomUUID(), memberId: randomUUID(), displayName: 'Member', role: 'developer' as const,
    coordinatorUrl: 'https://team.example.com', credential: randomBytes(32).toString('base64url') };
  const seen: (string | undefined)[] = [];
  let reads: Promise<unknown>[] = [];
  store.watch(workspaceId => { reads.push(store.get(workspaceId).then(row => seen.push(row?.memberId))); });
  const settled = async () => { await Promise.all(reads); reads = []; return seen.splice(0); };
  await store.save(input);
  expect(await settled()).toEqual([input.memberId]);
  const other = { ...input, memberId: randomUUID(), credential: randomBytes(32).toString('base64url') };
  await store.save(other);
  expect(await settled()).toEqual([other.memberId]);
  await expect(store.save(input, 'outdated')).rejects.toThrow('CLOUD_CONFLICT');
  await expect(store.remove(input.workspaceId, input.credential)).rejects.toThrow('CLOUD_CONFLICT');
  await expect(store.save({ ...input, displayName: '' })).rejects.toThrow();
  await store.list();
  expect(await settled()).toEqual([]);
  await store.remove(input.workspaceId);
  expect(await settled()).toEqual([undefined]);
});

it('still completes a sign-out when a listener fails', async () => {
  const store = new TeamConnectionStore(fixture(), secure);
  const input = { workspaceId: randomUUID(), memberId: randomUUID(), displayName: 'Member', role: 'viewer' as const,
    coordinatorUrl: 'https://team.example.com', credential: randomBytes(32).toString('base64url') };
  const next = vi.fn();
  store.watch(() => { throw new Error('listener'); });
  store.watch(next);
  await store.save(input);
  await store.remove(input.workspaceId);
  expect(await store.list()).toEqual([]);
  expect(next.mock.calls).toEqual([[input.workspaceId], [input.workspaceId]]);
});
