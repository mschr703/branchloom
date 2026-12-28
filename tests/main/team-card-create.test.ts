import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { TeamCardCreateOutboxStore } from '../../src/main/team-card-create-outbox';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember, setTeamCapabilityGrant } from '../../src/main/team-workspace';

it('binds drafts, retries and receipts to the displayed member, including a session change during a POST', async () => {
  const workspaceId = randomUUID(), projectId = randomUUID(), memberId = randomUUID(), cardId = randomUUID();
  const scope = { workspaceId, projectId, expectedMemberId: memberId };
  const fields = { columnId: randomUUID(), title: 'Private draft', mutationId: randomUUID() };
  const owner = { workspaceId, memberId, credential: randomUUID(), coordinatorUrl: 'https://team.example.test' };
  let connection = { ...owner, memberId: randomUUID(), credential: randomUUID() };
  const journal = { enqueue: vi.fn(), confirm: vi.fn(), acknowledge: vi.fn(), get: vi.fn() };
  const request = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const repeated = connection.credential !== owner.credential;
    if (!repeated) connection = { ...owner, credential: randomUUID() };
    return Response.json({ cardId, repeated });
  });
  const client = new TeamRemoteClient({ get: async () => connection } as unknown as TeamConnectionStore,
    {} as TeamJoinAttemptStore, request as typeof fetch, undefined, undefined, undefined, undefined,
    journal as unknown as TeamCardCreateOutboxStore);
  const receipt = { ...scope, mutationId: fields.mutationId, cardId };
  await expect(client.createCard({ ...scope, ...fields })).rejects.toMatchObject({ status: 403 });
  await expect(client.pendingCardCreate(scope)).rejects.toMatchObject({ status: 403 });
  await expect(client.acknowledgeCardCreate(receipt)).rejects.toMatchObject({ status: 403 });
  expect(request).not.toHaveBeenCalled();
  expect(journal.get).not.toHaveBeenCalled();
  expect(journal.enqueue).not.toHaveBeenCalled();
  expect(journal.acknowledge).not.toHaveBeenCalled();
  connection = owner;
  await expect(client.createCard({ ...scope, ...fields })).rejects.toMatchObject({ status: 403 });
  expect(journal.enqueue).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, memberId, ...fields, cardId: null });
  expect(journal.confirm).not.toHaveBeenCalled();
  await expect(client.createCard({ ...scope, ...fields })).resolves.toEqual({ cardId, repeated: true });
  expect(request.mock.calls.map(([, options]) => JSON.parse(String(options?.body)))).toEqual([fields, fields]);
  expect(journal.confirm).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, memberId, mutationId: fields.mutationId }, cardId);
  await client.acknowledgeCardCreate(receipt);
  expect(journal.acknowledge).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, memberId, mutationId: fields.mutationId, cardId });
});

it('never sends or queues a manual command without an explicit capability from the server', async () => {
  const workspaceId = randomUUID(), projectId = randomUUID(), memberId = randomUUID();
  const connection = { workspaceId, memberId, credential: randomUUID(), coordinatorUrl: 'https://team.example.test' };
  const input = { workspaceId, projectId, expectedMemberId: memberId, columnId: randomUUID(), title: 'Draft', mutationId: randomUUID() };
  const journal = { enqueue: vi.fn() };
  const request = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => Response.json({}));
  const client = new TeamRemoteClient({ get: async () => connection } as unknown as TeamConnectionStore,
    {} as TeamJoinAttemptStore, request as typeof fetch, undefined, undefined, undefined, undefined,
    journal as unknown as TeamCardCreateOutboxStore);
  await expect(client.createCard({ ...input, manualOnly: 'true' } as never)).rejects.toThrow('Invalid team card creation');
  expect(request).not.toHaveBeenCalled();
  for (const manualCardCreation of [undefined, 0, '1', true, 2]) {
    request.mockResolvedValueOnce(Response.json({ protocolCapabilities: { manualCardCreation } }));
    await expect(client.createCard({ ...input, manualOnly: true })).rejects.toThrow('Update the team server');
    expect(request.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([[`${connection.coordinatorUrl}/v1/workspace`, 'GET']]);
    request.mockClear();
  }
  expect(journal.enqueue).not.toHaveBeenCalled();
});

