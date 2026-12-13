import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { expect, it } from 'vitest';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { startHostedLoopbackTeamCoordinator } from '../../src/main/team-coordinator-service';
import { bootstrapHostedWorkspace } from '../../src/main/team-hosted-accounts';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { StudioStore } from '../../src/main/store';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(value),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString(), shouldReEncrypt: false }),
};

async function unusedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

it('enrolls a hosted owner and manages an invited member through the remote client', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-hosted-owner-client-'));
  const data = join(root, 'coordinator');
  const profile = join(root, 'profile');
  mkdirSync(data, { mode: 0o700 }); mkdirSync(profile, { mode: 0o700 });
  let service: Awaited<ReturnType<typeof startHostedLoopbackTeamCoordinator>> | null = null;
  try {
    const store = new StudioStore(join(data, 'team.sqlite'));
    const bootstrap = bootstrapHostedWorkspace(store, { dataDirectory: data, workspaceName: 'Synthetic team',
      projectName: 'Synthetic project', ownerName: 'Ada' });
    const credential = readFileSync(bootstrap.credentialFile, 'utf8').trim();
    store.close();
    service = await startHostedLoopbackTeamCoordinator(data, await unusedPort());
    const connections = new TeamConnectionStore(profile, secure);
    const coordinatorUrl = 'https://owner.example.test';
    const request = ((target: string | URL | Request, init?: RequestInit) =>
      fetch(String(target).replace(coordinatorUrl, service!.address), init)) as typeof fetch;
    const client = new TeamRemoteClient(connections, new TeamJoinAttemptStore(profile, secure), request);
    await expect(client.connectHostedOwner({ coordinatorUrl: service.address, credential }))
      .rejects.toThrow('invalid');
    await expect(client.connectHostedOwner({ coordinatorUrl,
      credential: randomBytes(32).toString('base64url') })).rejects.toThrow('rejected');
    expect(await connections.list()).toEqual([]);
    const owner = await client.connectHostedOwner({ coordinatorUrl, credential });
    expect(owner).toMatchObject({ workspaceId: bootstrap.workspaceId, role: 'owner', displayName: 'Ada' });
    expect(JSON.stringify(owner)).not.toContain(credential);
    expect((await client.workspace(owner.workspaceId)).projects[0]?.id).toBe(bootstrap.projectId);
    const manager = await client.teamManagerSettings(owner.workspaceId);
    expect(manager.repliesSupported).toBe(false);
    expect(await client.saveTeamManagerSettings({ workspaceId: owner.workspaceId, expectedRevision: manager.revision,
      agentId: null, model: null, effort: null, initiative: 'quiet' })).toMatchObject({ repliesSupported: false });
    const invitation = await client.inviteHostedMember({ workspaceId: owner.workspaceId, projectId: bootstrap.projectId, role: 'editor' });
    expect(invitation.coordinatorUrl).toBe(coordinatorUrl);
    expect(invitation.inviteSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await client.teamInvitations(owner.workspaceId))[0]).toMatchObject({ id: invitation.inviteId, projectId: bootstrap.projectId });
    await expect(client.inviteHostedMember({ workspaceId: owner.workspaceId, projectId: randomUUID(), role: 'editor' })).rejects.toThrow();
    const unused = await client.inviteHostedMember({ workspaceId: owner.workspaceId, role: 'viewer' });
    await client.revokeTeamInvitation({ workspaceId: owner.workspaceId, inviteId: unused.inviteId });
    expect(await client.teamInvitations(owner.workspaceId))
      .toEqual(expect.arrayContaining([expect.objectContaining({ id: invitation.inviteId })]));
    expect((await client.teamInvitations(owner.workspaceId)).some((row) => row.id === unused.inviteId)).toBe(false);
    const deniedUnused = await fetch(`${service.address}/v1/invitations/accept`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: unused.inviteSecret, displayName: 'Too late',
        credential: randomBytes(32).toString('base64url'), requestId: randomUUID() }) });
    expect(deniedUnused.status).toBe(400);
    const memberCredential = randomBytes(32).toString('base64url');
    const accepted = await fetch(`${service.address}/v1/invitations/accept`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: invitation.inviteSecret, displayName: 'Bea',
        credential: memberCredential, requestId: randomUUID() }) });
    expect(accepted.status).toBe(201);
    const memberId = (await accepted.json() as { member: { id: string } }).member.id;
    await expect(client.connectHostedOwner({ coordinatorUrl,
      credential: memberCredential })).rejects.toThrow('hosted owner account');
    expect((await connections.list())[0]?.memberId).toBe(owner.memberId);
    expect((await client.projectMembers({ workspaceId: owner.workspaceId, projectId: bootstrap.projectId }))
      .some((member) => member.id === memberId)).toBe(true);
    await client.revokeHostedMember({ workspaceId: owner.workspaceId, memberId });
    expect((await client.projectMembers({ workspaceId: owner.workspaceId, projectId: bootstrap.projectId }))
      .some((member) => member.id === memberId)).toBe(false);
    const denied = await fetch(`${service.address}/v1/workspace`, {
      headers: { Authorization: `Bearer ${memberCredential}` } });
    expect(denied.status).toBe(401);
  } finally {
    await service?.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
});
