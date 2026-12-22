import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp, TeamCoordinatorLiveState } from '../../src/main/team-coordinator-http';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamLocalService } from '../../src/main/team-local-service';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { LIVE_BODY_LIMIT, packPixels, unpackPixels } from '../../src/main/team-live-pixels';
import { checkedLiveState, liveRequest } from '../../src/main/team-live-preview';
import { setTeamMemberCodeAccess } from '../../src/main/team-code-access';
import { acceptTeamMemberInvite, addTeamProject, changeTeamMemberRole, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember, setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';
import { LIVE_CHANGED, LIVE_DENIED, LIVE_FRAME_MS, LIVE_LIMIT, LIVE_TTL_MS } from '../../src/shared/team-live-preview';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(value),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString(), shouldReEncrypt: false }),
};
const picture = packPixels(390, 844, Buffer.alloc(390 * 844 * 3, 73))!;
const changed = packPixels(1024, 640, Buffer.alloc(1024 * 640 * 3, 95))!;
const start = { action: 'start', commit: 'a'.repeat(40), confirmed: true, picture } as const;

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-live-'));
  const store = new StudioStore(join(root, 'team.sqlite'));
  const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
  const owner = createTeamWorkspace(store.db, { projectId, workspaceName: 'Test', ownerName: 'Owner' });
  const { workspaceId } = owner;
  const invite = (role: 'developer' | 'viewer') => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, workspaceId, role).secret, role);
  const member = invite('developer'), viewer = invite('viewer');
  const grant = (grant: boolean) => setTeamCapabilityGrant(store.db, owner.credential, projectId,
    member.member.id, 'share_result', grant);
  const ownerScope = { projectId, workspaceId, expectedMemberId: owner.owner.id };
  let now = Date.now();
  const state = new TeamCoordinatorLiveState();
  const server = new TeamCoordinatorHttp(store, undefined, () => now, state);
  const peer = new TeamCoordinatorHttp(store, undefined, () => now, state);
  const profile = async (coordinatorUrl: string, who: typeof member | typeof owner) => {
    const dir = join(root, randomUUID());
    mkdirSync(dir);
    const connections = new TeamConnectionStore(dir, secure);
    const { id, displayName, role } = 'owner' in who ? who.owner : who.member;
    await connections.save({ workspaceId, coordinatorUrl, displayName, memberId: id, credential: who.credential, role });
    const client = new TeamRemoteClient(connections, new TeamJoinAttemptStore(dir, secure));
    return { client, connections, scope: { projectId, workspaceId, expectedMemberId: id } };
  };
  return { root, store, projectId, workspaceId, owner, member, viewer, ownerScope, state, server, peer, profile, grant,
    now: () => now,
    advance(ms: number) { now += ms; },
    async close() {
      await Promise.all([peer.close(), server.close()]);
      store.close();
      rmSync(root, { force: true, recursive: true });
    } };
}

it('shares only changed frames across authenticated profiles, with one publisher and revocable owner control', async () => {
  const f = fixture();
  try {
    const [url, other] = await Promise.all([f.server.start(), f.peer.start()]);
    const [host, member, viewer, secondDevice] = await Promise.all([f.profile(url, f.owner),
      f.profile(other, f.member), f.profile(url, f.viewer), f.profile(url, f.member)]);
    const send = member.client.livePreview.bind(member.client, member.scope);
    const read = (known?: string) => viewer.client.livePreview(viewer.scope, undefined, undefined, known);
    await expect(send(start)).rejects.toThrow(LIVE_DENIED);
    await expect(viewer.client.livePreview(viewer.scope, start)).rejects.toThrow(LIVE_DENIED);
    f.grant(true);
    const first = await send(start);
    expect(first).toMatchObject({ canShare: true, owner: false, stream: { presenterId: f.member.member.id, commit: start.commit } });
    expect(first.stream).not.toHaveProperty('picture');
    const { streamId, frameId } = first.stream!;
    const update = { action: 'update', commit: start.commit, streamId, picture: changed } as const;
    const stop = { action: 'stop', streamId } as const;
    const current = await read();
    expect(current).toMatchObject({ canShare: false, stream: { picture, frameId, presenterName: 'developer' } });
    expect(current.stream).not.toHaveProperty('publisherId');
    expect((await read(frameId)).stream).not.toHaveProperty('picture');
    await expect(host.client.livePreview(host.scope, start)).rejects.toThrow(LIVE_CHANGED);
    await expect(host.client.livePreview(host.scope, update)).rejects.toThrow(LIVE_DENIED);
    await expect(secondDevice.client.livePreview(secondDevice.scope, update)).rejects.toThrow(LIVE_DENIED);
    await expect(viewer.client.livePreview(viewer.scope, stop)).rejects.toThrow(LIVE_DENIED);
    await expect(send(update)).rejects.toThrow(LIVE_LIMIT);
    f.advance(LIVE_FRAME_MS);
    await expect(send({ ...update, commit: 'b'.repeat(40) })).rejects.toThrow(LIVE_CHANGED);
    const next = await send(update);
    expect(next.stream?.frameId).not.toBe(frameId);
    expect((await read(frameId)).stream).toMatchObject({ picture: changed, frameId: next.stream!.frameId });
    expect((await send(update)).stream?.frameId).toBe(next.stream!.frameId);
    f.advance(10_000);
    expect((await send({ action: 'keep', streamId })).stream?.frameId).toBe(next.stream!.frameId);
    f.advance(6_000);
    expect((await read()).stream?.frameId).toBe(next.stream!.frameId);
    await host.client.livePreview(host.scope, stop);
    expect((await read()).stream).toBeNull();
    await expect(send(update)).rejects.toThrow(LIVE_CHANGED);
    const replacement = (await send(start)).stream!;
    expect(replacement.streamId).not.toBe(streamId);
    await expect(send(stop)).rejects.toThrow(LIVE_CHANGED);
    expect((await send({ action: 'stop', streamId: replacement.streamId })).stream).toBeNull();
    await send(start);
    f.advance(LIVE_TTL_MS);
    expect((await read()).stream).toBeNull();
    const last = (await send(start)).stream!;
    await f.peer.close();
    expect((await read(last.frameId)).stream).toBeNull();
  } finally { await f.close(); }
}, 30_000);

