import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { installTeamProjectProfiles } from '../../src/main/team-project-profile';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, addTeamProject, createTeamMemberInvite, createTeamWorkspace,
  setTeamProjectAccess } from '../../src/main/team-workspace';
import { checkedProjectProfile, checkedProjectProfileInput, projectProfileConflict, projectProfileTaken } from '../../src/shared/team-project-profile';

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

it('shares description-only edits with readers and preserves them across legacy writes until explicitly cleared', async () => {
  const { store, scope, project, edit, remote, joinTeam, call } = await fixture();
  const reader = joinTeam('viewer');
  const description = 'A'.repeat(160);
  const change = { expectedRevision: 0, name: project.name, picture: null, description };
  const saved = await remote.projectProfile({ ...scope, change });
  expect(saved).toEqual({ projectId: scope.projectId, name: project.name, picture: null, description, revision: 1 });
  expect(await (await call(undefined, reader.credential)).json()).toEqual(saved);
  expect(store.project(scope.projectId)).toEqual(project);
  expect((await remote.workspace(scope.workspaceId)).projects[0]).not.toHaveProperty('description');
  await expect(remote.projectProfile({ ...scope, change: { ...change, expectedRevision: 1 } })).rejects.toThrow(projectProfileConflict);
  const renamed = await remote.projectProfile({ ...scope, change: { ...edit.change, expectedRevision: 1 } });
  expect(renamed).toEqual({ ...saved, name: edit.change.name, picture: edit.change.picture, revision: 2 });
  expect(await remote.projectProfile(scope)).toEqual(renamed);
  const clear = { ...scope, change: { ...edit.change, expectedRevision: 2, description: '' } };
  expect(() => checkedProjectProfile({ ...renamed, revision: 3, description: undefined }, clear)).toThrow();
  expect(await remote.projectProfile(clear)).toEqual({ ...renamed, description: '', revision: 3 });
  expect((await remote.projectProfile(scope)).description).toBe('');
});

