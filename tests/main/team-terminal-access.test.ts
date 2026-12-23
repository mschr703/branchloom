import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node-pty';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { setTeamMemberCodeAccess } from '../../src/main/team-code-access';
import { StudioStore } from '../../src/main/store';
import { TeamAgentSetupService } from '../../src/main/team-agent-setup-service';
import { TeamConnectionStore, type TeamConnectionSecret } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamMemberDevice } from '../../src/main/team-member-device';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { spawnTeamShell, TeamTerminalService } from '../../src/main/team-terminal';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember,
  setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';
import type { TeamTerminalEvent } from '../../src/shared/team-terminal';

/* A real shell, a real saved connection and a real coordinator over HTTP. Only the clock of the
 * regular access check is moved by hand, so a passing test cannot be explained by waiting. */
const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${value}`),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(7), shouldReEncrypt: false }),
};
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check: () => boolean, what: string) {
  for (let tries = 0; tries < 400; tries++) { if (check()) return; await wait(25); }
  throw new Error(`Timed out: ${what}`);
}
function alive(pid: number) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] }); });
afterEach(() => { vi.useRealTimers(); });

async function fixture() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'branchloom-terminal-access-')));
  const [host, checkout, folder] = ['host', 'checkout', 'device'].map(name => { const path = join(root, name); mkdirSync(path); return path; }) as [string, string, string];
  for (const cwd of [host, checkout]) {
    execFileSync('git', ['init', '-q', '--template='], { cwd, windowsHide: true });
    execFileSync('git', ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '--allow-empty', '-qm', 'base'], { cwd, windowsHide: true });
  }
  const store = new StudioStore(join(host, 'studio.sqlite'));
  const own = new StudioStore(join(folder, 'studio.sqlite'));
  const projectId = store.createProject({ name: 'Synthetic', path: host }).id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId, ownerName: 'Owner' });
  const { workspaceId } = owner;
  const join_ = (name: string) => {
    const joined = acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, owner.credential, workspaceId, 'developer').secret, name);
    setTeamCapabilityGrant(store.db, owner.credential, projectId, joined.member.id, 'start_agent', true);
    return { id: joined.member.id, credential: joined.credential };
  };
  const person = join_('Person'), colleague = join_('Colleague');
  const server = new TeamCoordinatorHttp(store);
  const coordinatorUrl = await server.start();

  const connections = new TeamConnectionStore(folder, secure);
  const connection = (member: { id: string; credential: string }): TeamConnectionSecret =>
    ({ workspaceId, memberId: member.id, displayName: 'Person', role: 'developer', coordinatorUrl, credential: member.credential });
  await connections.save(connection(person));
  const remote = new TeamRemoteClient(connections, new TeamJoinAttemptStore(folder, secure), fetch);
  const device = new TeamMemberDevice(own.db);
  for (const member of [person, colleague]) device.setCheckout(workspaceId, projectId, member.id, checkout);
  const events: TeamTerminalEvent[] = [];
  const shells: { pid: number }[] = [];
  const service = new TeamTerminalService(new TeamAgentSetupService(remote, device, folder, async () => null), remote, device,
    event => { events.push(event); }, (shell, cwd) => {
      const child = process.platform === 'win32' ? spawnTeamShell(shell, cwd)
        : spawn('/bin/sh', [], { cwd, cols: 100, rows: 30, env: { PATH: process.env.PATH } });
      shells.push(child);
      return child;
    });
  connections.watch(changed => { void service.recheck(changed); });
  onTestFinished(async () => {
    service.dispose();
    await until(() => shells.every(shell => !alive(shell.pid)), 'the shells end');
    await server.close(); own.close(); store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  const scope = { workspaceId, projectId, expectedMemberId: person.id };
  const preview = await service.preview(scope);
  const target = { ...scope, terminalId: preview.terminalId };
  await service.start({ ...target, shell: 'cmd', confirmed: true });
  const output = () => events.map(event => event.type === 'output' ? event.data : '').join('');
  /** The sum only appears if the shell itself has worked it out. */
  let count = 0;
  const answers = async () => {
    const sum = 7_000_000 + ++count;
    await service.write({ ...target, data: process.platform === 'win32' ? `set /a 7000000+${count}\r` : `echo $((7000000+${count}))\r` });
    await until(() => output().includes(String(sum)), 'the shell answers');
  };
  await answers();
  const ended = () => events.filter(event => event.type === 'ended');
  /** One regular check, three seconds after the last one. */
  const nextCheck = async () => { const checked = vi.spyOn(remote, 'workspace'); vi.advanceTimersByTime(3_000);
    await until(() => checked.mock.calls.length > 0, 'the access check starts');
    await Promise.allSettled(checked.mock.results.map(result => result.value)); await wait(50); checked.mockRestore(); };
  return { store, owner, projectId, workspaceId, person, colleague, connections, connection, service, scope, target, events, ended,
    shell: shells[0]!, answers, nextCheck };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

async function expectClosed(f: Fixture) {
  await until(() => f.ended().length > 0, 'the console ends');
  expect(f.events.at(-1)).toEqual({ ...f.target, type: 'ended', reason: 'revoked', exitCode: null });
  await until(() => !alive(f.shell.pid), 'the shell process is gone');
  await expect(f.service.write({ ...f.target, data: 'echo late\r' })).rejects.toThrow();
  await wait(100);
  expect(f.ended()).toHaveLength(1);
  expect(f.events.at(-1)?.type).toBe('ended');
  expect(f.service.busy).toBe(false);
}

type Member = { id: string };
const withdrawals: [string, (f: Fixture, member: Member) => void][] = [
  ['the right to start agents is withdrawn', (f, member) => setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, member.id, 'start_agent', false)],
  ['the person is removed from the project', (f, member) => setTeamProjectAccess(f.store.db, f.owner.credential, f.projectId, member.id, 'none')],
  ['the person is removed from the team', (f, member) => revokeTeamMember(f.store.db, f.owner.credential, member.id)],
  ['the access to code is paused', (f, member) => { setTeamMemberCodeAccess(f.store.db, member.id, false); }],
];

it.each(withdrawals)('ends the real shell with the next check when %s', async (_cause, withdraw) => {
  const f = await fixture();
  await f.nextCheck();
  await f.answers();
  withdraw(f, f.person);
  await f.nextCheck();
  await expectClosed(f);
  await expect(f.service.preview(f.scope)).rejects.toThrow();
});

it('keeps the real shell when all of this happens to a colleague', async () => {
  const f = await fixture();
  for (const [, withdraw] of withdrawals.filter(([name]) => !name.includes('team'))) {
    withdraw(f, f.colleague);
    await f.nextCheck();
    await f.answers();
  }
  revokeTeamMember(f.store.db, f.owner.credential, f.colleague.id);
  await f.nextCheck();
  await f.answers();
  expect(f.ended()).toEqual([]);
  expect(alive(f.shell.pid)).toBe(true);
});

it.each([
  ['signs out', (f: Fixture) => f.connections.remove(f.workspaceId)],
  ['switches to another account of the same team', (f: Fixture) => f.connections.save(f.connection(f.colleague))],
  ['signs in again and gets a new session', (f: Fixture) => f.connections.save({ ...f.connection(f.person), credential: randomBytes(32).toString('base64url') })],
] as const)('ends the real shell at once, before any check, when the person %s', async (_cause, change) => {
  const f = await fixture();
  const clock = Date.now();
  await change(f);
  await expectClosed(f);
  expect(Date.now()).toBe(clock);
});

it('keeps the real shell when another team is left or only the own name or role is updated', async () => {
  const f = await fixture();
  const other = { ...f.connection(f.person), workspaceId: randomUUID() };
  await f.connections.save(other);
  await f.connections.remove(other.workspaceId);
  await f.connections.save({ ...f.connection(f.person), displayName: 'Renamed', role: 'admin' });
  await f.answers();
  await f.nextCheck();
  await f.answers();
  expect(f.ended()).toEqual([]);
  expect(alive(f.shell.pid)).toBe(true);
});
