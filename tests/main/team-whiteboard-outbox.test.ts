import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { TeamWhiteboardOutboxStore } from '../../src/main/team-whiteboard-outbox';
import { StudioStore } from '../../src/main/store';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${[...value].reverse().join('')}`),
  decryptStringAsync: async (value: Buffer) => ({ result: [...value.toString().slice(7)].reverse().join(''), shouldReEncrypt: false }),
};

it('keeps a lost Whiteboard reply encrypted across restart and retries only the original mutation ID', async () => {
  const hostRoot = mkdtempSync(join(tmpdir(), 'branchloom-wb-outbox-host-'));
  const guestRoot = mkdtempSync(join(tmpdir(), 'branchloom-wb-outbox-guest-'));
  const store = new StudioStore(join(hostRoot, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic', path: hostRoot });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const editor = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
  const host = new TeamCoordinatorHttp(store);
  try {
    const base = await host.start();
    const connection = { coordinatorUrl: base, credential: editor.credential, memberId: editor.member.id };
    const connections = { get: async () => connection } as unknown as TeamConnectionStore;
    const attempts = {} as TeamJoinAttemptStore;
    let dropped = false;
    const unreliable: typeof fetch = async (input, init) => {
      const response = await fetch(input, init);
      if (!dropped && String(input).endsWith('/whiteboard/mutations') && init?.method === 'POST') {
        dropped = true;
        await response.arrayBuffer();
        throw new Error('Response lost after server commit');
      }
      return response;
    };
    const outbox = new TeamWhiteboardOutboxStore(guestRoot, secure);
    const interrupted = new TeamRemoteClient(connections, attempts, unreliable, undefined, undefined, outbox);
    const input = { workspaceId: owner.workspaceId, projectId: project.id, mutationId: randomUUID(),
      operation: { kind: 'create-node' as const, title: 'Unpublished sketch', x: 20, y: 30, shape: 'step' as const } };
    await expect(interrupted.mutateWhiteboard(input)).rejects.toThrow('unavailable');
    expect(await outbox.list({ workspaceId: owner.workspaceId, projectId: project.id,
      memberId: editor.member.id }))
      .toMatchObject([{ mutationId: input.mutationId, state: 'uncertain' }]);
    const sealed = readFileSync(join(guestRoot, 'team-whiteboard-outbox.bin')).toString();
    expect(sealed).not.toContain('Unpublished sketch');
    expect(sealed).not.toContain(input.mutationId);
    expect(store.db.prepare('SELECT COUNT(*) AS count FROM whiteboard_nodes WHERE project_id = ?')
      .get(project.id)).toEqual({ count: 1 });
    const resumed = new TeamRemoteClient(connections, attempts, fetch, undefined, undefined,
      new TeamWhiteboardOutboxStore(guestRoot, secure));
    const ownerOnSameDevice = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: base,
      credential: owner.credential, memberId: owner.owner.id }) } as unknown as TeamConnectionStore,
      attempts, fetch, undefined, undefined, new TeamWhiteboardOutboxStore(guestRoot, secure));
    expect(await ownerOnSameDevice.pendingWhiteboardMutations({ workspaceId: owner.workspaceId,
      projectId: project.id })).toEqual([]);
    await expect(ownerOnSameDevice.mutateWhiteboard(input)).rejects.toThrow('already queued');
    await expect(ownerOnSameDevice.discardWhiteboardMutation({ workspaceId: owner.workspaceId,
      projectId: project.id, mutationId: input.mutationId })).rejects.toThrow('another project');
    const pending = await resumed.pendingWhiteboardMutations({ workspaceId: owner.workspaceId, projectId: project.id });
    expect(pending).toMatchObject([{ mutationId: input.mutationId, state: 'uncertain', operation: input.operation }]);
    expect((await resumed.mutateWhiteboard(pending[0]!)).repeated).toBe(true);
    expect(await resumed.pendingWhiteboardMutations({ workspaceId: owner.workspaceId, projectId: project.id })).toEqual([]);
    expect(store.db.prepare('SELECT COUNT(*) AS count FROM whiteboard_nodes WHERE project_id = ?')
      .get(project.id)).toEqual({ count: 1 });
  } finally {
    await host.close(); store.close();
    rmSync(hostRoot, { recursive: true, force: true });
    rmSync(guestRoot, { recursive: true, force: true });
  }
});

it('keeps 409 Whiteboard conflicts in the protected outbox until explicit discard', async () => {
  const hostRoot = mkdtempSync(join(tmpdir(), 'branchloom-wb-conflict-host-'));
  const guestRoot = mkdtempSync(join(tmpdir(), 'branchloom-wb-conflict-guest-'));
  const store = new StudioStore(join(hostRoot, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic', path: hostRoot });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const editor = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
  const host = new TeamCoordinatorHttp(store);
  try {
    const base = await host.start();
    const connections = { get: async () => ({ coordinatorUrl: base, credential: editor.credential,
      memberId: editor.member.id }) } as unknown as TeamConnectionStore;
    const attempts = {} as TeamJoinAttemptStore;
    const outbox = new TeamWhiteboardOutboxStore(guestRoot, secure);
    const client = new TeamRemoteClient(connections, attempts, fetch, undefined, undefined, outbox);
    const created = await client.mutateWhiteboard({ workspaceId: owner.workspaceId, projectId: project.id,
      mutationId: randomUUID(), operation: { kind: 'create-node', title: 'Draft', x: 0, y: 0 } });
    const nodeId = created.node!.id;
    await client.mutateWhiteboard({ workspaceId: owner.workspaceId, projectId: project.id,
      mutationId: randomUUID(), operation: { kind: 'update-node', id: nodeId, expectedRevision: 0, title: 'Current' } });
    const stale = { workspaceId: owner.workspaceId, projectId: project.id, mutationId: randomUUID(),
      operation: { kind: 'update-node' as const, id: nodeId, expectedRevision: 0,
        title: 'Old edit', base: { title: 'Draft' } } };
    await expect(client.mutateWhiteboard(stale)).rejects.toThrow('changed');
    expect((await outbox.list())[0]).toMatchObject({ mutationId: stale.mutationId, state: 'conflict' });
    const restarted = new TeamWhiteboardOutboxStore(guestRoot, secure);
    expect(await restarted.list()).toMatchObject([{ mutationId: stale.mutationId, state: 'conflict' }]);
    await client.discardWhiteboardMutation({ workspaceId: owner.workspaceId, projectId: project.id,
      mutationId: stale.mutationId });
    expect(await restarted.list()).toEqual([]);
    expect(store.db.prepare('SELECT title FROM whiteboard_nodes WHERE id = ?').get(nodeId)).toEqual({ title: 'Current' });
  } finally {
    await host.close(); store.close();
    rmSync(hostRoot, { recursive: true, force: true });
    rmSync(guestRoot, { recursive: true, force: true });
  }
});

it('fails closed before sending when OS protection is unavailable', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-wb-protection-'));
  try {
    const request = vi.fn(async () => new Response('{}', { status: 200 }));
    const connections = { get: async () => ({ coordinatorUrl: 'http://127.0.0.1:12345',
      credential: 'test', memberId: randomUUID() }) } as unknown as TeamConnectionStore;
    const unavailable = { ...secure, isAsyncEncryptionAvailable: async () => false };
    const client = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore,
      request as typeof fetch, undefined, undefined, new TeamWhiteboardOutboxStore(root, unavailable));
    await expect(client.mutateWhiteboard({ workspaceId: randomUUID(), projectId: randomUUID(),
      mutationId: randomUUID(), operation: { kind: 'create-node', title: 'Must stay local', x: 0, y: 0 } }))
      .rejects.toThrow('Protected team Whiteboard storage is unavailable');
    expect(request).not.toHaveBeenCalled();
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('blocks discarding a Whiteboard mutation while its send is in flight', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-wb-inflight-'));
  try {
    const workspaceId = randomUUID();
    const projectId = randomUUID();
    const memberId = randomUUID();
    const mutationId = randomUUID();
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => { enter = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const request: typeof fetch = async () => {
      enter();
      await gate;
      return new Response(JSON.stringify({ projectId, revision: 1, repeated: false,
        node: { id: randomUUID() } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const connections = { get: async () => ({ coordinatorUrl: 'http://127.0.0.1:12345',
      credential: 'test', memberId }) } as unknown as TeamConnectionStore;
    const client = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore,
      request, undefined, undefined, new TeamWhiteboardOutboxStore(root, secure));
    const input = { workspaceId, projectId, mutationId,
      operation: { kind: 'create-node' as const, title: 'Pending', x: 0, y: 0 } };
    const sending = client.mutateWhiteboard(input);
    await entered;
    await expect(client.discardWhiteboardMutation({ workspaceId, projectId, mutationId }))
      .rejects.toThrow('still being sent');
    release();
    await expect(sending).resolves.toMatchObject({ projectId, repeated: false });
    expect(await client.pendingWhiteboardMutations({ workspaceId, projectId })).toEqual([]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('does not send a mutation while an earlier discard awaits account lookup', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-wb-discard-race-'));
  try {
    const workspaceId = randomUUID();
    const projectId = randomUUID();
    const memberId = randomUUID();
    const mutationId = randomUUID();
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => { enter = resolve; });
    const accountGate = new Promise<void>((resolve) => { release = resolve; });
    let lookups = 0;
    const connections = { get: async () => {
      lookups += 1;
      if (lookups === 1) { enter(); await accountGate; }
      return { coordinatorUrl: 'http://127.0.0.1:12345', credential: 'test', memberId };
    } } as unknown as TeamConnectionStore;
    const request = vi.fn(async () => new Response('{}', { status: 200 }));
    const client = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore,
      request as typeof fetch, undefined, undefined, new TeamWhiteboardOutboxStore(root, secure));
    const discarding = client.discardWhiteboardMutation({ workspaceId, projectId, mutationId });
    await entered;
    await expect(client.mutateWhiteboard({ workspaceId, projectId, mutationId,
      operation: { kind: 'create-node', title: 'Cannot race discard', x: 0, y: 0 } }))
      .rejects.toThrow('being discarded');
    release();
    await discarding;
    expect(request).not.toHaveBeenCalled();
    expect(await client.pendingWhiteboardMutations({ workspaceId, projectId })).toEqual([]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('bounds stored mutations and refuses to reuse an ID for another project or command', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-wb-outbox-bound-'));
  try {
    const outbox = new TeamWhiteboardOutboxStore(root, secure);
    const workspaceId = randomUUID();
    const projectId = randomUUID();
    const memberId = randomUUID();
    const mutationId = randomUUID();
    const operation = { kind: 'create-node' as const, title: 'Draft', x: 0, y: 0 };
    await outbox.enqueue({ workspaceId, projectId, memberId, mutationId, operation });
    await expect(outbox.enqueue({ workspaceId, projectId, memberId, mutationId,
      operation: { ...operation, title: 'Different' } })).rejects.toThrow('already queued');
    await expect(outbox.discard({ workspaceId, projectId: randomUUID(), memberId, mutationId }))
      .rejects.toThrow('another project');
    for (let index = 1; index < 100; index += 1)
      await outbox.enqueue({ workspaceId, projectId, memberId, mutationId: randomUUID(), operation });
    expect((await outbox.list()).length).toBe(100);
    await expect(outbox.enqueue({ workspaceId, projectId, memberId, mutationId: randomUUID(), operation }))
      .rejects.toThrow('outbox is full');
    expect((await outbox.list()).length).toBe(100);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
