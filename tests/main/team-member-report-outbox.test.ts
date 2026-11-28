import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { TeamMemberReportOutboxStore, type PendingTeamMemberReport } from '../../src/main/team-member-report-outbox';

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
