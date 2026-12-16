import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamMemberReportOutboxStore, type PendingTeamMemberReport } from '../../src/main/team-member-report-outbox';

vi.mock('node:fs/promises', async original => {
  const fs = await original<typeof import('node:fs/promises')>();
  return { ...fs, rename: vi.fn(fs.rename) };
});

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${Buffer.from(value).toString('base64')}`),
  decryptStringAsync: async (value: Buffer) => ({ result: Buffer.from(value.toString().slice(7), 'base64').toString(),
    shouldReEncrypt: false }),
};

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-report-outbox-'));
  const report: PendingTeamMemberReport = { workspaceId: randomUUID(), projectId: randomUUID(),
    cardId: randomUUID(), runId: randomUUID(), actorId: randomUUID(), deviceId: randomUUID(),
    state: 'succeeded', exitCode: 0, changedPaths: ['src/feature.ts'] };
  return { root, report, file: join(root, 'team-member-report-outbox.bin') };
}

it('retains one bounded terminal report across restart and acknowledges only its exact run identity', async () => {
  const f = fixture();
  try {
    const first = new TeamMemberReportOutboxStore(f.root, secure);
    await first.enqueue(f.report);
    await first.enqueue({ ...f.report, changedPaths: [...f.report.changedPaths] });
    const sealed = readFileSync(f.file).toString();
    expect(sealed).not.toContain('src/feature.ts');
    expect(sealed).not.toContain(f.report.runId);
    const reopened = new TeamMemberReportOutboxStore(f.root, secure);
    expect(await reopened.list({ workspaceId: f.report.workspaceId, projectId: f.report.projectId,
      actorId: f.report.actorId, deviceId: f.report.deviceId })).toEqual([f.report]);
    expect(await reopened.list({ workspaceId: f.report.workspaceId, projectId: f.report.projectId,
      actorId: randomUUID(), deviceId: f.report.deviceId })).toEqual([]);
    await reopened.acknowledge({ workspaceId: f.report.workspaceId, projectId: f.report.projectId,
      runId: f.report.runId, actorId: randomUUID(), deviceId: f.report.deviceId });
    expect(await reopened.list()).toEqual([f.report]);
    await reopened.acknowledge(f.report);
    expect(await reopened.list()).toEqual([]);
    expect(existsSync(f.file)).toBe(false);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

it('rejects changed retries, unsafe paths and corrupted saved state without dropping a pending report', async () => {
  const f = fixture();
  try {
    const outbox = new TeamMemberReportOutboxStore(f.root, secure);
    await outbox.enqueue(f.report);
    await expect(outbox.enqueue({ ...f.report, exitCode: 1 })).rejects.toThrow('different terminal report');
    await expect(outbox.enqueue({ ...f.report, runId: randomUUID(), changedPaths: ['../secret'] }))
      .rejects.toThrow('invalid');
    await expect(outbox.enqueue({ ...f.report, runId: randomUUID(), changedPaths: ['C:\\private.txt'] }))
      .rejects.toThrow('invalid');
    expect(await outbox.list()).toEqual([f.report]);
    writeFileSync(f.file, 'corrupted');
    await expect(new TeamMemberReportOutboxStore(f.root, secure).list()).rejects.toThrow('could not be decrypted');
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

it('retries encryption of the original evidence once, preserving existing reports and serializing duplicates', async () => {
  const f = fixture();
  onTestFinished(() => rmSync(f.root, { recursive: true, force: true }));
  const first = new TeamMemberReportOutboxStore(f.root, secure);
  await first.enqueue(f.report);
  const proof = { role: 'mapping' as const, issue: null, keys: ['a'.repeat(64)], digest: 'c'.repeat(64) };
  const report = { ...f.report, runId: randomUUID(), changedPaths: ['map.json'], managerProof: proof };
  const original = structuredClone(report);
  const encrypt = vi.fn(secure.encryptStringAsync).mockRejectedValueOnce(new Error('temporary key error'));
  const retry = vi.fn(async () => {
    report.actorId = randomUUID();
    report.changedPaths[0] = 'different.json';
    proof.keys[0] = 'b'.repeat(64);
  });
  const outbox = new TeamMemberReportOutboxStore(f.root, { ...secure, encryptStringAsync: encrypt });
  await Promise.all([outbox.enqueue(report, retry), outbox.enqueue(original)]);
  expect(retry).toHaveBeenCalledOnce();
  expect(encrypt).toHaveBeenCalledTimes(2);
  expect(encrypt.mock.calls[0]).toEqual(encrypt.mock.calls[1]);
  expect(await first.list()).toEqual([f.report, original]);
  expect(readFileSync(f.file).toString()).not.toContain('map.json');
});

it.each([false, true])('reopens the queue after a busy rename, even when it already committed (%s)', async committed => {
  const f = fixture();
  onTestFinished(() => rmSync(f.root, { recursive: true, force: true }));
  const outbox = new TeamMemberReportOutboxStore(f.root, secure);
  const retry = vi.fn(async () => {});
  const write = vi.mocked(rename).mockClear().mockImplementationOnce(async (from, to) => {
    if (committed) renameSync(from, to);
    throw Object.assign(new Error(), { code: 'EBUSY' });
  });
  await outbox.enqueue(f.report, retry);
  expect(retry).toHaveBeenCalledOnce();
  expect(write).toHaveBeenCalledTimes(committed ? 1 : 2);
  expect(await outbox.list()).toEqual([f.report]);
  expect(readdirSync(f.root)).toEqual(['team-member-report-outbox.bin']);
});

it('does not retry invalid or conflicting receipts, corrupt ciphertext, limits or a denied write', async () => {
  const f = fixture();
  onTestFinished(() => rmSync(f.root, { recursive: true, force: true }));
  const outbox = new TeamMemberReportOutboxStore(f.root, secure);
  const retry = vi.fn(async () => {});
  const enqueue = (value: Partial<PendingTeamMemberReport>) => outbox.enqueue({ ...f.report, ...value }, retry);
  await expect(enqueue({ actorId: '' })).rejects.toThrow('invalid');
  await expect(enqueue({ exitCode: 256 })).rejects.toThrow('invalid');
  await expect(enqueue({ changedPaths: Array(101).fill('file') })).rejects.toThrow('invalid');
  const invalid = new TeamMemberReportOutboxStore(f.root, { ...secure, encryptStringAsync: async () => Buffer.alloc(0) });
  await expect(invalid.enqueue(f.report, retry)).rejects.toThrow('invalid');
  vi.mocked(rename).mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }));
  await expect(enqueue({})).rejects.toThrow('denied');
  vi.mocked(rename).mockRejectedValueOnce(Object.assign(new Error('exists'), { code: 'EEXIST' }));
  await expect(enqueue({})).rejects.toThrow('exists');
  expect(readdirSync(f.root)).toEqual([]);
  await enqueue({});
  await expect(enqueue({ deviceId: randomUUID() })).rejects.toThrow('different terminal report');
  writeFileSync(f.file, 'corrupted');
  await expect(enqueue({ runId: randomUUID() })).rejects.toThrow('could not be decrypted');
  expect(readFileSync(f.file, 'utf8')).toBe('corrupted');
  expect(retry).not.toHaveBeenCalled();
});

it('preserves the previous ciphertext and removes both temporary files after a persistent write lock', async () => {
  const f = fixture();
  onTestFinished(() => rmSync(f.root, { recursive: true, force: true }));
  const outbox = new TeamMemberReportOutboxStore(f.root, secure);
  await outbox.enqueue(f.report);
  const sealed = readFileSync(f.file);
  const lock = Object.assign(new Error(), { code: 'EBUSY' });
  const write = vi.mocked(rename).mockClear().mockRejectedValueOnce(lock).mockRejectedValueOnce(lock);
  await expect(outbox.enqueue({ ...f.report, runId: randomUUID() })).rejects.toThrow('unavailable');
  expect(write).toHaveBeenCalledTimes(2);
  expect(readdirSync(f.root)).toEqual(['team-member-report-outbox.bin']);
  expect(readFileSync(f.file)).toEqual(sealed);
  expect(await outbox.list()).toEqual([f.report]);
});
