import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { setProjectRunPause, PROJECT_PAUSE_MESSAGE } from '../../src/main/project-pause';
import { prepareEmptyTeamCheckout } from '../../src/main/team-agent-checkout';
import { emptyTeamCommit } from '../../src/main/team-agent-seed';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { bootstrapHostedWorkspace, claimHostedTeamInvite } from '../../src/main/team-hosted-accounts';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { collectManagerProof } from '../../src/main/team-manager-check';
import { TeamMemberDevice, memberWorktreeDestination } from '../../src/main/team-member-device';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { authenticateTeamMember, createTeamMemberInvite, revokeTeamMember, setTeamProjectAccess } from '../../src/main/team-workspace';
import { TeamJointService, checkedJointOverview } from '../../src/main/team-joint-service';
import { disjointPaths, jointFiles, jointPath } from '../../src/main/team-joint-files';

const git = (root: string, ...args: string[]) =>
  execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' }).trim();

async function fixture(useCheck = true) {
  const root = mkdtempSync(join(tmpdir(), 'bl-joint-'));
  const serverStore = new StudioStore(join(root, 'team.sqlite'));
  const { workspaceId, projectId, credentialFile } = bootstrapHostedWorkspace(serverStore, {
    dataDirectory: root, workspaceName: 'Workspace', projectName: 'Project', ownerName: 'Owner' });
  const credential = readFileSync(credentialFile, 'utf8').trim();
  const project = { workspaceId, projectId };
  const ownerId = authenticateTeamMember(serverStore.db, credential).id;
  const token = randomBytes(32).toString('base64url');
  const inviteSecret = createTeamMemberInvite(serverStore.db, credential, workspaceId, 'developer').secret;
  const guestId = claimHostedTeamInvite(serverStore.db, { inviteSecret, requestId: randomUUID(), credential: token,
    displayName: 'Developer' }).member.id;
  const stores: StudioStore[] = [];
  let now = Date.now();
  const server = new TeamCoordinatorHttp(serverStore, undefined, () => now, undefined, null, true);
  onTestFinished(async () => {
    await server.close();
    stores.forEach(s => s.close());
    serverStore.close();
    rmSync(root, { force: true, recursive: true, maxRetries: 6 });
  });
  const coordinatorUrl = await server.start();
  function profile(memberId: string, password: string) {
    const remote = new TeamRemoteClient({
      get: async () => ({ workspaceId, coordinatorUrl, memberId, credential: password }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
    const home = mkdtempSync(join(root, 'profile-'));
    const store = new StudioStore(join(home, 'client.sqlite'));
    stores.push(store);
    const device = new TeamMemberDevice(store.db);
    const open = vi.fn(async (_path: string) => '');
    const service = () => new TeamJointService(store.db, remote, device, store.worktreeBase, home, open);
    return { remote, memberId, home, device, store, service, local: service(), open };
  }
  const owner = profile(ownerId, credential), guest = profile(guestId, token);
  const scope = { ...project, memberId: ownerId };
  await owner.remote.saveTeamAgentBase({ ...project, kind: 'empty', commit: emptyTeamCommit(projectId), expectedRevision: 0 });
  await owner.remote.setTeamAgentStart({ ...project, memberId: guestId, grant: true, expectedRoleRevision: 0, expectedCanStartAgent: false });
  const grant = (grant = true) =>
    owner.remote.setTeamResultSharing({ ...scope, targetId: guestId, grant, expectedRoleRevision: 0 });
  const columns = serverStore.snapshot(projectId).columns;
  const column = (name: string) => columns.find(c => c.name === name)!.id;
  const columnId = column('Executing');
  if (useCheck) await owner.remote.saveTeamMemberReviewRoute({ ...scope, enabled: true, expectedRevision: 0,
    columns: { sourceColumnId: columnId, targetColumnId: column('Review') } });
  const create = (title: string) => serverStore.createCard({ projectId, title, columnId, description: '' }).id;
  const a = create('Shop'), b = create('Inventory');
  const check = { kind: 'json-fields' as const, mappingFile: 'shop.json', recordsFile: 'inventory.json',
    mappingCardId: a, recordsCardId: b };
  const { group } = await owner.remote.saveTeamCoordination({ ...project, cardId: a, cardIds: [a, b], groupId: null,
    agreement: 'Read inventory in the shop.', expectedRevision: 0, expectedCards: { [a]: 0, [b]: 0 },
    expectedMessages: 0, check: useCheck ? check : undefined });
  const request = { ...scope, groupId: group!.id, revision: group!.revision };
  const guestRequest = { ...request, memberId: guestId };
  async function complete(user: typeof owner, cardId: string, name: string, body: string) {
    const deviceId = user.device.deviceId();
    const { run, coordination } = await user.remote.reserveMemberRun({ ...project, deviceId, cardId,
      mutationId: randomUUID(), expectedRevision: 0, coordinationVersion: 1 });
    const target = { ...project, deviceId, runId: run.id };
    await user.remote.claimMemberRun({ ...target, coordination });
    await user.remote.reportMemberRun({ ...target, state: 'running' });
    const directory = memberWorktreeDestination(user.store.worktreeBase, projectId, run.id);
    mkdirSync(directory, { recursive: true });
    const file = join(directory, name);
    writeFileSync(file, body);
    user.local.record(run, coordination!, [name]);
    const managerProof = useCheck ? collectManagerProof({ check, cardId, groupId: group!.id, revision: group!.revision,
      worktreePath: directory, changedPaths: [name] })! : undefined;
    await user.remote.reportMemberRun({ ...target, state: 'succeeded', exitCode: 0, changedPaths: [name], managerProof });
    const input = { ...request, memberId: user.memberId, runId: run.id, cardId };
    const prepare = async () => {
      const { selection, digest, approval } = await user.local.preview(input);
      return { ...input, selection, digest, approval, confirmed: true as const };
    };
    return { file, directory, body, run, input, prepare, share: async () => user.local.confirm(await prepare()) };
  }
  const shop = await complete(owner, a, 'shop.json', '{"field":"units"}');
  const inventory = await complete(guest, b, 'inventory.json', '[{"units":7},{"units":0}]');
  async function both() {
    await grant();
    await inventory.share();
    const overview = await shop.share();
    return { ...request, fingerprint: overview.fingerprint!, confirmed: true as const };
  }
  async function checkout() {
    const folder = await prepareEmptyTeamCheckout(owner.home, workspaceId, projectId, ownerId);
    owner.device.setCheckout(workspaceId, projectId, ownerId, folder);
    return folder;
  }
  return { root, project, owner, guest, ownerId, guestId, request, guestRequest, grant, shop, inventory, both,
    checkout, serverStore, credential, advance: (ms: number) => { now += ms; } };
}

it('assembles two approved files on the exact Git base and reopens the verified snapshot across restart', async () => {
  const f = await fixture();
  const original = await f.checkout();
  writeFileSync(join(original, 'unrelated.txt'), 'private local change');
  const build = await f.both();
  expect(build.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  const result = await f.owner.local.build(build);
  expect(result.fieldTest).toMatchObject({ passed: true, fields: 1, rows: 2 });
  expect(result.files).toHaveLength(2);
  expect(result.files.find(row => row.path === 'inventory.json')?.excerpt).toBe(f.inventory.body);
  expect(f.owner.open).not.toHaveBeenCalled();
  expect((await f.guest.local.overview(f.guestRequest)).report).toBeUndefined();
  await expect(f.owner.local.publish({ ...build, commit: 'a'.repeat(40) })).rejects.toThrow();
  await expect(f.guest.local.publish({ ...build, memberId: f.guestId, commit: result.commit })).rejects.toThrow();
  const published = await f.owner.local.publish({ ...build, commit: result.commit });
  expect(published.report).toMatchObject({ commit: result.commit, checkedAt: result.builtAt, outcome: 'fields-passed' });
  expect((await f.guest.local.overview(f.guestRequest)).report).toEqual(published.report);
  expect(JSON.stringify(published.report)).not.toContain('units');
  expect(await f.owner.local.publish({ ...build, commit: result.commit })).toEqual(published);
  const restarted = f.owner.service();
  const same = await restarted.build(build);
  expect(same).toEqual(result);
  expect(await restarted.open({ ...build, commit: result.commit })).toBe(true);
  const path = f.owner.open.mock.calls[0]![0];
  expect(git(path, 'rev-parse', 'HEAD')).toBe(result.commit);
  expect(git(path, 'rev-list', '--parents', '-1', 'HEAD').split(' ')).toEqual([
    result.commit, ...result.contributions.map(row => row.commit)]);
  for (const [i, parent] of result.contributions.entries()) {
    expect(git(path, 'rev-parse', parent.commit + '^')).toBe(result.baseCommit);
    expect(git(path, 'ls-tree', '--name-only', parent.commit)).toBe(i ? 'inventory.json' : 'shop.json');
  }
  expect(git(path, 'status', '--porcelain')).toBe('');
  expect(git(path, 'remote')).toBe('');
  expect(existsSync(join(path, 'unrelated.txt'))).toBe(false);
  expect(git(original, 'rev-parse', 'HEAD')).toBe(result.baseCommit);
  expect(readFileSync(join(original, 'unrelated.txt'), 'utf8')).toBe('private local change');
  expect(readdirSync(f.shop.directory)).toEqual(['shop.json']);
  expect(readdirSync(f.inventory.directory)).toEqual(['inventory.json']);
  writeFileSync(join(path, 'inventory.json'), '[]');
  await expect(restarted.open({ ...build, commit: result.commit })).rejects.toThrow('verändert');
  const fresh = await restarted.build(build);
  expect(fresh.fieldTest?.passed).toBe(true);
  expect(readFileSync(join(path, 'inventory.json'), 'utf8')).toBe('[]');
  await f.grant(false);
  expect((await f.owner.local.overview(f.request)).report).toBeUndefined();
  await expect(restarted.open({ ...build, commit: fresh.commit })).rejects.toThrow();
  expect(f.owner.open).toHaveBeenCalledTimes(1);
}, 60_000);

it('requires a separate grant, revalidates the run-end digest and spends a preview token only once', async () => {
  const f = await fixture();
  await expect(f.inventory.prepare()).rejects.toThrow('Freigabe');
  await expect(f.guest.remote.setTeamResultSharing({ ...f.guestRequest, targetId: f.guestId, grant: true,
    expectedRoleRevision: 0 })).rejects.toMatchObject({ status: 403 });
  expect(await f.grant()).toBe(true);
  await expect(f.grant()).rejects.toThrow();
  const preflight = await f.inventory.prepare();
  expect(f.serverStore.db.prepare('SELECT * FROM team_joint_contributions').all()).toEqual([]);
  writeFileSync(f.inventory.file, '[{"units":77}]');
  await expect(f.guest.local.confirm(preflight)).rejects.toThrow('Laufende');
  writeFileSync(f.inventory.file, f.inventory.body);
  await expect(f.guest.local.confirm(preflight)).rejects.toThrow();
  const checked = await f.inventory.prepare();
  await expect(f.guest.local.confirm({ ...checked, confirmed: false as true })).rejects.toThrow();
  const overview = await f.inventory.share();
  expect(overview.fingerprint).toBeNull();
  expect(JSON.stringify(overview)).not.toContain('units');
  const own = overview.parts.find(p => p.actorId === f.guestId)!;
  await f.guest.local.withdraw({ ...f.inventory.input, digest: own.digest!, selection: overview.selection, generation: own.generation, confirmed: true });
  expect(f.serverStore.db.prepare('SELECT * FROM team_joint_contributions').all()).toEqual([]);
});

it('prevents a developer from downloading even a known complete selection and scopes the grant to the owner', async () => {
  const f = await fixture();
  const build = await f.both();
  const view = await f.guest.local.overview(f.guestRequest);
  const actor = await f.guest.remote.checkoutSession(f.project.workspaceId);
  await expect(f.guest.remote.jointResult(f.guestRequest, { action: 'publish', confirmed: true, fingerprint: build.fingerprint,
    selection: view.selection, outcome: 'fields-passed', checkedAt: new Date().toISOString(), commit: 'a'.repeat(40) }, actor))
    .rejects.toMatchObject({ status: 403 });
  await expect(f.guest.remote.jointResult(f.guestRequest, { action: 'collect', confirmed: true, fingerprint: build.fingerprint,
    selection: view.selection }, actor)).rejects.toMatchObject({ status: 403 });
  await expect(f.owner.local.overview(f.guestRequest)).rejects.toThrow();
  await expect(f.guest.local.build({ ...build, memberId: f.guestId })).rejects.toThrow();
  const other = { ...f.request, revision: 2 };
  await expect(f.owner.local.overview(other)).rejects.toThrow();
  await expect(f.owner.local.overview({ ...f.request, projectId: randomUUID() })).rejects.toThrow();
  await expect(f.owner.local.overview({ ...f.request, groupId: randomUUID() })).rejects.toThrow();
  await expect(f.owner.local.overview({ ...f.request, memberId: randomUUID() })).rejects.toThrow();
  expect(f.guest.open).not.toHaveBeenCalled();
});

it('rejects a payload with another file, path, digest, member or device before persisting anything', async () => {
  const f = await fixture();
  await f.grant();
  const input = await f.inventory.prepare();
  const actor = await f.guest.remote.checkoutSession(f.project.workspaceId);
  const file = { path: 'inventory.json', data: Buffer.from(f.inventory.body).toString('base64') };
  const upload = { ...input, generation: 0, action: 'share', deviceId: f.guest.device.deviceId(), files: [file] };
  const mutations = [
    { files: [{ ...file, path: 'other.json' }] }, { files: [{ ...file, data: null }] },
    { files: [{ ...file, data: Buffer.from('[]').toString('base64') }] },
    { digest: 'c'.repeat(64) }, { selection: 'a'.repeat(64) }, { confirmed: false },
    { runId: randomUUID() }, { runId: f.shop.run.id, cardId: f.shop.run.cardId }, { deviceId: randomUUID() },
  ];
  for (const patch of mutations) {
    await expect(f.guest.remote.jointResult(f.guestRequest, { ...upload, ...patch }, actor)).rejects.toThrow();
  }
  expect(f.serverStore.db.prepare('SELECT * FROM team_joint_contributions').all()).toEqual([]);
  const first = await f.guest.remote.jointResult(f.guestRequest, upload, actor);
  expect(await f.guest.remote.jointResult(f.guestRequest, upload, actor)).toEqual(first);
  expect(f.serverStore.db.prepare('SELECT digest FROM team_joint_contributions').all()).toEqual([{ digest: input.digest }]);
});

it('expires contributions and cannot turn an old approval into a different run', async () => {
  const f = await fixture();
  await f.both();
  f.advance(86_400_000);
  const status = await f.owner.local.overview(f.request);
  expect(status.fingerprint).toBeNull();
  expect(status.parts.every(part => !part.sharedAt)).toBe(true);
  await f.shop.share();
  expect(f.serverStore.db.prepare('SELECT actor_id FROM team_joint_contributions').all()).toEqual([{ actor_id: f.ownerId }]);
  const approval = await f.inventory.prepare();
  f.serverStore.db.prepare('UPDATE cards SET next_step = ? WHERE id = ?').run('Changed agreement.', f.inventory.input.cardId);
  await expect(f.guest.local.confirm(approval)).rejects.toThrow();
  await expect(f.owner.local.overview(f.request)).rejects.toThrow();
});

it('invalidates access after withdrawal, pause and revocation without rerunning a check', async () => {
  const f = await fixture();
  const previous = await f.both();
  const overview = await f.guest.local.overview(f.guestRequest);
  const part = overview.parts.find(row => row.actorId === f.guestId)!;
  await f.guest.local.withdraw({ ...f.inventory.input, selection: overview.selection, digest: part.digest!, generation: part.generation, confirmed: true });
  await expect(f.owner.local.build(previous)).rejects.toThrow();
  await f.inventory.share();
  const actor = await f.owner.remote.checkoutSession(f.project.workspaceId);
  const request = { action: 'collect', confirmed: true, selection: overview.selection, fingerprint: previous.fingerprint };
  setProjectRunPause(f.serverStore, { projectId: f.project.projectId, paused: true });
  await expect(f.owner.remote.jointResult(f.request, request, actor)).rejects.toThrow();
  setProjectRunPause(f.serverStore, { projectId: f.project.projectId, paused: false });
  revokeTeamMember(f.serverStore.db, f.credential, f.guestId);
  await expect(f.owner.remote.jointResult(f.request, request, actor)).rejects.toThrow();
  expect(f.serverStore.db.prepare('SELECT 1 FROM team_joint_contributions WHERE actor_id = ?').get(f.guestId)).toBeUndefined();
});

it('also permits non-JSON agreements but never reports a functional test without an agreed check', async () => {
  const f = await fixture(false);
  await f.checkout();
  const build = await f.both();
  const result = await f.owner.local.build(build);
  expect(result.fieldTest).toBeNull();
  const published = await f.owner.local.publish({ ...build, commit: result.commit });
  expect(published.report?.outcome).toBe('assembled');
  expect(result.files).toHaveLength(2);
}, 35_000);

it('rejects hard links, stale previews and changed checkout sessions', async () => {
  const f = await fixture();
  const pending = await f.shop.prepare();
  vi.spyOn(f.owner.remote, 'checkoutSession').mockImplementationOnce(async () => ({
    memberId: f.ownerId, fingerprint: 'wrong' }));
  await expect(f.owner.local.confirm(pending)).rejects.toThrow();
  linkSync(f.shop.file, join(f.root, 'outside'));
  await expect(f.shop.prepare()).rejects.toThrow('Verknüpfungen');
});

it('checks the response against its actual scope and recomputes the receipt fingerprint', async () => {
  const f = await fixture();
  await f.both();
  const view = await f.owner.local.overview(f.request);
  for (const change of [{ revision: 0 }, { memberId: f.guestId }, { groupId: randomUUID() }, { owner: 1 },
    { fingerprint: 'c'.repeat(64) }, { selection: null }, { parts: [view.parts[0], view.parts[0]] },
    { check: { ...view.check, recordsFile: '../secret.json' } }]) {
    expect(() => checkedJointOverview({ ...view, ...change }, f.request)).toThrow();
  }
  expect(checkedJointOverview({ ...view, debug: 'private' }, f.request)).not.toHaveProperty('debug');
});

it.each(['../secrets.txt', 'AppData/profile.json', '.git/config', 'a:stream', 'a/.env', 'a\\b', 'NUL.ts',
  'test/CON', 'folder/.cache/x', 'src/a. ', 'file.lnk', 'Desktop.ini', 'x/publish.cmd', 'file\u202e.json'])(
  'rejects unsafe review path %s', path => expect(jointPath(path)).toBe(false));

it('refuses case aliases, structural conflicts, binary data and disguised secrets', () => {
  expect(disjointPaths(['app/x', 'App/y'])).toBe(false);
  expect(disjointPaths(['a', 'a/sub'])).toBe(false);
  expect(disjointPaths(['b/c', 'b'])).toBe(false);
  expect(disjointPaths(['a.ts', 'A.ts'])).toBe(false);
  expect(disjointPaths(['a/b.ts', 'a/c.ts'])).toBe(true);
  for (const text of ['BLC' + '1.' + 'x'.repeat(43), 'abc\0binary', 'a'.repeat(256 * 1024 + 1)]) {
    expect(() => jointFiles([{ path: 'a', data: Buffer.from(text).toString('base64') }])).toThrow();
  }
  expect(() => jointFiles([{ path: 'x', data: 'invalid' }])).toThrow();
  expect(() => jointFiles([{ path: 'x', data: 'AA==', other: 'ignored' }])).toThrow();
  expect(() => jointFiles([{ path: 'x', data: Buffer.from([255]).toString('base64') }])).toThrow();
});

it('does not revive a contribution after the owner temporarily limits project access', async () => {
  const f = await fixture();
  await f.both();
  setTeamProjectAccess(f.serverStore.db, f.credential, f.project.projectId, f.guestId, 'read');
  setTeamProjectAccess(f.serverStore.db, f.credential, f.project.projectId, f.guestId, 'edit');
  const current = await f.owner.local.overview(f.request);
  expect(current.fingerprint).toBeNull();
  expect(current.parts.find(p => p.actorId === f.guestId)).toMatchObject({ generation: 1, digest: null });
});

it('does not let late network retries publish or remove a later contribution with the same bytes', async () => {
  const f = await fixture();
  await f.grant();
  const preflight = await f.inventory.prepare();
  const actor = await f.guest.remote.checkoutSession(f.project.workspaceId);
  const old = { ...preflight, generation: 0, deviceId: f.guest.device.deviceId() };
  const upload = { ...old, action: 'share', files: [{ path: 'inventory.json', data: Buffer.from(f.inventory.body).toString('base64') }] };
  const remote = (body: Record<string, unknown>) => f.guest.remote.jointResult(f.guestRequest, body, actor);
  await remote(upload);
  await remote({ ...old, action: 'withdraw' });
  await expect(remote(upload)).rejects.toThrow();
  const shared = await f.inventory.share();
  expect(shared.parts[1]?.generation).toBe(1);
  await expect(remote({ ...old, action: 'withdraw' })).rejects.toThrow();
  expect(await f.guest.local.overview(f.guestRequest)).toEqual(shared);
});

it.each(['card', 'base'])('requires the original %s revision even when the visible content matches', async kind => {
  const f = await fixture();
  await f.both();
  if (kind === 'card') f.serverStore.db.prepare('UPDATE cards SET content_revision = content_revision + 2 WHERE id = ?')
    .run(f.shop.run.cardId);
  else f.serverStore.db.prepare('UPDATE team_project_agent_bases SET revision = revision + 2 WHERE project_id = ?')
    .run(f.project.projectId);
  await expect(f.owner.local.overview(f.request)).rejects.toThrow();
});

it('allows withdrawal while a project is paused and prevents opening or preparing an old preview', async () => {
  const f = await fixture();
  const build = await f.both();
  setProjectRunPause(f.serverStore, { projectId: f.project.projectId, paused: true });
  const status = await f.owner.local.overview(f.request);
  const mine = status.parts.find(part => part.actorId === f.ownerId)!;
  await expect(f.owner.local.build(build)).rejects.toThrow(PROJECT_PAUSE_MESSAGE);
  await f.owner.local.withdraw({ ...f.shop.input, selection: status.selection, digest: mine.digest!,
    generation: mine.generation, confirmed: true });
  expect((await f.owner.local.overview(f.request)).fingerprint).toBeNull();
});

it('requires a new local review after taking back a grant before the first upload', async () => {
  const f = await fixture();
  await f.grant();
  const approval = await f.inventory.prepare();
  await f.grant(false);
  await f.grant(true);
  await expect(f.guest.local.confirm(approval)).rejects.toThrow();
  expect(f.serverStore.db.prepare('SELECT * FROM team_joint_contributions').all()).toEqual([]);
  expect((await f.inventory.share()).parts[1]?.digest).toBe(approval.digest);
});

it('prepares once when the last person shares, without opening a folder or running member code', async () => {
  const f = await fixture();
  await f.checkout();
  await f.grant();
  const view = await f.shop.share();
  const input = { ...f.request, generations: view.parts.map(part => part.generation), selection: view.selection, confirmed: true as const };
  await expect(f.guest.local.schedule({ ...input, memberId: f.guestId })).rejects.toThrow();
  expect((await f.owner.local.schedule(input)).state).toBe('waiting');
  await f.owner.local.watch.tick();
  expect(await f.owner.local.watchState(f.request)).toMatchObject({ state: 'waiting' });
  const complete = await f.inventory.share();
  const requests = vi.spyOn(f.owner.remote, 'jointResult');
  await Promise.all([f.owner.local.watch.tick(), f.owner.local.watch.tick()]);
  await f.owner.local.watch.tick();
  expect(await f.owner.local.watchState(f.request)).toMatchObject({ state: 'completed', fingerprint: complete.fingerprint });
  const read = { ...f.request, fingerprint: complete.fingerprint!, confirmed: true as const, localOnly: true as const };
  const existing = await f.owner.local.build(read);
  expect(await f.owner.service().build(read)).toEqual(existing);
  const folders = readdirSync(join(f.owner.home, 'joint-previews'));
  expect(folders).toHaveLength(1);
  writeFileSync(join(f.owner.home, 'joint-previews', folders[0]!, 'inventory.json'), '[]');
  await expect(f.owner.local.build(read)).rejects.toThrow('lokale Vorschau');
  expect(readdirSync(join(f.owner.home, 'joint-previews'))).toHaveLength(1);
  expect(requests.mock.calls.filter(([, body]) => body.action === 'collect')).toHaveLength(1);
  expect(f.owner.open).not.toHaveBeenCalled();
}, 35_000);

// Use the coordinator's publication endpoint with a synthetic receipt. No checkout is needed to test retention.
async function reportSelection(f: Awaited<ReturnType<typeof fixture>>) {
  const { owner, request } = f;
  const view = await owner.local.overview(request);
  const actor = await owner.remote.checkoutSession(request.workspaceId);
  await owner.remote.jointResult(request, { action: 'publish', confirmed: true, selection: view.selection,
    fingerprint: view.fingerprint, commit: 'a'.repeat(40), checkedAt: new Date().toISOString(),
    outcome: view.check ? 'fields-passed' : 'assembled' }, actor);
  const published = await owner.local.overview(request);
  expect(published.report?.commit).toBe('a'.repeat(40));
  return published;
}

it.each(['card', 'date', 'base', 'reservation', 'local run'])('purges the entire reported selection on a new %s', async change => {
  const f = await fixture();
  await f.both();
  const previous = await reportSelection(f);
  const { db } = f.serverStore;
  const id = f.shop.run.cardId;
  const other = f.serverStore.createCard({ projectId: f.project.projectId, columnId: f.serverStore.card(id).columnId, title: 'Unrelated' });
  f.serverStore.updateCard({ id: other.id, title: 'Still unrelated' });
  db.prepare('UPDATE cards SET content_revision = content_revision WHERE id = ?').run(id);
  expect(await f.owner.local.overview(f.request)).toEqual(previous);
  if (change === 'card') f.serverStore.updateCard({ id, title: 'A new requirement' });
  if (change === 'date') f.serverStore.updateCard({ id, plannedDueDate: '2031-02-01' });
  if (change === 'base') await f.owner.remote.saveTeamAgentBase({ ...f.project, kind: 'empty',
    commit: previous.baseCommit, expectedRevision: 1 });
  if (change === 'reservation') await f.owner.remote.reserveMemberRun({ ...f.project, cardId: id,
    deviceId: f.owner.device.deviceId(), mutationId: randomUUID(), expectedRevision: 1, coordinationVersion: 1 });
  if (change === 'local run') db.prepare(`INSERT INTO team_manager_runs (run_id, origin, group_id, revision, card_id)
    VALUES (?, 'local', ?, ?, ?)`).run(randomUUID(), f.request.groupId, f.request.revision, id);
  expect(db.prepare('SELECT 1 FROM team_joint_contributions').all()).toEqual([]);
  expect(db.prepare('SELECT 1 FROM team_joint_reports').all()).toEqual([]);
  expect(db.prepare('SELECT generation FROM team_joint_versions').all()).toEqual([{ generation: 1 }, { generation: 1 }]);
});

it('preserves approvals after automatic Review moves on upgrade, including a nonzero consent generation', async () => {
  const { installTeamCoordination } = await import('../../src/main/team-coordination');
  const f = await fixture();
  await f.both();
  await f.grant(false);
  await f.grant();
  await f.inventory.share();
  const published = await reportSelection(f);
  const { db } = f.serverStore;
  expect(db.prepare('SELECT committed_revision FROM team_member_review_candidates').all())
    .toEqual([{ committed_revision: 1 }, { committed_revision: 1 }]);
  db.exec('DROP TRIGGER clear_joint_run');
  installTeamCoordination(db);
  installTeamCoordination(db);
  expect(await f.owner.local.overview(f.request)).toEqual(published);
});

it('removes old uploads on upgrade without erasing the report for the replacement run', async () => {
  const { installTeamCoordination } = await import('../../src/main/team-coordination');
  const f = await fixture(false);
  await f.both();
  const { db } = f.serverStore;
  // An older schema retained the previous run's files until the daily expiry.
  db.exec(`DROP TRIGGER clear_joint_run; DROP TRIGGER clear_joint_reservation; DROP TRIGGER advance_joint_consent;
    CREATE TRIGGER advance_joint_consent AFTER DELETE ON team_joint_contributions BEGIN
      DELETE FROM team_joint_reports WHERE group_id = OLD.group_id;
    END;`);
  const { owner, project } = f;
  const deviceId = owner.device.deviceId(), cardId = f.shop.run.cardId;
  const { run, coordination } = await owner.remote.reserveMemberRun({ ...project, deviceId, cardId,
    mutationId: randomUUID(), expectedRevision: 0, coordinationVersion: 1 });
  const target = { ...project, deviceId, runId: run.id };
  await owner.remote.claimMemberRun({ ...target, coordination });
  await owner.remote.reportMemberRun({ ...target, state: 'running' });
  const directory = memberWorktreeDestination(owner.store.worktreeBase, project.projectId, run.id);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'shop.json'), '{}');
  owner.local.record(run, coordination!, ['shop.json']);
  await owner.remote.reportMemberRun({ ...target, state: 'succeeded', exitCode: 0, changedPaths: ['shop.json'] });
  const preview = await owner.local.preview({ ...f.request, cardId, runId: run.id });
  await owner.local.confirm({ ...preview, confirmed: true });
  await f.inventory.share();
  const current = await reportSelection(f);
  expect(db.prepare('SELECT 1 FROM team_joint_contributions').all()).toHaveLength(3);
  installTeamCoordination(db);
  expect(db.prepare('SELECT selection FROM team_joint_contributions').all()).toEqual(
    [{ selection: current.selection }, { selection: current.selection }]);
  expect(db.prepare('SELECT generation FROM team_joint_versions WHERE run_id = ?').get(f.shop.run.id)).toEqual({ generation: 1 });
  expect(await owner.local.overview(f.request)).toEqual(current);
  f.advance(86_400_000);
  expect((await owner.local.overview(f.request)).report).toBeUndefined();
  expect(db.prepare('SELECT 1 FROM team_joint_reports').get()).toBeUndefined();
});

it('hints at the same report on both cards until the first share expires, even before the next purge', async () => {
  const f = await fixture();
  await f.checkout();
  await f.grant();
  await f.inventory.share();
  f.advance(45_000);
  const scope = await f.shop.share();
  const build = { ...f.request, fingerprint: scope.fingerprint!, confirmed: true as const };
  const hints = async () => (await f.guest.remote.board(f.project)).cards.map(card => card.coordination?.reportSharedAt);
  expect(await hints()).toEqual([undefined, undefined]);
  const result = await f.owner.local.build(build);
  const { report } = await f.owner.local.publish({ ...build, commit: result.commit });
  expect(report?.sharedAt).toBeTruthy();
  expect(await hints()).toEqual([report!.sharedAt, report!.sharedAt]);
  f.advance(86_400_000 - 45_000);
  expect(await hints()).toEqual([undefined, undefined]);
}, 40_000);

it('lets the same member withdraw their exact share from another device without authorizing another upload', async () => {
  const f = await fixture();
  await f.both();
  const view = await f.guest.local.overview(f.guestRequest);
  const part = view.parts.find(row => row.actorId === f.guestId)!;
  const deviceId = randomUUID();
  await f.guest.remote.jointResult(f.guestRequest, { action: 'withdraw', selection: view.selection, generation: part.generation,
    runId: part.runId, cardId: part.cardId, digest: part.digest, deviceId, confirmed: true }, await f.guest.remote.checkoutSession(f.project.workspaceId));
  const next = await f.owner.local.overview(f.request);
  expect(next.fingerprint).toBeNull();
  expect(next.parts.find(row => row.actorId === f.guestId)).toMatchObject({ generation: part.generation + 1, digest: null });
  expect(next.parts.find(row => row.actorId === f.ownerId)?.digest).toBeTruthy();
}, 30_000);
