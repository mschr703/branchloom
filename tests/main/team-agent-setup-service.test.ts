import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { TeamAgentSetupService } from '../../src/main/team-agent-setup-service';
import * as teamCheckout from '../../src/main/team-agent-checkout';
import * as teamPacket from '../../src/main/team-receive-correction';
import { stageKey } from '../../src/main/team-review-base-local';
import { holdMemberRun, holdReview } from '../../src/main/device-runs';
import { reviewBaseMessages } from '../../src/shared/team-review-base';
import { teamTerminalMessages } from '../../src/shared/team-terminal';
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
    const connections = new TeamConnectionStore(dir, secure);
    const remote = new TeamRemoteClient(connections, new TeamJoinAttemptStore(dir, secure),
      async (target, options) => {
        if (typeof options?.body === 'string') sent.push(options.body);
        return fetch(String(target).replace(url, serverInstance.address), options);
      });
    return { dir, remote, connections, db, device, picker, setup: new TeamAgentSetupService(remote, device, dir, picker) };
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
    await expect(owner.setup.read({ ...scope, expectedMemberId: randomUUID() })).rejects.toThrow();
    await expect(owner.setup.localCheckout({ ...scope, expectedMemberId: randomUUID() })).rejects.toThrow();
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

it('keeps the previous private files untouched when the same person rejoins with a new membership', async () => {
  const t = await fixture();
  const { owner, scope, grant, guest } = t;
  try {
    await owner.setup.publish({ ...scope, kind: 'empty', commit: null, expectedRevision: 0 });
    await owner.remote.setTeamAgentStart(grant);
    const old = await guest.setup.prepare(scope);
    const draft = join(old.checkoutPath!, 'private-draft.txt');
    writeFileSync(draft, 'private draft');
    await owner.remote.revokeHostedMember({ workspaceId: scope.workspaceId, memberId: grant.memberId });
    await expect(guest.setup.localCheckout(scope)).rejects.toThrow();
    await guest.connections.remove(scope.workspaceId);
    await expect(guest.setup.read(scope)).rejects.toThrow();
    const invite = await owner.remote.inviteHostedMember({ ...scope, role: 'developer' });
    const joined = await guest.remote.beginJoin({ coordinatorUrl: invite.coordinatorUrl,
      inviteSecret: invite.inviteSecret, displayName: 'Developer' });
    expect(joined.memberId).not.toBe(grant.memberId);
    await owner.remote.setTeamAgentStart({ ...grant, memberId: joined.memberId });
    expect((await guest.setup.localCheckout(scope)).checkoutPath).toBeNull();
    expect(await guest.setup.read(scope)).toMatchObject({ checkoutPath: null, localCommit: null, ready: false });
    const current = await guest.setup.prepare(scope);
    expect(current.checkoutPath).not.toBe(old.checkoutPath);
    expect(current.localCommit).toBe(old.localCommit);
    expect(readdirSync(current.checkoutPath!)).toEqual(['.git']);
    expect(readFileSync(draft, 'utf8')).toBe('private draft');
    expect(guest.device.checkout(scope.workspaceId, scope.projectId, grant.memberId)).toBe(old.checkoutPath);
    await t.restart();
    expect(await guest.setup.read(scope)).toEqual(current);
    expect(t.sent.join('')).not.toContain('private-draft');
  } finally { await t.dispose(); }
}, 30_000);

it('checks the open folder dialog against a new team base, an occupied device and the current grant', async () => {
  const t = await fixture();
  const { owner, scope, guest, grant } = t;
  try {
    const shared = await owner.setup.publish({ ...scope, kind: 'empty', commit: null, expectedRevision: 0 });
    await owner.remote.setTeamAgentStart(grant);
    const original = (await guest.setup.prepare(scope)).checkoutPath;
    const saved = () => guest.device.checkout(scope.workspaceId, scope.projectId, grant.memberId);
    const busy = vi.fn<() => boolean | 'worker'>(() => false);
    const setup = new TeamAgentSetupService(guest.remote, guest.device, guest.dir, guest.picker, guest.db.db, busy);
    const selection = { ...scope, expectedMemberId: grant.memberId };
    const same = setup.followGuard(selection, original!);
    expect(same()).toBe(true);
    expect(setup.followGuard(scope, original!)()).toBe(false);
    expect(setup.followGuard(selection, shared.checkoutPath!)()).toBe(false);
    busy.mockReturnValue('worker');
    expect(same()).toBe(false);
    busy.mockReturnValue(false);
    let loggedIn = true;
    const watched = vi.spyOn(guest.remote, 'sessionGuard').mockImplementation(() => () => loggedIn);
    const guarded = setup.followGuard(selection, original!);
    expect(guarded()).toBe(true);
    loggedIn = false;
    expect(guarded()).toBe(false);
    watched.mockRestore();
    guest.picker.mockResolvedValue(shared.checkoutPath);
    // Stale compact UI cannot use the old pre-coordinator path to skip a revision check.
    await expect(setup.chooseLegacy(scope)).rejects.toThrow(reviewBaseMessages.changed);
    expect(saved()).toBe(original);
    const base = await guest.remote.teamAgentBase(scope);
    const after = { ...base, revision: base.revision + 1, kind: 'commit' as const, corrected: true as const };
    const read = vi.spyOn(guest.remote, 'teamAgentBase').mockResolvedValueOnce(base).mockResolvedValue(after);
    await expect(setup.choose(scope)).rejects.toThrow(reviewBaseMessages.changed);
    expect(saved()).toBe(original);
    busy.mockReturnValue(true);
    await expect(setup.choose(scope)).rejects.toThrow(teamTerminalMessages.active);
    busy.mockReturnValue('worker');
    await expect(setup.choose(scope)).rejects.toThrow(reviewBaseMessages.active);
    expect(saved()).toBe(original);
    busy.mockReturnValue(false);
    read.mockRestore();
    guest.picker.mockImplementationOnce(async () => {
      await owner.remote.setTeamAgentStart({ ...grant, expectedCanStartAgent: true, grant: false });
      return shared.checkoutPath;
    });
    await expect(setup.choose(scope)).rejects.toThrow();
    expect(saved()).toBe(original);
  } finally { await t.dispose(); }
}, 120_000);

