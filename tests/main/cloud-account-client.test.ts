import { TeamRemoteAccessDeniedError, TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { randomBytes, randomUUID } from 'node:crypto';
import { it, expect, vi } from 'vitest';
import { cloudAccountOrigin, CloudAccountClient } from '../../src/main/cloud-account-client';
import { checkedCoordinatorUrl, teamCoordinatorTransport, type TeamConnectionSecret, type TeamConnectionStore } from '../../src/main/team-connection-store';
import { makeTeamInviteCode, readTeamInviteCode } from '../../src/shared/team-invite-code';
import { memberGithubDiffers, memberGithubMissing } from '../../src/shared/account-github';

const origin = 'https://cloud.example.org';
const secret = () => randomBytes(32).toString('base64url');

function fixture() {
  const identity = { username: 'Dev_123', password: secret() };
  const inviteCode = makeTeamInviteCode(origin + '/cloud', secret());
  const member = { id: randomUUID(), displayName: identity.username, workspaceId: randomUUID(), role: 'developer', revokedAt: null };
  const issued = { credential: secret(), member, accountId: randomUUID(), expiresAt: new Date(Date.now() + 60_000).toISOString() };
  let saved: TeamConnectionSecret | null = null;
  const store = {
    list: async () => saved ? [saved] : [],
    get: async () => saved,
    save: vi.fn(async (value: TeamConnectionSecret) => {
      saved = value;
      const { credential: _, ...safe } = value;
      return safe;
    }),
    remove: vi.fn(async () => { saved = null; }),
  };
  const request = vi.fn(async (_url: string, _args: RequestInit) => Response.json(issued));
  const client = new CloudAccountClient(store as unknown as TeamConnectionStore, origin, request as unknown as typeof fetch);
  return { client, request, store, identity, issued, inviteCode };
}

it('only requests compact codes on hosted project invitations and rejects malformed replies', async () => {
  const { store, client, identity, request, issued } = fixture();
  await client.connect(identity);
  const remote = new TeamRemoteClient(store as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, request as unknown as typeof fetch);
  const input = { workspaceId: issued.member.workspaceId, projectId: randomUUID(), role: 'editor' as const };
  const invitation = { inviteId: randomUUID(), projectId: input.projectId, secret: secret(), expiresAt: issued.expiresAt };
  const shortCode = 'WXYZ-0123-4567-89AB';
  request.mockResolvedValueOnce(Response.json({ ...invitation, shortCode }));
  expect((await remote.inviteHostedMember(input)).shortCode).toBe(shortCode);
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/v1/projects/' + input.projectId + '/invitations',
    expect.objectContaining({ headers: expect.objectContaining({ 'X-Branchloom-Invite': 'compact-v1' }), redirect: 'error' }));
  request.mockResolvedValueOnce(Response.json(invitation));
  expect((await remote.inviteHostedMember(input)).shortCode).toBeUndefined();
  request.mockResolvedValueOnce(Response.json({ ...invitation, shortCode: 'not-a-code' }));
  await expect(remote.inviteHostedMember(input)).rejects.toThrow('invalid invitation');
  const saved = await store.get();
  await store.save({ ...saved!, coordinatorUrl: 'https://local.example.org' });
  request.mockResolvedValueOnce(Response.json({ ...invitation, shortCode }));
  await expect(remote.inviteHostedMember(input)).rejects.toThrow('invalid invitation');
  expect(new Headers(request.mock.lastCall?.[1].headers).has('X-Branchloom-Invite')).toBe(false);
});

it('checks and redeems compact codes only at the configured service', async () => {
  const { client, request, identity, issued } = fixture();
  const inviteCode = 'WXYZ-0123-4567-89AB';
  const preview = { workspaceName: 'Team', projectName: 'One', role: 'developer', expiresAt: issued.expiresAt };
  await expect(client.previewInvitation('https://elsewhere.test/' + inviteCode)).rejects.toThrow('CLOUD_INVALID');
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(Response.json(preview));
  expect(await client.previewInvitation(inviteCode)).toEqual(preview);
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/invitations/preview', expect.objectContaining({
    redirect: 'error', body: JSON.stringify({ inviteCode }),
  }));
  await client.connect({ ...identity, inviteCode });
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/register', expect.objectContaining({
    credentials: 'omit', redirect: 'error', body: JSON.stringify({ ...identity, inviteCode }),
  }));
});

const compactCode = ['WXYZ', '0123', '4567', '89AB'].join('-');

it('says before joining that an invitation is for planning only, and refuses an implausible one', async () => {
  const { client, request, issued } = fixture();
  const preview = { workspaceName: 'Team', projectName: 'One', role: 'developer', expiresAt: issued.expiresAt };
  for (const change of [{ planningOnly: true }, { planningOnly: true, githubRequired: false }, { githubRequired: true }]) {
    request.mockResolvedValueOnce(Response.json({ ...preview, ...change, inviteId: 'internal' }));
    expect(await client.previewInvitation(compactCode)).toEqual({ ...preview, ...change });
  }
  for (const change of [{ planningOnly: false }, { role: 'admin', planningOnly: true }, { githubRequired: 'yes' }]) {
    request.mockResolvedValueOnce(Response.json({ ...preview, ...change }));
    await expect(client.previewInvitation(compactCode)).rejects.toThrow(/^CLOUD_UNAVAILABLE$/);
  }
});

