import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { TeamProjectMessageOutboxStore } from '../../src/main/team-project-message-outbox';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${[...value].reverse().join('')}`),
  decryptStringAsync: async (value: Buffer) => ({ result: [...value.toString().slice(7)].reverse().join(''), shouldReEncrypt: false }),
};

it('seals a lost team message before send, keeps it after restart and retries exactly once by original ID', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-message-outbox-'));
  const store = new StudioStore(join(root, 'host.sqlite'));
  const project = store.createProject({ name: 'Synthetic', path: root });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const editor = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
  const host = new TeamCoordinatorHttp(store);
  try {
    const base = await host.start();
    const connection = { coordinatorUrl: base, credential: editor.credential, memberId: editor.member.id };
    const connections = { get: async () => connection } as unknown as TeamConnectionStore;
    const attempts = {} as TeamJoinAttemptStore;
    const outbox = new TeamProjectMessageOutboxStore(root, secure);
    let dropped = false;
    const unreliable: typeof fetch = async (target, init) => {
      const response = await fetch(target, init);
      if (!dropped && String(target).endsWith('/discussion/messages') && init?.method === 'POST') {
        dropped = true; await response.arrayBuffer(); throw new Error('Response lost after server commit');
      }
      return response;
    };
    const input = { workspaceId: owner.workspaceId, projectId: project.id, expectedMemberId: editor.member.id,
      mutationId: randomUUID(), body: 'Review the shared plan.' };
    const interrupted = new TeamRemoteClient(connections, attempts, unreliable,
      undefined, undefined, undefined, outbox);
    await expect(interrupted.postProjectMessage(input)).rejects.toThrow('unavailable');
    expect(await outbox.list({ workspaceId: owner.workspaceId, projectId: project.id,
      memberId: editor.member.id })).toMatchObject([{ mutationId: input.mutationId, body: input.body }]);
    const sealed = readFileSync(join(root, 'team-project-message-outbox.bin')).toString();
    expect(sealed).not.toContain(input.body);
    expect(sealed).not.toContain(input.mutationId);
    expect(store.db.prepare('SELECT COUNT(*) AS count FROM team_project_messages').get()).toEqual({ count: 1 });

    const restarted = new TeamRemoteClient(connections, attempts, fetch, undefined, undefined, undefined,
      new TeamProjectMessageOutboxStore(root, secure));
    const pending = await restarted.pendingProjectMessages(input);
    expect(pending).toMatchObject([{ mutationId: input.mutationId, body: input.body }]);
    // Merely reading the outbox never starts a network POST.
    expect(store.db.prepare('SELECT COUNT(*) AS count FROM team_project_messages').get()).toEqual({ count: 1 });
    const ownerClient = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: base,
      credential: owner.credential, memberId: owner.owner.id }) } as unknown as TeamConnectionStore,
      attempts, fetch, undefined, undefined, undefined, new TeamProjectMessageOutboxStore(root, secure));
    expect(await ownerClient.pendingProjectMessages({ ...input, expectedMemberId: owner.owner.id })).toEqual([]);
    await expect(ownerClient.postProjectMessage({ ...input, expectedMemberId: owner.owner.id })).rejects.toThrow('already queued');
    await expect(ownerClient.discardProjectMessage({ ...input, expectedMemberId: owner.owner.id })).rejects.toThrow('another account');
    await expect(restarted.postProjectMessage({ ...input, body: 'Different message.' })).rejects.toThrow('already queued');
    expect((await restarted.postProjectMessage(input)).repeated).toBe(true);
    expect(await restarted.pendingProjectMessages(input)).toEqual([]);
    expect(store.db.prepare('SELECT COUNT(*) AS count FROM team_project_messages').get()).toEqual({ count: 1 });
  } finally { await host.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('fails closed before a network send if protected storage is unavailable', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-message-protection-'));
  try {
    const request = vi.fn(async () => new Response('{}', { status: 200 }));
    const memberId = randomUUID();
    const connections = { get: async () => ({ coordinatorUrl: 'http://127.0.0.1:12345',
      credential: 'synthetic', memberId }) } as unknown as TeamConnectionStore;
    const outbox = new TeamProjectMessageOutboxStore(root, {
      ...secure, isAsyncEncryptionAvailable: async () => false,
    });
    const client = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore,
      request as typeof fetch, undefined, undefined, undefined, outbox);
    await expect(client.postProjectMessage({ expectedMemberId: memberId, workspaceId: randomUUID(), projectId: randomUUID(),
      mutationId: randomUUID(), body: 'Must stay local.' })).rejects.toThrow('unavailable');
    expect(request).not.toHaveBeenCalled();
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('cannot discard an outbox message while its network send is in flight', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-message-inflight-'));
  try {
    const workspaceId = randomUUID(); const projectId = randomUUID();
    const memberId = randomUUID(); const mutationId = randomUUID();
    let entered!: () => void; let release!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const request: typeof fetch = async () => {
      entered(); await gate;
      return new Response(JSON.stringify({ repeated: false, message: {
        id: randomUUID(), projectId, mutationId, authorId: memberId,
        authorName: 'Member', body: 'Pending', createdAt: new Date().toISOString(),
      } }), { status: 200 });
    };
    const connections = { get: async () => ({ coordinatorUrl: 'http://127.0.0.1:12345',
      credential: 'synthetic', memberId }) } as unknown as TeamConnectionStore;
    const client = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore,
      request, undefined, undefined, undefined, new TeamProjectMessageOutboxStore(root, secure));
    const input = { workspaceId, projectId, expectedMemberId: memberId, mutationId, body: 'Pending' };
    const sending = client.postProjectMessage(input);
    await started;
    await expect(client.discardProjectMessage(input))
      .rejects.toThrow('still being sent');
    release();
    await sending;
    expect(await client.pendingProjectMessages(input)).toEqual([]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('binds a live conversation and outbox to the member that opened it, even after a saved account switch', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-discussion-account-'));
  const store = new StudioStore(join(root, 'host.sqlite'));
  const host = new TeamCoordinatorHttp(store);
  try {
    const project = store.createProject({ name: 'Team project', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: project.id, ownerName: 'Owner' });
    const editor = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
    const coordinatorUrl = await host.start();
    const connections = new TeamConnectionStore(root, secure);
    const outbox = new TeamProjectMessageOutboxStore(root, secure);
    const connection = { workspaceId: owner.workspaceId, coordinatorUrl };
    const first = { ...connection, memberId: editor.member.id, displayName: 'Editor', role: 'editor' as const, credential: editor.credential };
    const second = { ...connection, memberId: owner.owner.id, displayName: 'Owner', role: 'owner' as const, credential: owner.credential };
    const scope = { workspaceId: owner.workspaceId, projectId: project.id, expectedMemberId: first.memberId };
    const otherScope = { ...scope, expectedMemberId: second.memberId };
    const send = { ...scope, mutationId: randomUUID(), body: 'From the original account', topicCardId: null };
    await connections.save(first);
    const request = vi.fn(async (url: string | URL | Request, init?: RequestInit) => fetch(url, init));
    const client = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore, request,
      undefined, undefined, undefined, outbox);

    await expect(client.listProjectMessages(scope)).resolves.toEqual([]);
    await connections.save(second);
    request.mockClear();
    const alternate = { workspaceId: scope.workspaceId, projectId: project.id, memberId: second.memberId,
      topicCardId: null, mutationId: randomUUID(), body: 'Different member draft' };
    await outbox.enqueue(alternate);
    const manager = { ...scope, sourceMessageId: randomUUID(), question: 'Review?', mutationId: randomUUID() };
    for (const action of [
      () => client.postProjectMessage(send),
      () => client.postProjectMessage({ ...send, expectedMemberId: '' }),
      () => client.pendingProjectMessages(scope),
      () => client.discardProjectMessage({ ...scope, mutationId: alternate.mutationId }),
      () => client.listProjectMessages(scope),
      () => client.setTeamTopicMute({ ...scope, topicCardId: null, muted: true }),
      () => client.listTeamTopicMutes(scope),
      () => client.listTeamManagerReplies({ ...scope, topicCardId: null }),
      () => client.teamManagerReplySource({ ...scope, replyId: randomUUID(), messageId: randomUUID(), topicCardId: null }),
      () => client.requestTeamManagerReply(manager),
      () => client.teamManagerSettings(scope.workspaceId, first.memberId),
      () => client.cardRunEvents({ ...scope, cardId: randomUUID() }),
    ]) await expect(action()).rejects.toMatchObject({ status: 403 });
    expect(request).not.toHaveBeenCalled();
    expect(await client.pendingProjectMessages(otherScope)).toEqual([alternate]);
    expect(await outbox.list()).toEqual([alternate]);

    await connections.save(first);
    const seal = outbox.enqueue.bind(outbox);
    vi.spyOn(outbox, 'enqueue').mockImplementationOnce(async message => {
      await seal(message);
      await connections.save(second);
    });
    await expect(client.postProjectMessage(send)).rejects.toMatchObject({ status: 403 });
    await expect(client.postProjectMessage(send)).rejects.toMatchObject({ status: 403 });
    expect(request).not.toHaveBeenCalled();
    expect(await client.pendingProjectMessages(otherScope)).toEqual([alternate]);
    await connections.save(first);
    expect(await client.pendingProjectMessages(scope)).toMatchObject([{ memberId: first.memberId, mutationId: send.mutationId }]);

    const list = outbox.list.bind(outbox);
    vi.spyOn(outbox, 'list').mockImplementationOnce(async filter => {
      const items = await list(filter);
      await connections.save(second);
      return items;
    });
    await expect(client.pendingProjectMessages(scope)).rejects.toMatchObject({ status: 403 });
    await connections.save(first);
    request.mockImplementationOnce(async (url, init) => {
      const response = await fetch(url, init);
      await connections.save(second);
      return response;
    });
    await expect(client.postProjectMessage(send)).rejects.toMatchObject({ status: 403 });
    await expect(client.postProjectMessage(send)).rejects.toMatchObject({ status: 403 });
    expect(request).toHaveBeenCalledOnce();
    await connections.save(first);
    expect(await client.postProjectMessage(send)).toMatchObject({ repeated: true, message: { authorId: first.memberId } });
    expect(await client.listProjectMessages(scope)).toMatchObject([{ body: send.body, authorId: first.memberId }]);
    expect(await outbox.list()).toEqual([alternate]);
  } finally {
    await host.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