it('rejects identity changes during folder selection and stale reads even for a refreshed credential', async () => {
  const t = await fixture();
  const { owner, scope, guest, grant } = t;
  try {
    await owner.remote.setTeamAgentStart(grant);
    const previous = (await guest.connections.get(scope.workspaceId))!;
    const replacement = (await owner.connections.get(scope.workspaceId))!;
    guest.picker.mockImplementationOnce(async () => {
      await guest.connections.save(replacement);
      return join(t.root, 'old-selection');
    });
    await expect(guest.setup.chooseLegacy(scope)).rejects.toThrow();
    expect((await guest.setup.localCheckout(scope)).checkoutPath).toBeNull();
    expect(guest.device.checkout(scope.workspaceId, scope.projectId, previous.memberId)).toBeNull();
    const before = t.sent.length;
    await expect(guest.remote.reserveMemberRun({ ...scope, cardId: randomUUID(), deviceId: guest.device.deviceId(),
      mutationId: randomUUID(), expectedRevision: 0, expectedMemberId: previous.memberId })).rejects.toThrow('account changed');
    expect(t.sent.length).toBe(before);
    await guest.connections.save(previous);
    guest.device.setCheckout(scope.workspaceId, scope.projectId, previous.memberId, join(t.root, 'private'));
    const oldWorkspace = await guest.remote.workspace(scope.workspaceId);
    vi.spyOn(guest.remote, 'workspace').mockImplementationOnce(async () => {
      await guest.connections.save({ ...previous, credential: randomBytes(32).toString('base64url') });
      return oldWorkspace;
    });
    await expect(guest.setup.localCheckout(scope)).rejects.toThrow();
    await guest.connections.save(previous);
    expect((await guest.setup.localCheckout(scope)).checkoutPath).toBe(join(t.root, 'private'));
  } finally { await t.dispose(); }
});

