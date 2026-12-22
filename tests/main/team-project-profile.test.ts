import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, addTeamProject, createTeamMemberInvite, createTeamWorkspace,
  setTeamProjectAccess } from '../../src/main/team-workspace';
import { checkedProjectProfile, projectProfileConflict, projectProfileTaken } from '../../src/shared/team-project-profile';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from('sealed:' + value),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(7), shouldReEncrypt: false }),
};
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of cleanups.splice(0)) await close(); });

async function fixture(guard?: (id: string, revision?: string) => boolean) {
  const root = mkdtempSync(join(tmpdir(), 'shared-project-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const launch = vi.fn(() => ({ id: randomUUID() }));
  const server = new TeamCoordinatorHttp(store, launch, Date.now, undefined, null, false, guard);
  cleanups.push(async () => { await server.close(); store.close(); rmSync(root, { recursive: true, force: true }); });
  const project = store.createProject({ name: 'Board', path: root });
  const projectId = project.id;
  const owner = createTeamWorkspace(store.db, { projectId, workspaceName: 'Team', ownerName: 'Owner' });
  const workspaceId = owner.workspaceId;
  const base = await server.start();
  const connections = new TeamConnectionStore(root, secure);
  await connections.save({ workspaceId, memberId: owner.owner.id, displayName: 'Owner', role: 'owner',
    coordinatorUrl: base, credential: owner.credential });
  const remote = new TeamRemoteClient(connections, new TeamJoinAttemptStore(root, secure));
  const scope = { projectId, workspaceId, expectedMemberId: owner.owner.id };
  const edit = { ...scope, change: { expectedRevision: 0, name: 'New title', picture: 'A'.repeat(96 * 96 * 4) } };
  const joinTeam = (role: 'admin' | 'editor' | 'viewer') => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, workspaceId, role).secret, role);
  const call = (body?: unknown, credential = owner.credential, suffix = '', extra: Record<string, string> = {}) =>
    fetch(base + '/v1/projects/' + projectId + '/project-profile' + suffix, { method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(body) });
  return { store, owner, launch, scope, project, remote, edit, joinTeam, call };
}

it('publishes the shared name and bounded picture to readers while keeping the directory free of image bytes', async () => {
  const { store, project, scope, edit, remote, launch, joinTeam, call } = await fixture();
  const member = joinTeam('viewer');
  const { projectId, workspaceId } = scope;
  const columns = store.snapshot(projectId).columns;
  expect(await remote.projectProfile(scope)).toEqual({ projectId, name: 'Board', revision: 0, picture: null });
  const saved = await remote.projectProfile(edit);
  expect(saved).toEqual({ projectId, name: edit.change.name, picture: edit.change.picture, revision: 1 });
  expect(await (await call(undefined, member.credential)).json()).toEqual(saved);
  expect(store.project(projectId)).toEqual({ ...project, name: saved.name });
  expect(store.snapshot(projectId).columns).toEqual(columns);
  expect(launch).not.toHaveBeenCalled();
  const directory = await remote.workspace(workspaceId);
  expect(directory.workspaceName).toBe('Team');
  expect(directory.projects[0]).toMatchObject({ id: projectId, name: saved.name });
  expect(directory.projects[0]).not.toHaveProperty('picture');
  const cleared = await remote.projectProfile({ ...scope, change: { expectedRevision: 1, name: saved.name, picture: null } });
  expect(cleared).toEqual({ ...saved, revision: 2, picture: null });
  await expect(remote.projectProfile(edit)).rejects.toThrow(projectProfileConflict);
  expect(await remote.projectProfile(scope)).toEqual(cleared);
});

