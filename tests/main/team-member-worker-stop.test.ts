import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TeamMemberRun } from '../../src/main/team-workspace';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { runLocalMemberProcess, runTeamMemberWorker, type TeamMemberRunRemote } from '../../src/main/team-member-worker';
import { TeamMemberReportOutboxStore, type PendingTeamMemberReport } from '../../src/main/team-member-report-outbox';
import { TeamRemoteAccessDeniedError } from '../../src/main/team-remote-client';

const { launch, git } = vi.hoisted(() => ({ launch: vi.fn(), git: vi.fn() }));
vi.mock('node:child_process', async original => ({
  ...await original<typeof import('node:child_process')>(), spawn: launch, spawnSync: git,
}));

// One tracked file for the real space check. The worker must get the same ls-tree -l -z
// format as Git, separate from the untracked result reported after the agent exits.
const trackedTree = '100644 blob ' + 'b'.repeat(40) + '       7\tREADME.txt\0';

// The commands in Git Bash have their own test.
vi.mock('../../src/main/git-bash-processes', () => ({
  markRun: (env: NodeJS.ProcessEnv) => ({ env }), endRun: async (_run: unknown, endAgent: () => Promise<unknown>) => { await endAgent(); return true; },
}));

// No OS processes are involved. Simulate both completion orders, delayed pipes and stale PIDs.
function syntheticChild(pid: number) {
  return Object.assign(new EventEmitter(), {
    pid, exitCode: null as number | null, signalCode: null as NodeJS.Signals | null, kill: vi.fn(), stderr: new EventEmitter(),
  });
}

// Drive the real worker and report queue with synthetic process events, including Windows-only
// exit values which would be truncated by a process actually launched on POSIX.
function completedWorker(code: number, available = vi.fn(async () => true)) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-worker-report-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const checkoutPath = join(root, 'checkout');
  mkdirSync(checkoutPath);
  const now = new Date().toISOString();
  const scope = { workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID(),
    mutationId: randomUUID(), deviceId: randomUUID() };
  const run: TeamMemberRun = { ...scope, id: randomUUID(), actorId: randomUUID(), cardRevision: 0,
    baseCommit: 'a'.repeat(40), cardTitle: 'Synthetic', cardBrief: '', state: 'reserved',
    createdAt: now, updatedAt: now, expiresAt: new Date(Date.now() + 60_000).toISOString(),
    exitCode: null, stopRequestedAt: null, changedPaths: [] };
  git.mockReset().mockImplementation((_command: string, args: string[]) => ({ status: 0,
    stdout: args.includes('ls-tree') ? trackedTree : args.includes('--show-toplevel') ? checkoutPath : args.includes('diff') ? '' :
      args.includes('ls-files') ? 'result.json\0' : run.baseCommit }));
  launch.mockReset().mockImplementationOnce(() => {
    const agent = syntheticChild(1234);
    queueMicrotask(() => { agent.emit('spawn'); agent.emit('exit', code); agent.emit('close', code); });
    return agent;
  });
  const secure = { isAsyncEncryptionAvailable: available,
    encryptStringAsync: vi.fn(async (value: string) => Buffer.from(Buffer.from(value).toString('base64'))),
    decryptStringAsync: async (bytes: Buffer) => ({ result: Buffer.from(bytes.toString(), 'base64').toString(), shouldReEncrypt: false }) };
  const outbox = new TeamMemberReportOutboxStore(root, secure);
  const beforeSend: PendingTeamMemberReport[] = [];
  const send = vi.fn<TeamMemberRunRemote['reportMemberRun']>(async report => {
    if (report.state !== 'running') beforeSend.push(...await outbox.list());
    return { ...run, state: report.state, changedPaths: report.changedPaths ?? [], exitCode: report.exitCode ?? null };
  });
  const session = { memberId: run.actorId, assertCurrent: vi.fn(async () => {}) };
  const reserve = vi.fn(async () => ({ run, repeated: false }));
  const claim = vi.fn(async () => ({ run: { ...run, state: 'dispatching' as const }, claimed: true }));
  const execute = (signal?: AbortSignal) => runTeamMemberWorker({ ...scope, signal, checkoutPath, worktreeBase: join(root, 'trees'),
    agent: { id: randomUUID(), name: 'Synthetic', kind: 'custom', command: process.execPath,
      args: ['{prompt}'], model: null, enabled: true },
    expectedRevision: 0, checkoutSession: session, reportOutbox: outbox,
    remote: { reserveMemberRun: reserve, claimMemberRun: claim, reportMemberRun: send, cancelMemberRun: vi.fn() } });
  return { run, outbox, send, reserve, claim, execute, beforeSend, session, encrypt: secure.encryptStringAsync };
}