it('requires a current matching actor, device, card and completion receipt to reopen worktrees', async () => {
  const t = await fixture();
  const { guest, scope, grant } = t;
  try {
    const target = { ...scope, cardId: randomUUID(), runId: randomUUID() };
    const base = guest.db.worktreeBase;
    const folder = join(base, scope.projectId, target.runId);
    mkdirSync(folder, { recursive: true });
    const receipt = { ...scope, id: target.runId, actorId: grant.memberId, deviceId: guest.device.deviceId(),
      cardId: target.cardId, mutationId: randomUUID(), cardRevision: 0, baseCommit: emptyTeamCommit(scope.projectId),
      cardTitle: 'Synthetic task', state: 'succeeded' as const, createdAt: new Date().toISOString(),
      expiresAt: new Date().toISOString(), updatedAt: new Date().toISOString(), exitCode: 0,
      stopRequestedAt: null, changedPaths: [] };
    const read = vi.spyOn(guest.remote, 'memberRunForCard').mockResolvedValue(receipt);
    expect(await guest.setup.ownedWorktree(target, base)).toBe(realpathSync.native(folder));
    const mine = { ...target, expectedMemberId: grant.memberId };
    expect(await guest.setup.ownedWorktree(mine, base, 'shape.json')).toBeNull();
    read.mockResolvedValue({ ...receipt, changedPaths: ['shape.json'] });
    expect(await guest.setup.ownedWorktree(mine, base, 'shape.json')).toBe(realpathSync.native(folder));
    expect(await guest.setup.ownedWorktree({ ...mine, expectedMemberId: randomUUID() }, base, 'shape.json')).toBeNull();
    read.mockResolvedValueOnce({ ...receipt, state: 'failed', changedPaths: ['shape.json'] });
    expect(await guest.setup.ownedWorktree(mine, base, 'shape.json')).toBeNull();
    for (const mismatch of [{ id: randomUUID() }, { actorId: randomUUID() }, { deviceId: randomUUID() },
      { workspaceId: randomUUID() }, { projectId: randomUUID() }, { cardId: randomUUID() }, { state: 'running' as const }]) {
      read.mockResolvedValueOnce({ ...receipt, ...mismatch });
      expect(await guest.setup.ownedWorktree(target, base)).toBeNull();
    }
    read.mockImplementationOnce(async () => {
      await guest.connections.remove(scope.workspaceId);
      return receipt;
    });
    await expect(guest.setup.ownedWorktree(target, base)).rejects.toThrow();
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
    const actor = (await owner.remote.workspace(scope.workspaceId)).member.id;
    expect(owner.device.checkout(scope.workspaceId, scope.projectId, actor)).toBeNull();
    expect(selected?.ready).toBe(false);
    expect((await owner.setup.read(scope)).kind).toBe('unset');
    const request = { ...scope, kind: 'commit' as const, expectedRevision: 0, commit: selected!.localCommit, choiceId: selected!.choiceId };
    git('-C', repo, 'commit', '--allow-empty', '-qm', 'two');
    await expect(owner.setup.publish(request)).rejects.toThrow('lokale Stand');
    const fresh = await owner.setup.choose({ ...scope, forPublication: true });
    expect(fresh?.choiceId).toBeTruthy();
    await expect(owner.setup.publish({ ...request, commit: fresh!.localCommit })).rejects.toThrow('Git-Ordner erneut');
    await expect(owner.setup.publish({ ...request, commit: fresh!.localCommit, choiceId: undefined })).rejects.toThrow('Git-Ordner erneut');
    const saved = await owner.setup.publish({ ...request, commit: fresh!.localCommit, choiceId: fresh!.choiceId });
    expect(saved.ready).toBe(true);
    await owner.remote.setTeamAgentStart(grant);
    expect(await guest.setup.choose(scope)).toBeNull();
    git('clone', '-q', repo, copy);
    guest.picker.mockResolvedValue(copy);
    expect((await guest.setup.choose(scope))?.ready).toBe(true);
    const foreign = join(root, 'foreign-tree');
    git('init', '-q', foreign); git('-C', foreign, 'commit', '--allow-empty', '-qm', 'foreign');
    guest.picker.mockResolvedValue(foreign);
    await expect(guest.setup.choose(scope)).rejects.toThrow('anderen Stand');
    expect((await guest.setup.read(scope)).checkoutPath).toBe(copy);
    owner.picker.mockResolvedValue(foreign);
    await expect(owner.setup.choose(scope)).rejects.toThrow('anderen Stand');
    git('-C', copy, 'commit', '--allow-empty', '-qm', 'candidate');
    owner.picker.mockResolvedValue(copy);
    const candidate = await owner.setup.choose({ ...scope, forPublication: true });
    expect(candidate?.checkoutPath).toBe(copy);
    expect((await owner.setup.read(scope)).checkoutPath).toBe(repo);
    await expect(owner.setup.publish({ ...request, commit: candidate!.localCommit })).rejects.toThrow('geändert');
    expect((await owner.setup.read(scope)).checkoutPath).toBe(repo);
    expect(t.sent.join('')).not.toMatch(/private-working-tree|member-copy|foreign-tree|local\.txt|LOCAL_FILE_DO_NOT_UPLOAD/);
    expect(t.sent.map((s) => JSON.parse(s)).filter((v) => v.kind === 'commit')).toEqual([
      { kind: 'commit', commit: fresh!.localCommit, expectedRevision: 0 },
    ]);
  } finally { await t.dispose(); }
});

async function withPersonalCheckout(check: (f: {
  t: Awaited<ReturnType<typeof fixture>>; setup: TeamAgentSetupService;
  input: Parameters<TeamAgentSetupService['useLocalReviewBase']>[0];
  git: (...args: string[]) => string; path: string; repo: string; commit: string; head: string;
  selected: () => string | null;
}) => Promise<void>) {
  const t = await fixture();
  const { guest, owner, scope, grant } = t;
  const setup = new TeamAgentSetupService(guest.remote, guest.device, guest.dir, guest.picker, guest.db.db);
  const repo = join(t.root, 'team-source'), path = join(t.root, 'personal-tree');
  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=disabled-hooks', '-c', 'user.name=Fixture',
    '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: t.root, encoding: 'utf8' }).trim();
  try {
    git('init', '-q', '--template=', repo);
    git('-C', repo, 'commit', '--allow-empty', '-qm', 'team');
    owner.picker.mockResolvedValue(repo);
    const selection = (await owner.setup.choose({ ...scope, forPublication: true }))!;
    const commit = selection.localCommit!;
    const shared = await owner.setup.publish({ ...scope, kind: 'commit', expectedRevision: 0, commit, choiceId: selection.choiceId });
    await owner.remote.setTeamAgentStart(grant);
    git('clone', '-q', '--template=', repo, path);
    git('-C', path, 'commit', '--allow-empty', '-qm', 'personal');
    writeFileSync(join(path, 'private.txt'), 'staged');
    git('-C', path, 'add', '--', 'private.txt');
    writeFileSync(join(path, 'private.txt'), 'draft');
    guest.picker.mockResolvedValue(path);
    const head = git('-C', path, 'rev-parse', 'HEAD');
    expect(await setup.choose(scope)).toMatchObject({ ready: true, checkoutPath: path, localCommit: head, commit });
    const input = { ...scope, memberId: grant.memberId, commit, expectedRevision: shared.revision,
      expectedCheckout: { path, head }, confirmed: true as const };
    const selected = () => guest.device.checkout(scope.workspaceId, scope.projectId, grant.memberId);
    await check({ t, setup, input, git, path, repo, commit, head, selected });
  } finally { await t.dispose(); }
}