it.each(['workspaceName', 'projectName'])('refuses compact code echoes in %s without exposing them', async field => {
  const { client, request, store, issued } = fixture();
  const preview = { workspaceName: 'Team', projectName: 'Bookshop', role: 'editor', expiresAt: issued.expiresAt };
  for (const echo of [compactCode, compactCode.toLowerCase(), compactCode.replaceAll('-', ''),
    compactCode.toLowerCase().replaceAll('-', ''), compactCode.replaceAll('-', ' ')]) {
    request.mockResolvedValueOnce(Response.json({ ...preview, [field]: 'Project ' + echo + ' archive' }));
    await expect(client.previewInvitation(compactCode)).rejects.toThrow(/^CLOUD_UNAVAILABLE$/);
  }
  expect(store.save).not.toHaveBeenCalled();
});

it('does not send an invitation as a public username', async () => {
  const { client, identity, request, store } = fixture();
  for (const username of [compactCode, 'Dev_' + compactCode.toLowerCase().replaceAll('-', '')]) {
    await expect(client.connect({ ...identity, username, inviteCode: compactCode })).rejects.toThrow(/^CLOUD_INVALID$/);
  }
  expect(request).not.toHaveBeenCalled();
  expect(store.save).not.toHaveBeenCalled();
});

it('refuses a compact owner preview while preserving owner activation and normal sign-in', async () => {
  const { client, request, identity, issued, inviteCode, store } = fixture();
  const preview = { workspaceName: 'Team', projectName: 'One', role: 'owner', expiresAt: issued.expiresAt };
  request.mockResolvedValueOnce(Response.json(preview));
  await expect(client.previewInvitation(compactCode)).rejects.toThrow(/^CLOUD_UNAVAILABLE$/);
  expect(store.save).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(Response.json(preview));
  await expect(client.previewInvitation(inviteCode)).resolves.toEqual(preview);
  const owner = { ...issued, member: { ...issued.member, role: 'owner' } };
  request.mockResolvedValueOnce(Response.json(owner));
  await expect(client.connect({ ...identity, inviteCode })).resolves.toMatchObject({ role: 'owner' });
  request.mockResolvedValueOnce(Response.json(owner));
  await expect(client.connect(identity)).resolves.toMatchObject({ role: 'owner' });
  expect(request.mock.lastCall?.[0]).toBe(origin + '/cloud/login');
});

it.each(['register', 'rejoin'])('rejects and logs out an owner session from a compact %s response', async route => {
  const { client, request, identity, store, issued } = fixture();
  request.mockResolvedValueOnce(Response.json({ ...issued, member: { ...issued.member, role: 'owner' } }))
    .mockResolvedValueOnce(Response.json({ ok: true }));
  await expect(client.connect({ ...identity, inviteCode: compactCode, rejoin: route === 'rejoin' }))
    .rejects.toThrow(/^CLOUD_UNAVAILABLE$/);
  expect(store.save).not.toHaveBeenCalled();
  expect(client.changingSession).toBe(false);
  expect(request.mock.calls.map(([url]) => url)).toEqual([origin + '/cloud/' + route, origin + '/cloud/logout']);
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/logout', expect.objectContaining({
    headers: expect.objectContaining({ Authorization: 'Bearer ' + issued.credential }),
    body: '{}', redirect: 'error',
  }));
});

it('keeps self-hosted and cloud codes separate and confines password submission to the configured HTTPS service', async () => {
  const { identity, inviteCode, issued, client, request, store } = fixture();
  expect(inviteCode).toMatch(/^BLC1\.[a-zA-Z0-9_-]{43}$/);
  expect(() => readTeamInviteCode(inviteCode)).toThrow();
  const ordinary = makeTeamInviteCode('https://self.example.org', secret());
  expect(readTeamInviteCode(ordinary).coordinatorUrl).toBe('https://self.example.org');
  await expect(client.connect({ ...identity, inviteCode: ordinary })).rejects.toThrow('CLOUD_INVALID');
  expect(request).not.toHaveBeenCalled();
  const safe = await client.connect({ ...identity, inviteCode });
  expect(request).toHaveBeenCalledWith(origin + '/cloud/register', expect.objectContaining({ method: 'POST', redirect: 'error', credentials: 'omit' }));
  expect(safe.memberId).toBe(issued.member.id);
  expect(safe).not.toHaveProperty('credential');
  expect(JSON.stringify(await store.get())).not.toContain(identity.password);
  expect(JSON.stringify(await store.get())).not.toContain(inviteCode);
  expect(teamCoordinatorTransport(safe.coordinatorUrl)).toBe('remote-https');
  expect(() => checkedCoordinatorUrl(safe.coordinatorUrl)).toThrow();
  await expect(client.connect({ ...identity, inviteCode })).rejects.toThrow('CLOUD_CONFLICT');
  expect(request).toHaveBeenCalledTimes(1);
  request.mockResolvedValueOnce(Response.json({ ok: true }));
  await client.disconnect(safe.workspaceId);
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/logout', expect.objectContaining({
    headers: expect.objectContaining({ Authorization: 'Bearer ' + issued.credential }),
  }));
  expect(store.remove).toHaveBeenCalled();
  await client.connect(identity);
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/login', expect.objectContaining({ body: JSON.stringify(identity) }));
});