it.each([[-1, null], [256, null], [0xc000013a, null], [255, 255]])(
  'reports platform exit %i as a confirmed failure with a portable code or null', async (actual, expected) => {
    const f = completedWorker(actual!);
    const result = await f.execute();
    expect(result).toMatchObject({ state: 'failed', exitCode: expected, reportConfirmed: true });
    // Nobody stopped it.
    expect(result.stopped).toBeUndefined();
    expect(f.beforeSend).toMatchObject([{ state: 'failed', exitCode: expected, runId: f.run.id, changedPaths: ['result.json'] }]);
    expect(f.send.mock.calls.map(([r]) => [r.state, r.expectedMemberId])).toEqual([
      ['running', f.run.actorId], ['failed', f.run.actorId],
    ]);
    expect(await f.outbox.list()).toEqual([]);
  });

it('tells the team that the member stopped the own agent, also when the report has to wait', async () => {
  const f = completedWorker(1), controller = new AbortController();
  launch.mockReset().mockImplementationOnce(() => {
    const agent = syntheticChild(1234);
    queueMicrotask(() => { agent.emit('spawn'); agent.emit('exit', 1); agent.emit('close', 1); controller.abort(); });
    return agent;
  });
  await expect(f.execute(controller.signal)).resolves.toMatchObject({ state: 'failed', reportConfirmed: true });
  expect(f.beforeSend).toMatchObject([{ state: 'failed', stopped: true }]);
  expect(f.send.mock.calls.at(-1)![0]).toMatchObject({ state: 'failed', stopped: true });
  const failed = completedWorker(1);
  await failed.execute();
  expect(failed.beforeSend[0]).not.toHaveProperty('stopped');
  expect(failed.send.mock.calls.at(-1)![0]).not.toHaveProperty('stopped');
});

it('retries first key acquisition once and sends only the persisted receipt for the original run', async () => {
  const f = completedWorker(0, vi.fn(async () => true).mockResolvedValueOnce(false));
  await expect(f.execute()).resolves.toMatchObject({ state: 'succeeded', exitCode: 0, reportConfirmed: true });
  const { workspaceId, projectId, deviceId, actorId, id: runId, cardId } = f.run;
  const receipt = { workspaceId, projectId, deviceId, runId, state: 'succeeded', exitCode: 0, changedPaths: ['result.json'] };
  expect(f.beforeSend).toEqual([{ ...receipt, actorId, cardId }]);
  expect(f.send.mock.calls.map(([report]) => report)).toEqual([
    { workspaceId, projectId, deviceId, runId, expectedMemberId: actorId, state: 'running' },
    { ...receipt, expectedMemberId: actorId },
  ]);
  expect(f.reserve).toHaveBeenCalledOnce();
  expect(f.claim).toHaveBeenCalledOnce();
  expect(launch).toHaveBeenCalledOnce();
  expect(f.encrypt).toHaveBeenCalledOnce();
  expect(await f.outbox.list()).toEqual([]);
});