it.each(['permission', 'branch'] as const)('leaves the selected folder intact after a last-minute change of %s', async change => {
  await withPersonalCheckout(async ({ t: { guest, owner, grant }, setup, input, git, path, selected }) => {
    const read = guest.remote.teamAgentBase.bind(guest.remote);
    let changed = false;
    vi.spyOn(guest.remote, 'teamAgentBase').mockImplementationOnce(read).mockImplementationOnce(async (...args) => {
      const current = await read(...args);
      if (change === 'permission') {
        await owner.remote.setTeamAgentStart({ ...grant, expectedCanStartAgent: true, grant: false });
        changed = true;
      } else {
        const session = guest.remote.checkoutSession.bind(guest.remote);
        vi.spyOn(guest.remote, 'checkoutSession').mockImplementationOnce(session).mockImplementationOnce(async (...request) => {
          const result = await session(...request);
          // Simulate a user advancing the personal branch without updating their index or worktree.
          const tree = git('-C', path, 'rev-parse', 'HEAD^{tree}');
          const next = git('-C', path, 'commit-tree', tree, '-p', 'HEAD', '-m', 'local edit');
          git('-C', path, 'update-ref', 'HEAD', next, input.expectedCheckout!.head);
          changed = true;
          return result;
        });
      }
      return current;
    });
    await expect(setup.useLocalReviewBase(input)).rejects.toThrow(
      change === 'permission' ? reviewBaseMessages.denied : reviewBaseMessages.changed);
    expect(changed).toBe(true);
    expect(selected()).toBe(path);
    expect(git('-C', path, 'show', ':private.txt')).toBe('staged');
    expect(readFileSync(join(path, 'private.txt'), 'utf8')).toBe('draft');
    expect(readdirSync(join(guest.dir, 'review-bases'))).toEqual([]);
  });
}, 45_000);

it('switches only the confirmed local folder to a separate copy of the known team commit', async () => {
  await withPersonalCheckout(async ({ t, setup, input, git, path, repo, commit, head, selected }) => {
    const { guest, owner, scope, grant } = t;
    for (const expectedCheckout of [{ path: repo, head }, { path, head: commit }]) {
      await expect(setup.useLocalReviewBase({ ...input, expectedCheckout })).rejects.toThrow(reviewBaseMessages.changed);
    }
    const cardId = randomUUID();
    const free = holdMemberRun(guest.db.db, { ...scope, cardId });
    try { await expect(setup.useLocalReviewBase(input)).rejects.toThrow(reviewBaseMessages.active); }
    finally { free(); }
    const finish = holdReview(guest.db.db, { id: randomUUID(), projectId: scope.projectId, cardId, agentName: 'Check',
      look: 'test', startedAt: new Date().toISOString(), stopping: () => true });
    try { await expect(setup.useLocalReviewBase(input)).rejects.toThrow(reviewBaseMessages.active); }
    finally { finish(); }
    // A local correction worker does not always hold a metered agent slot.
    await expect(setup.useLocalReviewBase(input, () => 'worker')).rejects.toThrow(reviewBaseMessages.active);
    expect(selected()).toBe(path);
    // A shell has started while the separate folder was being prepared.
    await expect(setup.useLocalReviewBase(input, vi.fn<() => boolean>().mockReturnValueOnce(false).mockReturnValue(true)))
      .rejects.toThrow(teamTerminalMessages.active);
    expect(selected()).toBe(path);
    expect(readdirSync(join(guest.dir, 'review-bases'))).toEqual([]);

    const read = guest.remote.teamAgentBase.bind(guest.remote);
    const base = vi.spyOn(guest.remote, 'teamAgentBase').mockImplementationOnce(async (...args) => {
      const current = await read(...args);
      guest.device.setCheckout(scope.workspaceId, scope.projectId, grant.memberId, repo);
      return current;
    });
    await expect(setup.useLocalReviewBase(input)).rejects.toThrow(reviewBaseMessages.changed);
    expect(selected()).toBe(repo);
    guest.device.setCheckout(scope.workspaceId, scope.projectId, grant.memberId, path);
    const copy = await setup.useLocalReviewBase(input);
    expect(copy).toMatchObject({ ready: true, commit, localCommit: commit, revision: input.expectedRevision });
    expect(selected()).toBe(copy.checkoutPath);
    expect(copy.checkoutPath).not.toBe(path);
    expect(git('-C', copy.checkoutPath!, 'rev-parse', 'HEAD')).toBe(commit);
    expect(git('-C', copy.checkoutPath!, 'remote')).toBe('');
    expect(git('-C', path, 'rev-parse', 'HEAD')).toBe(head);
    expect(git('-C', path, 'show', ':private.txt')).toBe('staged');
    expect(readFileSync(join(path, 'private.txt'), 'utf8')).toBe('draft');
    expect((await owner.setup.read(scope)).checkoutPath).toBe(repo);
    await expect(setup.useLocalReviewBase(input)).rejects.toThrow(reviewBaseMessages.changed);

    guest.device.setCheckout(scope.workspaceId, scope.projectId, grant.memberId, path);
    base.mockImplementationOnce(async (...args) => {
      const current = await read(...args);
      await owner.remote.setTeamAgentStart({ ...grant, expectedCanStartAgent: true, grant: false });
      return current;
    });
    await expect(setup.useLocalReviewBase(input)).rejects.toThrow(reviewBaseMessages.denied);
    expect(selected()).toBe(path);
    expect(t.sent.join('')).not.toMatch(/expectedCheckout|personal-tree|private\.txt/);
  });
}, 45_000);

