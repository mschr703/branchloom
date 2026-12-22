import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { memberGithubDiffers, memberGithubMissing } from '../../src/shared/account-github';
import { setTeamMemberCodeAccess } from '../../src/main/team-code-access';
import { StudioStore } from '../../src/main/store';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamLocalService } from '../../src/main/team-local-service';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, claimTeamMemberRun, createTeamMemberInvite, createTeamWorkspace, listTeamProjectMembers,
  reportTeamMemberRun, reserveTeamMemberRun, setTeamCapabilityGrant } from '../../src/main/team-workspace';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${value}`),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(7), shouldReEncrypt: false }),
};

type Transport = (target: string, init: RequestInit) => Promise<Response>;

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-planning-client-'));
  const git = (args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true });
  git(['init', '-q']);
  git(['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '--allow-empty', '-qm', 'base']);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId, ownerName: 'Owner' });
  const server = new TeamCoordinatorHttp(store);
  const coordinatorUrl = await server.start();
  onTestFinished(async () => { await server.close(); store.close(); rmSync(root, { recursive: true, force: true }); });
  const { workspaceId } = owner;
  /** Every person works from their own saved connection, as on separate computers. */
  async function device(name: string, account?: { id: string; credential: string; role: 'owner' | 'admin' | 'developer' }, through?: Transport) {
    const folder = join(root, name);
    mkdirSync(folder);
    const connections = new TeamConnectionStore(folder, secure);
    if (account) await connections.save({ workspaceId, memberId: account.id, displayName: name, role: account.role,
      coordinatorUrl, credential: account.credential });
    return new TeamRemoteClient(connections, new TeamJoinAttemptStore(folder, secure),
      through ? (target, init) => through(String(target), init!) : fetch);
  }
  const member = (role: Parameters<typeof createTeamMemberInvite>[3], name: string) => {
    const { member: { id }, credential } = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, workspaceId, role).secret, name);
    return { id, credential, role: 'developer' as const };
  };
  return { root, store, projectId, workspaceId, coordinatorUrl, device, member,
    owner: { id: owner.owner.id, credential: owner.credential, role: 'owner' as const } };
}

it('creates, lists and redeems a planning-only code on two devices', async () => {
  const f = await fixture();
  const owner = await f.device('Owner', f.owner);
  const { workspaceId, projectId } = f;
  expect(await owner.workspace(workspaceId)).toMatchObject({ planningRole: true, projects: [{ id: projectId, canReadCode: true }] });
  const invite = await owner.inviteHostedMember({ workspaceId, projectId, expectedMemberId: f.owner.id, role: 'planner' });
  expect(await owner.teamInvitations({ workspaceId, expectedMemberId: f.owner.id })).toEqual([{ id: invite.inviteId,
    role: 'developer', planningOnly: true, projectId, createdAt: expect.any(String), expiresAt: invite.expiresAt }]);

  const guest = await f.device('Guest');
  const joined = await guest.beginJoin({ coordinatorUrl: f.coordinatorUrl, inviteSecret: invite.inviteSecret, displayName: 'Guest' });
  const seen = await guest.workspace(workspaceId);
  expect(seen.member).toMatchObject({ id: joined.memberId, role: 'developer', planningOnly: true });
  expect(seen.member).not.toHaveProperty('codePaused');
  expect(seen.projects).toMatchObject([{ canReadCode: false, canStartAgent: false, canShareResult: false,
    canEditDraft: true, canProposePlan: true }]);
  const roster = await guest.projectMembers({ workspaceId, projectId, expectedMemberId: joined.memberId });
  expect(roster.find(item => item.id === joined.memberId)).toMatchObject({ role: 'developer', planningOnly: true, canStartAgent: false });
  expect(roster.find(item => item.id === f.owner.id)).not.toHaveProperty('planningOnly');
});

it('changes to planning only and back once, even when the first answer is lost', async () => {
  const f = await fixture();
  const person = f.member('developer', 'Person');
  let drop = false;
  const owner = await f.device('Owner', f.owner, async (target, init) => {
    const response = await fetch(target, init);
    if (!drop || !target.endsWith('/role')) return response;
    drop = false;
    await response.arrayBuffer();
    throw new Error('Lost answer');
  });
  const { workspaceId, projectId } = f;
  const projectScope = { projectId, expectedMemberId: f.owner.id };
  const change = (role: 'planner' | 'developer', expectedRevision: number, mutationId: string) =>
    owner.changeMemberRole({ workspaceId, projectScope, memberId: person.id, role, expectedRevision, mutationId });
  const first = randomUUID();
  drop = true;
  await expect(change('planner', 0, first)).rejects.toThrow('unavailable');
  expect(await change('planner', 0, first)).toEqual({ memberId: person.id, role: 'planner', revision: 1, repeated: true });
  const current = () => listTeamProjectMembers(f.store.db, f.owner.credential, projectId).find(item => item.id === person.id)!;
  expect(current()).toMatchObject({ planningOnly: true, roleRevision: 1 });
  // Another command with an outdated revision must not pass for the finished one, nor change anything.
  await expect(change('planner', 0, randomUUID())).rejects.toThrow();
  await expect(change('developer', 0, randomUUID())).rejects.toThrow('Rolle hat sich geändert');
  await expect(change('planner', 1, randomUUID())).rejects.toThrow('Rolle hat sich geändert');
  expect(current().roleRevision).toBe(1);
  expect(await change('developer', 1, randomUUID())).toMatchObject({ role: 'developer', revision: 2, repeated: false });
  expect(current()).not.toHaveProperty('planningOnly');
});

it('tells a paused member and the owner why code actions are unavailable', async () => {
  const f = await fixture();
  const person = f.member('developer', 'Person');
  setTeamMemberCodeAccess(f.store.db, person.id, false);
  const { workspaceId, projectId } = f;
  const own = await f.device('Person', person);
  expect(await own.workspace(workspaceId)).toMatchObject({ member: { codePaused: true }, projects: [{ canReadCode: false }] });
  for (const client of [own, await f.device('Owner', f.owner)])
    expect((await client.projectMembers({ workspaceId, projectId })).find(item => item.id === person.id))
      .toMatchObject({ role: 'developer', codePaused: true, canStartAgent: false });
});

it('marks a result without file names as hidden for a planning-only colleague', async () => {
  const f = await fixture();
  const { workspaceId, projectId, store } = f;
  const person = f.member('developer', 'Person');
  setTeamCapabilityGrant(store.db, f.owner.credential, projectId, person.id, 'start_agent', true);
  const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Task' });
  const deviceId = randomUUID();
  const { run } = reserveTeamMemberRun(store, { credential: person.credential, projectId, cardId: card.id, deviceId,
    expectedRevision: 0, mutationId: randomUUID() });
  const target = { credential: person.credential, projectId, runId: run.id, deviceId };
  claimTeamMemberRun(store, target);
  reportTeamMemberRun(store, { ...target, state: 'running' });
  reportTeamMemberRun(store, { ...target, state: 'succeeded', exitCode: 0, changedPaths: ['src/a.ts'] });
  const read = async (client: TeamRemoteClient) => client.memberRunForCard({ workspaceId, projectId, cardId: card.id });
  expect(await read(await f.device('Planner', f.member('planner', 'Planner'))))
    .toMatchObject({ state: 'succeeded', changedPaths: [], codeHidden: true });
  const own = await read(await f.device('Person', person));
  expect(own).toMatchObject({ changedPaths: ['src/a.ts'] });
  expect(own).not.toHaveProperty('codeHidden');
  // A mark that contradicts the listed files is not shown as either.
  const contradicting = await f.device('Colleague', f.member('developer', 'Colleague'), async (target, init) => {
    const value = await (await fetch(target, init)).json() as { run: object };
    return Response.json({ run: { ...value.run, codeHidden: true } });
  });
  await expect(read(contradicting)).rejects.toThrow('invalid team member run');
});

it('keeps an older coordinator readable and offers no role that it does not know', async () => {
  const f = await fixture();
  const older = await f.device('Owner', f.owner, async (target, init) => {
    const response = await fetch(target, init);
    if (!target.endsWith('/v1/workspace')) return response;
    const value = await response.json() as { protocolCapabilities: Record<string, unknown>; projects: Record<string, unknown>[] };
    delete value.protocolCapabilities.planningRole;
    for (const project of value.projects) delete project.canReadCode;
    return Response.json(value);
  });
  const workspace = await older.workspace(f.workspaceId);
  expect(workspace).not.toHaveProperty('planningRole');
  // Before this role every reader could see results.
  expect(workspace.projects).toMatchObject([{ canReadCode: true }]);
});

it.each<[string, Record<string, unknown>]>([
  ['an unknown marker', { planningOnly: 'yes' }],
  ['planning only with another role', { planningOnly: true, role: 'admin' }],
  ['planning only with a start right', { planningOnly: true, canStartAgent: true }],
  ['a pause with a sharing right', { codePaused: true, canShareResult: true }],
])('refuses a member list with %s', async (_name, change) => {
  const f = await fixture();
  const person = f.member('developer', 'Person');
  const client = await f.device('Owner', f.owner, async (target, init) => {
    const response = await fetch(target, init);
    const value = await response.json() as { members: Array<{ id: string }> };
    return Response.json({ members: value.members.map(item => item.id === person.id ? { ...item, ...change } : item) });
  });
  await expect(client.projectMembers({ workspaceId: f.workspaceId, projectId: f.projectId })).rejects.toThrow('invalid project roster');
});

it('invites and shows a planning-only member on the own team host', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-planning-host-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const host = new TeamLocalService(store, new TeamConnectionStore(root, secure));
  onTestFinished(async () => { await host.close(); store.close(); rmSync(root, { recursive: true, force: true }); });
  const project = store.createProject({ name: 'Sample', path: root });
  await host.create({ projectId: project.id, workspaceName: 'Team', ownerName: 'Owner' });
  const invite = await host.invite(project.id, 'planner');
  const planner = acceptTeamMemberInvite(store.db, invite.inviteSecret, 'Planner').member.id;
  const developer = acceptTeamMemberInvite(store.db, (await host.invite(project.id, 'developer')).inviteSecret, 'Developer').member.id;
  const seen = async (id: string) => (await host.hostedProject(project.id))!.members.find(item => item.id === id)!;
  expect(await seen(planner)).toMatchObject({ role: 'developer', planningOnly: true });
  expect(await seen(developer)).not.toHaveProperty('planningOnly');
  setTeamMemberCodeAccess(store.db, developer, false);
  expect(await seen(developer)).toMatchObject({ role: 'developer', codePaused: true });
  await expect(host.setCapabilityGrant(project.id, planner, 'start_agent', true)).rejects.toThrow('unavailable');
});

it('takes the confirmed GitHub account of a member only as the service sends it', async () => {
  const f = await fixture();
  const person = f.member('developer', 'Person');
  const roster = async (github: unknown) => {
    const client = await f.device(randomUUID(), f.owner, async (target, init) => {
      const value = await (await fetch(target, init)).json() as { members: Array<{ id: string }> };
      return Response.json({ members: value.members.map(item => item.id === person.id ? { ...item, github } : item) });
    });
    return client.projectMembers({ workspaceId: f.workspaceId, projectId: f.projectId });
  };
  const seen = await roster({ id: '101', login: 'synthetic-person', token: 'never passed on' });
  expect(seen.find(item => item.id === person.id)!.github).toEqual({ id: '101', login: 'synthetic-person' });
  expect(seen.find(item => item.id === f.owner.id)).not.toHaveProperty('github');
  for (const broken of [null, 'synthetic-person', { id: 101, login: 'synthetic-person' }, { id: '101', login: 'two words' }, { id: '101' }])
    await expect(roster(broken)).rejects.toThrow('invalid project roster');
});

it.each([['memberUnconfirmed', memberGithubMissing], ['memberOtherAccount', memberGithubDiffers]])(
  'says that rights for code wait for GitHub (%s)', async (githubIssue, message) => {
    const f = await fixture();
    const person = f.member('planner', 'Person');
    const { workspaceId, projectId } = f;
    let issue: unknown = githubIssue;
    const client = await f.device('Owner', f.owner, async (target, init) => init.method === 'POST'
      ? Response.json({ error: 'Access denied', githubIssue: issue }, { status: 409 }) : fetch(target, init));
    const role = () => client.changeMemberRole({ workspaceId, projectScope: { projectId, expectedMemberId: f.owner.id },
      memberId: person.id, role: 'developer', expectedRevision: 0, mutationId: randomUUID() });
    await expect(role()).rejects.toThrow(message);
    await expect(client.setTeamAgentStart({ workspaceId, projectId, memberId: person.id, grant: true, expectedRoleRevision: 0,
      expectedCanStartAgent: false })).rejects.toThrow(message);
    await expect(client.setTeamResultSharing({ workspaceId, projectId, memberId: f.owner.id, targetId: person.id, grant: true,
      expectedRoleRevision: 0 })).rejects.toThrow(message);
    // Any other conflict keeps its own explanation.
    issue = 'somethingElse';
    await expect(role()).rejects.toThrow('Team data changed');
  });
