import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { startHostedLoopbackTeamCoordinator } from '../../src/main/team-coordinator-service';
import { bootstrapHostedWorkspace } from '../../src/main/team-hosted-accounts';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { StudioStore } from '../../src/main/store';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${[...value].reverse().join('')}`),
  decryptStringAsync: async (value: Buffer) => ({
    result: [...value.toString().slice(7)].reverse().join(''), shouldReEncrypt: false,
  }),
};

async function unusedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

it('keeps two hosted client profiles on one canonical card through restart and revocation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-hosted-two-client-'));
  const data = join(root, 'coordinator');
  const ownerProfile = join(root, 'owner-profile');
  const memberProfile = join(root, 'member-profile');
  for (const path of [data, ownerProfile, memberProfile]) mkdirSync(path, { mode: 0o700 });
  const coordinatorUrl = 'https://team.example.test';
  let service: Awaited<ReturnType<typeof startHostedLoopbackTeamCoordinator>> | null = null;
  const request = ((target: string | URL | Request, init?: RequestInit) =>
    fetch(String(target).replace(coordinatorUrl, service!.address), init)) as typeof fetch;
  const client = (profile: string) => new TeamRemoteClient(
    new TeamConnectionStore(profile, secure), new TeamJoinAttemptStore(profile, secure), request);
  try {
    const store = new StudioStore(join(data, 'team.sqlite'));
    const bootstrap = bootstrapHostedWorkspace(store, { dataDirectory: data,
      workspaceName: 'Synthetic team', projectName: 'Synthetic project', ownerName: 'Owner' });
    const card = store.createCard({ projectId: bootstrap.projectId,
      columnId: store.snapshot(bootstrap.projectId).columns[0]!.id, title: 'Shared synthetic task' });
    const ownerCredential = readFileSync(bootstrap.credentialFile, 'utf8').trim();
    store.close();
    const port = await unusedPort();
    service = await startHostedLoopbackTeamCoordinator(data, port);
    const owner = client(ownerProfile);
    const member = client(memberProfile);
    const ownerConnection = await owner.connectHostedOwner({ coordinatorUrl, credential: ownerCredential });
    const invite = await owner.inviteHostedMember({ workspaceId: bootstrap.workspaceId, role: 'editor' });
    const memberConnection = await member.beginJoin({ coordinatorUrl: invite.coordinatorUrl,
      inviteSecret: invite.inviteSecret, displayName: 'Member' });
    expect(ownerConnection.memberId).not.toBe(memberConnection.memberId);
    expect(ownerConnection.workspaceId).toBe(memberConnection.workspaceId);
    const scope = { workspaceId: bootstrap.workspaceId, projectId: bootstrap.projectId };
    expect((await owner.board(scope)).cards.map((item) => item.id)).toContain(card.id);
    expect((await member.board(scope)).cards.map((item) => item.id)).toContain(card.id);

    const memberDocument = new Y.Doc();
    memberDocument.getText('body').insert(0, 'Member plan.');
    const memberUpdate = Buffer.from(Y.encodeStateAsUpdate(memberDocument)).toString('base64');
    const memberMutation = randomUUID();
    expect(await member.updateCardDraft({ ...scope, cardId: card.id,
      mutationId: memberMutation, update: memberUpdate })).toMatchObject({ revision: 1, repeated: false });
    const ownerDraft = await owner.cardDraft({ ...scope, cardId: card.id });
    const ownerDocument = new Y.Doc();
    Y.applyUpdate(ownerDocument, Buffer.from(ownerDraft.update, 'base64'));
    expect(ownerDocument.getText('body').toString()).toBe('Member plan.');
    ownerDocument.getText('body').insert(ownerDocument.getText('body').length, ' Owner detail.');
    expect(await owner.updateCardDraft({ ...scope, cardId: card.id,
      mutationId: randomUUID(), update: Buffer.from(Y.encodeStateAsUpdate(ownerDocument)).toString('base64') }))
      .toMatchObject({ revision: 2, repeated: false });
    memberDocument.destroy();
    ownerDocument.destroy();

    await service.close(); service = null;
    service = await startHostedLoopbackTeamCoordinator(data, port);
    const resumedOwner = client(ownerProfile);
    const resumedMember = client(memberProfile);
    expect((await resumedOwner.workspace(scope.workspaceId)).member.id).toBe(ownerConnection.memberId);
    expect((await resumedMember.workspace(scope.workspaceId)).member.id).toBe(memberConnection.memberId);
    const afterRestart = await resumedMember.cardDraft({ ...scope, cardId: card.id });
    const finalDocument = new Y.Doc();
    Y.applyUpdate(finalDocument, Buffer.from(afterRestart.update, 'base64'));
    expect(finalDocument.getText('body').toString()).toBe('Member plan. Owner detail.');
    finalDocument.destroy();
    expect(await resumedMember.updateCardDraft({ ...scope, cardId: card.id,
      mutationId: memberMutation, update: memberUpdate })).toMatchObject({ revision: 2, repeated: true });
    expect((await resumedOwner.board(scope)).cards.filter((item) => item.id === card.id)).toHaveLength(1);

    await resumedOwner.revokeHostedMember({ workspaceId: scope.workspaceId, memberId: memberConnection.memberId });
    await expect(resumedMember.workspace(scope.workspaceId)).rejects.toThrow('revoked');
    await expect(resumedMember.cardDraft({ ...scope, cardId: card.id })).rejects.toThrow();
    await expect(resumedMember.updateCardDraft({ ...scope, cardId: card.id,
      mutationId: randomUUID(), update: memberUpdate })).rejects.toThrow();
    expect((await resumedOwner.cardDraft({ ...scope, cardId: card.id })).revision).toBe(2);
    await service.close(); service = null;
    service = await startHostedLoopbackTeamCoordinator(data, port);
    await expect(client(memberProfile).workspace(scope.workspaceId)).rejects.toThrow('revoked');
    expect((await client(ownerProfile).board(scope)).cards.filter((item) => item.id === card.id)).toHaveLength(1);
  } finally {
    await service?.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
});