it('keeps a folder usable that went on, and lets the owner share its new state with one step', async () => {
  const t = await fixture();
  const { root, owner, guest, scope, grant } = t, repo = join(root, 'owner-tree'), copy = join(root, 'guest-tree');
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
  try {
    git(root, 'init', '-q', repo); git(repo, 'commit', '--allow-empty', '-qm', 'one');
    owner.picker.mockResolvedValue(repo);
    const selection = (await owner.setup.choose({ ...scope, forPublication: true }))!;
    const one = selection.localCommit!;
    await owner.setup.publish({ ...scope, kind: 'commit', expectedRevision: 0, commit: one, choiceId: selection.choiceId });
    await owner.remote.setTeamAgentStart(grant);
    git(root, 'clone', '-q', repo, copy); guest.picker.mockResolvedValue(copy); await guest.setup.choose(scope);

    git(repo, 'commit', '--allow-empty', '-qm', 'adopted');
    const adopted = git(repo, 'rev-parse', 'HEAD');
    expect(await owner.setup.read(scope)).toMatchObject({ commit: one, localCommit: adopted, ready: true });
    await expect(owner.setup.shareHead({ ...scope, commit: one })).rejects.toThrow('geändert');
    expect(await owner.setup.shareHead({ ...scope, commit: adopted })).toMatchObject({ kind: 'commit', commit: adopted, revision: 2, ready: true, checkoutPath: repo });
    // Twice changes nothing.
    expect(await owner.setup.shareHead({ ...scope, commit: adopted })).toMatchObject({ commit: adopted, revision: 2 });
    await expect(guest.setup.shareHead({ ...scope, commit: one })).rejects.toThrow('Startberechtigung');
    // The other device does not have this commit yet, so it cannot start from it.
    expect(await guest.setup.read(scope)).toMatchObject({ commit: adopted, localCommit: one, ready: false });
    git(copy, 'fetch', '-q', repo);
    expect((await guest.setup.read(scope)).ready).toBe(true);
  } finally { await t.dispose(); }
});

