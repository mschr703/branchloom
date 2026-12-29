import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { IPty } from 'node-pty';
import { commandShellPlan } from '../../src/main/command-terminal';
import { TeamAgentSetupService } from '../../src/main/team-agent-setup-service';
import { TeamTerminalService, spawnTeamShell } from '../../src/main/team-terminal';
import type { TeamTerminalPreview, TeamTerminalScope } from '../../src/shared/team-terminal';

const roots: string[] = [];
const scope = { projectId: randomUUID(), workspaceId: randomUUID(), expectedMemberId: randomUUID() };
const connection = { memberId: scope.expectedMemberId, fingerprint: 'binding-1' };
const ticket = (preview: TeamTerminalPreview) => ({ ...scope, terminalId: preview.terminalId });
const start = (preview: TeamTerminalPreview) => ({ ...ticket(preview), shell: 'cmd' as const, confirmed: true as const });

afterEach(() => {
  vi.useRealTimers(); vi.unstubAllEnvs();
  for (const root of roots.splice(0)) {
    if (dirname(root) !== resolve(tmpdir()) || !root.startsWith(join(resolve(tmpdir()), 'team-terminal-'))) throw Error();
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

function directory() {
  const root = mkdtempSync(join(resolve(tmpdir()), 'team-terminal-'));
  roots.push(root);
  return root;
}

function childProcess() {
  let output!: (text: string) => void;
  let exit!: (event: { exitCode: number }) => void;
  const child = { cols: 100, rows: 30, kill: vi.fn(), write: vi.fn(), resize: vi.fn(),
    onData(callback: typeof output) { output = callback; return { dispose() {} }; },
    onExit(callback: typeof exit) { exit = callback; return { dispose() {} }; },
  };
  return { child, output: (text: string) => output(text), exit: (exitCode: number) => exit({ exitCode }) };
}

function fixture() {
  vi.useFakeTimers();
  const root = directory();
  mkdirSync(join(root, '.git'));
  const setupResult = { checkoutPath: root, localCommit: 'c'.repeat(40),
    commit: 'a'.repeat(40), revision: 3, kind: 'commit' as const, canManage: false, ready: false };
  const setup = { read: vi.fn().mockResolvedValue(setupResult),
    localCheckout: vi.fn().mockResolvedValue({ actor: connection, checkoutPath: root }) };
  const remote = { checkoutSession: vi.fn().mockResolvedValue(connection) };
  const device = { checkout: vi.fn().mockReturnValue(root) };
  const emit = vi.fn();
  const pty = childProcess();
  const launch = vi.fn(() => pty.child);
  const service = new TeamTerminalService(setup, remote, device, emit, launch);
  return { service, setup, setupResult, device, remote, emit, launch, root, ...pty };
}

it('reads the bound Git root through the real setup service and checks start rights again before launch', async () => {
  const root = directory();
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  git('init', '-q', '--template=');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'Fixture');
  const head = git('rev-parse', 'HEAD').trim();
  const actor = { workspaceId: scope.workspaceId, id: connection.memberId, revokedAt: null };
  let granted = false;
  const remote = {
    checkoutSession: vi.fn().mockResolvedValue(connection),
    workspace: vi.fn(async () => ({ member: actor, projects: [{ id: scope.projectId, canStartAgent: granted }] })),
    teamAgentBase: vi.fn().mockResolvedValue({ kind: 'commit', commit: head, revision: 1, checkoutPath: 'remote-path' }),
  };
  const device = { checkout: vi.fn().mockReturnValue(root), setCheckout: vi.fn(), deviceId: vi.fn() };
  const setup = new TeamAgentSetupService(remote as never, device, root, async () => null);
  const launch = vi.fn();
  const service = new TeamTerminalService(setup, remote, device, vi.fn(), launch);
  try {
    await expect(service.preview(scope)).rejects.toThrow('Teamzugriff');
    expect(device.checkout).not.toHaveBeenCalled();
    granted = true;
    const preview = await service.preview(scope);
    expect(preview.checkoutPath).toBe(root);
    expect(preview.localCommit).toBe(head);
    expect(device.checkout).toHaveBeenCalledWith(scope.workspaceId, scope.projectId, scope.expectedMemberId);
    granted = false;
    await expect(service.start(start(preview))).rejects.toThrow();
    expect(launch).not.toHaveBeenCalled();
    expect(device.setCheckout).not.toHaveBeenCalled();
  } finally { service.dispose(); }
});

it('needs a matching one-time preview, scope, fixed shell and confirmation without any renderer path or command', async () => {
  const { service, setup, root, launch, child } = fixture();
  await expect(service.preview({ ...scope, path: root } as TeamTerminalScope)).rejects.toThrow();
  await expect(service.preview({ ...scope, expectedMemberId: randomUUID() })).rejects.toThrow();
  const preview = await service.preview(scope);
  const approved = start(preview);
  expect(launch).not.toHaveBeenCalled();
  expect(preview).not.toHaveProperty('fingerprint');
  for (const change of [{ shell: 'other' }, { confirmed: false }, { projectId: randomUUID() },
    { workspaceId: randomUUID() }, { expectedMemberId: randomUUID() }, { terminalId: randomUUID() },
    { checkoutPath: root }, { command: 'untrusted' }, { data: 'untrusted' }])
    await expect(service.start({ ...approved, ...change } as never)).rejects.toThrow();
  expect(launch).not.toHaveBeenCalled();
  expect(service.busy).toBe(false);
  const starting = service.start(approved);
  expect(service.busy).toBe(true);
  await starting;
  expect(service.busy).toBe(true);
  expect(launch).toHaveBeenCalledExactlyOnceWith('cmd', root);
  expect(setup.read.mock.calls).toEqual([[scope], [scope]]);
  expect(child.write).not.toHaveBeenCalled();
  await expect(service.start(approved)).rejects.toThrow();
  await expect(service.preview(scope)).rejects.toThrow('bereits');
  service.stop({ ...ticket(preview), projectId: randomUUID() });
  expect(child.kill).not.toHaveBeenCalled();
  service.stop(ticket(preview));
  expect(service.busy).toBe(false);
  expect(child.kill).toHaveBeenCalledOnce();
  await expect(service.start(approved)).rejects.toThrow();
  service.dispose();
});

it('holds just the chosen team checkout from shell preparation through actual exit, even after stop', async () => {
  const { service, child, exit } = fixture();
  const selected = { ...scope, memberId: scope.expectedMemberId };
  const preview = await service.preview(scope);
  expect(service.usesCheckout(selected)).toBe(false);
  const starting = service.start(start(preview));
  expect(service.usesCheckout(selected)).toBe(true);
  await starting;
  expect(service.usesCheckout(selected)).toBe(true);
  for (const key of ['projectId', 'workspaceId', 'memberId']) {
    expect(service.usesCheckout({ ...selected, [key]: randomUUID() })).toBe(false);
  }
  service.stop(ticket(preview));
  expect(child.kill).toHaveBeenCalledOnce();
  expect(service.usesCheckout(selected)).toBe(true);
  exit(0);
  expect(service.usesCheckout(selected)).toBe(false);
  service.dispose();
});

it('rejects a rebound checkout, replaced directory, changed HEAD or changed account between preview and launch', async () => {
  for (const change of ['path', 'root', 'commit', 'session', 'unlinked']) {
    const { service, setupResult, setup, root, device, launch, remote } = fixture();
    const preview = await service.preview(scope);
    if (change === 'path') device.checkout.mockReturnValue(null);
    if (change === 'root') { renameSync(join(root, '.git'), join(root, 'old')); mkdirSync(join(root, '.git')); }
    if (change === 'commit') setup.read.mockResolvedValue({ ...setupResult, localCommit: 'd'.repeat(40) });
    if (change === 'session') remote.checkoutSession.mockResolvedValue({ ...connection, fingerprint: 'changed' });
    if (change === 'unlinked') {
      renameSync(join(root, '.git'), join(root, 'original'));
      symlinkSync(join(root, 'original'), join(root, '.git'), 'junction');
    }
    await expect(service.start(start(preview))).rejects.toThrow();
    expect(launch).not.toHaveBeenCalled();
    service.dispose();
  }
});

it('cancels a delayed start on unmount, a renderer reload, logout or shutdown without reviving the session', async () => {
  for (const cause of ['stop', 'reload', 'logout', 'quit']) {
    const { service, setup, setupResult, launch } = fixture();
    const preview = await service.preview(scope);
    let resolve!: (value: typeof setupResult) => void;
    setup.read.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const pending = service.start(start(preview));
    await vi.advanceTimersByTimeAsync(1);
    expect(setup.read).toHaveBeenCalledTimes(2);
    if (cause === 'stop') service.stop(ticket(preview));
    if (cause === 'reload') service.cancel();
    if (cause === 'logout') service.cancel(scope.workspaceId);
    if (cause === 'quit') service.dispose();
    resolve(setupResult);
    await expect(pending).rejects.toThrow();
    expect(launch).not.toHaveBeenCalled();
    service.dispose();
  }
});

it('keeps bounded ordered I/O in the local PTY and scopes each event, resize and stop', async () => {
  const { service, setup, child, output, exit, emit, remote } = fixture();
  const preview = await service.preview(scope);
  const current = ticket(preview);
  await service.start(start(preview));
  await Promise.all(['one', 'two'].map(data => service.write({ ...current, data })));
  expect(child.write.mock.calls).toEqual([['one'], ['two']]);
  await expect(service.write({ ...current, data: 'x'.repeat(4097) })).rejects.toThrow('4096');
  await expect(service.write({ ...current, expectedMemberId: randomUUID(), data: 'bad' })).rejects.toThrow();
  expect(() => service.resize({ ...current, rows: 1, cols: 200 })).toThrow();
  service.resize({ ...current, rows: 40, cols: 110 });
  expect(child.resize).toHaveBeenCalledExactlyOnceWith(110, 40);
  output('x'.repeat(130_000)); output('local');
  await vi.advanceTimersByTimeAsync(50);
  expect(emit).toHaveBeenCalledExactlyOnceWith({ ...current, type: 'output', data: 'x'.repeat(99_995) + 'local' });
  expect(setup.localCheckout).not.toHaveBeenCalled();
  expect(remote.checkoutSession.mock.calls[0]).toEqual([scope.workspaceId, undefined]);
  for (const args of remote.checkoutSession.mock.calls.slice(1)) {
    expect(args[0]).toBe(scope.workspaceId);
    expect(args[1]).toEqual(connection);
    expect(args).toHaveLength(2);
  }
  output('unflushed');
  exit(0);
  output('late');
  await vi.advanceTimersByTimeAsync(100);
  expect(emit).toHaveBeenCalledTimes(2);
  expect(emit).toHaveBeenLastCalledWith({ ...current, type: 'ended', exitCode: 0, reason: 'exited' });
  await expect(service.write({ ...current, data: 'late' })).rejects.toThrow();
  expect(child.kill).toHaveBeenCalledOnce();
  service.dispose();
});

it('stops on revocation, expired permission checks, credential change or local re-selection and drops late output', async () => {
  for (const reason of ['denied', 'timeout', 'credential', 'device', 'quit']) {
    const { service, setup, child, output, emit, device, remote } = fixture();
    const preview = await service.preview(scope);
    await service.start(start(preview));
    if (reason === 'denied') setup.localCheckout.mockRejectedValueOnce(Error('access'));
    if (reason === 'timeout') setup.localCheckout.mockImplementationOnce(() => new Promise(() => {}));
    if (reason === 'credential' || reason === 'device') {
      if (reason === 'credential') remote.checkoutSession.mockRejectedValueOnce(Error('changed'));
      else device.checkout.mockReturnValue(null);
      await expect(service.write({ ...ticket(preview), data: 'blocked' })).rejects.toThrow();
    }
    if (reason === 'quit') service.dispose();
    await vi.advanceTimersByTimeAsync(reason === 'timeout' ? 10_000 : 3_000);
    expect(child.kill).toHaveBeenCalledOnce();
    expect(child.write).not.toHaveBeenCalled();
    output('late');
    await vi.advanceTimersByTimeAsync(100);
    expect(emit).toHaveBeenCalledExactlyOnceWith({ ...ticket(preview), type: 'ended', reason: 'revoked', exitCode: null });
    service.dispose();
  }
});

it('expires unused previews and ignores a late permission rejection after a different start', async () => {
  const { service, setup, emit, child } = fixture();
  const preview = await service.preview(scope);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(emit).toHaveBeenLastCalledWith({ ...ticket(preview), type: 'ended', reason: 'expired', exitCode: null });
  await expect(service.start(start(preview))).rejects.toThrow();
  const next = await service.preview(scope);
  await service.start(start(next));
  let reject!: (reason: Error) => void;
  setup.localCheckout.mockImplementationOnce(() => new Promise((_done, fail) => { reject = fail; }));
  await vi.advanceTimersByTimeAsync(3000);
  service.stop(ticket(next));
  const latest = await service.preview(scope);
  await service.start(start(latest));
  reject(Error('late'));
  await vi.advanceTimersByTimeAsync(10);
  expect(child.kill).toHaveBeenCalledOnce();
  await service.write({ ...ticket(latest), data: 'ok' });
  service.dispose();
});

it('drops delayed and queued keystrokes as soon as the renderer closes the terminal', async () => {
  const { service, child, remote } = fixture();
  const preview = await service.preview(scope);
  await service.start(start(preview));
  let release!: () => void;
  remote.checkoutSession.mockImplementationOnce(() => new Promise(done => { release = () => done(connection); }));
  const writes = Promise.allSettled(['first', 'second'].map(data => service.write({ ...ticket(preview), data })));
  await vi.advanceTimersByTimeAsync(1);
  service.stop(ticket(preview));
  release();
  expect((await writes).map(result => result.status)).toEqual(['rejected', 'rejected']);
  expect(child.write).not.toHaveBeenCalled();
  expect(child.kill).toHaveBeenCalledOnce();
  service.dispose();
});

it('does not re-use an approval after a failed launch or expose a native error', async () => {
  const { service, launch } = fixture();
  const preview = await service.preview(scope);
  launch.mockImplementationOnce(() => { throw Error('internal error'); });
  await expect(service.start(start(preview))).rejects.toThrow('lokale Shell');
  await expect(service.start(start(preview))).rejects.toThrow('Vorschau');
  expect(launch).toHaveBeenCalledOnce();
  service.dispose();
});

it.skipIf(process.platform !== 'win32')('uses only fixed native shell plans and drops application secrets and startup hooks', () => {
  const root = directory();
  vi.stubEnv('BRANCHLOOM_TEST_PRIVATE', 'sentinel');
  vi.stubEnv('GIT_DIR', 'sentinel');
  vi.stubEnv('NODE_OPTIONS', 'sentinel');
  const launch = vi.fn(() => childProcess().child as IPty);
  for (const shell of ['powershell', 'cmd'] as const) {
    spawnTeamShell(shell, root, launch);
    const [executable, args, options] = launch.mock.lastCall as unknown as [string, string[], { cwd: string; env: object }];
    expect(executable).toBe(commandShellPlan(shell).executable);
    expect(options.cwd).toBe(root);
    expect(JSON.stringify(options.env)).not.toContain('sentinel');
    if (shell === 'cmd') expect(args).toEqual(['/D', '/Q']);
    else {
      expect(args).toContain('-NoProfile');
      expect(args.at(-1)).toContain('SaveNothing');
    }
  }
});

it('ends at once when the saved connection is gone or belongs to someone else, without waiting for the next check', async () => {
  for (const stage of ['preview', 'running']) for (const now of ['nobody', 'another account']) {
    const { service, remote, child, emit, output } = fixture();
    const preview = await service.preview(scope);
    if (stage === 'running') { await service.start(start(preview)); output('unflushed'); }
    if (now === 'nobody') remote.checkoutSession.mockRejectedValue(Error('no connection'));
    else remote.checkoutSession.mockResolvedValue({ memberId: randomUUID(), fingerprint: 'binding-2' });
    await service.recheck(scope.workspaceId);
    expect(emit.mock.calls).toEqual([[{ ...ticket(preview), type: 'ended', reason: 'revoked', exitCode: null }]]);
    expect(child.kill).toHaveBeenCalledTimes(stage === 'running' ? 1 : 0);
    if (stage === 'running') output('late');
    await vi.advanceTimersByTimeAsync(100);
    expect(emit).toHaveBeenCalledOnce();
    expect(service.busy).toBe(false);
    service.dispose();
  }
});

it('stops a start that is still being checked when the person signs out meanwhile', async () => {
  const { service, setup, setupResult, remote, launch, emit } = fixture();
  const preview = await service.preview(scope);
  let resolve!: (value: typeof setupResult) => void;
  setup.read.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const pending = service.start(start(preview));
  await vi.advanceTimersByTimeAsync(1);
  remote.checkoutSession.mockRejectedValueOnce(Error('no connection'));
  await service.recheck(scope.workspaceId);
  expect(emit).toHaveBeenCalledExactlyOnceWith({ ...ticket(preview), type: 'ended', reason: 'revoked', exitCode: null });
  resolve(setupResult);
  await expect(pending).rejects.toThrow();
  expect(launch).not.toHaveBeenCalled();
  service.dispose();
});

it('keeps running when another team or only the name or role of the same account changes', async () => {
  const { service, remote, child, emit } = fixture();
  await service.recheck(scope.workspaceId);
  const preview = await service.preview(scope);
  await service.start(start(preview));
  remote.checkoutSession.mockClear();
  await service.recheck(randomUUID());
  expect(remote.checkoutSession).not.toHaveBeenCalled();
  await service.recheck(scope.workspaceId);
  expect(remote.checkoutSession).toHaveBeenCalledExactlyOnceWith(scope.workspaceId, connection);
  expect(child.kill).not.toHaveBeenCalled();
  expect(emit).not.toHaveBeenCalled();
  await service.write({ ...ticket(preview), data: 'ok' });
  expect(child.write).toHaveBeenCalledExactlyOnceWith('ok');
  service.dispose();
});

it('does not end a newer console because of a late answer about the previous one', async () => {
  const { service, remote, child, emit } = fixture();
  const first = await service.preview(scope);
  await service.start(start(first));
  let reject!: (reason: Error) => void;
  remote.checkoutSession.mockImplementationOnce(() => new Promise((_done, fail) => { reject = fail; }));
  const checking = service.recheck(scope.workspaceId);
  expect(reject).toBeTypeOf('function');
  service.stop(ticket(first));
  const next = await service.preview(scope);
  await service.start(start(next));
  reject(Error('late'));
  await checking;
  expect(child.kill).toHaveBeenCalledOnce();
  expect(emit).toHaveBeenCalledOnce();
  await service.write({ ...ticket(next), data: 'ok' });
  service.dispose();
});
