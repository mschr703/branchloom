import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { setProjectRunPause } from '../../src/main/project-pause';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { prepareStagedCoordinatorCopy } from '../../src/main/team-coordinator-backup';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember,
  setTeamProjectAccess } from '../../src/main/team-workspace';
import { checkedWorkAreas, type AreaCommand, type AreaRequest } from '../../src/shared/team-work-areas';
import { checkedManagerOverview } from '../../src/main/team-manager-response';
import { setTeamTopicMute } from '../../src/main/team-topic-mutes';

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'bl-team-areas-'));
  const file = join(root, 'team.sqlite');
  let store = new StudioStore(file);
  let now = Date.now();
  let http = new TeamCoordinatorHttp(store, undefined, () => now);
  let url = await http.start();
  onTestFinished(async () => {
    await http.close();
    store.close();
    rmSync(root, { force: true, recursive: true, maxRetries: 6 });
  }, 20_000);
  const projectId = store.createProject({ name: 'Test', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const create = (title: string) => store.createCard({ projectId, columnId, title, description: 'private/source.json' }).id;
  const a = create('Shop'), b = create('Stock');
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Test', ownerName: 'Owner', projectId });
  const workspaceId = owner.workspaceId;
  const user = (role: 'admin' | 'developer' | 'viewer') => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, workspaceId, role).secret, role);
  const profile = ({ member, credential }: ReturnType<typeof user>) => {
    const client = new TeamRemoteClient({ get: async () => ({ workspaceId, credential,
      coordinatorUrl: url, memberId: member.id }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
    const scope = { projectId, workspaceId, expectedMemberId: member.id };
    const get = () => client.teamManagerCoordination({ ...scope, includeWorkAreas: true });
    const read = async () => (await get()).workAreas!;
    const act = (cmd: AreaCommand) => client.changeTeamWorkArea({ ...cmd, ...scope });
    const send = (cmd: unknown) => fetch(url + '/v1/projects/' + projectId + '/work-areas', {
      method: 'POST', headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' },
      body: JSON.stringify(cmd),
    });
    return { client, scope, member, get, read, act, send };
  };
  const host = profile({ member: owner.owner, credential: owner.credential });
  const developer = profile(user('developer')), admin = profile(user('admin')), viewer = profile(user('viewer'));
  const request = (cardId: string, expectedRevision = 0) => ({ ...host.scope, cardId, expectedRevision, cardRevision: 0,
    area: 'dependencies', action: 'request', reason: 'change', confirmed: true } as const);
  const assign = (item: AreaRequest, expectedRevision = 1) => ({ ...host.scope, area: 'dependencies', confirmed: true,
    expectedRevision, cardId: item.cardId, cardRevision: item.cardRevision, action: 'coordinate', requestId: item.id, hours: 1 } as const);
  return { a, b, host, developer, admin, viewer, owner, projectId, request, assign, get store() { return store; },
    advance(ms: number) { now += ms; },
    async restart() {
      await http.close();
      store.close();
      store = new StudioStore(file);
      http = new TeamCoordinatorHttp(store, undefined, () => now);
      url = await http.start();
    } };
}

it('keeps distinct explicit requests, serializes competing coordinators and never grants execution or changes cards', async () => {
  const { host, developer, viewer, admin, request, assign, a, b } = await fixture();
  const before = await host.client.board(host.scope);
  expect((await host.read()).lists.every(list => !list.requests.length)).toBe(true);
  await expect(viewer.act(request(a))).rejects.toThrow();
  const first = (await developer.act(request(a))).lists[0]!.requests[0]!;
  expect(first).toMatchObject({ state: 'requested', mine: true });
  await expect(developer.act(assign(first))).rejects.toThrow();
  await expect(host.act(request(b))).rejects.toThrow();
  const second = (await admin.act(request(b, 1))).lists[0]!.requests.find(row => row.cardId === b)!;
  await expect(developer.act({ ...host.scope, area: 'dependencies', confirmed: true, expectedRevision: 2,
    cardId: b, cardRevision: 0, requestId: second.id, action: 'withdraw' })).rejects.toThrow();
  const results = await Promise.allSettled([host.act(assign(first, 2)), admin.act(assign(second, 2))]);
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  const shared = await viewer.read();
  expect(shared.lists[0]!.requests.map(row => row.state)).toEqual(['coordinating', 'requested']);
  expect(shared.lists[0]!.revision).toBe(3);
  expect(shared.canRequest || shared.canManage).toBe(false);
  expect(JSON.stringify(shared)).not.toMatch(/private|source.json|Shop|Stock|git|path|credential/i);
  await expect(admin.act(assign(shared.lists[0]!.requests[1]!, 3))).rejects.toThrow();
  const other = await developer.act({ ...request(a), area: 'schema' });
  expect(other.lists[1]!.requests[0]!.mine).toBe(true);
  expect((await host.client.board(host.scope)).cards).toEqual(before.cards);
});

it('keeps reminder preferences private and supports a deliberate rejection without affecting the other requests', async () => {
  const { host, developer, admin, projectId, owner, request, store, a, b } = await fixture();
  const first = (await developer.act({ ...request(a), area: 'navigation' })).lists[2]!.requests[0]!;
  await admin.act({ ...request(b, 1), area: 'navigation' });
  setTeamTopicMute(store.db, { credential: owner.credential, projectId, topicCardId: a, muted: true });
  expect((await host.read()).lists[2]!.muted).toBe(true);
  expect((await developer.read()).lists[2]!.muted).toBe(false);
  const after = await host.act({ ...host.scope, area: 'navigation', action: 'dismiss', requestId: first.id,
    expectedRevision: 2, cardId: a, cardRevision: 0, confirmed: true });
  expect(after.lists[2]!.muted).toBe(false);
  expect(after.lists[2]!.requests.map(row => row.cardId)).toEqual([b]);
});

it('maintains a witnessed duration across restart and requires a fresh choice after expiry and release', async () => {
  const f = await fixture();
  const { host, developer, admin, request, assign, a, b } = f;
  const first = (await developer.act(request(a))).lists[0]!.requests[0]!;
  const active = await admin.act(assign(first));
  expect(active.lists[0]!.requests[0]!.expiresAt).toBe(active.observedAt + 3_600_000);
  await f.restart();
  expect((await admin.read()).lists).toEqual(active.lists);
  const next = await developer.act(request(b, 2));
  f.advance(3_600_000);
  expect((await host.read()).lists[0]!.requests.map(item => item.state)).toEqual(['expired', 'requested']);
  const release = { ...host.scope, cardId: a, cardRevision: 0, area: 'dependencies', expectedRevision: 3,
    requestId: first.id, action: 'release', confirmed: true } as const;
  const released = await developer.act(release);
  expect(released.lists[0]!.requests).toEqual([next.lists[0]!.requests[1]]);
  await expect(host.act(release)).rejects.toThrow();
  f.advance(86_400_000);
  await expect(host.act(assign(released.lists[0]!.requests[0]!, 4))).rejects.toThrow();
  expect((await host.read()).lists[0]!.requests).toHaveLength(0);
  expect((await host.act(request(b, 4))).lists[0]!.requests[0]!.state).toBe('requested');
});

it.each(['lose-access', 'remove-admin', 'archive', 'edit', 'run-end'])('retires old approvals on %s and permits cleanup', async kind => {
  const f = await fixture();
  const { admin, host, developer, projectId, request, assign, owner, store, a } = f;
  const item = (await developer.act(request(a))).lists[0]!.requests[0]!;
  await admin.act(assign(item));
  if (kind === 'lose-access') {
    setTeamProjectAccess(store.db, owner.credential, projectId, developer.member.id, 'none');
    await expect(developer.read()).rejects.toThrow();
    setTeamProjectAccess(store.db, owner.credential, projectId, developer.member.id, 'read');
    await expect(developer.act({ ...host.scope, area: 'dependencies', action: 'release', requestId: item.id,
      expectedRevision: (await developer.read()).lists[0]!.revision, cardId: a, cardRevision: 0, confirmed: true })).rejects.toThrow();
    setTeamProjectAccess(store.db, owner.credential, projectId, developer.member.id, 'edit');
  } else if (kind === 'remove-admin') revokeTeamMember(store.db, owner.credential, admin.member.id);
  else if (kind === 'archive') {
    store.setCardArchived({ id: a, archived: true });
    store.setCardArchived({ id: a, archived: false });
  } else if (kind === 'edit') store.updateCard({ id: a, title: 'Updated' });
  else {
    const sessionId = randomUUID();
    store.db.prepare(`INSERT INTO sessions(id,project_id,card_id,agent_id,state,started_at)
      SELECT ?,?, ?,id,'running',? FROM agents LIMIT 1`).run(sessionId, projectId, a, new Date().toISOString());
    store.db.prepare("UPDATE sessions SET state='failed' WHERE id=?").run(sessionId);
  }
  const current = (await host.read()).lists[0]!;
  expect(current.requests[0]!.state).toBe('review');
  expect((await host.act({ ...host.scope, area: 'dependencies', action: 'release', requestId: item.id,
    expectedRevision: current.revision, cardId: a, cardRevision: 0, confirmed: true })).lists[0]!.requests).toEqual([]);
});

it('checks consent, scope, expiry, version, roles and pause. Cleanup is still available while paused', async () => {
  const { host, developer, request, assign, store, projectId, a, b } = await fixture();
  for (const patch of [{ confirmed: false }, { path: 'path' }, { area: 'file' }, { reason: 'other' },
    { cardRevision: 1 }, { projectId: randomUUID() }, { expectedMemberId: developer.member.id }, { cardId: randomUUID() }]) {
    expect((await host.send({ ...request(a), ...patch })).ok).toBe(false);
  }
  const first = (await developer.act(request(a))).lists[0]!.requests[0]!;
  for (const patch of [{ hours: 0 }, { hours: 25 }, { requestId: randomUUID() }, { cardId: b }]) {
    expect((await host.send({ ...assign(first), ...patch })).ok).toBe(false);
  }
  setProjectRunPause(store, { projectId, paused: true });
  await expect(host.act(request(b, 1))).rejects.toThrow();
  await expect(host.act(assign(first))).rejects.toThrow();
  await developer.act({ ...host.scope, area: 'dependencies', action: 'withdraw', requestId: first.id,
    expectedRevision: 1, cardId: a, cardRevision: 0, confirmed: true });
  expect((await host.read()).lists[0]!.requests).toEqual([]);
});

it('keeps old coordination reads unchanged and rejects unknown response data and mismatched accounts', async () => {
  const { host, request, viewer, a } = await fixture();
  await host.act(request(a));
  const old = await host.client.teamManagerCoordination(host.scope);
  const current = await host.get();
  const { workAreas, ...rest } = current;
  expect(rest).toEqual(old);
  expect(checkedManagerOverview(old, { ...host.scope, includeWorkAreas: true })).toEqual(old);
  expect(() => checkedWorkAreas(workAreas, viewer.scope)).toThrow();
  for (const patch of [{ id: 'hidden' }, { note: 'hidden' }, { expiresAt: Number.MAX_SAFE_INTEGER }, { state: 'coordinating' }]) {
    const changed = structuredClone(workAreas!);
    Object.assign(changed.lists[0]!.requests[0]!, patch);
    expect(() => checkedWorkAreas(changed, host.scope)).toThrow();
  }
});

it.each(['backup', 'restore'] as const)('drops temporary decisions from a staged %s copy and invalidates previews', async phase => {
  const { host, request, assign, store, a, b } = await fixture();
  const item = (await host.act(request(a))).lists[0]!.requests[0]!;
  await host.act(assign(item));
  await host.act(request(b, 2));
  prepareStagedCoordinatorCopy(store.db, phase);
  const current = (await host.read()).lists[0]!;
  expect(current.requests).toEqual([]);
  expect(current.revision).toBeGreaterThan(3);
  await expect(host.act(request(a, 3))).rejects.toThrow();
});