it('fetches a new shared state into the folder of a member with one step, and says why it is not there', async () => {
  const t = await fixture();
  const { root, owner, guest, scope, grant } = t, repo = join(root, 'owner-tree'), copy = join(root, 'guest-tree'), hub = join(root, 'hub.git');
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
  const commit = (text: string) => { writeFileSync(join(repo, 'app.txt'), text); git(repo, 'add', '.'); git(repo, 'commit', '-qm', text); return git(repo, 'rev-parse', 'HEAD'); };
  const sent = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  try {
    git(root, 'init', '-q', '--bare', '-b', 'main', hub); git(root, 'init', '-q', '-b', 'main', repo);
    const one = commit('one');
    owner.picker.mockResolvedValue(repo);
    // Without a remote nobody is told to upload anything.
    expect((await owner.setup.choose({ ...scope, forPublication: true }))!.uploaded).toBeUndefined();
    git(repo, 'remote', 'add', 'origin', hub);
    expect((await owner.setup.choose({ ...scope, forPublication: true }))!.uploaded).toBe(false);
    git(repo, 'push', '-qu', 'origin', 'main');
    const selection = (await owner.setup.choose({ ...scope, forPublication: true }))!;
    expect(selection.uploaded).toBe(true);
    await owner.setup.publish({ ...sent, kind: 'commit', expectedRevision: 0, commit: one, choiceId: selection.choiceId });
    await owner.remote.setTeamAgentStart(grant);
    git(root, 'clone', '-q', hub, copy); guest.picker.mockResolvedValue(copy);
    expect(await guest.setup.choose(scope)).toMatchObject({ ready: true });
    expect((await guest.setup.read(scope)).canFetch).toBeUndefined();

    const two = commit('two');
    expect(await owner.setup.read({ ...scope, upload: true })).toMatchObject({ localCommit: two, uploaded: false });
    expect((await owner.setup.read(scope)).uploaded).toBeUndefined();
    await owner.setup.shareHead({ ...scope, commit: two });
    writeFileSync(join(copy, 'own.txt'), 'mine');
    expect(await guest.setup.read(scope)).toMatchObject({ commit: two, ready: false, canFetch: true });
    await expect(guest.setup.fetchShared(scope)).rejects.toThrow('noch nicht hochgeladen');
    git(repo, 'push', '-q');
    expect((await owner.setup.read({ ...scope, upload: true })).uploaded).toBe(true);
    // The folder stays the one the person chose, on the commit and with the files it has.
    expect(await guest.setup.fetchShared(scope)).toMatchObject({ commit: two, localCommit: one, checkoutPath: copy, ready: true });
    expect([git(copy, 'rev-parse', 'HEAD'), git(copy, 'status', '--porcelain'), readFileSync(join(copy, 'app.txt'), 'utf8')]).toEqual([one, '?? own.txt', 'one']);
    // Nothing to do is no failure, and needs no remote.
    git(copy, 'remote', 'set-url', 'origin', join(root, 'gone.git'));
    expect((await guest.setup.fetchShared(scope)).ready).toBe(true);

    await owner.setup.shareHead({ ...scope, commit: commit('three') }); git(repo, 'push', '-q');
    await expect(guest.setup.fetchShared(scope)).rejects.toThrow('GitHub-Konto');
    git(copy, 'remote', 'remove', 'origin');
    expect((await guest.setup.read(scope)).canFetch).toBeUndefined();
    await expect(guest.setup.fetchShared(scope)).rejects.toThrow('mit keinem gemeinsamen Repository verbunden');
    await owner.remote.setTeamAgentStart({ ...grant, expectedCanStartAgent: true, grant: false });
    await expect(guest.setup.fetchShared(scope)).rejects.toThrow('Startberechtigung');
  } finally { await t.dispose(); }
}, 120_000);

it('rechecks the folder and signed-in member when the packet directory check fails', async () => {
  const t = await fixture(), { owner, scope, grant, guest } = t;
  const mine = { ...scope, expectedMemberId: grant.memberId }, commit = 'a'.repeat(40);
  const head = vi.spyOn(teamCheckout, 'readTeamCheckoutHead').mockResolvedValue(commit);
  const packet = vi.spyOn(teamPacket, 'packetDirectory');
  try {
    await owner.remote.setTeamAgentStart(grant);
    vi.spyOn(guest.remote, 'teamAgentBase').mockResolvedValue({ kind: 'commit', canManage: false, commit, revision: 3, corrected: true });
    const setup = new TeamAgentSetupService(guest.remote, guest.device, guest.dir, guest.picker, undefined, undefined,
      async () => { throw Error('A status check must not import files.'); });
    const select = (path: string) => guest.device.setCheckout(scope.workspaceId, scope.projectId, grant.memberId, path);
    select(guest.dir);
    packet.mockRejectedValueOnce(Error('folder unavailable'));
    const unchanged = await setup.read(mine);
    expect(unchanged).toMatchObject({ ready: true, checkoutPath: guest.dir });
    expect(unchanged.packetTarget).toBeUndefined();
    packet.mockImplementationOnce(async () => {
      select(join(guest.dir, 'other'));
      throw Error('folder unavailable');
    });
    await expect(setup.read(mine)).rejects.toThrow(reviewBaseMessages.changed);
    select(guest.dir);
    packet.mockImplementationOnce(async () => {
      await guest.connections.remove(scope.workspaceId);
      throw Error('folder unavailable');
    });
    await expect(setup.read(mine)).rejects.toThrow('Team access was revoked');
    expect(packet).toHaveBeenCalledTimes(3);
  } finally { packet.mockRestore(); head.mockRestore(); await t.dispose(); }
});