it('does not trust an origin embedded in a code or a non-HTTPS operator setting', () => {
  for (const bad of ['https://x.example/path', 'http://127.0.0.1:8080', 'https://me@x.example', 'https://x.example#part', 'bad'])
    expect(cloudAccountOrigin(bad)).toBeNull();
  expect(cloudAccountOrigin(origin)).toBe(origin);
});

it.each([[401, 'INVALID'], [409, 'FULL'], [403, 'LOCKED'], [429, 'LIMIT'], [500, 'UNAVAILABLE']] as const)(
  'maps HTTP %s to a safe error', async (status, code) => {
    const { client, request, identity, store } = fixture();
    request.mockResolvedValueOnce(Response.json(identity, { status }));
    await expect(client.connect(identity)).rejects.toThrow('CLOUD_' + code);
    expect(store.save).not.toHaveBeenCalled();
  });

it('rejects mismatched identities and revokes an unusable device session if secure local storage fails', async () => {
  const { client, request, store, identity, issued } = fixture();
  request.mockResolvedValueOnce(Response.json({ ...issued, member: { ...issued.member, displayName: 'SomeoneElse' } }));
  await expect(client.connect(identity)).rejects.toThrow('CLOUD_UNAVAILABLE');
  expect(store.save).not.toHaveBeenCalled();
  store.save.mockRejectedValueOnce(new Error('unavailable'));
  await expect(client.connect(identity)).rejects.toThrow('CLOUD_UNAVAILABLE');
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/logout', expect.anything());
});

it.each([429, 502, 503, 504, 401, 403])('distinguishes a recoverable gateway outage from access loss on heartbeat (%s)', async status => {
  const { store, client, identity, request, issued } = fixture();
  await client.connect(identity);
  request.mockResolvedValueOnce(Response.json({}, { status }));
  const remote = new TeamRemoteClient(store as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, request as unknown as typeof fetch);
  const report = remote.reportMemberRun({ workspaceId: issued.member.workspaceId, projectId: randomUUID(),
    runId: randomUUID(), deviceId: randomUUID(), state: 'running' });
  if ([401, 403].includes(status)) await expect(report).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  else await expect(report).rejects.toThrow('Coordinator is unavailable');
});

const sampleDevice = (current = true) => ({
  id: randomUUID(), current, createdAt: null, lastUsedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
});

it('lists session metadata without exposing server fields, then requests revocation by opaque id', async () => {
  const { client, request, identity, issued } = fixture();
  const { workspaceId } = await client.connect(identity);
  const a = sampleDevice(), b = sampleDevice(false);
  request.mockResolvedValueOnce(Response.json({ sessions: [{ ...a, credential: secret() }, { ...b, private: 'unused' }] }));
  expect(await client.sessions(workspaceId)).toEqual([a, b]);
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/sessions', expect.objectContaining({
    method: 'GET', headers: expect.objectContaining({ Authorization: 'Bearer ' + issued.credential }),
  }));
  expect(request.mock.calls.at(-1)?.[1]).not.toHaveProperty('body');
  request.mockResolvedValueOnce(Response.json({ ok: true }));
  await client.revoke({ workspaceId, sessionId: b.id });
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/sessions/revoke', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ sessionId: b.id }),
  }));
  request.mockResolvedValueOnce(Response.json({ ok: false }));
  await expect(client.revoke({ workspaceId, sessionId: b.id })).rejects.toThrow('CLOUD_UNAVAILABLE');
  request.mockResolvedValueOnce(Response.json({}, { status: 404 }));
  await expect(client.revoke({ workspaceId, sessionId: b.id })).rejects.toThrow('CLOUD_DEVICE');
  await expect(client.revoke({ workspaceId, sessionId: 'invalid' })).rejects.toThrow('CLOUD_INVALID');
});

it('rejects invalid, stale or oversized metadata and refuses any other operator', async () => {
  const { client, store, request, identity } = fixture();
  const { workspaceId } = await client.connect(identity);
  const a = sampleDevice();
  for (const sessions of [[], [sampleDevice(false)], [a, sampleDevice()], [a, { ...a, current: false }],
    [{ ...a, lastUsedAt: 'bad' }], [{ ...a, createdAt: false }], [{ ...a, id: 'key' }], [a, ...Array.from({ length: 8 }, () => sampleDevice(false))]]) {
    request.mockResolvedValueOnce(Response.json({ sessions }));
    await expect(client.sessions(workspaceId)).rejects.toThrow('CLOUD_UNAVAILABLE');
  }
  request.mockResolvedValueOnce(Response.json({ sessions: [a], extra: 'x'.repeat(16_384) }));
  await expect(client.sessions(workspaceId)).rejects.toThrow('CLOUD_UNAVAILABLE');
  request.mockResolvedValueOnce(Response.json({}, { status: 401 }));
  await expect(client.sessions(workspaceId)).rejects.toThrow('CLOUD_EXPIRED');
  const connection = await store.get();
  await store.save({ ...connection!, coordinatorUrl: 'https://other.example.org/cloud' });
  request.mockClear();
  await expect(client.sessions(workspaceId)).rejects.toThrow('CLOUD_CONFLICT');
  await expect(client.password({ workspaceId, currentPassword: identity.password, newPassword: secret() })).rejects.toThrow('CLOUD_CONFLICT');
  expect(await client.capacity(workspaceId)).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it('uses only an explicit return action to request a new membership, and validates capacity metadata', async () => {
  const { identity, inviteCode, client, request, issued } = fixture();
  await expect(client.connect({ ...identity, rejoin: true })).rejects.toThrow('CLOUD_INVALID');
  expect(request).not.toHaveBeenCalled();
  const { workspaceId } = await client.connect({ ...identity, inviteCode, rejoin: true });
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/rejoin', expect.objectContaining({
    body: JSON.stringify({ ...identity, inviteCode }),
  }));
  const quota = { seats: 2, used: 1, endsAt: issued.expiresAt };
  request.mockResolvedValueOnce(Response.json({ ...quota, extra: true }));
  expect(await client.capacity(workspaceId)).toEqual(quota);
  for (const joinUrl of ['https://elsewhere.example/cloud/join', origin + '/cloud/join?token=hidden', origin + '/cloud']) {
    request.mockResolvedValueOnce(Response.json({ ...quota, joinUrl }));
    expect(await client.capacity(workspaceId)).toEqual(quota);
  }
  request.mockResolvedValueOnce(Response.json({ ...quota, joinUrl: origin + '/cloud/join' }));
  expect(await client.capacity(workspaceId)).toEqual({ ...quota, joinUrl: origin + '/cloud/join' });
  request.mockResolvedValueOnce(Response.json({ ...quota, used: -1 }));
  await expect(client.capacity(workspaceId)).rejects.toThrow('CLOUD_UNAVAILABLE');
});

