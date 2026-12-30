import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { removeFolder } from '../../src/main/remove-folder';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { LocalTeamInputRenewals } from '../../src/main/team-input-renewal-local';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { memberGitEnvironment } from '../../src/main/team-member-content-scan';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { TEAM_RENEWAL_CHECKOUT, type TeamCardRelease } from '../../src/shared/team-card-releases';

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), 'input-review-'));
  onTestFinished(() => removeFolder(cwd));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Review', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgSign=false', ...args], { cwd, windowsHide: true, env: memberGitEnvironment(), encoding: 'utf8' }).trim();
  git('init', '-q', '--template=');
  git('config', 'core.autocrlf', 'false');
  const name = 'Route über Land.txt', file = join(cwd, name);
  writeFileSync(file, 'checked\n');
  git('add', '--', name);
  git('commit', '-qm', 'approved work');
  const commit = git('rev-parse', 'HEAD'), deviceId = randomUUID();
  const scope = { workspaceId: randomUUID(), projectId: randomUUID(), expectedMemberId: randomUUID() };
  const request = { ...scope, cardId: randomUUID(), expectedRevision: 4, cardIds: [randomUUID()], released: true };
  const connection = { workspaceId: scope.workspaceId, memberId: scope.expectedMemberId,
    coordinatorUrl: 'http://100.64.1.2:4567', credential: randomBytes(32).toString('base64url') };
  const state = { folder: cwd as string | null, revision: 3, generation: 1, offline: false, allowed: true, loseOnce: false,
    token: 'c'.repeat(64), paths: [name], beforeRelease: undefined as (() => void) | undefined };
  const sent: TeamCardRelease[] = [];
  let tailnet: (() => void) | undefined;
  const client = new TeamRemoteClient({ get: async () => connection, sessionGuard: () => {
    const generation = state.generation;
    return () => state.generation === generation;
  } } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path === '/v1/workspace') return Response.json({
      member: { workspaceId: scope.workspaceId, id: connection.memberId, role: 'owner', displayName: 'Owner', revokedAt: null },
      projects: [{ id: scope.projectId, name: 'Route', canStartAgent: true, canReadCode: true, canManageTask: true,
        canEditDraft: true, canShareResult: true, canProposePlan: true, canAcceptPlan: state.allowed }],
    });
    if (path.endsWith('/agent-base')) {
      tailnet = state.beforeRelease;
      return Response.json({ kind: 'correction', canManage: true, commit, revision: state.revision });
    }
    if (!path.endsWith('/release')) throw Error('Unexpected request');
    const input = JSON.parse(String(init?.body)) as TeamCardRelease;
    sent.push(input);
    if (input.renewal?.action === 'approve' && state.loseOnce) { state.loseOnce = false; throw Error('response lost'); }
    return Response.json({ cardId: input.cardId, cardIds: input.cardIds, released: input.released, free: [],
      ...input.renewal?.action === 'inspect' && { renewal: { token: state.token, commit, revision: 3, paths: state.paths } } });
  }, undefined, async () => {
    const action = tailnet; tailnet = undefined; action?.();
    return '100.64.1.1';
  });
  const local = new LocalTeamInputRenewals(client, { deviceId: () => deviceId,
    checkout: (w, p, m) => w === scope.workspaceId && p === scope.projectId && m === scope.expectedMemberId ? state.folder : null },
    () => state.offline);
  const inspect = async () => (await local.release({ ...request, renewal: { action: 'inspect' } })).renewal!.token;
  const approve = (token: string, change: Partial<TeamCardRelease> = {}) =>
    local.release({ ...request, ...change, renewal: { action: 'approve', token } });
  const approvals = () => sent.filter(input => input.renewal?.action === 'approve');
  return { local, scope, state, sent, name, cwd, file, git, request, inspect, approve, approvals };
}