it('fetches a corrected commit from the chosen Git remote while protecting the stage, checkout and revoked access', async () => {
  const t = await fixture();
  const { root, owner, guest, scope, grant } = t, repo = join(root, 'upstream'), copy = join(root, 'local');
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', windowsHide: true }).trim();
  const commit = (text: string) => {
    writeFileSync(join(repo, 'app.txt'), text);
    git(repo, 'add', 'app.txt'); git(repo, 'commit', '-qm', text);
    return git(repo, 'rev-parse', 'HEAD');
  };
  try {
    await owner.remote.setTeamAgentStart(grant);
    const mine = { ...scope, expectedMemberId: grant.memberId };
    git(root, 'init', '-q', '-b', 'main', repo);
    const before = commit('one');
    git(root, 'clone', '-q', repo, copy);
    guest.device.setCheckout(scope.workspaceId, scope.projectId, grant.memberId, copy);
    const setup = new TeamAgentSetupService(guest.remote, guest.device, guest.dir, guest.picker, guest.db.db, () => 'worker');
    const base = { kind: 'commit' as const, canManage: false, commit: commit('two'), revision: 2, corrected: true as const };
    const published = vi.spyOn(guest.remote, 'teamAgentBase').mockResolvedValue(base);
    const session = await guest.remote.checkoutSession(scope.workspaceId);
    const key = stageKey({ ...scope, memberId: grant.memberId }, guest.device.deviceId(), session.fingerprint, base.commit, base.revision);
    // A prepared review on this device always takes priority over background retrieval.
    guest.db.db.prepare('INSERT INTO local_review_base_stages (id, receipt) VALUES (?, ?)').run(key, '{}');
    expect((await setup.read(mine)).canFetch).toBeUndefined();
    await expect(setup.fetchShared(mine)).rejects.toThrow(reviewBaseMessages.changed);
    expect(git(copy, 'rev-parse', 'origin/main')).toBe(before);
    guest.db.db.prepare('DELETE FROM local_review_base_stages WHERE id = ?').run(key);
    writeFileSync(join(copy, 'app.txt'), 'indexed'); git(copy, 'add', 'app.txt');
    writeFileSync(join(copy, 'app.txt'), 'draft');
    expect(await setup.read(mine)).toMatchObject({ canFetch: true, ready: false });
    expect(await setup.fetchShared(mine)).toMatchObject({ ready: true, checkoutPath: copy, localCommit: before, commit: base.commit });
    expect(git(copy, 'show', base.commit + ':app.txt')).toBe('two');
    expect(git(copy, 'rev-parse', 'HEAD')).toBe(before);
    expect(git(copy, 'show', ':app.txt')).toBe('indexed');
    expect(readFileSync(join(copy, 'app.txt'), 'utf8')).toBe('draft');
    const newer = { ...base, revision: 3, commit: commit('three') };
    published.mockImplementationOnce(async () => {
      await owner.remote.setTeamAgentStart({ ...grant, expectedCanStartAgent: true, grant: false });
      return newer;
    });
    await expect(setup.fetchShared(mine)).rejects.toThrow('Startberechtigung');
    expect(git(copy, 'rev-parse', 'origin/main')).toBe(base.commit);
  } finally { await t.dispose(); }
}, 120_000);

it('accepts every folder that has the shared state, or can fetch it, and no other', async () => {
  const t = await fixture();
  const { root, owner, guest, scope, grant } = t, repo = join(root, 'owner-tree'), hub = join(root, 'hub.git');
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
  const commit = (text: string) => { git(repo, 'commit', '--allow-empty', '-qm', text); return git(repo, 'rev-parse', 'HEAD'); };
  try {
    git(root, 'init', '-q', '--bare', '-b', 'main', hub); git(root, 'init', '-q', '-b', 'main', repo); git(repo, 'remote', 'add', 'origin', hub);
    const one = commit('one'); git(repo, 'push', '-qu', 'origin', 'main'); git(root, 'clone', '-q', hub, join(root, 'early'));
    const two = commit('two'); git(repo, 'push', '-q');
    owner.picker.mockResolvedValue(repo);
    const selection = (await owner.setup.choose({ ...scope, forPublication: true }))!;
    await owner.setup.publish({ ...scope, kind: 'commit', expectedRevision: 0, commit: two, choiceId: selection.choiceId });
    await owner.remote.setTeamAgentStart(grant);
    const three = commit('three'); git(repo, 'push', '-q'); git(root, 'clone', '-q', hub, join(root, 'late'));

    guest.picker.mockResolvedValue(join(root, 'late'));
    expect(await guest.setup.choose(scope)).toMatchObject({ commit: two, localCommit: three, ready: true });
    guest.picker.mockResolvedValue(join(root, 'early'));
    expect(await guest.setup.choose(scope)).toMatchObject({ commit: two, localCommit: one, ready: true, checkoutPath: join(root, 'early') });
    git(root, 'init', '-q', '-b', 'main', join(root, 'foreign')); git(join(root, 'foreign'), 'commit', '--allow-empty', '-qm', 'foreign');
    guest.picker.mockResolvedValue(join(root, 'foreign'));
    await expect(guest.setup.choose(scope)).rejects.toThrow(`Projektkopie mit Commit ${two.slice(0, 8)}`);
    expect((await guest.setup.read(scope)).checkoutPath).toBe(join(root, 'early'));
  } finally { await t.dispose(); }
}, 120_000);

