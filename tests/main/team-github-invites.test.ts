import { randomBytes, randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';

const workspaceId = randomUUID(), projectId = randomUUID(), memberId = randomUUID();
const expiresAt = new Date(Date.now() + 3_600_000).toISOString();

function setup() {
  const saved = { workspaceId, memberId, displayName: 'Alex', role: 'owner', coordinatorUrl: 'https://cloud.example.org/cloud',
    credential: randomBytes(32).toString('base64url') };
  const store = { get: async () => saved, list: async () => [saved] } as unknown as TeamConnectionStore;
  const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json({}));
  const client = new TeamRemoteClient(store, {} as TeamJoinAttemptStore, request as unknown as typeof fetch);
  return { client, answer: (body: object) => { request.mockResolvedValueOnce(Response.json(body)); },
    sent: () => JSON.parse(String(request.mock.lastCall![1].body)) as unknown, request };
}

it('fixes the GitHub condition together with the role and trusts no other answer', async () => {
  const { client, answer, sent, request } = setup();
  const input = { workspaceId, projectId, role: 'planner' as const };
  const issued = { inviteId: randomUUID(), projectId, secret: randomBytes(32).toString('base64url'), expiresAt };
  answer({ ...issued, githubRequired: false });
  expect((await client.inviteHostedMember({ ...input, githubRequired: false })).githubRequired).toBe(false);
  expect(sent()).toEqual({ role: 'planner', githubRequired: false });
  answer({ ...issued, githubRequired: true });
  expect((await client.inviteHostedMember({ ...input, role: 'editor', githubRequired: true })).githubRequired).toBe(true);
  expect(sent()).toEqual({ role: 'editor', githubRequired: true });

  for (const githubRequired of [undefined, true, 'no']) {
    answer({ ...issued, githubRequired });
    await expect(client.inviteHostedMember({ ...input, githubRequired: false })).rejects.toThrow('invalid invitation');
  }
  request.mockClear();
  await expect(client.inviteHostedMember({ ...input, role: 'developer', githubRequired: false })).rejects.toThrow('GitHub');
  expect(request).not.toHaveBeenCalled();
});

it('reports the condition a service adds on its own and works without one', async () => {
  const { client, answer, sent } = setup();
  const input = { workspaceId, projectId, role: 'editor' as const };
  const issued = { inviteId: randomUUID(), projectId, secret: randomBytes(32).toString('base64url'), expiresAt };
  answer(issued);
  expect(await client.inviteHostedMember(input)).not.toHaveProperty('githubRequired');
  expect(sent()).toEqual({ role: 'editor' });
  answer({ ...issued, githubRequired: true });
  expect((await client.inviteHostedMember(input)).githubRequired).toBe(true);
  answer({ ...issued, githubRequired: 1 });
  await expect(client.inviteHostedMember(input)).rejects.toThrow('invalid invitation');
});

it('lists open codes with their condition and rejects an unreadable one', async () => {
  const { client, answer } = setup();
  const row = { id: randomUUID(), role: 'developer', projectId, createdAt: expiresAt, expiresAt };
  answer({ invitations: [{ ...row, planningOnly: true, githubRequired: false }, { ...row, githubRequired: true }, row] });
  const rows = await client.teamInvitations({ workspaceId, expectedMemberId: memberId });
  expect(rows.map(({ planningOnly, githubRequired }) => [planningOnly, githubRequired]))
    .toEqual([[true, false], [undefined, true], [undefined, undefined]]);
  for (const githubRequired of ['yes', null]) {
    answer({ invitations: [{ ...row, githubRequired }] });
    await expect(client.teamInvitations({ workspaceId, expectedMemberId: memberId })).rejects.toThrow('invalid invitation list');
  }
});

it('offers GitHub conditions only where the service announces them', async () => {
  const { client, answer } = setup();
  const member = { id: memberId, workspaceId, displayName: 'Alex', role: 'owner', revokedAt: null };
  for (const [githubInvites, expected] of [[1, true], [undefined, undefined], [2, undefined], ['1', undefined]] as const) {
    answer({ member, projects: [], protocolCapabilities: { planningRole: 1, githubInvites } });
    const state = await client.workspace(workspaceId);
    expect(state.githubInvites).toBe(expected);
    expect(state.planningRole).toBe(true);
  }
});
