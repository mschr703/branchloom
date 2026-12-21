import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteAccessDeniedError, TeamRemoteClient } from '../../src/main/team-remote-client';
import { TeamWhiteboardOutboxStore } from '../../src/main/team-whiteboard-outbox';
import { checkedTeamWhiteboardProjection, checkedTeamWhiteboardReceipt } from '../../src/main/team-whiteboard-projection';
import type { TeamWhiteboardSnapshot } from '../../src/shared/team-whiteboard';

const projectId = randomUUID();
const base: TeamWhiteboardSnapshot = { projectId, nodes: [], edges: [], revision: 1, boardMapEnabled: true };
const operation = { kind: 'set-board-auto-fill', enabled: true, expectedVersion: 4 } as const;
const receipt = { projectId, revision: 7, repeated: false };

function fixture() {
  const saved = { workspaceId: randomUUID(), credential: randomUUID(), memberId: randomUUID(),
    coordinatorUrl: 'https://test.invalid' };
  const input = { projectId, workspaceId: saved.workspaceId, expectedMemberId: saved.memberId,
    mutationId: randomUUID(), operation };
  const request = vi.fn<typeof fetch>(async () => Response.json(receipt));
  const connections = { get: async () => ({ ...saved }) } as unknown as TeamConnectionStore;
  const outbox = { enqueue: vi.fn(), discard: vi.fn(), mark: vi.fn() };
  const remote = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore, request,
    undefined, undefined, outbox as unknown as TeamWhiteboardOutboxStore);
  return { remote, input, request, saved, outbox };
}

it('preserves the legacy absence of a project policy and only projects supported states', () => {
  const project = (fields: object) => checkedTeamWhiteboardProjection({ ...base, ...fields } as TeamWhiteboardSnapshot);
  expect(project({})).not.toHaveProperty('boardAutoFill');
  for (const policy of [{ enabled: false, version: 0 }, { enabled: true, version: 1 },
    { enabled: true, version: 8, blocked: 'capacity' }, { enabled: true, version: 9, blocked: 'error' }]) {
    expect(project({ boardAutoFill: { ...policy, extra: 'private' } }).boardAutoFill).toEqual(policy);
  }
  for (const policy of [null, [], 1, { enabled: 'yes', version: 1 }, { enabled: true },
    { enabled: true, version: -1 }, { enabled: false, version: 0, blocked: 'error' },
    { enabled: false, version: 0.1 }, { enabled: true, version: Number.MAX_SAFE_INTEGER + 1 },
    { enabled: true, version: 8, blocked: 'other' }]) {
    expect(() => project({ boardAutoFill: policy })).toThrow(/invalid/);
  }
  expect(() => project({ boardMapEnabled: undefined, boardAutoFill: { enabled: true, version: 0 } })).toThrow();
});

it('sends an online-only project preference and refuses mismatched receipts', async () => {
  const { remote, input, request, saved, outbox } = fixture();
  await expect(remote.mutateWhiteboard(input)).resolves.toEqual(receipt);
  expect(request).toHaveBeenCalledWith(saved.coordinatorUrl + '/v1/projects/' + projectId + '/whiteboard/mutations',
    expect.objectContaining({ method: 'POST', redirect: 'error', body: JSON.stringify({ mutationId: input.mutationId, operation }) }));
  for (const extra of [{ added: 0 }, { deletedId: randomUUID() }, { projectId: randomUUID() }, { revision: -1 }]) {
    expect(() => checkedTeamWhiteboardReceipt({ ...receipt, ...extra }, projectId, operation)).toThrow();
  }
  for (const fn of Object.values(outbox)) expect(fn).not.toHaveBeenCalled();
});

it('does not send stale or malformed settings and rejects an answer after session rotation', async () => {
  const { remote, input, request, saved } = fixture();
  for (const expectedMemberId of [undefined, randomUUID()]) {
    await expect(remote.mutateWhiteboard({ ...input, expectedMemberId })).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  }
  for (const invalid of [{ expectedVersion: -1 }, { expectedVersion: 1.5 }, { expectedVersion: Number.MAX_SAFE_INTEGER },
    { enabled: 'yes' }, { scope: 'device' }]) {
    await expect(remote.mutateWhiteboard({ ...input, operation: { ...operation, ...invalid } as typeof operation })).rejects.toThrow();
  }
  expect(request).not.toHaveBeenCalled();
  request.mockImplementationOnce(async () => {
    saved.credential = randomUUID();
    return Response.json(receipt);
  });
  await expect(remote.mutateWhiteboard(input)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
});

it('never saves or retries a project setting after conflicts, permission errors, outages or lost confirmations', async () => {
  const { remote, input, request, outbox } = fixture();
  request.mockResolvedValueOnce(Response.json({}, { status: 409 }))
    .mockResolvedValueOnce(Response.json({}, { status: 403 }))
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockRejectedValueOnce(Error('lost'));
  await expect(remote.mutateWhiteboard(input)).rejects.toThrow(/changed/);
  await expect(remote.mutateWhiteboard(input)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  await expect(remote.mutateWhiteboard(input)).rejects.toThrow();
  await expect(remote.mutateWhiteboard(input)).rejects.toThrow(/unavailable/);
  expect(request).toHaveBeenCalledTimes(4);
  for (const fn of Object.values(outbox)) expect(fn).not.toHaveBeenCalled();
  const encrypt = vi.fn();
  const protectedStore = new TeamWhiteboardOutboxStore('', { isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: encrypt, decryptStringAsync: vi.fn() });
  await expect(protectedStore.enqueue({ ...input, memberId: input.expectedMemberId })).rejects.toThrow(/invalid/);
  expect(encrypt).not.toHaveBeenCalled();
});
