import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteAccessDeniedError, TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, addTeamProject, createTeamMemberInvite, createTeamWorkspace,
  listActiveTeamMemberInvites, revokeTeamMemberInvite } from '../../src/main/team-workspace';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${value}`),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(7), shouldReEncrypt: false }),
};

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-target-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = (name: string) => {
    const path = join(root, name);
    mkdirSync(path);
    return store.createProject({ name, path }).id;
  };
  const first = project('One');
  const second = project('Two');
  const owner = createTeamWorkspace(store.db, { workspaceName: 'First team', projectId: first, ownerName: 'Owner' });
  addTeamProject(store.db, owner.credential, second, true);
  const other = createTeamWorkspace(store.db, { workspaceName: 'Other team', projectId: project('Other'), ownerName: 'Owner' });
  const server = new TeamCoordinatorHttp(store);
  const coordinatorUrl = await server.start();
  const invite = (projectId?: string) => createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor', projectId);
  const close = async () => {
    await server.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  };
  return { root, store, first, second, owner, other, coordinatorUrl, invite, close };
}

it('rejects project hints on the legacy route and mismatched project paths without issuing a broader invitation', async () => {
  const { store, first, second, owner, coordinatorUrl, close } = await fixture();
  try {
    const issue = (path: string, fields: object) => fetch(coordinatorUrl + path, { method: 'POST',
      headers: { Authorization: `Bearer ${owner.credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'editor', ...fields }) });
    for (const projectId of [second, null, '']) {
      expect((await issue('/v1/workspace/invitations', { projectId })).status).toBe(400);
    }
    expect((await issue(`/v1/projects/${first}/invitations`, { projectId: second })).status).toBe(400);
    expect(listActiveTeamMemberInvites(store.db, owner.credential)).toEqual([]);
    expect((await issue('/v1/workspace/invitations', {})).status).toBe(201);
    expect((await issue(`/v1/projects/${second}/invitations`, { projectId: second })).status).toBe(201);
    const rows = listActiveTeamMemberInvites(store.db, owner.credential);
    expect(rows).toHaveLength(2);
    expect(rows.map((item) => item.projectId)).toEqual(expect.arrayContaining([undefined, second]));
  } finally { await close(); }
});

it('returns only the workspace of an unused code and discloses nothing for invalid, consumed, expired or revoked codes', async () => {
  const { store, first, second, owner, other, coordinatorUrl, invite, close } = await fixture();
  try {
    const inspect = (secret: unknown) => fetch(`${coordinatorUrl}/v1/invitations/target`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret, workspaceId: other.workspaceId }) });
    const current = invite(second);
    const legacy = invite();
    for (const code of [current, legacy]) {
      const response = await inspect(code.secret);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toStrictEqual({ workspaceId: owner.workspaceId });
    }
    expect(listActiveTeamMemberInvites(store.db, owner.credential)).toHaveLength(2);
    acceptTeamMemberInvite(store.db, current.secret, 'Member');
    revokeTeamMemberInvite(store.db, owner.credential, legacy.inviteId);
    const expired = invite(first);
    store.db.prepare("UPDATE team_member_invites SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(expired.inviteId);
    const detached = invite(second);
    store.db.prepare('DELETE FROM team_invite_targets WHERE invite_id = ?').run(detached.inviteId);
    expect(() => acceptTeamMemberInvite(store.db, detached.secret, 'Member')).toThrow('unavailable');
    for (const code of [undefined, [], 'invalid', randomBytes(32).toString('base64url'), current.secret,
      legacy.secret, expired.secret, detached.secret]) {
      const denied = await inspect(code);
      expect(denied.status).toBe(400);
      expect(await denied.json()).toStrictEqual({ error: 'Team command was not accepted' });
    }
  } finally { await close(); }
});

