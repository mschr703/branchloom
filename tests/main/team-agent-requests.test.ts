import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { globalInboxItems } from '../../src/main/global-inbox';
import { removeFolder } from '../../src/main/remove-folder';
import { reviewInboxItems } from '../../src/main/review-inbox';
import { StudioStore } from '../../src/main/store';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp, TeamCoordinatorLiveState } from '../../src/main/team-coordinator-http';
import { startLoopbackTeamCoordinator } from '../../src/main/team-coordinator-service';
import { bootstrapHostedWorkspace } from '../../src/main/team-hosted-accounts';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, changeTeamMemberRole, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember, setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(value),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString(), shouldReEncrypt: false }),
};

/** Mara holds the team on this device. Everybody talks to the same team server over HTTP. */
async function team() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-ask-')), store = new StudioStore(join(root, 'studio.sqlite'));
  const { id: projectId } = store.createProject({ name: 'Example', path: root });
  const { workspaceId, owner, credential } = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Mara' });
  const live = new TeamCoordinatorLiveState(), changed = vi.fn(); live.boardChanged = changed;
  const server = new TeamCoordinatorHttp(store, undefined, Date.now, live), url = await server.start(0);
  onTestFinished(async () => { await server.close(); store.close(); removeFolder(root); });
  const wrong: { answer?: object } = {};
  async function person(name: string, role: 'developer' | 'editor' | 'viewer' | 'admin' = 'developer') {
    const { member, credential: own } = acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, credential, workspaceId, role).secret, name);
    return { id: member.id, credential: own, remote: await client(name, member.id, own) };
  }
  async function client(name: string, memberId: string, own: string) {
    const folder = join(root, name); mkdirSync(folder);
    const connections = new TeamConnectionStore(folder, secure);
    await connections.save({ workspaceId, memberId, displayName: name, role: 'developer', coordinatorUrl: url, credential: own });
    return new TeamRemoteClient(connections, new TeamJoinAttemptStore(folder, secure), async (target, options) =>
      wrong.answer && String(target).endsWith('/agent-request') ? Response.json(wrong.answer) : fetch(target, options));
  }
  const mara = { id: owner.id, credential, remote: await client('Mara', owner.id, credential) }, scope = { workspaceId, projectId };
  const seenBy = async (remote: TeamRemoteClient, memberId: string) => (await remote.projectMembers(scope)).find(member => member.id === memberId)?.agentRequest;
  const inbox = () => globalInboxItems(store).items.filter(item => item.kind === 'agentRequest');
  /** Past the checks of the app, as somebody else's program would ask. */
  const straight = async (who: { credential: string }, input: Record<string, unknown>) => (await fetch(`${url}/v1/projects/${projectId}/agent-request`,
    { method: 'POST', headers: { authorization: `Bearer ${who.credential}`, 'content-type': 'application/json' }, body: JSON.stringify(input) })).status;
  return { store, credential, scope, mara, person, seenBy, inbox, changed, straight, wrong };
}

it('brings the wish to start own agents to the owner, who allows it', async () => {
  const { store, scope, mara, person, seenBy, inbox, changed } = await team(), nino = await person('Nino'), lea = await person('Lea');
  const { request } = await nino.remote.changeAgentRequest({ ...scope, action: 'ask', memberId: nino.id });
  expect(request).toEqual({ askedAt: expect.any(String) });
  expect(changed).toHaveBeenCalledWith(scope.projectId);
  expect(await seenBy(nino.remote, nino.id)).toEqual(request);
  expect(await seenBy(mara.remote, nino.id)).toEqual(request);
  // Nobody else learns who asked for what.
  expect(await seenBy(lea.remote, nino.id)).toBeUndefined();
  expect(inbox()).toEqual([expect.objectContaining({ id: `agent-request:${scope.projectId}:${nino.id}`, category: 'approval', projectId: scope.projectId, sourceId: nino.id, title: 'Nino', recordedAt: request!.askedAt })]);
  // The number beside "Entscheidungen" counts it in this project only.
  const other = store.createProject({ name: 'Other', path: tmpdir() }).id;
  expect([scope.projectId, other].map(projectId => reviewInboxItems(store, { projectId }).agentRequests)).toEqual([1, undefined]);

  await mara.remote.setTeamAgentStart({ ...scope, memberId: nino.id, grant: true, expectedRoleRevision: 0, expectedCanStartAgent: false });
  expect(await seenBy(nino.remote, nino.id)).toBeUndefined();
  expect(inbox()).toEqual([]);
  // Whoever loses the permission again does not ask for it by that.
  await mara.remote.setTeamAgentStart({ ...scope, memberId: nino.id, grant: false, expectedRoleRevision: 0, expectedCanStartAgent: true });
  expect(await seenBy(mara.remote, nino.id)).toBeUndefined();
});