async function projectOwner() {
  const f = fixture();
  f.issued.member.role = 'owner';
  const { workspaceId, memberId } = await f.client.connect(f.identity);
  f.request.mockClear();
  const scope = { workspaceId, expectedMemberId: memberId };
  const editor = { memberId: randomUUID(), displayName: 'Editor', role: 'editor' };
  const viewer = { memberId: randomUUID(), displayName: 'Reader', role: 'viewer' };
  const first = { id: randomUUID(), name: 'Documentation', primary: true, access: [] };
  const second = { id: randomUUID(), name: 'Website', primary: false, access: [
    { memberId: editor.memberId, access: 'read' }, { memberId: viewer.memberId, access: 'none' },
  ] };
  const directory = { workspaceId, memberId, limit: 12, members: [editor, viewer], projects: [first, second] };
  const change = { ...scope, projectId: second.id, memberId: editor.memberId,
    access: 'edit' as const, expectedAccess: 'read' as const };
  return { ...f, scope, editor, viewer, first, second, directory, change };
}

it('advertises project management only for an owner with explicit support and returns only directory fields', async () => {
  const { client, request, scope, directory, issued, first, second } = await projectOwner();
  const capacity = { seats: 8, used: 4, endsAt: issued.expiresAt };
  for (const projectManagement of [undefined, false, 1, 'true', true]) {
    request.mockResolvedValueOnce(Response.json({ ...capacity, projectManagement }));
    expect(await client.capacity(scope.workspaceId)).toEqual(projectManagement === true
      ? { ...capacity, projectManagement: true } : capacity);
  }
  request.mockResolvedValueOnce(Response.json({ ...directory, credential: secret(),
    members: directory.members.map(member => ({ ...member, hidden: true })),
    projects: [first, { ...second, path: 'unused', access: second.access.map(row => ({ ...row, hidden: true })) }] }));
  expect(await client.teamProjectDirectory(scope)).toEqual(directory);
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/projects', expect.objectContaining({
    method: 'GET', redirect: 'error', credentials: 'omit',
    headers: expect.objectContaining({ Authorization: 'Bearer ' + issued.credential, 'X-Branchloom-Projects': 'archive-v1' }),
  }));
  expect(request.mock.lastCall?.[1]).not.toHaveProperty('body');
});

it('requires explicit v1 template support and the exact template receipt count on uploads', async () => {
  const { client, request, scope, directory } = await projectOwner();
  for (const version of [undefined, true, '1', 2, 1]) {
    request.mockResolvedValueOnce(Response.json({ ...directory, importVersion: 1, workflowImportVersion: version }));
    expect((await client.teamProjectDirectory(scope)).workflowImportVersion).toBe(version === 1 ? 1 : undefined);
  }
  request.mockResolvedValueOnce(Response.json({ ...directory, workflowImportVersion: 1 }));
  expect((await client.teamProjectDirectory(scope)).workflowImportVersion).toBeUndefined();
  const data = { requestId: randomUUID(), digest: 'c'.repeat(64) };
  const id = randomUUID();
  const plan = { version: 1 as const, name: 'Project', columns: [{ id, name: 'Test', position: 0, tint: 'default' as const }],
    cards: [], lines: [], sections: [], nodes: [], dependencies: [], ideas: [], edges: [],
    workflowTemplates: [{ name: 'Only task', tasks: [{ id: randomUUID(), title: 'Review', description: '',
      after: [], steps: [{ role: null, columnId: id, instruction: 'Check the title', requireApproval: false }] }] }] };
  const receipt = { id: randomUUID(), name: plan.name, digest: data.digest };
  for (const workflowTemplateCount of [undefined, 0, 2, true, '1', null, 0.5, 101]) {
    request.mockResolvedValueOnce(Response.json({ ...receipt, workflowTemplateCount }));
    await expect(client.importPlan(scope, { ...data, plan })).rejects.toThrow('CLOUD_UNAVAILABLE');
  }
  const exact = { ...receipt, workflowTemplateCount: 1 };
  request.mockResolvedValueOnce(Response.json(exact)).mockResolvedValueOnce(Response.json(exact));
  expect(await client.importPlan(scope, { ...data, plan })).toEqual(exact);
  expect(await client.importPlan(scope, data)).toEqual(exact);
  expect(JSON.parse(String(request.mock.lastCall?.[1].body))).toEqual(data);
});