it('prevents a duplicate member before claiming, accepts another team on this host and resumes its lost reply', async () => {
  const { root, store, first, second, owner, other, coordinatorUrl, invite, close } = await fixture();
  try {
    const connections = new TeamConnectionStore(root, secure);
    const attempts = new TeamJoinAttemptStore(root, secure);
    const requests: string[] = [];
    const probes: RequestInit[] = [];
    let dropReply = false;
    const transport: typeof fetch = async (target, init) => {
      const url = new URL(String(target));
      requests.push(url.pathname + url.search);
      if (url.pathname === '/v1/invitations/target') probes.push(init!);
      const response = await fetch(target, init);
      if (dropReply && url.pathname === '/v1/invitations/accept') {
        dropReply = false;
        await response.arrayBuffer();
        throw new Error('Lost response');
      }
      return response;
    };
    const client = new TeamRemoteClient(connections, attempts, transport);
    const joinCode = (inviteSecret: string) => client.beginJoin({ coordinatorUrl: coordinatorUrl + '/', inviteSecret, displayName: 'Member' });
    const original = await joinCode(invite(first).secret);
    expect(requests).toEqual(['/v1/invitations/accept']);
    const next = invite(second);
    await expect(joinCode(next.secret)).rejects.toThrow('bereits verbunden');
    expect(requests).toEqual(['/v1/invitations/accept', '/v1/invitations/target']);
    expect(probes[0]?.method).toBe('POST');
    expect(probes[0]?.redirect).toBe('error');
    expect(new Headers(probes[0]?.headers).has('Authorization')).toBe(false);
    expect(JSON.parse(String(probes[0]?.body))).toStrictEqual({ secret: next.secret });
    expect(await client.pendingJoin()).toBeNull();
    expect(await connections.list()).toEqual([original]);
    expect(listActiveTeamMemberInvites(store.db, owner.credential).map((row) => row.id)).toEqual([next.inviteId]);
    expect(store.db.prepare('SELECT COUNT(*) AS count FROM team_members WHERE workspace_id = ?').get(owner.workspaceId))
      .toEqual({ count: 2 });
    expect((await client.workspace(owner.workspaceId)).projects.map((item) => item.id)).toEqual([first]);
    const different = createTeamMemberInvite(store.db, other.credential, other.workspaceId, 'viewer');
    dropReply = true;
    await expect(joinCode(different.secret)).rejects.toThrow('Retry the saved invitation');
    expect(await client.pendingJoin()).toEqual({ coordinatorUrl, displayName: 'Member' });
    const resumed = new TeamRemoteClient(connections, attempts, transport);
    expect((await resumed.resumeJoin()).workspaceId).toBe(other.workspaceId);
    expect(requests.slice(-3)).toEqual(['/v1/invitations/target', '/v1/invitations/accept', '/v1/invitations/accept']);
    expect(await connections.list()).toHaveLength(2);
    expect(await resumed.pendingJoin()).toBeNull();
  } finally { await close(); }
});

