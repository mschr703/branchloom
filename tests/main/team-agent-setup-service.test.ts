import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { TeamAgentSetupService } from '../../src/main/team-agent-setup-service';
import { emptyTeamCommit } from '../../src/main/team-agent-seed';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { startLoopbackTeamCoordinator } from '../../src/main/team-coordinator-service';
import { bootstrapHostedWorkspace } from '../../src/main/team-hosted-accounts';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamMemberDevice } from '../../src/main/team-member-device';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { StudioStore } from '../../src/main/store';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(value),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString(), shouldReEncrypt: false }),
};

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-base-'));
  const server = join(root, 'server');
  mkdirSync(server, { mode: 0o700 });
  const host = new StudioStore(join(server, 'team.sqlite'));
  const { workspaceId, projectId, credentialFile } = bootstrapHostedWorkspace(host, {
    dataDirectory: server, workspaceName: 'Shared', projectName: 'Example', ownerName: 'Owner',
  });
  const scope = { workspaceId, projectId };
  const secret = readFileSync(credentialFile, 'utf8').trim();
  host.close();
  const url = 'https://team.example.test';
  const sent: string[] = [];
  let serverInstance = await startLoopbackTeamCoordinator(server, 0, true);
  function profile(name: string) {
    const dir = join(root, name);
    mkdirSync(dir, { mode: 0o700 });
    const db = new StudioStore(join(dir, 'desktop.sqlite'));
    const device = new TeamMemberDevice(db.db);
    const picker = vi.fn<() => Promise<string | null>>().mockResolvedValue(null);
    const remote = new TeamRemoteClient(new TeamConnectionStore(dir, secure), new TeamJoinAttemptStore(dir, secure),
      async (target, options) => {
        if (typeof options?.body === 'string') sent.push(options.body);
        return fetch(String(target).replace(url, serverInstance.address), options);
      });
    return { dir, remote, db, device, picker, setup: new TeamAgentSetupService(remote, device, dir, picker) };
  }
  const owner = profile('owner'), guest = profile('developer');
  await owner.remote.connectHostedOwner({ coordinatorUrl: url, credential: secret });
  const invite = await owner.remote.inviteHostedMember({ ...scope, role: 'developer' });
  const identity = await guest.remote.beginJoin({ coordinatorUrl: url, inviteSecret: invite.inviteSecret, displayName: 'Developer' });
  const grant = { ...scope, memberId: identity.memberId, expectedRoleRevision: 0, expectedCanStartAgent: false, grant: true };
  return { root, owner, guest, scope, grant, sent, server,
    async restart() { await serverInstance.close(); serverInstance = await startLoopbackTeamCoordinator(server, 0, true); },
    async dispose() {
      owner.db.close(); guest.db.close(); await serverInstance.close();
      rmSync(root, { recursive: true, force: true });
    } };
}

it('links two private copies to the hosted empty base, survives restart and respects a revoked grant', async () => {
  const t = await fixture();
  const { owner, scope, grant, guest } = t;
  try {
    expect(await owner.setup.read(scope)).toMatchObject({ kind: 'unset', ready: false, canManage: true });
    await expect(guest.setup.prepare(scope)).rejects.toThrow('Startberechtigung');
    await expect(guest.setup.choose(scope)).rejects.toThrow('Startberechtigung');
    expect(guest.picker).not.toHaveBeenCalled();
    await expect(guest.remote.setTeamAgentStart(grant)).rejects.toThrow();
    const admin = await owner.setup.publish({ ...scope, kind: 'empty', commit: null, expectedRevision: 0 });
    expect(admin).toMatchObject({ kind: 'empty', commit: emptyTeamCommit(scope.projectId), ready: true });
    expect(await owner.remote.setTeamAgentStart(grant)).toEqual({ memberId: grant.memberId, canStartAgent: true });
    const member = await guest.setup.prepare(scope);
    expect(member.checkoutPath).not.toBe(admin.checkoutPath);
    expect(member).toMatchObject({ kind: 'empty', commit: admin.commit, canManage: false, ready: true });
    expect(readdirSync(join(t.server, 'project'))).toEqual([]);
    await t.restart();
    expect(await guest.setup.read(scope)).toEqual(member);
    expect(await owner.setup.read(scope)).toEqual(admin);
    await owner.remote.setTeamAgentStart({ ...grant, expectedCanStartAgent: true, grant: false });
    await expect(guest.setup.prepare(scope)).rejects.toThrow('Startberechtigung');
    expect((await guest.remote.workspace(scope.workspaceId)).projects[0]?.canStartAgent).toBe(false);
  } finally { await t.dispose(); }
});