it.each(['levelImportVersion', 'referenceImportVersion', 'labelImportVersion'] as const)('takes %s only from a server that declares exactly its first version', async key => {
  const { client, request, scope, directory } = await projectOwner();
  for (const version of [undefined, true, '1', 2, 1]) {
    request.mockResolvedValueOnce(Response.json({ ...directory, importVersion: 1, [key]: version }));
    expect((await client.teamProjectDirectory(scope))[key]).toBe(version === 1 ? 1 : undefined);
  }
  request.mockResolvedValueOnce(Response.json({ ...directory, [key]: 1 }));
  expect((await client.teamProjectDirectory(scope))[key]).toBeUndefined();
});

it('rejects mismatched project directories and incomplete or ambiguous access lists', async () => {
  const { client, request, scope, directory, editor, first, second, issued } = await projectOwner();
  for (const patch of [
    { workspaceId: randomUUID() }, { memberId: randomUUID() }, { limit: 1 }, { limit: 4.5 }, { projects: [] },
    { members: [editor, editor] }, { members: [{ ...editor, memberId: directory.memberId }], projects: [first] },
    { members: [{ ...editor, role: 'owner' }], projects: [first] },
    { members: [{ ...editor, displayName: issued.credential }], projects: [first] },
    { projects: [second] }, { projects: [first, { ...first, id: randomUUID() }] },
    { projects: [first, { ...second, id: first.id }] }, { projects: [{ ...first, access: second.access }] },
    { projects: [first, { ...second, name: 'a\u202eb' }] },
    ...[[second.access[0]], [second.access[0], second.access[0]],
      [{ memberId: randomUUID(), access: 'read' }, second.access[1]],
      [{ memberId: editor.memberId, access: 'admin' }, second.access[1]]]
      .map(access => ({ projects: [first, { ...second, access }] })),
  ]) {
    request.mockResolvedValueOnce(Response.json({ ...directory, ...patch }));
    await expect(client.teamProjectDirectory(scope)).rejects.toThrow(/^CLOUD_UNAVAILABLE$/);
  }
});

it('counts active projects separately and validates the bounded archive and its access lists', async () => {
  const { client, request, scope, directory, first, second } = await projectOwner();
  const base = { ...directory, limit: 1, archiving: true };
  const archive = { ...second, archived: true, revision: 3 };
  const projects = [first, ...Array.from({ length: 99 }, () => ({ ...archive, id: randomUUID() }))];
  request.mockResolvedValueOnce(Response.json({ ...base, projects }));
  expect(await client.teamProjectDirectory(scope)).toEqual({ ...base, projects });
  const restored = { ...second, revision: 4 };
  request.mockResolvedValueOnce(Response.json({ ...base, limit: 2, projects: [first, restored] }));
  expect((await client.teamProjectDirectory(scope)).projects).toEqual([first, restored]);
  for (const patch of [
    { projects: [...projects, archive] }, { projects: [first, { ...archive, id: randomUUID() }, restored] },
    { projects: [first, restored] }, { projects: [{ ...first, archived: true }, archive] },
    { archiving: undefined, projects: [first, archive] }, { archiving: 'true', projects: [first] },
    { projects: [first, { ...archive, access: [] }] },
    ...[1, 'true', false, null].map(archived => ({ projects: [first, { ...archive, archived }] })),
    ...[-1, 0.1, '0', 2 ** 53, null].map(revision => ({ projects: [first, { ...archive, revision }] })),
  ]) {
    request.mockResolvedValueOnce(Response.json({ ...base, ...patch }));
    await expect(client.teamProjectDirectory(scope)).rejects.toThrow(/^CLOUD_UNAVAILABLE$/);
  }
});

it('allows a larger bounded response only for a project directory', async () => {
  const { client, request, scope, directory, second } = await projectOwner();
  function padded(value: object, bytes: number) {
    const row = { ...value, padding: '' };
    row.padding = 'x'.repeat(bytes - Buffer.byteLength(JSON.stringify(row)));
    return Response.json(row);
  }
  request.mockResolvedValueOnce(padded(directory, 1024 * 1024));
  expect(await client.teamProjectDirectory(scope)).toEqual(directory);
  request.mockResolvedValueOnce(padded(directory, 1024 * 1024 + 1));
  await expect(client.teamProjectDirectory(scope)).rejects.toThrow(/^CLOUD_UNAVAILABLE$/);
  request.mockResolvedValueOnce(padded(second, 16_385));
  await expect(client.createManagedTeamProject({ ...scope, name: second.name, requestId: randomUUID() }))
    .rejects.toThrow(/^CLOUD_UNAVAILABLE$/);
  request.mockResolvedValueOnce(padded({ projectId: second.id, archived: true, revision: 1 }, 16_385));
  await expect(client.changeManagedProjectArchive({ ...scope, projectId: second.id, archived: true, expectedRevision: 0 }))
    .rejects.toThrow(/^CLOUD_UNAVAILABLE$/);
});

