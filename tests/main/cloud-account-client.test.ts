import { TeamRemoteAccessDeniedError, TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { randomBytes, randomUUID } from 'node:crypto';
import { it, expect, vi } from 'vitest';
import { cloudAccountOrigin, CloudAccountClient } from '../../src/main/cloud-account-client';
import { checkedCoordinatorUrl, teamCoordinatorTransport, type TeamConnectionSecret, type TeamConnectionStore } from '../../src/main/team-connection-store';
import { makeTeamInviteCode, readTeamInviteCode } from '../../src/shared/team-invite-code';

const origin = 'https://cloud.example.org';
const secret = () => randomBytes(32).toString('base64url');

function fixture() {
  const identity = { username: 'Dev_123', password: secret() };
  const inviteCode = makeTeamInviteCode(origin + '/cloud', secret());
  const member = { id: randomUUID(), displayName: identity.username, workspaceId: randomUUID(), role: 'developer', revokedAt: null };
  const issued = { credential: secret(), member, accountId: randomUUID(), expiresAt: new Date(Date.now() + 60_000).toISOString() };
  let saved: TeamConnectionSecret | null = null;
  const store = {
    list: async () => saved ? [saved] : [],
    get: async () => saved,
    save: vi.fn(async (value: TeamConnectionSecret) => {
      saved = value;
      const { credential: _, ...safe } = value;
      return safe;
    }),
    remove: vi.fn(async () => { saved = null; }),
  };
  const request = vi.fn(async (_url: string, _args: RequestInit) => Response.json(issued));
  const client = new CloudAccountClient(store as unknown as TeamConnectionStore, origin, request as unknown as typeof fetch);
  return { client, request, store, identity, issued, inviteCode };
}

it('keeps self-hosted and cloud codes separate and confines password submission to the configured HTTPS service', async () => {
  const { identity, inviteCode, issued, client, request, store } = fixture();
  expect(inviteCode).toMatch(/^BLC1\.[a-zA-Z0-9_-]{43}$/);
  expect(() => readTeamInviteCode(inviteCode)).toThrow();
  const ordinary = makeTeamInviteCode('https://self.example.org', secret());
  expect(readTeamInviteCode(ordinary).coordinatorUrl).toBe('https://self.example.org');
  await expect(client.connect({ ...identity, inviteCode: ordinary })).rejects.toThrow('CLOUD_INVALID');
  expect(request).not.toHaveBeenCalled();
  const safe = await client.connect({ ...identity, inviteCode });
  expect(request).toHaveBeenCalledWith(origin + '/cloud/register', expect.objectContaining({ method: 'POST', redirect: 'error', credentials: 'omit' }));
  expect(safe.memberId).toBe(issued.member.id);
  expect(safe).not.toHaveProperty('credential');
  expect(JSON.stringify(await store.get())).not.toContain(identity.password);
  expect(JSON.stringify(await store.get())).not.toContain(inviteCode);
  expect(teamCoordinatorTransport(safe.coordinatorUrl)).toBe('remote-https');
  expect(() => checkedCoordinatorUrl(safe.coordinatorUrl)).toThrow();
  await expect(client.connect({ ...identity, inviteCode })).rejects.toThrow('CLOUD_CONFLICT');
  expect(request).toHaveBeenCalledTimes(1);
  await client.disconnect(safe.workspaceId);
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/logout', expect.objectContaining({
    headers: expect.objectContaining({ Authorization: 'Bearer ' + issued.credential }),
  }));
  expect(store.remove).toHaveBeenCalled();
  await client.connect(identity);
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/login', expect.objectContaining({ body: JSON.stringify(identity) }));
});

it('does not trust an origin embedded in a code or a non-HTTPS operator setting', () => {
  for (const bad of ['https://x.example/path', 'http://127.0.0.1:8080', 'https://me@x.example', 'https://x.example#part', 'bad'])
    expect(cloudAccountOrigin(bad)).toBeNull();
  expect(cloudAccountOrigin(origin)).toBe(origin);
});

it.each([[401, 'INVALID'], [409, 'FULL'], [403, 'LOCKED'], [429, 'LIMIT'], [500, 'UNAVAILABLE']] as const)(
  'maps HTTP %s to a safe error', async (status, code) => {
    const { client, request, identity, store } = fixture();
    request.mockResolvedValueOnce(Response.json(identity, { status }));
    await expect(client.connect(identity)).rejects.toThrow('CLOUD_' + code);
    expect(store.save).not.toHaveBeenCalled();
  });

it('rejects mismatched identities and revokes an unusable device session if secure local storage fails', async () => {
  const { client, request, store, identity, issued } = fixture();
  request.mockResolvedValueOnce(Response.json({ ...issued, member: { ...issued.member, displayName: 'SomeoneElse' } }));
  await expect(client.connect(identity)).rejects.toThrow('CLOUD_UNAVAILABLE');
  expect(store.save).not.toHaveBeenCalled();
  store.save.mockRejectedValueOnce(new Error('unavailable'));
  await expect(client.connect(identity)).rejects.toThrow('CLOUD_UNAVAILABLE');
  expect(request).toHaveBeenLastCalledWith(origin + '/cloud/logout', expect.anything());
});

it.each([429, 502, 503, 504, 401, 403])('distinguishes a recoverable gateway outage from access loss on heartbeat (%s)', async status => {
  const { store, client, identity, request, issued } = fixture();
  await client.connect(identity);
  request.mockResolvedValueOnce(Response.json({}, { status }));
  const remote = new TeamRemoteClient(store as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, request as unknown as typeof fetch);
  const report = remote.reportMemberRun({ workspaceId: issued.member.workspaceId, projectId: randomUUID(),
    runId: randomUUID(), deviceId: randomUUID(), state: 'running' });
  if ([401, 403].includes(status)) await expect(report).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  else await expect(report).rejects.toThrow('Coordinator is unavailable');
});
