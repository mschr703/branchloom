import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { resolveTeamAgentBase } from '../../src/main/team-agent-base';
import { prepareEmptyTeamCheckout, readTeamCheckoutHead } from '../../src/main/team-agent-checkout';
import { emptyTeamCommit } from '../../src/main/team-agent-seed';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { bootstrapHostedWorkspace, claimHostedTeamInvite } from '../../src/main/team-hosted-accounts';
import { addTeamProject, changeTeamMemberRole, claimTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember, setTeamProjectAccess, teamMemberHasProjectCapability, type TeamRole } from '../../src/main/team-workspace';

const grant = { grant: true, expectedRoleRevision: 0, expectedCanStartAgent: false };
const revoke = { grant: false, expectedRoleRevision: 0, expectedCanStartAgent: true };
const startPath = (memberId: string) => `members/${memberId}/agent-start`;
const publish = { kind: 'commit', commit: 'a'.repeat(40), expectedRevision: 0 };

async function fixture() {
  const data = mkdtempSync(join(tmpdir(), 'branchloom-agent-setup-'));
  const file = join(data, 'team.sqlite');
  let store = new StudioStore(file);
  let server: TeamCoordinatorHttp;
  let address: string;
  onTestFinished(async () => {
    await server?.close();
    store.close();
    rmSync(data, { recursive: true, force: true, maxRetries: 3 });
  });
  const { projectId, workspaceId, credentialFile } = bootstrapHostedWorkspace(store, {
    dataDirectory: data, workspaceName: 'Synthetic team', ownerName: 'Owner', projectName: 'Project' });
  const owner = readFileSync(credentialFile, 'utf8').trim();
  const path = store.project(projectId).path;
  const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id,
    title: 'Synthetic task', description: 'Check the base' });
  async function open(hosted = true) {
    server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, hosted);
    address = await server.start();
  }
  async function restart(hosted = true) {
    await server.close();
    store.close();
    store = new StudioStore(file);
    await open(hosted);
  }
  await open();
  function member(role: Exclude<TeamRole, 'owner'>, hosted = true) {
    const inviteSecret = createTeamMemberInvite(store.db, owner, workspaceId, role).secret;
    const credential = randomBytes(32).toString('base64url');
    const input = { credential, inviteSecret, requestId: randomUUID(), displayName: role };
    const target = hosted ? claimHostedTeamInvite(store.db, input).member : claimTeamMemberInvite(store.db, input);
    return { id: target.id, credential };
  }
  async function request(credential: string, route: string, payload?: unknown, project = projectId) {
    const response = await fetch(`${address}/v1/projects/${project}/${route}`, {
      method: payload === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return { status: response.status, body: await response.json() };
  }
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test',
    '-c', 'user.email=test@example.invalid', ...args], { cwd: path, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1' } }).trim();
  const reservation = { deviceId: randomUUID(), mutationId: randomUUID(), expectedRevision: 0 };
  const reserve = (credential: string, payload = reservation) => request(credential, `cards/${card.id}/member-runs`, payload);
  const claim = (credential: string, id: string) => request(credential, `member-runs/${id}/claim`, { deviceId: reservation.deviceId });
  return { data, projectId, path, get db() { return store.db; }, get store() { return store; },
    owner, member, restart, request, git, reserve, claim, reservation };
}

function extraProject(f: Awaited<ReturnType<typeof fixture>>, folder = 'project-' + randomUUID()) {
  const path = join(f.data, folder);
  mkdirSync(path, { recursive: true });
  return f.store.createProject({ name: 'Additional project', path });
}

it('allows a registered hosted project its own owner-managed base across restarts', async () => {
  const f = await fixture();
  const extra = extraProject(f);
  const disabled = { kind: 'unset', commit: null, revision: 0, canManage: false };
  expect(resolveTeamAgentBase(f.store, extra.id, true, true)).toEqual(disabled);
  addTeamProject(f.db, f.owner, extra.id, true);
  const viewer = f.member('viewer');
  const read = (credential: string) => f.request(credential, 'agent-base', undefined, extra.id);
  expect(await read(f.owner)).toEqual({ status: 200, body: { ...disabled, canManage: true } });
  expect((await read(viewer.credential)).status).toBe(403);
  setTeamProjectAccess(f.db, f.owner, extra.id, viewer.id, 'read');
  expect(await read(viewer.credential)).toEqual({ status: 200, body: disabled });
  expect((await f.request(viewer.credential, 'agent-base', publish, extra.id)).status).toBe(403);
  const commit = emptyTeamCommit(extra.id);
  const saved = { kind: 'empty', commit, revision: 1, canManage: true };
  expect(await f.request(f.owner, 'agent-base', { kind: 'empty', commit, expectedRevision: 0 }, extra.id))
    .toEqual({ status: 200, body: saved });
  await f.restart(false);
  expect((await read(f.owner)).body).toEqual(disabled);
  await f.restart();
  expect((await read(f.owner)).body).toEqual(saved);
  expect((await f.request(f.owner, 'agent-base')).body).toEqual({ ...disabled, canManage: true });
  const card = f.store.createCard({ projectId: extra.id, columnId: f.store.snapshot(extra.id).columns[0]!.id,
    title: 'Additional task', description: 'Check the base' });
  expect(await f.request(f.owner, `cards/${card.id}/member-runs`, f.reservation, extra.id))
    .toMatchObject({ status: 201, body: { run: { baseCommit: commit, state: 'reserved' } } });
  expect(readdirSync(extra.path)).toEqual([]);
});

it('rejects unhosted teams, malformed directory names and nested project directories', async () => {
  const f = await fixture();
  const local = extraProject(f);
  createTeamWorkspace(f.db, { workspaceName: 'Local', projectId: local.id, ownerName: 'Local owner' });
  expect(resolveTeamAgentBase(f.store, local.id, true, true).canManage).toBe(false);
  for (const folder of ['project-other', 'project-' + randomUUID() + '-copy',
    'project-00000000-0000-1000-8000-000000000000', 'project-00000000-0000-4000-0000-000000000000',
    join('nested', 'project-' + randomUUID())]) {
    const extra = extraProject(f, folder);
    addTeamProject(f.db, f.owner, extra.id, true);
    expect((await f.request(f.owner, 'agent-base', publish, extra.id)).status).toBe(403);
  }
});

it('requires a real coordinator directory and an active hosted owner for additional projects', async () => {
  const f = await fixture();
  const extra = extraProject(f);
  addTeamProject(f.db, f.owner, extra.id, true);
  expect(resolveTeamAgentBase(f.store, extra.id, true, true).canManage).toBe(true);
  const aliases = mkdtempSync(join(tmpdir(), 'branchloom-agent-alias-'));
  onTestFinished(() => rmSync(aliases, { recursive: true, force: true, maxRetries: 3 }));
  const link = join(aliases, 'linked-data');
  symlinkSync(f.data, link, 'junction');
  const linked = new StudioStore(join(link, 'team.sqlite'));
  try {
    expect(resolveTeamAgentBase(linked, extra.id, true, true).canManage).toBe(false);
  } finally { linked.close(); }
  f.db.prepare('UPDATE hosted_accounts SET disabled_at = ?').run(new Date().toISOString());
  expect(resolveTeamAgentBase(f.store, extra.id, true, true).canManage).toBe(false);
});

it('disables a saved hosted base after a Git marker or a directory link appears', async () => {
  const f = await fixture();
  const extra = extraProject(f);
  addTeamProject(f.db, f.owner, extra.id, true);
  expect((await f.request(f.owner, 'agent-base', publish, extra.id)).status).toBe(200);
  const disabled = () => expect(resolveTeamAgentBase(f.store, extra.id, true, true))
    .toEqual({ kind: 'unset', commit: null, revision: 0, canManage: false });
  for (const marker of [join(extra.path, '.git'), join(extra.path, 'HEAD'), join(f.data, 'HEAD')]) {
    writeFileSync(marker, 'unreadable repository');
    disabled();
    unlinkSync(marker);
  }
  const target = join(f.data, 'moved-project');
  renameSync(extra.path, target);
  symlinkSync(target, extra.path, 'junction');
  disabled();
  expect((await f.request(f.owner, 'agent-base', { ...publish, expectedRevision: 1 }, extra.id)).status).toBe(403);
});

it('publishes only the project-specific empty SHA and persists it without touching project files', async () => {
  const f = await fixture();
  const viewer = f.member('viewer');
  const admin = f.member('admin');
  const sentinel = join(f.path, 'sample.txt');
  writeFileSync(sentinel, 'synthetic local file');
  const commit = emptyTeamCommit(f.projectId);
  const initial = { kind: 'unset', commit: null, revision: 0, canManage: true };
  expect(await f.request(f.owner, 'agent-base')).toEqual({ status: 200, body: initial });
  expect((await f.reserve(f.owner)).status).toBe(409);
  expect((await f.request(admin.credential, 'agent-base', publish)).status).toBe(403);
  expect((await f.request(viewer.credential, 'agent-base', publish)).status).toBe(403);
  expect((await f.request(f.owner, 'agent-base?path=x')).status).toBe(400);
  for (const fields of [{ kind: 'host' }, { kind: 'empty', commit: emptyTeamCommit(randomUUID()) },
    { path: '/private' }, { commit: 'f'.repeat(41) }, { commit: '0'.repeat(40) }, { commit: null },
    { expectedRevision: '0' }, { expectedRevision: -1 }, { expectedRevision: 0.1 }]) {
    expect((await f.request(f.owner, 'agent-base', { ...publish, ...fields })).status).toBe(400);
  }
  const body = { kind: 'empty', commit, revision: 1, canManage: true };
  expect(await f.request(f.owner, 'agent-base', { kind: 'empty', commit, expectedRevision: 0 })).toEqual({ status: 200, body });
  expect((await f.request(f.owner, 'agent-base', publish)).status).toBe(409);
  await f.restart();
  expect(await f.request(viewer.credential, 'agent-base')).toEqual({ status: 200, body: { ...body, canManage: false } });
  setTeamProjectAccess(f.db, f.owner, f.projectId, viewer.id, 'none');
  expect((await f.request(viewer.credential, 'agent-base')).status).toBe(403);
  expect(readdirSync(f.path)).toEqual(['sample.txt']);
  expect(readFileSync(sentinel, 'utf8')).toBe('synthetic local file');
});

it('locks the hosted base from reservation through dispatch and execution, then permits a reviewed change', async () => {
  const f = await fixture();
  const developer = f.member('developer');
  const credential = developer.credential;
  const commit = emptyTeamCommit(f.projectId);
  const update = () => f.request(f.owner, 'agent-base', { ...publish, expectedRevision: 1 });
  const withdraw = () => f.request(f.owner, startPath(developer.id), revoke);
  const locked = { status: 423, body: { error: 'Team agent start permission is locked while this member has an active run.' } };
  await f.request(f.owner, 'agent-base', { kind: 'empty', commit, expectedRevision: 0 });
  expect((await f.reserve(credential)).status).toBe(403);
  expect(await f.request(f.owner, startPath(developer.id), grant)).toEqual({
    status: 200, body: { memberId: developer.id, canStartAgent: true } });
  const reserved = await f.reserve(credential);
  expect(reserved).toMatchObject({ status: 201, body: { run: { baseCommit: commit, state: 'reserved' } } });
  const id = reserved.body.run.id;
  expect((await update()).status).toBe(423);
  expect(await withdraw()).toEqual(locked);
  await f.restart();
  expect(await f.reserve(credential)).toMatchObject({ status: 200, body: { repeated: true, run: { id, baseCommit: commit } } });
  expect(await f.claim(credential, id)).toMatchObject({ status: 200, body: { claimed: true, run: { baseCommit: commit } } });
  expect((await update()).status).toBe(423);
  expect(await withdraw()).toEqual(locked);
  const report = (state: string) => f.request(credential, `member-runs/${id}/report`,
    { deviceId: f.reservation.deviceId, state, ...(state === 'succeeded' && { exitCode: 0 }) });
  expect((await report('running')).status).toBe(200);
  expect((await update()).status).toBe(423);
  const other = f.member('editor');
  expect((await f.request(f.owner, startPath(other.id), grant)).status).toBe(200);
  expect((await f.request(f.owner, startPath(other.id), revoke)).status).toBe(200);
  expect(await withdraw()).toEqual(locked);
  expect((await report('succeeded')).status).toBe(200);
  expect(await withdraw()).toEqual({ status: 200, body: { memberId: developer.id, canStartAgent: false } });
  expect((await f.reserve(credential, { ...f.reservation, mutationId: randomUUID() })).status).toBe(403);
  expect(await update()).toEqual({ status: 200, body: { kind: 'commit', commit: publish.commit, revision: 2, canManage: true } });
  expect(await f.reserve(f.owner, { ...f.reservation, mutationId: randomUUID() }))
    .toMatchObject({ status: 201, body: { run: { baseCommit: publish.commit } } });
});

it('allows revocation in another project and after expiry without limiting immediate membership revocation', async () => {
  const f = await fixture();
  const member = f.member('developer');
  const route = startPath(member.id);
  const otherPath = join(f.data, 'other');
  mkdirSync(otherPath);
  const other = f.store.createProject({ name: 'Other', path: otherPath });
  addTeamProject(f.db, f.owner, other.id);
  await f.request(f.owner, 'agent-base', publish);
  expect((await f.request(f.owner, route, grant)).status).toBe(200);
  const reserved = await f.reserve(member.credential);
  expect(reserved.status).toBe(201);
  expect((await f.request(f.owner, route, grant, other.id)).status).toBe(200);
  expect((await f.request(f.owner, route, revoke, other.id)).status).toBe(200);
  expect((await f.request(f.owner, route, revoke)).status).toBe(423);
  f.db.prepare('UPDATE team_member_runs SET expires_at = ? WHERE id = ?').run(new Date(0).toISOString(), reserved.body.run.id);
  expect((await f.request(f.owner, route, revoke)).status).toBe(200);
  expect(f.db.prepare('SELECT state FROM team_member_runs WHERE id = ?').get(reserved.body.run.id)).toEqual({ state: 'expired' });
  expect((await f.request(f.owner, route, grant)).status).toBe(200);
  const fresh = await f.reserve(member.credential, { ...f.reservation, mutationId: randomUUID() });
  expect(fresh.status).toBe(201);
  revokeTeamMember(f.db, f.owner, member.id);
  expect((await f.claim(member.credential, fresh.body.run.id)).status).toBe(401);
});

it('checks owner, target role, effective edit access, active account and both comparisons for a narrow grant', async () => {
  const f = await fixture();
  const editor = f.member('editor');
  const admin = f.member('admin');
  const route = startPath(editor.id);
  expect((await f.request(admin.credential, route, grant)).status).toBe(403);
  for (const target of [admin, f.member('viewer'), f.member('developer', false)]) {
    expect((await f.request(f.owner, startPath(target.id), grant)).status).toBe(403);
  }
  for (const fields of [{ grant: 1 }, { expectedRoleRevision: -1 }, { expectedCanStartAgent: 'false' },
    { capability: 'share_result' }, { projectId: f.projectId }]) {
    expect((await f.request(f.owner, route, { ...grant, ...fields })).status).toBe(400);
  }
  setTeamProjectAccess(f.db, f.owner, f.projectId, editor.id, 'read');
  expect((await f.request(f.owner, route, grant)).status).toBe(403);
  setTeamProjectAccess(f.db, f.owner, f.projectId, editor.id, 'edit');
  changeTeamMemberRole(f.db, { credential: f.owner, memberId: editor.id, role: 'developer',
    expectedRevision: 0, mutationId: randomUUID() });
  expect((await f.request(f.owner, route, grant)).status).toBe(409);
  const current = { ...grant, expectedRoleRevision: 1 };
  expect((await f.request(f.owner, route, current)).status).toBe(200);
  expect((await f.request(f.owner, route, current)).status).toBe(409);
  expect(f.db.prepare('SELECT project_id, member_id, capability FROM team_project_capability_grants').all())
    .toEqual([{ project_id: f.projectId, member_id: editor.id, capability: 'start_agent' }]);
  expect(teamMemberHasProjectCapability(f.db, editor.id, f.projectId, 'share_result')).toBe(false);
  const otherPath = join(f.data, 'other');
  mkdirSync(otherPath);
  const other = f.store.createProject({ name: 'Other', path: otherPath });
  addTeamProject(f.db, f.owner, other.id);
  expect(teamMemberHasProjectCapability(f.db, editor.id, other.id, 'start_agent')).toBe(false);
  expect((await f.request(f.owner, 'agent-base', publish, other.id)).status).toBe(403);
  expect(await f.request(f.owner, route, { ...revoke, expectedRoleRevision: 1 }))
    .toEqual({ status: 200, body: { memberId: editor.id, canStartAgent: false } });
  revokeTeamMember(f.db, f.owner, editor.id);
  expect((await f.request(f.owner, route, current)).status).toBe(403);
  expect((await f.request(editor.credential, 'agent-base')).status).toBe(401);
  const disabled = f.member('developer');
  f.db.prepare('UPDATE hosted_accounts SET disabled_at = ? WHERE id = (SELECT hosted_account_id FROM team_members WHERE id = ?)')
    .run(new Date().toISOString(), disabled.id);
  expect((await f.request(f.owner, startPath(disabled.id), grant)).status).toBe(403);
});

it('expires abandoned reservations before a base change and rejects stale claims without reopening the old slot', async () => {
  const f = await fixture();
  await f.request(f.owner, 'agent-base', publish);
  const id = (await f.reserve(f.owner)).body.run.id;
  f.db.prepare('UPDATE team_member_runs SET expires_at = ? WHERE id = ?').run(new Date(0).toISOString(), id);
  const next = { ...publish, commit: 'c'.repeat(64), expectedRevision: 1 };
  expect((await f.request(f.owner, 'agent-base', next)).status).toBe(200);
  expect(await f.claim(f.owner, id)).toMatchObject({ status: 200, body: { claimed: false, run: { state: 'expired' } } });
  const fresh = await f.reserve(f.owner, { ...f.reservation, mutationId: randomUUID() });
  expect(fresh).toMatchObject({ status: 201, body: { run: { baseCommit: next.commit } } });
  f.db.prepare('UPDATE team_project_agent_bases SET base_commit = ? WHERE project_id = ?').run(publish.commit, f.projectId);
  expect((await f.claim(f.owner, fresh.body.run.id)).status).toBe(409);
});

it('recognizes a real checkout through the Windows short path and the native Git root', async () => {
  const f = await fixture();
  // Windows runners often provide an 8.3 TEMP. Ask Windows for the alias of this fixture only.
  const alias = process.platform === 'win32'
    ? execFileSync('cmd.exe', ['/d', '/u', '/c', 'for %I in (.) do @echo %~fsI'],
      { cwd: f.data, windowsHide: true, encoding: 'utf16le' }).trim()
    : f.data;
  const workspace = randomUUID(); const project = randomUUID();
  const member = randomUUID();
  const checkout = await prepareEmptyTeamCheckout(alias, workspace, project, member);
  expect(await prepareEmptyTeamCheckout(f.data, workspace, project, member)).toBe(checkout);
  const original = join(alias, relative(realpathSync.native(f.data), checkout));
  expect(await readTeamCheckoutHead(original)).toBe(emptyTeamCommit(project));
  const local = f.store.createProject({ name: 'Local', path: original });
  addTeamProject(f.db, f.owner, local.id);
  expect((await f.request(f.owner, 'agent-base', undefined, local.id)).body)
    .toEqual({ kind: 'host', commit: emptyTeamCommit(project), revision: 0, canManage: false });
  symlinkSync(join(checkout, '.git'), join(f.path, '.git'), 'junction');
  await expect(readTeamCheckoutHead(f.path)).rejects.toThrow(/Verknüpfung/);
  expect((await f.request(f.owner, 'agent-base')).body)
    .toEqual({ kind: 'unset', commit: null, revision: 0, canManage: false });
});

it('migrates a pre-setup database, retaining a genuine Git reservation and checking live HEAD on each claim', async () => {
  const f = await fixture();
  f.git('init', '-q');
  f.git('commit', '--allow-empty', '-qm', 'initial');
  const commit = f.git('rev-parse', 'HEAD');
  const host = { kind: 'host', commit, revision: 0, canManage: false };
  expect(await f.request(f.owner, 'agent-base')).toEqual({ status: 200, body: host });
  expect((await f.request(f.owner, 'agent-base', publish)).status).toBe(403);
  const first = await f.reserve(f.owner);
  expect(first).toMatchObject({ status: 201, body: { run: { baseCommit: commit } } });
  // Recreate the legacy layout, before both revision checks and the protection view existed.
  f.db.exec('DROP VIEW team_protected_result_runs; DROP TABLE team_project_agent_bases; ALTER TABLE team_member_runs DROP COLUMN base_revision');
  await f.restart(false);
  expect(f.db.prepare('SELECT * FROM team_project_agent_bases').all()).toEqual([]);
  expect(f.db.prepare('SELECT base_revision FROM team_member_runs').get()).toEqual({ base_revision: 0 });
  expect(f.db.prepare('SELECT run_id FROM team_protected_result_runs WHERE run_id=?').get(first.body.run.id)).toBeUndefined();
  expect(await f.request(f.owner, 'agent-base')).toEqual({ status: 200, body: host });
  expect((await f.request(f.owner, 'agent-base', publish)).status).toBe(403);
  const id = first.body.run.id;
  f.git('commit', '--allow-empty', '-qm', 'changed');
  expect((await f.claim(f.owner, id)).status).toBe(409);
  f.git('checkout', '--detach', '-q', commit);
  expect(await f.claim(f.owner, id)).toMatchObject({ status: 200, body: { claimed: true, run: { baseCommit: commit } } });
  await f.restart();
  expect(f.db.pragma('foreign_key_check')).toEqual([]);
});

it('keeps an existing hosted base disabled for local coordinators, unborn repositories, gitfiles and dangling links', async () => {
  const f = await fixture();
  await f.request(f.owner, 'agent-base', publish);
  const assertLocked = async () => {
    expect(await f.request(f.owner, 'agent-base'))
      .toEqual({ status: 200, body: { kind: 'unset', commit: null, revision: 0, canManage: false } });
    expect((await f.request(f.owner, 'agent-base', { ...publish, expectedRevision: 1 })).status).toBe(403);
    expect((await f.reserve(f.owner)).status).toBe(409);
  };
  await f.restart(false);
  await assertLocked();
  await f.restart();
  const marker = join(f.path, '.git');
  writeFileSync(marker, 'gitdir: ./missing');
  await assertLocked();
  unlinkSync(marker);
  f.git('init', '-q');
  await assertLocked();
  const target = join(f.data, 'old-repository');
  renameSync(marker, target);
  symlinkSync(target, marker, 'junction');
  renameSync(target, join(f.data, 'moved'));
  await assertLocked();
});

it('rejects a parent Git checkout and resolves only the project root even with inherited Git overrides', async () => {
  const f = await fixture();
  f.git('-C', f.data, 'init', '-q');
  f.git('-C', f.data, 'commit', '--allow-empty', '-qm', 'parent');
  const parent = f.git('-C', f.data, 'rev-parse', 'HEAD');
  const unavailable = { kind: 'unset', commit: null, revision: 0, canManage: false };
  expect((await f.request(f.owner, 'agent-base')).body).toEqual(unavailable);
  expect((await f.request(f.owner, 'agent-base', publish)).status).toBe(403);
  expect((await f.reserve(f.owner)).status).toBe(409);
  await f.restart(false);
  expect((await f.request(f.owner, 'agent-base')).body).toEqual(unavailable);
  expect((await f.reserve(f.owner)).status).toBe(409);
  f.git('init', '-q');
  f.git('commit', '--allow-empty', '-qm', 'project');
  const commit = f.git('rev-parse', 'HEAD');
  expect(commit).not.toBe(parent);
  onTestFinished(() => vi.unstubAllEnvs());
  vi.stubEnv('GIT_DIR', join(f.data, '.git'));
  vi.stubEnv('GIT_WORK_TREE', f.path);
  vi.stubEnv('GIT_OBJECT_DIRECTORY', join(f.data, '.git', 'objects'));
  expect((await f.request(f.owner, 'agent-base')).body).toEqual({ kind: 'host', commit, revision: 0, canManage: false });
  const reserved = await f.reserve(f.owner);
  expect(reserved).toMatchObject({ status: 201, body: { run: { baseCommit: commit } } });
  await f.restart();
  expect(await f.claim(f.owner, reserved.body.run.id)).toMatchObject({ status: 200, body: { claimed: true, run: { baseCommit: commit } } });
});

it('never accepts a new host repository in place of a hosted reservation even when the commit matches', async () => {
  const f = await fixture();
  f.git('init', '-q');
  f.git('commit', '--allow-empty', '-qm', 'same commit');
  const commit = f.git('rev-parse', 'HEAD');
  const marker = join(f.path, '.git');
  const saved = join(f.data, 'repository');
  renameSync(marker, saved);
  expect((await f.request(f.owner, 'agent-base', { ...publish, commit })).status).toBe(200);
  const id = (await f.reserve(f.owner)).body.run.id;
  renameSync(saved, marker);
  expect((await f.request(f.owner, 'agent-base')).body).toEqual({ kind: 'host', commit, revision: 0, canManage: false });
  expect((await f.claim(f.owner, id)).status).toBe(409);
});
