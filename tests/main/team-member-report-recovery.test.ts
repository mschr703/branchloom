import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { TeamMemberReportOutboxStore, type PendingTeamMemberReport } from '../../src/main/team-member-report-outbox';
import { recoverTeamMemberReports } from '../../src/main/team-member-report-recovery';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamMemberRun } from '../../src/main/team-workspace';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${Buffer.from(value).toString('base64')}`),
  decryptStringAsync: async (value: Buffer) => ({ result: Buffer.from(value.toString().slice(7), 'base64').toString(),
    shouldReEncrypt: false }),
};

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-report-recovery-'));
  const outbox = new TeamMemberReportOutboxStore(root, secure);
  const report: PendingTeamMemberReport = { workspaceId: randomUUID(), projectId: randomUUID(),
    cardId: randomUUID(), runId: randomUUID(), actorId: randomUUID(), deviceId: randomUUID(),
    state: 'succeeded', exitCode: 0, changedPaths: ['src/synthetic.ts'] };
  const connection = { workspaceId: report.workspaceId, memberId: report.actorId, displayName: 'Synthetic',
    role: 'developer' as const, coordinatorUrl: 'http://127.0.0.1:1234', credential: 'x'.repeat(43) };
  const run = (source: PendingTeamMemberReport): TeamMemberRun => ({ id: source.runId,
    workspaceId: source.workspaceId, projectId: source.projectId, cardId: source.cardId,
    actorId: source.actorId, deviceId: source.deviceId, mutationId: randomUUID(), cardRevision: 0,
    baseCommit: 'a'.repeat(40), cardTitle: 'Synthetic task', cardBrief: 'Synthetic brief',
    state: source.state, createdAt: new Date().toISOString(), expiresAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(), exitCode: source.exitCode,
    changedPaths: [...source.changedPaths] });
  return { root, outbox, report, connection, run };
}

it('replays only the current member and device terminal report and acknowledges an exact receipt', async () => {
  const f = fixture();
  try {
    const other = { ...f.report, runId: randomUUID(), actorId: randomUUID() };
    await f.outbox.enqueue(f.report);
    await f.outbox.enqueue(other);
    const connections = { get: vi.fn().mockResolvedValue(f.connection) };
    const remote = { reportMemberRun: vi.fn().mockResolvedValue(f.run(f.report)) };
    const input = { workspaceId: f.report.workspaceId, projectId: f.report.projectId,
      deviceId: f.report.deviceId, connections, outbox: f.outbox, remote };
    expect(await recoverTeamMemberReports(input)).toEqual({ attempted: 1, confirmed: 1, retained: 1 });
    expect(remote.reportMemberRun).toHaveBeenCalledExactlyOnceWith({ workspaceId: f.report.workspaceId,
      projectId: f.report.projectId, runId: f.report.runId, deviceId: f.report.deviceId,
      expectedMemberId: f.report.actorId, state: 'succeeded', exitCode: 0, changedPaths: ['src/synthetic.ts'] });
    expect(await f.outbox.list()).toEqual([other]);
    expect(await recoverTeamMemberReports(input)).toEqual({ attempted: 0, confirmed: 0, retained: 1 });
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

it('keeps the handoff of the agent with a report that waits, also after a restart', async () => {
  const f = fixture();
  try {
    const handoff = { notes: { new: 'Haltestellen.', use: '', checked: '', open: '' }, git: { head: 'b'.repeat(40), committed: true, dirty: false } };
    await f.outbox.enqueue({ ...f.report, handoff });
    const remote = { reportMemberRun: vi.fn().mockResolvedValue(f.run(f.report)) };
    const outbox = new TeamMemberReportOutboxStore(f.root, secure);
    expect(await recoverTeamMemberReports({ ...f.report, connections: { get: async () => f.connection }, outbox, remote })).toEqual({ attempted: 1, confirmed: 1, retained: 0 });
    expect(remote.reportMemberRun).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ runId: f.report.runId, handoff }));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

it('blocks replay if membership changes between selecting the queued report and dispatching it', async () => {
  const f = fixture();
  try {
    await f.outbox.enqueue(f.report);
    const connections = { get: vi.fn().mockResolvedValueOnce(f.connection)
      .mockResolvedValue({ ...f.connection, memberId: randomUUID() }) };
    const send = vi.fn(async (_url: string | URL | Request, _options?: RequestInit) => Response.json({ run: f.run(f.report) }));
    const remote = new TeamRemoteClient(connections as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, send);
    const input = { ...f.report, connections, remote, outbox: f.outbox };
    expect(await recoverTeamMemberReports(input)).toEqual({ attempted: 1, confirmed: 0, retained: 1 });
    expect(send).not.toHaveBeenCalled();
    expect(await f.outbox.list()).toEqual([f.report]);
    connections.get.mockResolvedValue(f.connection);
    expect(await recoverTeamMemberReports(input)).toEqual({ attempted: 1, confirmed: 1, retained: 0 });
    expect(send).toHaveBeenCalledOnce();
    expect(JSON.parse(String(send.mock.calls[0]![1]?.body)))
      .toEqual({ state: f.report.state, deviceId: f.report.deviceId, exitCode: 0, changedPaths: f.report.changedPaths });
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

it('retains offline, revoked, and mismatched receipts for manual review without launching an agent', async () => {
  const f = fixture();
  try {
    await f.outbox.enqueue(f.report);
    const connections = { get: vi.fn().mockResolvedValue(null) };
    const remote = { reportMemberRun: vi.fn().mockRejectedValue(new Error('offline')) };
    const input = { workspaceId: f.report.workspaceId, projectId: f.report.projectId,
      deviceId: f.report.deviceId, connections, outbox: f.outbox, remote };
    expect(await recoverTeamMemberReports(input)).toEqual({ attempted: 0, confirmed: 0, retained: 1 });
    expect(remote.reportMemberRun).not.toHaveBeenCalled();
    connections.get.mockResolvedValue(f.connection);
    expect(await recoverTeamMemberReports(input)).toEqual({ attempted: 1, confirmed: 0, retained: 1 });
    remote.reportMemberRun.mockResolvedValue({ ...f.run(f.report), state: 'failed' });
    expect(await recoverTeamMemberReports(input)).toEqual({ attempted: 1, confirmed: 0, retained: 1 });
    remote.reportMemberRun.mockResolvedValue({ ...f.run(f.report), changedPaths: [] });
    expect(await recoverTeamMemberReports(input)).toEqual({ attempted: 1, confirmed: 0, retained: 1 });
    connections.get.mockResolvedValue({ ...f.connection, memberId: randomUUID() });
    expect(await recoverTeamMemberReports(input)).toEqual({ attempted: 0, confirmed: 0, retained: 1 });
    expect(await recoverTeamMemberReports({ ...input, deviceId: randomUUID() }))
      .toEqual({ attempted: 0, confirmed: 0, retained: 1 });
    expect(await f.outbox.list()).toEqual([f.report]);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

it('replays at most ten saved reports in insertion order per invocation', async () => {
  const f = fixture();
  try {
    const reports = Array.from({ length: 12 }, (_, index) => ({ ...f.report,
      runId: randomUUID(), changedPaths: [`src/synthetic-${index}.ts`] }));
    for (const report of reports) await f.outbox.enqueue(report);
    const remote = { reportMemberRun: vi.fn().mockImplementation(async (input: { runId: string }) =>
      f.run(reports.find((report) => report.runId === input.runId)!)) };
    const input = { workspaceId: f.report.workspaceId, projectId: f.report.projectId,
      deviceId: f.report.deviceId, connections: { get: async () => f.connection },
      outbox: f.outbox, remote };
    expect(await recoverTeamMemberReports(input)).toEqual({ attempted: 10, confirmed: 10, retained: 2 });
    expect(remote.reportMemberRun.mock.calls.map(([call]) => call.runId))
      .toEqual(reports.slice(0, 10).map((report) => report.runId));
    expect((await f.outbox.list()).map((report) => report.runId))
      .toEqual(reports.slice(10).map((report) => report.runId));
    expect(await recoverTeamMemberReports(input)).toEqual({ attempted: 2, confirmed: 2, retained: 0 });
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
