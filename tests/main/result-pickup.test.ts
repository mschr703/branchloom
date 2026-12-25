import { randomBytes, randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { TeamRemoteClient } from '../../src/main/team-remote-client';

it('says when nobody can pick up results, which only happens in a cloud that does not announce it', async () => {
  const workspaceId = randomUUID(), memberId = randomUUID(), member = { id: memberId, workspaceId, displayName: 'Alex', role: 'developer', revokedAt: null };
  const read = async (coordinatorUrl: string, protocolCapabilities?: object) => {
    const connection = { workspaceId, memberId, coordinatorUrl, credential: randomBytes(32).toString('base64url'), displayName: 'Alex' };
    const client = new TeamRemoteClient({ get: async () => connection, list: async () => [connection] } as never, {} as never, vi.fn(async () => Response.json({ member, projects: [], protocolCapabilities })) as never, undefined, async () => '192.0.2.5');
    return (await client.workspace(workspaceId)).noResultPickup;
  };
  expect(await read('https://team.example.test/cloud', { planningRole: 1 })).toBe(true);
  expect(await read('https://team.example.test/cloud')).toBe(true);
  expect(await read('https://team.example.test/cloud', { memberResults: 1 })).toBeUndefined();
  // A team on somebody's own device has the inbox there.
  expect(await read('https://192.0.2.5:4710', { planningRole: 1 })).toBeUndefined();
});