it('rechecks roles, project limits, membership and pause before returning pixels', async () => {
  const f = fixture();
  try {
    const url = await f.server.start();
    const [host, member, viewer] = await Promise.all([f.profile(url, f.owner), f.profile(url, f.member), f.profile(url, f.viewer)]);
    const read = () => host.client.livePreview(host.scope);
    const share = () => member.client.livePreview(member.scope, start);
    const path = join(f.root, 'private');
    mkdirSync(path);
    const projectId = f.store.createProject({ name: 'Other', path }).id;
    addTeamProject(f.store.db, f.owner.credential, projectId, true);
    f.grant(true);
    await share();
    expect((await host.client.livePreview({ ...host.scope, projectId })).stream).toBeNull();
    await expect(member.client.livePreview({ ...member.scope, projectId })).rejects.toThrow(LIVE_DENIED);
    await expect(member.client.livePreview(host.scope)).rejects.toThrow(LIVE_DENIED);
    setTeamProjectAccess(f.store.db, f.owner.credential, f.projectId, f.viewer.member.id, 'none');
    await expect(viewer.client.livePreview(viewer.scope)).rejects.toThrow(LIVE_DENIED);
    expect((await read()).stream?.picture).toBe(picture);
    f.grant(false);
    expect((await read()).stream).toBeNull();
    f.grant(true);
    expect((await read()).stream).toBeNull();
    await share();
    changeTeamMemberRole(f.store.db, { credential: f.owner.credential, role: 'admin', memberId: f.member.member.id,
      mutationId: randomUUID(), expectedRevision: 0 });
    expect((await read()).stream).toBeNull();
    await share();
    f.store.db.prepare('INSERT INTO project_run_pauses VALUES (?, ?)').run(f.projectId, new Date().toISOString());
    expect(await read()).toMatchObject({ stream: null, canShare: false });
    await expect(share()).rejects.toThrow(LIVE_DENIED);
    f.store.db.prepare('DELETE FROM project_run_pauses').run();
    await share();
    revokeTeamMember(f.store.db, f.owner.credential, f.member.member.id);
    expect((await read()).stream).toBeNull();
    await expect(share()).rejects.toThrow(LIVE_DENIED);
  } finally { await f.close(); }
}, 30_000);