it.each(['permanent', 'signed out', 'changed during retry'])('does not send after storage or identity loss (%s)', async mode => {
  const available = vi.fn(async () => true);
  const f = completedWorker(0, available);
  const deny = () => f.session.assertCurrent.mockRejectedValue(new TeamRemoteAccessDeniedError(403));
  available.mockImplementationOnce(async () => {
    if (mode === 'signed out') deny();
    return false;
  }).mockImplementationOnce(async () => {
    if (mode === 'changed during retry') deny();
    return mode !== 'permanent';
  });
  await expect(f.execute()).resolves.toMatchObject({ state: 'succeeded', reportConfirmed: false });
  expect(available).toHaveBeenCalledTimes(mode === 'signed out' ? 1 : 2);
  expect(f.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ state: 'running', expectedMemberId: f.run.actorId }));
  expect(launch).toHaveBeenCalledOnce();
  if (mode === 'changed during retry') {
    expect(await f.outbox.list()).toMatchObject([{ actorId: f.run.actorId, runId: f.run.id }]);
  } else {
    expect(f.encrypt).not.toHaveBeenCalled();
    expect(await f.outbox.list()).toEqual([]);
  }
});

function start() {
  const agent = syntheticChild(1234);
  const helper = syntheticChild(5678);
  launch.mockReturnValueOnce(agent).mockReturnValueOnce(helper);
  const controller = new AbortController();
  const result = runLocalMemberProcess({ executable: 'fixture', args: [], cwd: '.', signal: controller.signal });
  agent.emit('spawn');
  return { agent, helper, controller, result };
}