it.each([true, false])('pins archive changes to the owner, project and next revision (archived=%s)', async archived => {
  const { client, request, scope, second, issued } = await projectOwner();
  const projectId = second.id;
  const expectedRevision = archived ? 0 : 7;
  const input = { ...scope, projectId, archived, expectedRevision, extra: true };
  const receipt = { projectId, archived, revision: expectedRevision + 1 };
  request.mockResolvedValueOnce(Response.json({ ...receipt, credential: secret() }));
  expect(await client.changeManagedProjectArchive(input)).toEqual(receipt);
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/projects/' + projectId + '/archive', expect.objectContaining({
    method: 'POST', credentials: 'omit', redirect: 'error', body: JSON.stringify({ archived, expectedRevision }),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + issued.credential },
  }));
  for (const patch of [{ projectId: randomUUID() }, { archived: !archived }, { revision: undefined },
    { revision: String(receipt.revision) }, { revision: expectedRevision }, { revision: expectedRevision + 2 }]) {
    request.mockResolvedValueOnce(Response.json({ ...receipt, ...patch }));
    await expect(client.changeManagedProjectArchive(input)).rejects.toThrow(/^CLOUD_UNAVAILABLE$/);
  }
  request.mockResolvedValueOnce(Response.json({}, { status: 409 }));
  await expect(client.changeManagedProjectArchive(input)).rejects.toThrow(/^CLOUD_CONFLICT$/);
});

it('rejects invalid archive requests and discards results after an owner session change', async () => {
  const { client, request, scope, second, store } = await projectOwner();
  const input = { ...scope, projectId: second.id, archived: true, expectedRevision: 0 };
  for (const patch of [{ projectId: '../other' }, { archived: 'true' }, { archived: 0 }, { archived: undefined },
    ...[undefined, null, -1, 0.2, '0', Number.MAX_SAFE_INTEGER, 2 ** 53].map(expectedRevision => ({ expectedRevision }))]) {
    await expect(client.changeManagedProjectArchive({ ...input, ...patch } as typeof input)).rejects.toThrow(/^CLOUD_INVALID$/);
  }
  const owner = (await store.get())!;
  await store.save({ ...owner, role: 'admin' });
  await expect(client.changeManagedProjectArchive(input)).rejects.toThrow(/^CLOUD_CONFLICT$/);
  expect(request).not.toHaveBeenCalled();
  await store.save(owner);
  request.mockImplementationOnce(async () => {
    await store.save({ ...owner, credential: secret() });
    return Response.json({ projectId: second.id, archived: true, revision: 1 });
  });
  await expect(client.changeManagedProjectArchive(input)).rejects.toThrow(/^CLOUD_CONFLICT$/);
});

it('sends only project mutation fields to the configured site and verifies the exact receipts', async () => {
  const { client, request, scope, change, second } = await projectOwner();
  const input = { ...scope, requestId: randomUUID(), name: '  Website  ', extra: 'ignored' };
  const created = { id: second.id, name: second.name };
  request.mockResolvedValueOnce(Response.json({ ...created, credential: secret() }, { status: 201 }));
  expect(await client.createManagedTeamProject(input)).toEqual(created);
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/projects', expect.objectContaining({
    method: 'POST', redirect: 'error', credentials: 'omit',
    body: JSON.stringify({ name: second.name, requestId: input.requestId }),
  }));
  expect(new Headers(request.mock.lastCall?.[1].headers).has('X-Branchloom-Projects')).toBe(false);
  const receipt = { projectId: change.projectId, memberId: change.memberId, access: change.access };
  request.mockResolvedValueOnce(Response.json({ ...receipt, extra: true }));
  expect(await client.changeManagedProjectAccess(change)).toEqual(receipt);
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/projects/' + second.id + '/members/' + change.memberId + '/access',
    expect.objectContaining({ method: 'POST', redirect: 'error', credentials: 'omit',
      body: JSON.stringify({ access: 'edit', expectedAccess: 'read' }) }));
  request.mockResolvedValueOnce(Response.json({ ...created, name: 'Different' }));
  await expect(client.createManagedTeamProject(input)).rejects.toThrow(/^CLOUD_UNAVAILABLE$/);
  for (const patch of [{ projectId: randomUUID() }, { memberId: randomUUID() }, { access: 'none' }]) {
    request.mockResolvedValueOnce(Response.json({ ...receipt, ...patch }));
    await expect(client.changeManagedProjectAccess(change)).rejects.toThrow(/^CLOUD_UNAVAILABLE$/);
  }
  request.mockResolvedValueOnce(Response.json({}, { status: 409 }));
  await expect(client.changeManagedProjectAccess(change)).rejects.toThrow(/^CLOUD_CONFLICT$/);
  request.mockResolvedValueOnce(Response.json({}, { status: 409 }));
  await expect(client.createManagedTeamProject(input)).rejects.toThrow(/^CLOUD_CONFLICT$/);
});

it('says that access to a project waits for a confirmed GitHub account', async () => {
  const { client, request, change } = await projectOwner();
  for (const [githubIssue, message] of [['memberUnconfirmed', memberGithubMissing], ['memberOtherAccount', memberGithubDiffers],
    ['somethingElse', 'CLOUD_CONFLICT']]) {
    request.mockResolvedValueOnce(Response.json({ error: 'Access denied', githubIssue }, { status: 409 }));
    await expect(client.changeManagedProjectAccess(change)).rejects.toThrow(message);
  }
});