it('binds guarded live reads and writes to the active project revision across a rapid archive and restore', async () => {
  const f = fixture();
  let revision = '0', archived = false;
  const guarded = new TeamCoordinatorHttp(f.store, undefined, f.now, f.state, null, false,
    (id, expected) => id === f.projectId && !archived && (expected === undefined || expected === revision));
  try {
    const url = await guarded.start() + '/v1/projects/' + f.projectId + '/live-preview';
    const publisherId = randomUUID();
    const call = (expected: string | null, command?: object, knownFrameId?: string) =>
      fetch(url + (knownFrameId ? '/' + knownFrameId : ''), {
        method: command ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + (command ? f.owner.credential : f.viewer.credential),
          ...(expected !== null && { 'x-branchloom-project-revision': expected }),
          ...(command && { 'Content-Type': 'application/json' }) },
        body: command && JSON.stringify({ ...f.ownerScope, publisherId, ...command }),
      });
    expect((await call(null, start)).status).toBe(403);
    const { stream } = await (await call(revision, start)).json();
    expect(stream).not.toHaveProperty('projectRevision');
    expect((await call(null)).status).toBe(403);
    expect((await call('wrong', undefined, stream.frameId)).status).toBe(403);
    expect((await (await call(revision)).json()).stream.picture).toBe(picture);
    archived = true;
    revision = '1';
    expect((await call(revision)).status).toBe(403);
    archived = false;
    revision = '2';
    expect((await call('0')).status).toBe(403);
    expect((await (await call(revision, undefined, stream.frameId)).json()).stream).toBeNull();
    expect((await call(revision, { action: 'keep', streamId: stream.streamId })).status).toBe(409);

    // Neither viewer nor publisher made a request while the project was archived.
    for (const action of ['keep', 'update']) {
      const current = (await (await call(revision, start)).json()).stream;
      revision = String(Number(revision) + 2);
      f.advance(LIVE_FRAME_MS);
      const command = { action, streamId: current.streamId,
        ...(action === 'update' && { commit: start.commit, picture: changed }) };
      expect((await call(revision, command)).status).toBe(409);
      expect((await (await call(revision)).json()).stream).toBeNull();
    }
  } finally { await guarded.close(); await f.close(); }
}, 30_000);

it('drops the last image from memory on the next heartbeat without waiting for any further request', async () => {
  const f = fixture();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    await f.server.start();
    const previews = f.state.previews;
    previews.exchange(f.store, f.owner.credential, randomUUID(), f.projectId, f.now(), liveRequest(f.ownerScope, randomUUID(), start));
    // Inspect storage directly. Calling exchange() to test expiry would itself remove the frame.
    const frames = previews['frames'];
    expect(frames.get(f.projectId)?.picture).toBe(picture);
    f.advance(LIVE_TTL_MS - 1);
    vi.advanceTimersByTime(5_000);
    expect(frames.size).toBe(1);
    f.advance(1);
    vi.advanceTimersByTime(5_000);
    expect(frames.size).toBe(0);
  } finally { await f.close(); vi.useRealTimers(); }
}, 30_000);

it('cannot revive withdrawn sharing by restoring the grant, access or project before the next poll', async () => {
  const f = fixture();
  try {
    const url = await f.server.start();
    const [host, member] = await Promise.all([f.profile(url, f.owner), f.profile(url, f.member)]);
    const access = (value: 'read' | 'edit') =>
      setTeamProjectAccess(f.store.db, f.owner.credential, f.projectId, f.member.member.id, value);
    f.grant(true);
    for (const withdrawAndRestore of [
      () => { f.grant(false); f.grant(true); },
      () => { access('read'); access('edit'); },
      () => { for (const allowed of [false, true]) setTeamMemberCodeAccess(f.store.db, f.member.member.id, allowed); },
      () => {
        f.store.db.prepare('INSERT INTO project_run_pauses VALUES (?, ?)').run(f.projectId, new Date().toISOString());
        f.store.db.prepare('DELETE FROM project_run_pauses WHERE project_id = ?').run(f.projectId);
      },
    ]) {
      const { stream } = await member.client.livePreview(member.scope, start);
      withdrawAndRestore();
      expect((await host.client.livePreview(host.scope)).stream).toBeNull();
      await expect(member.client.livePreview(member.scope, { action: 'keep', streamId: stream!.streamId }))
        .rejects.toThrow(LIVE_CHANGED);
    }
  } finally { await f.close(); }
}, 30_000);

it('uses a running local owner and clears its frame when hosting stops', async () => {
  const f = fixture();
  const profile = await f.profile(await f.server.start(), f.owner);
  await f.server.close();
  const host = new TeamLocalService(f.store, profile.connections);
  try {
    await expect(host.livePreview(f.ownerScope, start)).rejects.toThrow(LIVE_DENIED);
    const url = await host.resumeSavedHost();
    const viewer = await f.profile(url!, f.viewer);
    await expect(host.livePreview(viewer.scope, start)).rejects.toThrow(LIVE_DENIED);
    const { stream } = await host.livePreview(f.ownerScope, start);
    expect((await viewer.client.livePreview(viewer.scope)).stream?.frameId).toBe(stream!.frameId);
    await host.close();
    await expect(host.livePreview(f.ownerScope)).rejects.toThrow(LIVE_DENIED);
    await host.resumeSavedHost();
    expect((await viewer.client.livePreview(viewer.scope)).stream).toBeNull();
  } finally { await host.close(); await f.close(); }
}, 30_000);