it('looks up a file or folder for a card in the commit its runs start from, and keeps the own folder to itself', async () => {
  const t = await fixture();
  const { owner, scope } = t;
  try {
    const look = (path: string, commit?: string) => owner.setup.projectPath({ ...scope, path, commit });
    // Without a folder nobody can tell. The words of the person stay as they are.
    expect(await look('docs/plan.md', 'a'.repeat(40))).toEqual({ checked: false, path: 'docs/plan.md' });
    const path = join(t.root, 'copy');
    mkdirSync(join(path, 'docs'), { recursive: true });
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd: path, encoding: 'utf8' }).trim();
    git('init', '-q', '-b', 'main');
    writeFileSync(join(path, 'docs', 'plan.md'), 'Plan');
    git('add', '.'); git('commit', '-qm', 'one');
    const commit = git('rev-parse', 'HEAD');
    writeFileSync(join(path, 'lose.md'), 'Nur hier');
    owner.picker.mockResolvedValue(path);
    await owner.setup.chooseLegacy(scope);
    for (const file of ['docs/plan.md', 'docs/plan.md/']) expect(await look(file, commit)).toEqual({ checked: true, path: 'docs/plan.md' });
    for (const folder of ['docs', 'docs/']) expect(await look(folder, commit)).toEqual({ checked: true, path: 'docs/' });
    for (const missing of ['lose.md', 'weg/']) expect(await look(missing, commit), missing).toEqual({ checked: true, path: null });
    // This copy does not have the commit yet, or the project has none.
    for (const unknown of ['b'.repeat(40), undefined]) expect(await look('docs', unknown)).toEqual({ checked: false, path: 'docs' });
    for (const wrong of ['../x', '/etc', 'C:/x', '']) await expect(look(wrong, commit), wrong).rejects.toThrow('Invalid');
    await expect(owner.setup.projectPath({ ...scope, expectedMemberId: randomUUID(), path: 'docs', commit })).rejects.toThrow();
    expect(JSON.stringify(t.sent)).not.toMatch(/plan\.md|copy/);
  } finally { await t.dispose(); }
});

it('fixes the base of a card from the own checkout on a server without a repository', async () => {
  const t = await fixture();
  const { owner, scope } = t;
  try {
    expect(await owner.setup.baseBranches(scope)).toEqual({ checkout: false, branches: [], known: null, moved: null });
    const path = join(t.root, 'copy');
    mkdirSync(path);
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd: path, encoding: 'utf8' }).trim();
    git('init', '-q', '-b', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'one');
    git('branch', 'release/2');
    const release = git('rev-parse', 'release/2');
    git('commit', '-q', '--allow-empty', '-m', 'two');
    // Branches of runs and joint checks belong to the app. Nobody starts a card from them.
    for (const name of ['branchloom/member-1', 'branchloom/integration-1', 'branchloom/review-1', 'jarvis/card-1']) git('branch', name);
    owner.picker.mockResolvedValue(path);
    await owner.setup.chooseLegacy(scope);
    const seen = await owner.setup.baseBranches({ ...scope, base: { branch: 'release/2', commit: release } });
    expect(seen).toEqual({ checkout: true, known: true, moved: null, branches: [
      { ref: 'refs/heads/main', name: 'main', remote: false, commit: git('rev-parse', 'main') }, { ref: 'refs/heads/release/2', name: 'release/2', remote: false, commit: release }] });
    const offer = (base: { branch: string; commit: string }) => owner.setup.baseBranches({ ...scope, base });
    expect(await offer({ branch: 'release/2', commit: 'b'.repeat(40) })).toMatchObject({ known: false, moved: null });
    // The branch went on after the choice. An older copy of a branch is no news.
    expect((await offer({ branch: 'main', commit: release })).moved).toMatchObject({ ref: 'refs/heads/main', commit: git('rev-parse', 'main') });
    expect((await offer({ branch: 'release/2', commit: git('rev-parse', 'main') })).moved).toBeNull();
    await expect(owner.setup.baseBranches({ ...scope, expectedMemberId: randomUUID() })).rejects.toThrow();

    const me = (await owner.remote.workspace(scope.workspaceId)).member.id;
    const columnId = (await owner.remote.board(scope)).columns[0]!.id;
    const card = await owner.remote.createCard({ ...scope, columnId, title: 'Card', mutationId: randomUUID() } as never);
    const saved = await owner.remote.setCardBase({ ...scope, expectedMemberId: me, cardId: card.cardId, expectedRevision: 0, mutationId: randomUUID(),
      base: { branch: 'release/2', commit: release } });
    // No project base is set at all. The card brings its own.
    const run = { ...scope, cardId: card.cardId, deviceId: owner.device.deviceId(), mutationId: randomUUID() };
    const reserved = await owner.remote.reserveMemberRun({ ...run, expectedRevision: saved.revision });
    expect(reserved.run).toMatchObject({ baseCommit: release, baseBranch: 'release/2' });
    expect(await owner.remote.claimMemberRun({ ...scope, runId: reserved.run.id, deviceId: run.deviceId })).toMatchObject({ claimed: true });
    expect(JSON.stringify(t.sent)).not.toContain(path);
  } finally { await t.dispose(); }
});