it('stops an old invite dialog before sending under a different saved member and keeps the guard local', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-invite-actor-'));
  try {
    const workspaceId = randomUUID(), projectId = randomUUID();
    const connections = new TeamConnectionStore(root, secure);
    const previous = { workspaceId, memberId: randomUUID(), role: 'owner' as const, displayName: 'Owner',
      coordinatorUrl: 'https://team.example.org/cloud', credential: randomBytes(32).toString('base64url') };
    await connections.save(previous);
    const calls: unknown[] = [];
    const client = new TeamRemoteClient(connections, new TeamJoinAttemptStore(root, secure), async (_target, init) => {
      calls.push(JSON.parse(String(init?.body)));
      return Response.json({ inviteId: randomUUID(), projectId, secret: randomBytes(32).toString('base64url'),
        expiresAt: new Date(Date.now() + 60_000).toISOString() });
    });
    const input = { workspaceId, projectId, expectedMemberId: previous.memberId, role: 'viewer' as const };
    await connections.remove(workspaceId);
    const current = { ...previous, memberId: randomUUID(), credential: randomBytes(32).toString('base64url') };
    await connections.save(current);
    await expect(client.inviteHostedMember(input)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
    expect(calls).toEqual([]);
    await client.inviteHostedMember({ ...input, expectedMemberId: current.memberId });
    expect(calls).toEqual([{ role: 'viewer' }]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it.each(['members', 'invitations', 'remove', 'revoke'] as const)(
  'pins %s to the saved owner before sending and after a late success or lost reply', async action => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-invite-scope-'));
    try {
      const workspaceId = randomUUID(), projectId = randomUUID(), inviteId = randomUUID(), memberId = randomUUID();
      const connections = new TeamConnectionStore(root, secure);
      const owner = { workspaceId, memberId: randomUUID(), role: 'owner' as const, displayName: 'Owner',
        coordinatorUrl: 'https://team.example.org/cloud', credential: randomBytes(32).toString('base64url') };
      const scope = { workspaceId, expectedMemberId: owner.memberId };
      const calls: unknown[] = [];
      let outcome: 'success' | 'offline' | 'switch' | 'lost' = 'success';
      const client = new TeamRemoteClient(connections, new TeamJoinAttemptStore(root, secure), async (target, init) => {
        calls.push({ path: String(target).slice(owner.coordinatorUrl.length), method: init?.method, body: init?.body });
        if (outcome === 'switch' || outcome === 'lost') {
          await connections.remove(workspaceId);
          await connections.save({ ...owner, memberId: randomUUID(), credential: randomBytes(32).toString('base64url') });
        }
        if (outcome === 'lost' || outcome === 'offline') throw new Error('Dropped response');
        return Response.json({ members: [], invitations: [], revoked: true });
      });
      const invoke = () => action === 'members' ? client.projectMembers({ ...scope, projectId })
        : action === 'invitations' ? client.teamInvitations(scope)
        : action === 'remove' ? client.revokeHostedMember({ ...scope, memberId })
        : client.revokeTeamInvitation({ ...scope, inviteId });
      const path = action === 'members' ? `/v1/projects/${projectId}/members` : action === 'invitations' ? '/v1/workspace/invitations'
        : action === 'remove' ? `/v1/workspace/members/${memberId}/revoke` : `/v1/workspace/invitations/${inviteId}/revoke`;
      const write = action === 'remove' || action === 'revoke';
      await connections.save({ ...owner, memberId: randomUUID() });
      await expect(invoke()).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
      expect(calls).toEqual([]);
      for (outcome of ['success', 'offline', 'switch', 'lost'] as const) {
        await connections.remove(workspaceId);
        await connections.save(owner);
        if (outcome === 'success') await expect(invoke()).resolves.toEqual(write ? undefined : []);
        else if (outcome === 'offline') await expect(invoke()).rejects.toThrow('Coordinator is unavailable');
        else await expect(invoke()).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
        expect(calls.splice(0)).toEqual([{ path, method: write ? 'POST' : 'GET', body: write ? '{}' : undefined }]);
      }
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

it.each(['sign out', 'rotate credentials'] as const)('withholds late invitation replies after %s', async change => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-target-session-'));
  try {
    const workspaceId = randomUUID();
    const projectId = randomUUID();
    const connections = new TeamConnectionStore(root, secure);
    const member = { workspaceId, memberId: randomUUID(), role: 'owner' as const, displayName: 'Owner',
      coordinatorUrl: 'https://team.example.org/cloud', credential: randomBytes(32).toString('base64url') };
    await connections.save(member);
    const client = new TeamRemoteClient(connections, new TeamJoinAttemptStore(root, secure), async () => {
      if (change === 'sign out') await connections.remove(workspaceId);
      else await connections.save({ ...member, credential: randomBytes(32).toString('base64url') });
      return Response.json({ inviteId: randomUUID(), projectId, secret: randomBytes(32).toString('base64url'),
        shortCode: 'WXYZ-0123-4567-89AB', expiresAt: new Date(Date.now() + 60_000).toISOString() });
    });
    await expect(client.inviteHostedMember({ workspaceId, projectId, role: 'editor' })).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('requires a server update for unsupported routes, never falls back, and skips probes on unrelated origins', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-target-legacy-'));
  try {
    const coordinatorUrl = 'http://127.0.0.1:39101';
    const workspaceId = randomUUID();
    const projectId = randomUUID();
    const connections = new TeamConnectionStore(root, secure);
    await connections.save({ workspaceId, memberId: randomUUID(), role: 'owner', displayName: 'Owner',
      coordinatorUrl, credential: randomBytes(32).toString('base64url') });
    const attempts = new TeamJoinAttemptStore(root, secure);
    const calls: string[] = [];
    const client = new TeamRemoteClient(connections, attempts, async (target) => {
      calls.push(String(target));
      return Response.json({}, { status: String(target).endsWith('/target') ? 401 : 404 });
    });
    const input = { coordinatorUrl, displayName: 'Member', inviteSecret: randomBytes(32).toString('base64url') };
    await expect(client.inviteHostedMember({ workspaceId, projectId, role: 'editor' })).rejects.toThrow('Teamserver aktualisieren');
    await expect(client.beginJoin(input)).rejects.toThrow('Teamserver aktualisieren');
    expect(await client.pendingJoin()).toBeNull();
    const malformed = new TeamRemoteClient(connections, attempts, async () => Response.json({ workspaceId: 'invalid' }));
    await expect(malformed.beginJoin(input)).rejects.toThrow('kein gültiges Einladungsziel');
    expect(await malformed.pendingJoin()).toBeNull();
    const unrelated = 'http://127.0.0.1:39102';
    await expect(client.beginJoin({ ...input, coordinatorUrl: unrelated })).rejects.toThrow('HTTP 404');
    expect(calls).toEqual([`${coordinatorUrl}/v1/projects/${projectId}/invitations`, `${coordinatorUrl}/v1/invitations/target`,
      `${unrelated}/v1/invitations/accept`]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