describe.skipIf(process.platform !== 'win32')('Windows team member stop confirmation', () => {
  beforeEach(() => { vi.useFakeTimers(); launch.mockReset(); git.mockReset(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each(['agent', 'helper'])('waits for both close events when %s closes first', async first => {
    const { agent, helper, controller, result } = start();
    const settled = vi.fn();
    void result.then(settled, settled);
    controller.abort();
    controller.abort();
    expect(launch).toHaveBeenLastCalledWith('taskkill.exe', ['/PID', '1234', '/T', '/F'],
      { shell: false, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    if (first === 'agent') agent.emit('close', 1);
    else helper.emit('close', 0);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(settled).not.toHaveBeenCalled();
    if (first === 'agent') helper.emit('close', 0);
    else agent.emit('close', 1);
    await expect(result).resolves.toBe(1);
    expect(launch).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['exit', 'exitCode', 'signalCode'])('does not use a PID after %s while inherited pipes remain open', async event => {
    const { agent, controller, result } = start();
    if (event === 'exit') agent.emit('exit', 0);
    else if (event === 'exitCode') agent.exitCode = 0;
    else agent.signalCode = 'SIGTERM';
    controller.abort();
    agent.emit('close', 0);
    await expect(result).rejects.toThrow('nicht mehr eindeutig zugeordnet');
    expect(launch).toHaveBeenCalledOnce();
    expect(agent.kill).not.toHaveBeenCalled();
  });

  it('does not confirm a timed-out helper or launch another PID lookup', async () => {
    const { agent, helper, controller, result } = start();
    controller.abort();
    const failed = expect(result).rejects.toThrow('Zeitlimit für taskkill');
    await vi.advanceTimersByTimeAsync(30_000);
    await failed;
    expect(helper.kill).toHaveBeenCalledOnce();
    expect(agent.kill).not.toHaveBeenCalled();
    expect(launch).toHaveBeenCalledTimes(2);
    helper.emit('close', 0);
    agent.emit('close', 0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('fails closed if the agent never closes after a successful helper', async () => {
    const { helper, controller, result } = start();
    controller.abort();
    helper.emit('close', 0);
    const failed = expect(result).rejects.toThrow('Ausgabekanäle');
    await vi.advanceTimersByTimeAsync(10_001);
    await failed;
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it('keeps a helper failure unconfirmed even after the agent closed', async () => {
    const { agent, helper, controller, result } = start();
    controller.abort();
    agent.emit('close', 0);
    helper.emit('close', 128);
    await expect(result).rejects.toThrow('taskkill meldete Exitcode 128');
  });

  const gone = 2_147_483_640, failure = (pid: number, parent: number) =>
    `FEHLER: Der Prozess mit PID ${pid} (untergeordneter Prozess von PID ${parent}) konnte nicht beendet werden.\r\nGrund: Es läuft keine Instanz.\r\n`;
  it.each([
    ['confirms a stop when a child had already ended by itself', failure(gone, 1234) + failure(gone - 4, gone), true],
    ['keeps a child that still runs unconfirmed', failure(gone, 1234) + failure(process.pid, 1234), false],
    ['cannot tell what a missing agent has left', 'FEHLER: Der Prozess "1234" wurde nicht gefunden.\r\n', false],
  ])('%s', async (_name, report, confirmed) => {
    const { agent, helper, controller, result } = start();
    controller.abort();
    helper.stderr.emit('data', Buffer.from(report, 'latin1'));
    helper.emit('close', 128);
    agent.emit('close', 1);
    if (confirmed) await expect(result).resolves.toBe(1);
    else await expect(result).rejects.toThrow('taskkill meldete Exitcode 128');
  });

  it('does not expose local diagnostics or mistake a launch error for a stop', async () => {
    const { helper, controller, result } = start();
    controller.abort();
    helper.emit('error', new Error('sensitive local arguments'));
    await expect(result).rejects.toThrow('Fehler beim Ausführen von taskkill.');
    await expect(result).rejects.not.toThrow('sensitive local arguments');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not queue or transmit a terminal result when the helper fails after a stop request', async () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-stop-report-'));
    const checkoutPath = join(root, 'checkout');
    mkdirSync(checkoutPath);
    try {
      const now = new Date().toISOString();
      const scope = { workspaceId: randomUUID(), projectId: randomUUID(), cardId: randomUUID(),
        mutationId: randomUUID(), deviceId: randomUUID() };
      const run: TeamMemberRun = { ...scope, id: randomUUID(), actorId: randomUUID(), cardRevision: 0,
        baseCommit: 'a'.repeat(40), cardTitle: 'Synthetic', cardBrief: '', state: 'reserved',
        createdAt: now, updatedAt: now, expiresAt: new Date(Date.now() + 60_000).toISOString(),
        exitCode: null, stopRequestedAt: null, changedPaths: [] };
      git.mockImplementation((_command: string, args: string[]) => ({ status: 0,
        stdout: args.includes('ls-tree') ? trackedTree : args.includes('--show-toplevel') ? checkoutPath : run.baseCommit }));
      const agent = syntheticChild(1234);
      const helper = syntheticChild(5678);
      launch.mockImplementationOnce(() => {
        queueMicrotask(() => agent.emit('spawn'));
        return agent;
      }).mockImplementationOnce(() => {
        queueMicrotask(() => { agent.emit('close', 0); helper.emit('close', 1); });
        return helper;
      });
      const report = vi.fn(async (): Promise<TeamMemberRun> => ({ ...run, state: 'running', stopRequestedAt: now }));
      const outbox = { enqueue: vi.fn(), acknowledge: vi.fn() };
      await expect(runTeamMemberWorker({ ...scope, checkoutPath, worktreeBase: join(root, 'trees'),
        agent: { id: randomUUID(), name: 'Synthetic', kind: 'custom', command: process.execPath,
          args: ['{prompt}'], model: null, enabled: true },
        expectedRevision: 0, reportOutbox: outbox, remote: {
          reserveMemberRun: async () => ({ run, repeated: false }),
          claimMemberRun: async () => ({ run: { ...run, state: 'dispatching' }, claimed: true }),
          reportMemberRun: report, cancelMemberRun: vi.fn(),
        } })).rejects.toThrow('taskkill meldete Exitcode 1');
      expect(report).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ state: 'running' }));
      expect(outbox.enqueue).not.toHaveBeenCalled();
      expect(outbox.acknowledge).not.toHaveBeenCalled();
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