it('accepts one concurrent owner edit, rejects duplicate names in the same team, and validates the receipt', async () => {
  const { store, owner, project, edit, scope, remote, call } = await fixture();
  const path = join(project.path, 'second');
  mkdirSync(path);
  addTeamProject(store.db, owner.credential, store.createProject({ name: 'Second', path }).id);
  await expect(remote.projectProfile({ ...scope, change: { ...edit.change, name: 'SECOND' } })).rejects.toThrow(projectProfileTaken);
  const outcomes = await Promise.all([call(edit), call({ ...edit, change: { ...edit.change, name: 'Other', picture: null } })]);
  expect(outcomes.map(response => response.status).sort()).toEqual([200, 409]);
  const winner = await outcomes.find(response => response.ok)!.json();
  expect(await remote.projectProfile(scope)).toEqual(winner);
  expect(() => checkedProjectProfile({ ...winner, revision: 0 }, edit)).toThrow();
  expect(() => checkedProjectProfile({ ...winner, projectId: randomUUID() }, scope)).toThrow();
});

it('binds changes to the current owner, respects withdrawal and rejects other workspaces', async () => {
  const { store, owner, scope, edit, remote, joinTeam, call } = await fixture();
  for (const role of ['viewer', 'editor', 'admin'] as const) {
    const user = joinTeam(role);
    expect((await call({ ...edit, expectedMemberId: user.member.id }, user.credential)).status).toBe(403);
    expect((await call(undefined, user.credential)).status).toBe(200);
    setTeamProjectAccess(store.db, owner.credential, scope.projectId, user.member.id, 'none');
    expect((await call(undefined, user.credential)).status).toBe(403);
  }
  for (const field of ['workspaceId', 'projectId', 'expectedMemberId'])
    expect((await call({ ...edit, [field]: randomUUID() })).status).toBe(403);
  await expect(remote.projectProfile({ ...scope, expectedMemberId: randomUUID() })).rejects.toThrow();
  expect((await remote.projectProfile(scope)).revision).toBe(0);
});

it('rejects local paths, private content, unknown fields and malformed images without publishing them', async () => {
  const { call, scope, edit, remote } = await fixture();
  for (const invalid of [{ name: ' ' }, { name: 'A'.repeat(81) }, { name: 'sk-' + 'X'.repeat(32) },
    { name: 'file:///local/notes' }, { name: 'C:/temp/file' }, { name: 'bad\u202ename' }, { extra: 'path' },
    { picture: 'https://example.invalid' }, { picture: 'B'.repeat(96 * 96 * 4 - 1) + '=' }, { expectedRevision: -1 }]) {
    const input = { ...edit, change: { ...edit.change, ...invalid } };
    expect((await call(input)).status).toBe(400);
    await expect(remote.projectProfile(input)).rejects.toThrow();
  }
  expect((await call(scope)).status).toBe(400);
  expect((await call(edit, undefined, '?other=1')).status).toBe(400);
  expect((await call({ name: 'A'.repeat(42 * 1024) })).ok).toBe(false);
  expect((await remote.projectProfile(scope)).revision).toBe(0);
});

it('requires a new name before saving a picture over an unsupported legacy label', async () => {
  const { store, scope, edit, remote, call } = await fixture();
  const old = 'Old'.repeat(30);
  store.db.prepare('UPDATE projects SET name=? WHERE id=?').run(old, scope.projectId);
  expect((await remote.projectProfile(scope)).name).toBe('');
  expect((await call({ ...edit, change: { ...edit.change, name: '' } })).status).toBe(400);
  expect(store.project(scope.projectId).name).toBe(old);
  expect((await remote.projectProfile(edit)).name).toBe(edit.change.name);
});

it('checks the archive revision both before and after the body', async () => {
  let allowed = 0;
  const { edit, call } = await fixture((_id, revision) => revision === '2' && ++allowed < 2);
  expect((await call(edit)).status).toBe(403);
  expect((await call(edit, undefined, '', { 'x-branchloom-project-revision': '2' })).status).toBe(403);
  expect(allowed).toBe(2);
  expect(await (await call()).json()).toMatchObject({ name: 'Board', revision: 0, picture: null });
});
