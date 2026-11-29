import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { TeamProjectMessageOutboxStore } from '../../src/main/team-project-message-outbox';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { acceptTeamMemberInvite, addTeamProject, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember } from '../../src/main/team-workspace';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${value}`),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(7), shouldReEncrypt: false }),
};

it('shares one persistent project discussion with idempotent posts and current project rights', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-discussion-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const secondPath = join(root, 'second'); mkdirSync(secondPath);
  const second = store.createProject({ name: 'Second project', path: secondPath });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  addTeamProject(store.db, owner.credential, second.id);
  const editor = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
  const viewer = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
  let host = new TeamCoordinatorHttp(store);
  let base = '';
  const client = (credential: string, memberId: string) => {
    const path = join(root, memberId); mkdirSync(path);
    return new TeamRemoteClient({
      get: async () => ({ coordinatorUrl: base, credential, memberId }),
    } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, fetch,
    undefined, undefined, undefined, new TeamProjectMessageOutboxStore(path, secure));
  };
  const author = client(editor.credential, editor.member.id);
  const admin = client(owner.credential, owner.owner.id);
  const observer = client(viewer.credential, viewer.member.id);
  try {
    base = await host.start();
    const input = { workspaceId: owner.workspaceId, projectId: project.id, mutationId: randomUUID(),
      body: '  We should review the deployment path together.  ' };
    const first = await author.postProjectMessage(input);
    expect(first.repeated).toBe(false);
    expect(first.message).toMatchObject({ projectId: project.id, mutationId: input.mutationId,
      authorId: editor.member.id, authorName: 'Editor', body: input.body.trim() });
    const repeated = await author.postProjectMessage(input);
    expect(repeated).toEqual({ message: first.message, repeated: true });
    await expect(author.postProjectMessage({ ...input, body: 'Different text' })).rejects.toThrow('changed');
    await author.discardProjectMessage({ workspaceId: owner.workspaceId, projectId: project.id,
      mutationId: input.mutationId });
    await expect(admin.postProjectMessage(input)).rejects.toThrow('changed');
    await expect(author.postProjectMessage({ ...input, projectId: second.id })).rejects.toThrow('changed');
    await author.discardProjectMessage({ workspaceId: owner.workspaceId, projectId: second.id,
      mutationId: input.mutationId });
    expect(await author.listProjectMessages({ workspaceId: owner.workspaceId, projectId: second.id })).toEqual([]);
    expect(await observer.listProjectMessages({ workspaceId: owner.workspaceId, projectId: project.id }))
      .toEqual([first.message]);
    await expect(observer.postProjectMessage({ ...input, mutationId: randomUUID() })).rejects.toThrow('not permitted');

    await host.close();
    host = new TeamCoordinatorHttp(store);
    base = await host.start();
    expect(await author.listProjectMessages({ workspaceId: owner.workspaceId, projectId: project.id }))
      .toEqual([first.message]);
    revokeTeamMember(store.db, owner.credential, editor.member.id);
    await expect(author.listProjectMessages({ workspaceId: owner.workspaceId, projectId: project.id }))
      .rejects.toThrow('revoked');
    await expect(author.postProjectMessage({ ...input, mutationId: randomUUID() })).rejects.toThrow('revoked');
    expect(await observer.listProjectMessages({ workspaceId: owner.workspaceId, projectId: project.id }))
      .toEqual([first.message]);
  } finally { await host.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('rejects empty, oversized and control-character messages before storing them', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-discussion-invalid-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const host = new TeamCoordinatorHttp(store);
  try {
    const base = await host.start();
    const send = async (body: unknown) => fetch(`${base}/v1/projects/${project.id}/discussion/messages`, {
      method: 'POST', headers: { Authorization: `Bearer ${owner.credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mutationId: randomUUID(), body }),
    });
    for (const invalid of ['', ' \n ', 'x'.repeat(2_001), 'bad\u0000message', 17]) {
      const result = await send(invalid);
      expect(result.status).toBe(400);
    }
    expect(store.db.prepare('SELECT COUNT(*) AS count FROM team_project_messages').get())
      .toEqual({ count: 0 });
  } finally { await host.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('does not send a queued message under a switched account or accept an unrelated receipt', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-discussion-switch-'));
  try {
  const workspaceId = randomUUID();
  const projectId = randomUUID();
  const mutationId = randomUUID();
  const firstMember = randomUUID();
  const secondMember = randomUUID();
  let lookups = 0;
  const connections = { get: async () => ({ coordinatorUrl: 'http://127.0.0.1:12345',
    credential: 'synthetic', memberId: ++lookups === 1 ? firstMember : secondMember }) } as unknown as TeamConnectionStore;
  const request = vi.fn(async () => new Response('{}', { status: 200 }));
  const client = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore, request as typeof fetch,
    undefined, undefined, undefined, new TeamProjectMessageOutboxStore(root, secure));
  await expect(client.postProjectMessage({ workspaceId, projectId, mutationId, body: 'Review together' }))
    .rejects.toThrow('Team account changed');
  expect(request).not.toHaveBeenCalled();

  const stable = { get: async () => ({ coordinatorUrl: 'http://127.0.0.1:12345',
    credential: 'synthetic', memberId: firstMember }) } as unknown as TeamConnectionStore;
  const falseReceipt = vi.fn(async () => new Response(JSON.stringify({ repeated: false, message: {
    id: randomUUID(), projectId, mutationId: randomUUID(), authorId: firstMember,
    authorName: 'Synthetic', body: 'Review together', createdAt: new Date().toISOString(),
  } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  const guarded = new TeamRemoteClient(stable, {} as TeamJoinAttemptStore, falseReceipt as typeof fetch,
    undefined, undefined, undefined, new TeamProjectMessageOutboxStore(root, secure));
  await expect(guarded.postProjectMessage({ workspaceId, projectId, mutationId, body: 'Review together' }))
    .rejects.toThrow('unrelated team project message');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