it('checks project inputs and the saved owner before sending requests', async () => {
  const { client, request, scope, change, store, issued } = await projectOwner();
  const input = { ...scope, name: 'Notes', requestId: randomUUID() };
  for (const name of ['', '  ', 'a'.repeat(81), 'a\nb', 'a\u2067b', 'a\u061cb', 'a\ud800b'])
    await expect(client.createManagedTeamProject({ ...input, name })).rejects.toThrow(/^CLOUD_INVALID$/);
  await expect(client.createManagedTeamProject({ ...input, requestId: 'invalid' })).rejects.toThrow(/^CLOUD_INVALID$/);
  for (const patch of [{ projectId: '../other' }, { memberId: 'invalid' }, { memberId: scope.expectedMemberId },
    { access: 'admin' }, { expectedAccess: null }]) {
    await expect(client.changeManagedProjectAccess({ ...change, ...patch } as typeof change)).rejects.toThrow(/^CLOUD_INVALID$/);
  }
  const owner = (await store.get())!;
  await expect(client.teamProjectDirectory({ ...scope, expectedMemberId: randomUUID() })).rejects.toThrow(/^CLOUD_CONFLICT$/);
  await store.save({ ...owner, coordinatorUrl: 'https://other.example.org/cloud' });
  await expect(client.createManagedTeamProject(input)).rejects.toThrow(/^CLOUD_CONFLICT$/);
  await store.save({ ...owner, role: 'admin' });
  await expect(client.teamProjectDirectory(scope)).rejects.toThrow(/^CLOUD_CONFLICT$/);
  await expect(client.createManagedTeamProject(input)).rejects.toThrow(/^CLOUD_CONFLICT$/);
  await expect(client.changeManagedProjectAccess(change)).rejects.toThrow(/^CLOUD_CONFLICT$/);
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(Response.json({ seats: 4, used: 2, endsAt: issued.expiresAt, projectManagement: true }));
  expect(await client.capacity(scope.workspaceId)).not.toHaveProperty('projectManagement');
});

it('discards late project responses after an owner, role or credential change', async () => {
  const { client, request, scope, directory, change, second, store } = await projectOwner();
  const owner = (await store.get())!;
  const late = (patch: Partial<TeamConnectionSecret>, response: object) => request.mockImplementationOnce(async () => {
    await store.save({ ...owner, ...patch });
    return Response.json(response);
  });
  late({ credential: secret() }, directory);
  await expect(client.teamProjectDirectory(scope)).rejects.toThrow(/^CLOUD_CONFLICT$/);
  await store.save(owner);
  late({ role: 'admin' }, second);
  await expect(client.createManagedTeamProject({ ...scope, name: second.name, requestId: randomUUID() }))
    .rejects.toThrow(/^CLOUD_CONFLICT$/);
  await store.save(owner);
  late({ memberId: randomUUID() }, change);
  await expect(client.changeManagedProjectAccess(change)).rejects.toThrow(/^CLOUD_CONFLICT$/);
});

it('requires a valid different password, forwards only those two fields and retains the current local session', async () => {
  const { client, store, request, identity } = fixture();
  const { workspaceId } = await client.connect(identity);
  const previous = await store.get();
  request.mockClear();
  for (const next of ['short', ' '.repeat(22), identity.password, 'x'.repeat(129), 'a'.repeat(15)+'\uD800']) {
    await expect(client.password({ workspaceId, currentPassword: identity.password, newPassword: next })).rejects.toThrow('CLOUD_INVALID');
  }
  expect(request).not.toHaveBeenCalled();
  const data = { currentPassword: identity.password, newPassword: secret() };
  request.mockResolvedValueOnce(Response.json({ detail: data.currentPassword }, { status: 422 }));
  await expect(client.password({ workspaceId, ...data })).rejects.toThrow('CLOUD_PASSWORD');
  request.mockResolvedValueOnce(Response.json({ ok: true }));
  await client.password({ workspaceId, ...data });
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/password', expect.objectContaining({
    method: 'POST', body: JSON.stringify(data), redirect: 'error',
  }));
  expect(await store.get()).toEqual(previous);
});

it('blocks session replacement during a run, and retains the local credential if logout cannot be confirmed', async () => {
  const { identity, client, store, issued, request } = fixture();
  const saved = await client.connect(identity);
  const guarded = new CloudAccountClient(store as unknown as TeamConnectionStore, origin,
    request as unknown as typeof fetch, id => id === saved.workspaceId);
  await expect(guarded.disconnect(saved.workspaceId)).rejects.toThrow('CLOUD_ACTIVE');
  await expect(guarded.connect(identity)).rejects.toThrow('CLOUD_ACTIVE');
  expect(request).toHaveBeenCalledTimes(1);
  request.mockResolvedValueOnce(Response.json({ ok: false }));
  const pending = client.disconnect(saved.workspaceId);
  expect(client.changingSession).toBe(true);
  await expect(client.connect(identity)).rejects.toThrow('CLOUD_CONFLICT');
  await expect(pending).rejects.toThrow('CLOUD_UNAVAILABLE');
  expect(client.changingSession).toBe(false);
  expect(store.remove).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(Response.json({ ok: true }));
  await client.disconnect(saved.workspaceId);
  expect(store.remove).toHaveBeenCalledExactlyOnceWith(saved.workspaceId, issued.credential);
});

