import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, addTeamProject, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember, setTeamProjectAccess } from '../../src/main/team-workspace';
import { teamPromptConflict, type TeamPromptEntry, type TeamPromptRequest } from '../../src/shared/team-prompts';

const mutation = () => ({ mutationId: randomUUID(), confirmed: true as const });
const propose = () => ({ action: 'propose' as const, ...mutation(),
  prompt: { name: 'Check the plan', icon: 'check' as const, message: 'Review {card} in {project}.' } });
const decide = (action: 'publish' | 'decline' | 'withdraw' | 'remove', { id, revision }: TeamPromptEntry) =>
  ({ action, ...mutation(), id, revision });

async function fixture(guard?: (id: string, revision?: string) => boolean) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-prompts-'));
  const store = new StudioStore(join(root, 'team.sqlite'));
  const server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, false, guard);
  onTestFinished(async () => { await server.close(); store.close(); removeFolder(root); });
  const projectId = store.createProject({ name: 'Example', path: root }).id;
  const team = createTeamWorkspace(store.db, { projectId, workspaceName: 'Synthetic', ownerName: 'Owner' });
  const { workspaceId } = team;
  const coordinatorUrl = await server.start();
  const url = coordinatorUrl + '/v1/projects/' + projectId + '/prompt-templates';

  function client(memberId: string, credential: string, request: typeof fetch = fetch) {
    const scope = { projectId, workspaceId, expectedMemberId: memberId };
    const connections = { get: async () => ({ workspaceId, memberId, credential, coordinatorUrl }) } as unknown as TeamConnectionStore;
    const remote = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore, request);
    const run = (operation: TeamPromptRequest['operation'] = { action: 'read' }) => remote.teamPrompts({ ...scope, operation });
    const call = (body?: unknown, suffix = '', extra: Record<string, string> = {}) => fetch(url + suffix, {
      method: body === undefined ? 'GET' : 'POST', body: JSON.stringify(body),
      headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json', ...extra },
    });
    return { memberId, scope, remote, run, call };
  }
  function invite(role: 'viewer' | 'editor' | 'admin', request?: typeof fetch) {
    const invitation = createTeamMemberInvite(store.db, team.credential, workspaceId, role);
    const { member, credential } = acceptTeamMemberInvite(store.db, invitation.secret, role);
    return client(member.id, credential, request);
  }
  return { root, store, team, projectId, workspaceId, url, owner: client(team.owner.id, team.credential), invite };
}

it('keeps a reader proposal between its author and project admins until publication', async () => {
  const { store, team, projectId, workspaceId, owner, invite } = await fixture();
  const author = invite('viewer'), other = invite('editor'), admin = invite('admin');
  setTeamProjectAccess(store.db, team.credential, projectId, author.memberId, 'read');
  const operation = propose();
  const submitted = await author.run(operation);
  const pending = submitted.entries[0]!;
  expect(submitted).toEqual({ projectId, workspaceId, memberId: author.memberId, canPublish: false,
    entries: [{ id: expect.any(String), revision: expect.any(Number), authorId: author.memberId,
      state: 'pending', prompt: operation.prompt }], receipt: { mutationId: operation.mutationId, repeated: false } });
  expect((await author.run()).entries).toEqual([pending]);
  for (const reviewer of [owner, admin])
    expect(await reviewer.run()).toMatchObject({ canPublish: true, entries: [pending] });
  expect(await (await other.call()).json()).toEqual({ projectId, workspaceId, memberId: other.memberId,
    canPublish: false, entries: [], receipt: null });
  for (const member of [author, other])
    await expect(member.run(decide('publish', pending))).rejects.toThrow();

  const publish = decide('publish', pending);
  const published = (await admin.run(publish)).entries[0]!;
  expect(published).toEqual({ ...pending, state: 'published', revision: pending.revision + 1 });
  expect((await admin.run(publish)).receipt).toEqual({ mutationId: publish.mutationId, repeated: true });
  for (const member of [author, other, admin, owner]) expect((await member.run()).entries).toEqual([published]);
  await expect(admin.run(decide('remove', pending))).rejects.toThrow();
  await expect(other.run(decide('remove', published))).rejects.toThrow();
  expect((await admin.run(decide('remove', published))).entries).toEqual([]);
  expect(await author.run(operation)).toMatchObject({ entries: [], receipt: { repeated: true } });
  expect((await other.run()).entries).toEqual([]);
});