it('keeps network input bounded and refuses anonymous, cross-account, malformed and unconfirmed requests', async () => {
  const f = fixture();
  try {
    const base = await f.server.start();
    const url = base + '/v1/projects/' + f.projectId + '/live-preview';
    const headers = { Authorization: 'Bearer ' + f.owner.credential, 'Content-Type': 'application/json' };
    const body = { ...start, ...f.ownerScope, publisherId: randomUUID() };
    const send = (change: object) => fetch(url, { method: 'POST', headers, body: JSON.stringify({ ...body, ...change }) });
    expect((await fetch(url)).status).toBe(401);
    expect((await fetch(url, { headers: { ...headers, Origin: 'https://example.invalid' } })).status).toBe(403);
    expect((await fetch(url + '?target=denied', { headers })).status).toBe(400);
    expect((await send({ expectedMemberId: f.member.member.id })).status).toBe(403);
    expect((await send({ workspaceId: randomUUID() })).status).toBe(403);
    for (const change of [{ url: 'https://example.invalid' }, { confirmed: false }, { commit: 'latest' },
      { picture: '1x1:' + deflateRawSync(Buffer.alloc(1024)).toString('base64') },
      { picture: 'x'.repeat(LIVE_BODY_LIMIT + 1) }]) expect((await send(change)).status).toBe(400);
    expect((await (await fetch(url, { headers })).json()).stream).toBeNull();
  } finally { await f.close(); }
}, 30_000);

it('validates compressed RGB dimensions, exact length, canonical encoding and trailing bytes', () => {
  expect(unpackPixels(picture)).toMatchObject({ width: 390, height: 844 });
  expect(unpackPixels(changed).rgb.equals(Buffer.alloc(1024 * 640 * 3, 95))).toBe(true);
  expect(packPixels(1024, 1024, randomBytes(1024 * 1024 * 3))).toBeNull();
  const extra = Buffer.concat([deflateRawSync(Buffer.alloc(3)), Buffer.from('hidden')]);
  for (const invalid of ['1x1:' + extra.toString('base64'), picture + ' ', picture.slice(0, -5),
    picture.replace('390x844', '390x845'), '1025x1:AAAA', '0x1:AAAA', 'data:image/png;base64,AAAA'])
    expect(() => unpackPixels(invalid)).toThrow('Invalid');
});

it('discards late, unrelated and malformed coordinator responses', () => {
  const scope = { projectId: randomUUID(), workspaceId: randomUUID(), expectedMemberId: randomUUID() };
  const stream = { remainingMs: 200, frameId: randomUUID(), streamId: randomUUID(), presenterId: randomUUID(),
    presenterName: 'Member', picture, commit: start.commit };
  const data = { ...scope, owner: false, canShare: false, stream };
  const read = (value: unknown) => checkedLiveState(value, scope, undefined, undefined, 0);
  expect(checkedLiveState(data, scope, undefined, undefined, 201).stream).toBeNull();
  for (const change of [{ workspaceId: randomUUID() }, { expectedMemberId: randomUUID() }, { projectId: randomUUID() },
    { stream: { ...stream, picture: 'bad' } }, { stream: { ...stream, remainingMs: LIVE_TTL_MS + 1 } }])
    expect(() => read({ ...data, ...change })).toThrow();
});

it('keeps the fixed cloud route and discards a late picture after a saved session rotates', async () => {
  const f = fixture();
  try {
    const url = 'https://example.invalid/cloud';
    const { scope, connections } = await f.profile(url, f.viewer);
    const expected = await connections.get(scope.workspaceId);
    const frameId = randomUUID();
    const calls: string[] = [];
    const remote = new TeamRemoteClient(connections, new TeamJoinAttemptStore(f.root, secure), async (input, init) => {
      calls.push(String(input));
      expect(init?.redirect).toBe('error');
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer ' + f.viewer.credential);
      await connections.save({ ...expected!, credential: randomBytes(32).toString('base64url') });
      return Response.json({ ...scope, owner: false, canShare: false, stream: { presenterId: f.member.member.id,
        presenterName: 'Member', frameId: randomUUID(), commit: start.commit, streamId: randomUUID(),
        remainingMs: LIVE_TTL_MS, picture } });
    });
    const account = await remote.checkoutSession(scope.workspaceId);
    await expect(remote.livePreview(scope, undefined, account, frameId)).rejects.toThrow();
    await expect(remote.livePreview(scope, undefined, account)).rejects.toThrow();
    expect(calls).toEqual([url + '/v1/projects/' + scope.projectId + '/live-preview/' + frameId]);
  } finally { await f.close(); }
}, 30_000);