it('binds one local review to its edge and retries a lost reply only with the identical server proof', async () => {
  const f = fixture();
  const index = readFileSync(join(f.cwd, '.git', 'index')), head = f.git('rev-parse', 'HEAD');
  const token = await f.inspect();
  expect(token).not.toBe(f.state.token);
  await expect(f.approve(f.state.token)).rejects.toThrow();
  await expect(f.approve(token, { cardIds: [randomUUID()] })).rejects.toThrow();
  await expect(f.approve(token, { expectedRevision: 5 })).rejects.toThrow();
  expect(f.approvals()).toHaveLength(0);
  f.state.loseOnce = true;
  const first = f.approve(token);
  await expect(f.approve(token)).rejects.toThrow();
  await expect(first).rejects.toThrow();
  await expect(f.approve(token)).resolves.toMatchObject({ released: true });
  await expect(f.approve(token)).rejects.toThrow();
  const expected = { ...f.request, renewal: { action: 'approve', token: f.state.token } };
  expect(f.approvals()).toEqual([expected, expected]);
  expect(readFileSync(join(f.cwd, '.git', 'index'))).toEqual(index);
  expect(f.git('rev-parse', 'HEAD')).toBe(head);
});

it('requires all listed files in a clean full working copy, even when Git would hide a change', async () => {
  const f = fixture();
  f.state.paths = ['gone.txt'];
  await expect(f.inspect()).rejects.toThrow(TEAM_RENEWAL_CHECKOUT);
  f.state.paths = [f.name];
  f.git('config', 'core.sparseCheckout', 'true');
  await expect(f.inspect()).rejects.toThrow(TEAM_RENEWAL_CHECKOUT);
  f.git('config', 'core.sparseCheckout', 'false');
  for (const flag of ['assume-unchanged', 'skip-worktree']) {
    f.git('update-index', '--' + flag, '--', f.name);
    await expect(f.inspect()).rejects.toThrow(TEAM_RENEWAL_CHECKOUT);
    f.git('update-index', '--no-' + flag, '--', f.name);
  }
  const token = await f.inspect();
  writeFileSync(f.file, 'not checked\n');
  await expect(f.approve(token)).rejects.toThrow(TEAM_RENEWAL_CHECKOUT);
  f.git('add', '--', f.name);
  await expect(f.inspect()).rejects.toThrow(TEAM_RENEWAL_CHECKOUT);
  expect(readFileSync(f.file, 'utf8')).toBe('not checked\n');
  expect(f.approvals()).toHaveLength(0);
});

it('stops approval if new local work appears during the last connection check', async () => {
  const f = fixture(), token = await f.inspect();
  const other = join(f.cwd, 'open.txt');
  f.state.beforeRelease = () => writeFileSync(other, 'local');
  await expect(f.approve(token)).rejects.toThrow(TEAM_RENEWAL_CHECKOUT);
  expect(readFileSync(other, 'utf8')).toBe('local');
  unlinkSync(other);
  await expect(f.approve(token)).rejects.toThrow();
  expect(f.approvals()).toHaveLength(0);
});

it('forgets the old choice after reselecting a folder, a session change or loss of rights', async () => {
  const f = fixture();
  const token = await f.inspect();
  f.local.checkoutChanged(f.scope);
  await expect(f.approve(token)).rejects.toThrow();
  const next = await f.inspect();
  expect(next).not.toBe(token);
  await expect(f.approve(token)).rejects.toThrow();
  f.state.beforeRelease = () => { f.state.generation++; };
  await expect(f.approve(next)).rejects.toThrow();
  f.state.beforeRelease = undefined;
  const last = await f.inspect();
  f.state.allowed = false;
  await expect(f.approve(last)).rejects.toThrow();
  f.state.allowed = true;
  await expect(f.approve(last)).rejects.toThrow();
  expect(f.approvals()).toHaveLength(0);
});

it('checks the team revision even at the same commit, and leaves ordinary releases independent of Git', async () => {
  const f = fixture(), token = await f.inspect();
  f.state.revision++;
  await expect(f.approve(token)).rejects.toThrow();
  expect(f.approvals()).toHaveLength(0);
  f.state.folder = null;
  await expect(f.inspect()).rejects.toThrow(TEAM_RENEWAL_CHECKOUT);
  await expect(f.local.release(f.request)).resolves.toMatchObject({ released: true });
  expect(f.sent.at(-1)).toEqual(f.request);
});
