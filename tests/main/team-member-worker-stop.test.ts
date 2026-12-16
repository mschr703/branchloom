import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TeamMemberRun } from '../../src/main/team-workspace';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runLocalMemberProcess, runTeamMemberWorker } from '../../src/main/team-member-worker';

const { launch, git } = vi.hoisted(() => ({ launch: vi.fn(), git: vi.fn() }));
vi.mock('node:child_process', async original => ({
  ...await original<typeof import('node:child_process')>(), spawn: launch, spawnSync: git,
}));

// No OS processes are involved. Simulate both completion orders, delayed pipes and stale PIDs.
function syntheticChild(pid: number) {
  return Object.assign(new EventEmitter(), {
    pid, exitCode: null as number | null, signalCode: null as NodeJS.Signals | null, kill: vi.fn(),
  });
}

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
      { shell: false, windowsHide: true, stdio: 'ignore' });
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
        stdout: args.includes('--show-toplevel') ? checkoutPath : run.baseCommit }));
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