it('tells the member about a no and lets them ask again', async () => {
  const { store, scope, mara, person, seenBy, inbox } = await team(), nino = await person('Nino');
  const ask = async () => (await nino.remote.changeAgentRequest({ ...scope, action: 'ask', memberId: nino.id })).request!;
  const first = await ask();
  // Asking twice is one request. Its place in the list stays.
  store.db.prepare("UPDATE team_agent_requests SET asked_at = '2026-01-01T10:00:00.000Z'").run();
  expect(await ask()).toEqual({ askedAt: '2026-01-01T10:00:00.000Z' });
  // An answer to something the owner has not seen yet does not count.
  await expect(mara.remote.changeAgentRequest({ ...scope, action: 'decline', memberId: nino.id, askedAt: first.askedAt })).rejects.toThrow('Der Stand hat sich geändert');
  expect(inbox()).toHaveLength(1);
  await mara.remote.changeAgentRequest({ ...scope, action: 'decline', memberId: nino.id, askedAt: '2026-01-01T10:00:00.000Z' });
  expect(await seenBy(nino.remote, nino.id)).toEqual({ askedAt: '2026-01-01T10:00:00.000Z', declinedAt: expect.any(String) });
  expect(inbox()).toEqual([]);
  const again = await ask();
  expect(again).toEqual({ askedAt: expect.not.stringContaining('2026-01-01') });
  expect(inbox()).toHaveLength(1);
  expect((await nino.remote.changeAgentRequest({ ...scope, action: 'withdraw', memberId: nino.id })).request).toBeNull();
  expect(await seenBy(mara.remote, nino.id)).toBeUndefined();
  expect(inbox()).toEqual([]);
});

it('takes a request only from the member it is for, and an answer only from the owner', async () => {
  const { scope, mara, person, inbox, straight } = await team(), nino = await person('Nino'), lea = await person('Lea', 'admin'), kim = await person('Kim', 'viewer');
  expect(await straight(lea, { action: 'ask', memberId: nino.id })).toBe(403);
  expect(await straight(mara, { action: 'ask', memberId: nino.id })).toBe(403);
  // The owner and an admin may start agents anyway, a viewer may not write at all.
  for (const who of [mara, lea, kim]) expect(await straight(who, { action: 'ask', memberId: who.id })).toBe(403);
  expect(inbox()).toEqual([]);
  const { request } = await nino.remote.changeAgentRequest({ ...scope, action: 'ask', memberId: nino.id }), { askedAt } = request!;
  for (const who of [lea, nino, kim]) expect(await straight(who, { action: 'decline', memberId: nino.id, askedAt })).toBe(403);
  for (const who of [lea, mara]) expect(await straight(who, { action: 'withdraw', memberId: nino.id })).toBe(403);
  for (const input of [{ action: 'decline' }, { action: 'ask', askedAt }, { action: 'allow' }, { action: 'withdraw', extra: 1 }])
    expect(await straight(mara, { memberId: nino.id, ...input })).toBe(400);
  expect(inbox()).toHaveLength(1);
  await expect(mara.remote.changeAgentRequest({ ...scope, action: 'decline', memberId: nino.id } as never)).rejects.toThrow('Ungültige Anfrage.');
  await expect(kim.remote.changeAgentRequest({ ...scope, action: 'ask', memberId: kim.id })).rejects.toThrow('Deine Berechtigung für dieses Projekt reicht nicht aus.');
});