it('upgrades an existing project profile without changing its picture or revision', async () => {
  const { store, scope, edit, remote } = await fixture();
  const previous = await remote.projectProfile(edit);
  store.db.exec('ALTER TABLE team_project_profiles DROP COLUMN description');
  installTeamProjectProfiles(store.db);
  installTeamProjectProfiles(store.db);
  expect(await remote.projectProfile(scope)).toEqual(previous);
  const change = { ...edit.change, description: 'Release notes', expectedRevision: previous.revision };
  expect(await remote.projectProfile({ ...scope, change })).toEqual({ ...previous, description: change.description, revision: 2 });
  await expect(remote.projectProfile({ ...scope, change: { ...change, description: 'Stale' } })).rejects.toThrow(projectProfileConflict);
  expect((await remote.projectProfile(scope)).description).toBe(change.description);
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
  const descriptionEdit = { ...scope, change: { name: 'Board', picture: null, expectedRevision: 0, description: 'Milestones' } };
  for (const role of ['viewer', 'editor', 'admin'] as const) {
    const user = joinTeam(role);
    expect((await call({ ...edit, expectedMemberId: user.member.id }, user.credential)).status).toBe(403);
    expect((await call({ ...descriptionEdit, expectedMemberId: user.member.id }, user.credential)).status).toBe(403);
    expect((await call(undefined, user.credential)).status).toBe(200);
    setTeamProjectAccess(store.db, owner.credential, scope.projectId, user.member.id, 'none');
    expect((await call(undefined, user.credential)).status).toBe(403);
  }
  for (const field of ['workspaceId', 'projectId', 'expectedMemberId'])
    expect((await call({ ...edit, [field]: randomUUID() })).status).toBe(403);
  expect((await call({ ...descriptionEdit, expectedMemberId: randomUUID() })).status).toBe(403);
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

const projectLabels = ['node/express.js', 'C#/.NET', 'Frontend/Backend/Infra', 'Release 24/12/2026'];

it('keeps technology combinations and valid dates readable only as complete labels', () => {
  const scope = { projectId: randomUUID(), workspaceId: randomUUID(), expectedMemberId: randomUUID() };
  for (const name of ['F#/.NET', 'react/next.js', 'UI/Backend/DevOps', 'Release 29/02/2024']) {
    const profile = { projectId: scope.projectId, name, revision: 1, picture: null };
    expect(checkedProjectProfile(profile, scope)).toEqual(profile);
    expect(() => checkedProjectProfile({ ...profile, name: name + '/notes.md' }, scope)).toThrow();
    expect(() => checkedProjectProfile({ ...profile, description: name }, scope)).toThrow();
  }
});

it.each(['React/Next.js', 'Node/Express.js', 'iOS/iPadOS/macOS', ...projectLabels])('reads and saves the project name %s', async name => {
  const { store, project, scope, remote } = await fixture();
  const { projectId, workspaceId } = scope;
  const setLegacyName = store.db.prepare('UPDATE projects SET name = ? WHERE id = ?');
  setLegacyName.run(name, projectId);
  const profile = { projectId, name, picture: null, revision: 0 };
  expect(await remote.projectProfile(scope)).toEqual(profile);
  expect((await remote.workspace(workspaceId)).projects).toMatchObject([{ id: projectId, name }]);

  setLegacyName.run(project.name, projectId);
  const change = { expectedRevision: 0, name, picture: null };
  const saved = await remote.projectProfile({ ...scope, change });
  expect(saved).toEqual({ ...profile, revision: 1 });
  expect(store.project(projectId).name).toBe(name);
  expect(await remote.projectProfile(scope)).toEqual(saved);
  expect((await remote.workspace(workspaceId)).projects).toMatchObject([{ id: projectId, name }]);
});

const privateProjectNames = [
  'docs/plan.md', 'src/app.js', 'sample/.env', 'docs/../notes', 'Src/Index.js', 'Documents/Notes.md', 'Work/API/Client',
  '../sample/notes', './draft', 'docs/sample/notes', '..\\sample\\notes', '.\\draft', 'docs\\notes',
  'C:/sample/notes', 'BLB1.' + randomUUID(),
  'src/Release 24/12/2026', 'Docs/Platform C#/.NET', 'docs/24/12/2026', '/24/12/2026', '31/04/2026', '29/02/2025', '12/13/2025', 'node/index.js', 'C#/.NET/config',
  'src/express.js', 'C#/.env', 'Frontend/Backend/config.json', 'Release 24/12/2026/notes.md',
  'node/express.js ../sample/notes', 'C#/.NET BLB1.' + randomUUID(),
  'Frontend/Backend/Infra /opt/sample/notes', 'Release 24/12/2026 api_key=' + 'x'.repeat(22),
];

it('rejects paths and access codes as project names on write and on receipt', async () => {
  const { call, scope, remote } = await fixture();
  for (const name of privateProjectNames) {
    const input = { ...scope, change: { expectedRevision: 0, name, picture: null } };
    expect(() => checkedProjectProfileInput(input, true)).toThrow();
    expect((await call(input)).status).toBe(400);
    await expect(remote.projectProfile(input)).rejects.toThrow();
    const receipt = { projectId: scope.projectId, name, picture: null, revision: 1 };
    expect(() => checkedProjectProfile(receipt, scope)).toThrow();
    expect(() => checkedProjectProfile(receipt, input)).toThrow();
  }
  expect(await remote.projectProfile(scope)).toMatchObject({ name: 'Board', revision: 0 });
});

it('hides private project names in the profile and directory until the owner explicitly renames the project', async () => {
  const { store, scope, remote } = await fixture();
  const { projectId, workspaceId } = scope;
  const setLegacyName = store.db.prepare('UPDATE projects SET name = ? WHERE id = ?');
  for (const name of privateProjectNames) {
    setLegacyName.run(name, projectId);
    expect(await remote.projectProfile(scope)).toEqual({ projectId, name: '', picture: null, revision: 0 });
    expect((await remote.workspace(workspaceId)).projects).toMatchObject([{ id: projectId, name: '[Sensitive title hidden]' }]);
    expect(store.project(projectId).name).toBe(name);
  }
  const change = { expectedRevision: 0, name: 'UI/UX', picture: null };
  expect(await remote.projectProfile({ ...scope, change })).toEqual({ projectId, name: 'UI/UX', picture: null, revision: 1 });
  expect((await remote.workspace(workspaceId)).projects).toMatchObject([{ id: projectId, name: 'UI/UX' }]);
  expect(store.project(projectId).name).toBe('UI/UX');
});

it('rejects unsafe or malformed descriptions on write and on receipt', async () => {
  const { call, scope, remote } = await fixture();
  const change = { expectedRevision: 0, name: 'Board', picture: null };
  const profile = { projectId: scope.projectId, name: 'Board', picture: null, revision: 0 };
  for (const description of [' untrimmed ', 'a'.repeat(161), 'a\nb', 'a\u2028b', 'a\u202eb', 'sk-' + 'X'.repeat(32),
    'Notes in C:\\work\\sample\\notes', 'See /opt/sample/notes', 'file:///local/notes', '~/draft', '\\\\host\\share',
    'See ../sample/notes', '.\\notes', 'See ./notes', 'See C:/work/draft', 'iOS/iPadOS/macOS', ...projectLabels]) {
    const request = { ...scope, change: { ...change, description } };
    expect((await call(request)).status).toBe(400);
    await expect(remote.projectProfile(request)).rejects.toThrow();
    expect(() => checkedProjectProfile({ ...profile, description }, scope)).toThrow();
  }
  for (const description of [null, 1])
    expect((await call({ ...scope, change: { ...change, description } })).status).toBe(400);
  expect(await remote.projectProfile(scope)).toEqual(profile);
});

it('blocks credential assignments in both shared text fields while allowing a documentation reference', async () => {
  const { call, scope, remote } = await fixture();
  const field = 'AWS_SECRET_ACCESS_KEY';
  const assignment = field + '=' + 'x'.repeat(24);
  const change = { expectedRevision: 0, name: 'Board', picture: null };
  for (const invalid of [{ description: assignment }, { name: assignment }, { description: JSON.stringify({ [field]: 'example' }) }]) {
    const input = { ...scope, change: { ...change, ...invalid } };
    expect((await call(input)).status).toBe(400);
    await expect(remote.projectProfile(input)).rejects.toThrow();
    expect(() => checkedProjectProfile({ projectId: scope.projectId, name: 'Board', picture: null, revision: 1,
      ...invalid }, scope)).toThrow();
  }
  const description = 'Document how to configure ' + field;
  expect(await remote.projectProfile({ ...scope, change: { ...change, description } })).toMatchObject({ description, revision: 1 });
});

const details = { color: 'teal', goal: 'Try the first level', standards: 'One review per change' } as const;

it('keeps the active profile with its project, including after a write from an older client', async () => {
  const { store, scope, project, remote, call, joinTeam, launch } = await fixture();
  const viewer = joinTeam('viewer');
  const columns = store.snapshot(project.id).columns;
  const change = { expectedRevision: 0, name: project.name, picture: null, details };
  const profile = await remote.projectProfile({ ...scope, change });
  expect(profile).toEqual({ projectId: project.id, name: project.name, picture: null, details, revision: 1 });
  expect(await (await call(undefined, viewer.credential)).json()).toEqual(profile);
  expect(store.project(project.id)).toEqual(project);
  expect(store.snapshot(project.id).columns).toEqual(columns);
  expect(launch).not.toHaveBeenCalled();
  expect((await remote.workspace(scope.workspaceId)).projects[0]).not.toHaveProperty('details');
  const next = { ...change, expectedRevision: 1 };
  await expect(remote.projectProfile({ ...scope, change: next })).rejects.toThrow(projectProfileConflict);
  const legacy = { name: 'New name', picture: null, expectedRevision: 1, description: 'Public notes' };
  const renamed = await remote.projectProfile({ ...scope, change: legacy });
  expect(renamed).toEqual({ ...profile, name: legacy.name, description: legacy.description, revision: 2 });
  const clear = { ...next, name: legacy.name, details: { color: 'none', goal: '', standards: '' } as const };
  await expect(remote.projectProfile({ ...scope, change: clear })).rejects.toThrow(projectProfileConflict);
  expect(await remote.projectProfile(scope)).toEqual(renamed);
  const cleared = await remote.projectProfile({ ...scope, change: { ...clear, expectedRevision: 2 } });
  expect(cleared).toEqual({ ...renamed, details: clear.details, revision: 3 });
  expect(await remote.projectProfile(scope)).toEqual(cleared);
});

it('upgrades a populated profile and fits all multilingual fields with a full-size picture', async () => {
  const { store, scope, edit, remote } = await fixture();
  const previous = await remote.projectProfile({ ...scope, change: { ...edit.change, description: 'Previous' } });
  for (const column of ['color', 'goal', 'standards']) store.db.exec('ALTER TABLE team_project_profiles DROP COLUMN ' + column);
  installTeamProjectProfiles(store.db);
  installTeamProjectProfiles(store.db);
  expect(await remote.projectProfile(scope)).toEqual(previous);
  const full = { ...details, goal: '目'.repeat(160), standards: '規'.repeat(160) };
  const change = { ...edit.change, expectedRevision: 1, name: '名'.repeat(80), description: '案'.repeat(160), details: full };
  const saved = await remote.projectProfile({ ...scope, change });
  expect(saved).toEqual({ ...previous, name: change.name, description: change.description, details: full, revision: 2 });
  expect(await remote.projectProfile(scope)).toEqual(saved);
});

it('limits project details to the owner and validates the whole receipt', async () => {
  const { scope, call, project, remote, joinTeam } = await fixture();
  const change = { name: project.name, expectedRevision: 0, picture: null, details };
  for (const role of ['viewer', 'editor', 'admin'] as const) {
    const user = joinTeam(role);
    expect((await call({ ...scope, expectedMemberId: user.member.id, change }, user.credential)).status).toBe(403);
  }
  const input = { ...scope, change };
  const saved = await remote.projectProfile(input);
  expect(saved).toMatchObject({ revision: 1, details });
  for (const replaced of [undefined, { ...details, goal: '' }, { ...details, standards: '' }, { ...details, color: 'plum' }]) {
    expect(() => checkedProjectProfile({ ...saved, details: replaced }, input)).toThrow();
  }
});

it('rejects invalid details in either direction and never passes through unsafe stored fields', async () => {
  const { store, call, scope, remote, project } = await fixture();
  const base = { name: project.name, picture: null };
  const invalid = [null, [], 42, { ...details, color: 'url(example)' }, { ...details, extra: true }, { goal: '' },
    { ...details, goal: 'two\nlines' }, { ...details, standards: 'X'.repeat(161) }, { ...details, goal: 'file:///local/notes' },
    { ...details, standards: 'See ../sample/notes' }, { ...details, goal: 'api_key=' + 'x'.repeat(22) },
    { ...details, goal: 'C#/.NET' }, { ...details, standards: 'Release 24/12/2026' }];
  for (const fields of invalid) {
    const change = { ...base, expectedRevision: 0, details: fields };
    expect((await call({ ...scope, change })).status).toBe(400);
    expect(() => checkedProjectProfileInput({ ...scope, change }, true)).toThrow();
    expect(() => checkedProjectProfile({ ...base, projectId: project.id, revision: 0, details: fields }, scope)).toThrow();
  }
  const saved = await remote.projectProfile({ ...scope, change: { ...base, expectedRevision: 0, details } });
  store.db.prepare('UPDATE team_project_profiles SET goal = ? WHERE project_id = ?').run('file:///local/notes', project.id);
  const reply = await (await call()).json();
  expect(reply).toEqual({ ...base, revision: saved.revision, projectId: project.id });
  expect(await remote.projectProfile(scope)).toEqual(reply);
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