it('sends one confirmed copy and recovers a lost reply without creating a second proposal', async () => {
  const { invite, url, owner } = await fixture();
  const sent: unknown[] = [];
  let dropped = false;
  const author = invite('viewer', async (target, init) => {
    sent.push([String(target), init?.method, init?.body && JSON.parse(String(init.body))]);
    const response = await fetch(target, init);
    if (!dropped && init?.method === 'POST' && response.ok) {
      dropped = true;
      await response.arrayBuffer();
      throw Error('Response lost after commit');
    }
    return response;
  });
  const operation = propose();
  await expect(author.run(operation)).rejects.toThrow();
  const committed = await author.run();
  expect(committed.entries).toHaveLength(1);
  const retry = await author.run(operation);
  expect(retry.receipt).toEqual({ mutationId: operation.mutationId, repeated: true });
  expect(retry.entries).toEqual(committed.entries);
  const post = [url, 'POST', { ...author.scope, operation }];
  expect(sent).toEqual([post, [url, 'GET', undefined], post]);
  await expect(author.run({ ...operation, prompt: { ...operation.prompt, message: 'Different copy' } })).rejects.toThrow();
  expect((await owner.run()).entries).toEqual(committed.entries);
});

it('lets only the author withdraw a pending copy and an admin decline it', async () => {
  const { invite } = await fixture();
  const author = invite('viewer'), other = invite('viewer'), admin = invite('admin');
  const pending = (await author.run(propose())).entries[0]!;
  await expect(other.run(decide('withdraw', pending))).rejects.toThrow();
  await expect(author.run(decide('decline', pending))).rejects.toThrow();
  expect((await author.run(decide('withdraw', pending))).entries).toEqual([]);
  expect((await admin.run()).entries).toEqual([]);
  const next = (await other.run(propose())).entries[0]!;
  expect((await admin.run(decide('decline', next))).entries).toEqual([]);
  expect((await other.run()).entries).toEqual([]);
});

it('accepts exactly one decision when the author withdraws while the owner publishes the same proposal', async () => {
  const { invite, owner } = await fixture();
  const author = invite('viewer');
  const pending = (await author.run(propose())).entries[0]!;
  expect((await owner.run()).entries).toEqual([pending]);
  const withdraw = decide('withdraw', pending), publish = decide('publish', pending);
  const [withdrawal, publication] = await Promise.all([
    author.call({ ...author.scope, operation: withdraw }),
    owner.call({ ...owner.scope, operation: publish }),
  ]);
  const published = publication.status === 200;
  const success = published ? publication : withdrawal;
  const conflict = published ? withdrawal : publication;
  expect(success.status).toBe(200);
  expect(conflict.status).toBe(409);
  expect(await conflict.json()).toEqual({ error: teamPromptConflict });
  const entries = published ? [{ ...pending, state: 'published', revision: pending.revision + 1 }] : [];
  expect(await success.json()).toMatchObject({
    entries, receipt: { mutationId: (published ? publish : withdraw).mutationId, repeated: false },
  });
  for (const client of [author, owner]) expect((await client.run()).entries).toEqual(entries);
});

it('rechecks project rights for pending copies, moderation and retries after access is lost', async () => {
  const { store, team, projectId, invite, owner } = await fixture();
  const author = invite('viewer'), admin = invite('admin');
  const operation = propose();
  const pending = (await author.run(operation)).entries[0]!;
  expect(await admin.run()).toMatchObject({ canPublish: true, entries: [pending] });
  setTeamProjectAccess(store.db, team.credential, projectId, admin.memberId, 'read');
  expect(await admin.run()).toMatchObject({ canPublish: false, entries: [] });
  await expect(admin.run(decide('publish', pending))).rejects.toThrow();
  expect((await owner.run()).entries).toEqual([pending]);
  setTeamProjectAccess(store.db, team.credential, projectId, author.memberId, 'none');
  expect((await author.call()).status).toBe(403);
  expect((await author.call({ ...author.scope, operation })).status).toBe(403);
  await expect(owner.run(decide('publish', pending))).rejects.toThrow();
  revokeTeamMember(store.db, team.credential, admin.memberId);
  await expect(admin.run()).rejects.toThrow();
});