it('creates one canonical card for two clients, replays a lost reply after restart, and enforces approval and queue gates', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-create-'));
  const file = join(root, 'team.sqlite');
  let store = new StudioStore(file);
  let server = new TeamCoordinatorHttp(store);
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const column = store.snapshot(project.id).columns[0]!;
    mkdirSync(join(root, 'other'));
    const foreign = store.createProject({ name: 'Other project', path: join(root, 'other') });
    const foreignColumn = store.snapshot(foreign.id).columns[0]!;
    const agent = store.saveAgent({ name: 'Synthetic CLI', kind: 'custom', command: process.execPath,
      args: ['--version'], model: null, enabled: true });
    const autoColumn = store.createColumn({ projectId: project.id, name: 'Auto start', agentId: agent.id, autoStart: true });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
    const editor = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
    const admin = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'admin').secret, 'Admin');
    const viewer = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
    let base = await server.start();
    const post = (credential: string, value: object) => fetch(`${base}/v1/projects/${project.id}/cards`, {
      method: 'POST', headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(value),
    });
    const board = (credential: string) => fetch(`${base}/v1/projects/${project.id}/board`,
      { headers: { Authorization: `Bearer ${credential}` } });
    const input = { columnId: column.id, title: '  Shared task  ', mutationId: randomUUID() };
    expect((await post(editor.credential, input)).status).toBe(403);
    setTeamCapabilityGrant(store.db, owner.credential, project.id, editor.member.id, 'accept_plan', true);
    expect((await post(editor.credential, input)).status).toBe(403);
    expect((await post(viewer.credential, input)).status).toBe(403);
    expect((await post(owner.credential, { ...input, title: ' ' })).status).toBe(400);
    expect((await post(owner.credential, { ...input, columnId: foreignColumn.id })).status).toBe(400);
    expect((await post(owner.credential, { ...input, columnId: autoColumn.id })).status).toBe(400);
    const response = await post(owner.credential, input);
    expect(response.status).toBe(200);
    const created = await response.json() as { cardId: string; repeated: boolean };
    expect(created.repeated).toBe(false);
    expect(store.card(created.cardId)).toMatchObject({ title: 'Shared task', columnId: column.id });
    expect((await (await board(owner.credential)).json()).cards.map((card: { id: string }) => card.id)).toContain(created.cardId);
    expect((await (await board(editor.credential)).json()).cards.map((card: { id: string }) => card.id)).toContain(created.cardId);
    const remote = (credential: string, memberId: string) => new TeamRemoteClient({
      get: async () => ({ coordinatorUrl: 'https://team.example.test', credential, memberId }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore,
    ((target: string | URL | Request, init?: RequestInit) =>
      fetch(String(target).replace('https://team.example.test', base), init)) as typeof fetch);
    const ownerClient = remote(owner.credential, randomUUID());
    const editorClient = remote(editor.credential, editor.member.id);
    const remoteCreated = await ownerClient.createCard({ workspaceId: owner.workspaceId, projectId: project.id,
      columnId: column.id, title: 'Second shared task', mutationId: randomUUID() });
    expect((await editorClient.board({ workspaceId: owner.workspaceId, projectId: project.id }))
      .cards.map((card) => card.id)).toContain(remoteCreated.cardId);
    await server.close(); store.close();
    store = new StudioStore(file); server = new TeamCoordinatorHttp(store); base = await server.start();
    expect(await (await post(owner.credential, input)).json()).toEqual({ cardId: created.cardId, repeated: true });
    expect((await post(owner.credential, { ...input, title: 'Different task' })).status).toBe(409);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM cards WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(2);
    const adminResult = await post(admin.credential, { columnId: column.id, title: 'Admin task', mutationId: randomUUID() });
    expect(adminResult.status).toBe(200);
    const sealed = { isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: async (value: string) => Buffer.from(`sealed:${Buffer.from(value).toString('base64')}`),
      decryptStringAsync: async (value: Buffer) => ({
        result: Buffer.from(value.toString().slice(7), 'base64').toString(), shouldReEncrypt: false }) };
    const pendingStore = new TeamCardCreateOutboxStore(root, sealed);
    let loseReply = true;
    const unreliableRequest = (credential: string) => (async (target: string | URL | Request, init?: RequestInit) => {
      const response = await fetch(String(target).replace('https://team.example.test', base), init);
      if (loseReply && init?.method === 'POST' && String(target).endsWith(`/v1/projects/${project.id}/cards`)) {
        loseReply = false;
        throw new Error('Reply lost after commit');
      }
      return response;
    }) as typeof fetch;
    const journalClient = (credential: string, memberId: string) => new TeamRemoteClient({
      get: async () => ({ coordinatorUrl: 'https://team.example.test', credential, memberId }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore,
    unreliableRequest(credential), undefined, undefined, undefined, undefined, pendingStore);
    const pendingInput = { workspaceId: owner.workspaceId, projectId: project.id, expectedMemberId: owner.owner.id,
      columnId: column.id, title: 'Lost reply task', mutationId: randomUUID() };
    await expect(journalClient(owner.credential, owner.owner.id).createCard(pendingInput))
      .rejects.toThrow('Coordinator is unavailable');
    await server.close(); store.close();
    store = new StudioStore(file); server = new TeamCoordinatorHttp(store); base = await server.start();
    // Both accounts can accept plans. Switch before the permission check or while its reply is in flight.
    for (const ownerReads of [1, 2]) {
      let reads = 0;
      const switching = new TeamRemoteClient({
        get: async () => ({ coordinatorUrl: 'https://team.example.test', ...(++reads <= ownerReads
          ? { credential: owner.credential, memberId: owner.owner.id }
          : { credential: admin.credential, memberId: admin.member.id }) }),
      } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore,
      unreliableRequest(owner.credential), undefined, undefined, undefined, undefined, pendingStore);
      await expect(switching.pendingCardCreate({ workspaceId: owner.workspaceId, projectId: project.id }))
        .rejects.toThrow('account changed');
    }
    const restartedClient = journalClient(owner.credential, owner.owner.id);
    const wrongAccount = journalClient(admin.credential, admin.member.id);
    await expect(wrongAccount.createCard(pendingInput)).rejects.toMatchObject({ status: 403 });
    expect(await pendingStore.get({ workspaceId: owner.workspaceId, projectId: project.id, memberId: admin.member.id })).toBeNull();
    await expect(restartedClient.pendingCardCreate({ workspaceId: owner.workspaceId, projectId: project.id,
      expectedMemberId: admin.member.id })).rejects.toMatchObject({ status: 403 });
    const pending = await restartedClient.pendingCardCreate({ workspaceId: owner.workspaceId, projectId: project.id });
    expect(pending).toMatchObject({ title: pendingInput.title, mutationId: pendingInput.mutationId, cardId: null });
    await expect(restartedClient.createCard({ ...pendingInput, mutationId: randomUUID() }))
      .rejects.toThrow('Resolve the pending team card');
    const resumed = await restartedClient.createCard(pendingInput);
    expect(resumed.repeated).toBe(true);
    expect((await restartedClient.pendingCardCreate({ workspaceId: owner.workspaceId,
      projectId: project.id }))?.cardId).toBe(resumed.cardId);
    await restartedClient.acknowledgeCardCreate({ workspaceId: owner.workspaceId,
      projectId: project.id, mutationId: pendingInput.mutationId, cardId: resumed.cardId });
    expect(await restartedClient.pendingCardCreate({ workspaceId: owner.workspaceId, projectId: project.id })).toBeNull();
    await expect(restartedClient.createCard({ ...pendingInput, columnId: foreignColumn.id,
      mutationId: randomUUID() })).rejects.toThrow('HTTP 400');
    expect(await restartedClient.pendingCardCreate({ workspaceId: owner.workspaceId, projectId: project.id })).toBeNull();
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM cards WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(4);
    loseReply = true;
    const revokedInput = { ...pendingInput, expectedMemberId: admin.member.id, title: 'Revoked member task', mutationId: randomUUID() };
    await expect(journalClient(admin.credential, admin.member.id).createCard(revokedInput))
      .rejects.toThrow('Coordinator is unavailable');
    revokeTeamMember(store.db, owner.credential, admin.member.id);
    await expect(journalClient(admin.credential, admin.member.id).pendingCardCreate({
      workspaceId: owner.workspaceId, projectId: project.id })).rejects.toThrow('revoked');
    await expect(journalClient(admin.credential, admin.member.id).createCard(revokedInput))
      .rejects.toThrow('revoked');
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: null,
      activeWorkflowId: null, pauseReason: null });
    expect((await post(owner.credential, { columnId: column.id, title: 'Task for the queue', mutationId: randomUUID() })).status).toBe(200);
    expect((await post(owner.credential, input)).status).toBe(200);
    revokeTeamMember(store.db, owner.credential, editor.member.id);
    expect((await post(editor.credential, input)).status).toBe(401);
  } finally {
    await server.close(); store.close(); rmSync(root, { recursive: true, force: true });
  }
});