it('previews only a complete code at the pinned destination without credentials, redirects or session writes', async () => {
  const { client, request, store, inviteCode } = fixture();
  for (const bad of [inviteCode + 'x', 'BL1.' + secret(), 'https://other.example.org', '']) {
    await expect(client.previewInvitation(bad)).rejects.toThrow('CLOUD_INVALID');
  }
  expect(request).not.toHaveBeenCalled();
  const receipt = { workspaceName: 'Demo', projectName: 'Store', role: 'editor',
    expiresAt: new Date(Date.now() + 60_000).toISOString() };
  request.mockResolvedValueOnce(Response.json({ ...receipt, hidden: 'ignored' }));
  await expect(client.previewInvitation(inviteCode)).resolves.toEqual(receipt);
  expect(request).toHaveBeenCalledExactlyOnceWith(origin + '/cloud/invitations/preview', expect.objectContaining({
    method: 'POST', credentials: 'omit', redirect: 'error', body: JSON.stringify({ inviteCode }),
    headers: { 'Content-Type': 'application/json' },
  }));
  expect(store.save).not.toHaveBeenCalled();
});

it('refuses incomplete, expired or misleading previews without exposing submitted values', async () => {
  const { client, request, store, inviteCode } = fixture();
  const receipt = { workspaceName: 'Team', projectName: 'Store', role: 'owner', expiresAt: new Date(Date.now() + 60_000).toISOString() };
  for (const changes of [{ workspaceName: '' }, { role: 'outsider' }, { projectName: inviteCode },
    { projectName: '\u202eHello' }, { expiresAt: 'soon' }, { expiresAt: new Date(0).toISOString() }]) {
    request.mockResolvedValueOnce(Response.json({ ...receipt, ...changes }));
    await expect(client.previewInvitation(inviteCode)).rejects.toThrow(/^CLOUD_(UNAVAILABLE|INVALID)$/);
  }
  for (const [status, error] of [[401, 'INVALID'], [409, 'FULL'], [429, 'LIMIT'], [403, 'LOCKED']] as const) {
    request.mockResolvedValueOnce(new Response(inviteCode, { status }));
    await expect(client.previewInvitation(inviteCode)).rejects.toThrow(new Error('CLOUD_' + error));
  }
  expect(store.save).not.toHaveBeenCalled();
});

it('mints a recovery code with fresh proof at the pinned server and never exposes other response fields', async () => {
  const {client, identity, request, issued} = fixture();
  const {workspaceId} = await client.connect(identity);
  const code = 'BLS1.' + secret();
  request.mockResolvedValueOnce(Response.json({code, credential: secret()}));
  expect(await client.issueRecovery({workspaceId, currentPassword: identity.password})).toEqual({code});
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/recovery/issue', expect.objectContaining({
    method: 'POST', credentials: 'omit', redirect: 'error',
    headers: expect.objectContaining({Authorization: 'Bearer ' + issued.credential}),
    body: JSON.stringify({currentPassword: identity.password}),
  }));
  request.mockResolvedValueOnce(Response.json({code: 'BLC1.' + secret()}));
  await expect(client.issueRecovery({workspaceId, currentPassword: identity.password})).rejects.toThrow('CLOUD_UNAVAILABLE');
  request.mockResolvedValueOnce(new Response(null, {status:422}));
  await expect(client.issueRecovery({workspaceId, currentPassword: identity.password})).rejects.toThrow('CLOUD_PASSWORD');
});

it('requires a separate reset code and confirmation and never signs the user in automatically', async () => {
  const {client, identity, request, store} = fixture();
  const payload = {username: identity.username, code: 'BLS1.' + secret(), newPassword: secret()};
  for (const patch of [{code:'BLC1.' + secret()}, {newPassword:'short'}, {newPassword:payload.code}, {username:'1'}]) {
    await expect(client.recover({...payload, ...patch})).rejects.toThrow('CLOUD_INVALID');
  }
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(Response.json({ok:true}));
  await client.recover(payload);
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/recovery/reset',expect.objectContaining({
    method: 'POST', redirect: 'error', credentials: 'omit', headers: {'Content-Type':'application/json'},
    body: JSON.stringify(payload),
  }));
  request.mockResolvedValueOnce(Response.json({ok:false}));
  await expect(client.recover(payload)).rejects.toThrow('CLOUD_UNAVAILABLE');
  request.mockResolvedValueOnce(new Response(null, {status:401}));
  await expect(client.recover(payload)).rejects.toThrow('CLOUD_INVALID');
  expect(store.save).not.toHaveBeenCalled();
  expect(store.remove).not.toHaveBeenCalled();
});

it('refuses reset during local work and keeps the response bound to the exact issuing session', async () => {
  const {client, identity, request, store} = fixture();
  const {workspaceId} = await client.connect(identity);
  const guarded = new CloudAccountClient(store as unknown as TeamConnectionStore, origin, request as unknown as typeof fetch, () => true);
  await expect(guarded.recover({username:identity.username,code:'BLS1.' + secret(),newPassword:secret()})).rejects.toThrow('CLOUD_ACTIVE');
  expect(request).toHaveBeenCalledTimes(1);
  request.mockImplementationOnce(async () => { await store.remove(); return Response.json({code: 'BLS1.' + secret()}); });
  await expect(client.issueRecovery({workspaceId, currentPassword:identity.password})).rejects.toThrow('CLOUD_CONFLICT');
});