it('binds writes to the authenticated member, workspace and project in the URL', async () => {
  const { root, store, team, owner, invite } = await fixture();
  const reader = invite('viewer');
  const path = join(root, 'second');
  mkdirSync(path);
  const projectId = store.createProject({ name: 'Second', path }).id;
  addTeamProject(store.db, team.credential, projectId);
  const input = { ...reader.scope, operation: propose() };
  const impersonation = { ...input, expectedMemberId: owner.memberId };
  await expect(reader.remote.teamPrompts(impersonation)).rejects.toThrow();
  expect((await reader.call(impersonation)).status).toBe(403);
  expect((await reader.call({ ...input, workspaceId: randomUUID() })).status).toBe(403);
  expect([400, 403]).toContain((await reader.call({ ...input, projectId })).status);
  expect((await owner.run()).entries).toEqual([]);
  const pending = (await reader.run(input.operation)).entries[0]!;
  const second = { ...owner.scope, projectId };
  await expect(owner.remote.teamPrompts({ ...second, operation: decide('publish', pending) })).rejects.toThrow();
  expect((await owner.remote.teamPrompts({ ...second, operation: { action: 'read' } })).entries).toEqual([]);
  expect((await owner.run()).entries).toEqual([pending]);
});

it('rejects invalid proposals and private fields before sending and at the coordinator', async () => {
  const { invite, owner } = await fixture();
  let requests = 0;
  const reader = invite('viewer', (target, init) => { requests++; return fetch(target, init); });
  const operation = propose();
  const invalid = [
    { ...operation, confirmed: false }, { ...operation, mutationId: 'invalid' },
    { action: 'propose', ...mutation(), id: randomUUID(), revision: randomUUID() },
    { ...operation, values: { selection: 'Synthetic selection' } },
    ...[{ name: ' ' }, { icon: 'other' }, { message: 'Read {unknown}' }, { message: 'X'.repeat(601) },
      { message: 'Read file:///synthetic/notes' }, { id: randomUUID() }, { favorite: true }]
      .map(fields => ({ ...operation, prompt: { ...operation.prompt, ...fields } })),
  ];
  for (const bad of invalid) {
    const input = { ...reader.scope, operation: bad };
    await expect(reader.remote.teamPrompts(input as TeamPromptRequest)).rejects.toThrow();
    expect((await reader.call(input)).status).toBe(400);
  }
  expect(requests).toBe(0);
  expect((await reader.call({ ...reader.scope, operation: { action: 'read' } })).status).toBe(400);
  expect((await reader.call(undefined, '?all=1')).status).toBe(400);
  expect((await reader.call({ ...reader.scope, operation }, '?all=1')).status).toBe(400);
  expect((await owner.run()).entries).toEqual([]);
});

it('checks archive access on reads and again after receiving a proposal', async () => {
  let checks = 0;
  const { owner } = await fixture((_id, revision) => revision === '2' && ++checks === 1);
  const headers = { 'x-branchloom-project-revision': '2' };
  const input = { ...owner.scope, operation: propose() };
  expect((await owner.call()).status).toBe(403);
  expect((await owner.call(undefined, '', headers)).status).toBe(200);
  expect((await owner.call(undefined, '', headers)).status).toBe(403);
  // Only the check before reading the body succeeds.
  checks = 0;
  expect((await owner.call(input, '', headers)).status).toBe(403);
  expect(checks).toBe(2);
  checks = 0;
  expect(await (await owner.call(undefined, '', headers)).json()).toMatchObject({ entries: [] });
});