it('believes only an answer that fits what was asked', async () => {
  const { scope, mara, person, wrong } = await team(), nino = await person('Nino'), askedAt = '2026-01-01T10:00:00.000Z';
  for (const [who, action, request] of [[nino, 'ask', null], [nino, 'ask', { askedAt, declinedAt: askedAt }], [nino, 'ask', { askedAt: 'now' }], [nino, 'withdraw', { askedAt }], [mara, 'decline', { askedAt }]] as const) {
    wrong.answer = { request };
    await expect(who.remote.changeAgentRequest({ ...scope, memberId: nino.id, action, ...(action === 'decline' && { askedAt }) } as never)).rejects.toThrow('Der Teamserver hat die Anfrage nicht bestätigt.');
  }
});

it('forgets a request that has become pointless', async () => {
  const { store, credential, scope, mara, person, seenBy, inbox } = await team();
  const ask = async (name: string) => { const member = await person(name); await member.remote.changeAgentRequest({ ...scope, action: 'ask', memberId: member.id }); expect(inbox()).toHaveLength(1); return member; };
  const reader = await ask('Reader');
  setTeamProjectAccess(store.db, credential, scope.projectId, reader.id, 'read');
  expect(inbox()).toEqual([]); expect(await seenBy(mara.remote, reader.id)).toBeUndefined();
  const planner = await ask('Planner');
  store.db.prepare("INSERT INTO team_member_code_access (member_id, state) VALUES (?, 'paused')").run(planner.id);
  expect(inbox()).toEqual([]);
  const promoted = await ask('Promoted');
  changeTeamMemberRole(store.db, { credential, memberId: promoted.id, role: 'viewer', expectedRevision: 0, mutationId: randomUUID() });
  changeTeamMemberRole(store.db, { credential, memberId: promoted.id, role: 'developer', expectedRevision: 1, mutationId: randomUUID() });
  expect(inbox()).toEqual([]);
  const allowed = await ask('Allowed');
  setTeamCapabilityGrant(store.db, credential, scope.projectId, allowed.id, 'start_agent', true);
  expect(inbox()).toEqual([]);
  await expect(allowed.remote.changeAgentRequest({ ...scope, action: 'ask', memberId: allowed.id })).rejects.toThrow('Der Stand hat sich geändert');
  const gone = await ask('Gone');
  revokeTeamMember(store.db, credential, gone.id);
  expect(inbox()).toEqual([]);
});

it('works in a team in the cloud as well', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-ask-cloud-')), folder = (name: string) => { const path = join(root, name); mkdirSync(path, { mode: 0o700 }); return path; };
  const data = folder('server'), store = new StudioStore(join(data, 'team.sqlite'));
  const { workspaceId, projectId, credentialFile } = bootstrapHostedWorkspace(store, { dataDirectory: data, workspaceName: 'Shared', projectName: 'Example', ownerName: 'Owner' });
  store.close();
  const server = await startLoopbackTeamCoordinator(data, 0, true), url = 'https://team.example.test', scope = { workspaceId, projectId };
  onTestFinished(async () => { await server.close(); removeFolder(root); });
  const client = (name: string) => { const path = folder(name); return new TeamRemoteClient(new TeamConnectionStore(path, secure), new TeamJoinAttemptStore(path, secure), async (target, options) => fetch(String(target).replace(url, server.address), options)); };
  const owner = client('owner'), member = client('member');
  await owner.connectHostedOwner({ coordinatorUrl: url, credential: readFileSync(credentialFile, 'utf8').trim() });
  const invite = await owner.inviteHostedMember({ ...scope, role: 'developer' });
  const { memberId } = await member.beginJoin({ coordinatorUrl: url, inviteSecret: invite.inviteSecret, displayName: 'Nino' });
  const { request } = await member.changeAgentRequest({ ...scope, action: 'ask', memberId });
  expect((await owner.projectMembers(scope)).find(row => row.id === memberId)?.agentRequest).toEqual(request);
  await owner.setTeamAgentStart({ ...scope, memberId, grant: true, expectedRoleRevision: 0, expectedCanStartAgent: false });
  expect((await member.projectMembers(scope)).find(row => row.id === memberId)).toMatchObject({ canStartAgent: true });
});