it('shares only a confirmed commit, rejects stale selections and keeps the previous member folder on mismatch', async () => {
  const t = await fixture();
  const { root, owner, guest, scope, grant } = t;
  const repo = join(root, 'private-working-tree'), copy = join(root, 'member-copy');
  function git(...args: string[]) {
    return execFileSync('git', ['-c', 'core.hooksPath=disabled-hooks', '-c', 'user.name=Fixture',
      '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' }).trim();
  }
  try {
    git('init', '-q', repo);
    writeFileSync(join(repo, 'local.txt'), 'LOCAL_FILE_DO_NOT_UPLOAD');
    git('-C', repo, 'add', 'local.txt'); git('-C', repo, 'commit', '-qm', 'one');
    owner.picker.mockResolvedValue(repo);
    const selected = await owner.setup.choose({ ...scope, forPublication: true });
    expect(owner.device.checkout(scope.workspaceId, scope.projectId)).toBeNull();
    expect(selected?.ready).toBe(false);
    expect((await owner.setup.read(scope)).kind).toBe('unset');
    const request = { ...scope, kind: 'commit' as const, expectedRevision: 0, commit: selected!.localCommit };
    git('-C', repo, 'commit', '--allow-empty', '-qm', 'two');
    await expect(owner.setup.publish(request)).rejects.toThrow('lokale Stand');
    const fresh = await owner.setup.choose({ ...scope, forPublication: true });
    const saved = await owner.setup.publish({ ...request, commit: fresh!.localCommit });
    expect(saved.ready).toBe(true);
    await owner.remote.setTeamAgentStart(grant);
    expect(await guest.setup.choose(scope)).toBeNull();
    git('clone', '-q', repo, copy);
    guest.picker.mockResolvedValue(copy);
    expect((await guest.setup.choose(scope))?.ready).toBe(true);
    git('-C', repo, 'commit', '--allow-empty', '-qm', 'three');
    guest.picker.mockResolvedValue(repo);
    await expect(guest.setup.choose(scope)).rejects.toThrow('anderen Stand');
    expect((await guest.setup.read(scope)).checkoutPath).toBe(copy);
    git('-C', copy, 'commit', '--allow-empty', '-qm', 'candidate');
    owner.picker.mockResolvedValue(copy);
    await expect(owner.setup.choose(scope)).rejects.toThrow('anderen Stand');
    const candidate = await owner.setup.choose({ ...scope, forPublication: true });
    expect(candidate?.checkoutPath).toBe(copy);
    expect((await owner.setup.read(scope)).checkoutPath).toBe(repo);
    await expect(owner.setup.publish({ ...request, commit: candidate!.localCommit })).rejects.toThrow('geändert');
    expect((await owner.setup.read(scope)).checkoutPath).toBe(repo);
    expect(t.sent.join('')).not.toMatch(/private-working-tree|member-copy|local\.txt|LOCAL_FILE_DO_NOT_UPLOAD/);
    expect(t.sent.map((s) => JSON.parse(s)).filter((v) => v.kind === 'commit')).toEqual([
      { kind: 'commit', commit: fresh!.localCommit, expectedRevision: 0 },
    ]);
  } finally { await t.dispose(); }
});
