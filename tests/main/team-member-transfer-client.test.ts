import { createHash, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { MemberTransferManifest, MemberTransferReceipt } from '../../src/main/team-member-transfer-store';

const credential = 'a'.repeat(43);

function fixture(request: typeof fetch) {
  const workspaceId = randomUUID();
  const projectId = randomUUID();
  const memberId = randomUUID();
  const bundle = Buffer.from('synthetic git bundle bytes');
  const manifest: MemberTransferManifest = {
    protocolVersion: 1, transferId: randomUUID(), workspaceId, projectId,
    cardId: randomUUID(), runId: randomUUID(), memberId, deviceId: randomUUID(),
    baseCommit: 'a'.repeat(40), headCommit: 'b'.repeat(40), bundleBytes: bundle.length,
    bundleSha256: createHash('sha256').update(bundle).digest('hex'),
    changedPaths: ['src/sample.ts'], createdAt: new Date().toISOString(),
  };
  const connection = { workspaceId, memberId, coordinatorUrl: 'http://127.0.0.1:44001',
    credential, displayName: 'Synthetic member', role: 'developer' };
  const connections = { get: async () => connection } as unknown as TeamConnectionStore;
  const client = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore, request);
  const receipt: MemberTransferReceipt = { manifest, state: 'quarantined',
    receivedAt: new Date().toISOString() };
  return { client, bundle, manifest, receipt, connection };
}

it.each(['lookup', 'tailnet'] as const)('does not upload after the same account signs back in during %s', async step => {
  let generation = 0, checks = 0, requests = 0;
  const request: typeof fetch = async () => { requests++; return new Response(null, { status: 403 }); };
  const { connection, manifest, bundle } = fixture(request);
  const connections = { get: async () => {
    if (step === 'lookup') generation++;
    return { ...connection, coordinatorUrl: 'http://100.64.1.2:4567' };
  } } as unknown as TeamConnectionStore;
  const client = new TeamRemoteClient(connections, {} as TeamJoinAttemptStore, request, undefined, async () => {
    checks++;
    if (step === 'tailnet') generation++;
    return '100.64.1.1';
  });
  const start = generation;
  await expect(client.uploadMemberResult({ workspaceId: manifest.workspaceId, manifest, bundle }, () => {
    if (start !== generation) throw new Error('Session changed');
  })).rejects.toThrow('Session changed');
  expect(checks).toBe(step === 'tailnet' ? 1 : 0);
  expect(requests).toBe(0);
});

it('sends exact bundle bytes once with bearer and bounded manifest header, then validates receipt', async () => {
  let calls = 0;
  let sample: ReturnType<typeof fixture>;
  const request: typeof fetch = async (input, init) => {
    calls++;
    expect(String(input)).toBe(`http://127.0.0.1:44001/v1/projects/${sample.manifest.projectId}/member-results/${sample.manifest.transferId}`);
    expect(init?.method).toBe('PUT');
    expect(init?.redirect).toBe('error');
    expect(init?.headers).toMatchObject({ Authorization: `Bearer ${credential}`,
      'Content-Type': 'application/octet-stream' });
    const headers = init?.headers as Record<string, string>;
    expect(headers['X-Branchloom-Manifest'].length).toBeLessThan(8193);
    expect(JSON.parse(Buffer.from(headers['X-Branchloom-Manifest'], 'base64url').toString()))
      .toEqual(sample.manifest);
    expect(Buffer.from(init?.body as Uint8Array)).toEqual(sample.bundle);
    return new Response(JSON.stringify(sample.receipt), { status: 201 });
  };
  sample = fixture(request);
  expect(await sample.client.uploadMemberResult({ workspaceId: sample.manifest.workspaceId,
    manifest: sample.manifest, bundle: sample.bundle })).toEqual(sample.receipt);
  expect(calls).toBe(1);
});

it('treats a lost upload answer as uncertain and checks the same transfer ID without reupload', async () => {
  let puts = 0;
  let gets = 0;
  let sample: ReturnType<typeof fixture>;
  const request: typeof fetch = async (_input, init) => {
    if (init?.method === 'PUT') { puts++; throw new Error('Lost response after receipt'); }
    gets++;
    return new Response(JSON.stringify(sample.receipt), { status: 200 });
  };
  sample = fixture(request);
  await expect(sample.client.uploadMemberResult({ workspaceId: sample.manifest.workspaceId,
    manifest: sample.manifest, bundle: sample.bundle })).rejects.toThrow('status is uncertain');
  expect(await sample.client.memberResultReceipt({ workspaceId: sample.manifest.workspaceId,
    projectId: sample.manifest.projectId, transferId: sample.manifest.transferId })).toEqual(sample.receipt);
  expect({ puts, gets }).toEqual({ puts: 1, gets: 1 });
});

it('rejects altered packages locally before any network call', async () => {
  let calls = 0;
  const sample = fixture(async () => { calls++; throw new Error('unexpected request'); });
  const base = { workspaceId: sample.manifest.workspaceId, manifest: sample.manifest,
    bundle: sample.bundle };
  await expect(sample.client.uploadMemberResult({ ...base, bundle: Buffer.from('changed') }))
    .rejects.toThrow('does not match');
  await expect(sample.client.uploadMemberResult({ ...base, workspaceId: randomUUID() }))
    .rejects.toThrow('does not match');
  await expect(sample.client.uploadMemberResult({ ...base,
    manifest: { ...sample.manifest, memberId: randomUUID() } }))
    .rejects.toThrow('cannot share');
  expect(calls).toBe(0);
});

it('rejects another result in the upload or lookup receipt and handles absent receipt', async () => {
  let sample: ReturnType<typeof fixture>;
  const wrong: typeof fetch = async (_input, init) => new Response(JSON.stringify({ ...sample.receipt,
    manifest: { ...sample.manifest, headCommit: 'c'.repeat(40) } }),
    { status: init?.method === 'PUT' ? 201 : 200 });
  sample = fixture(wrong);
  await expect(sample.client.uploadMemberResult({ workspaceId: sample.manifest.workspaceId,
    manifest: sample.manifest, bundle: sample.bundle })).rejects.toThrow('different member result');
  let wrongId: ReturnType<typeof fixture>;
  wrongId = fixture(async () => new Response(JSON.stringify({ ...wrongId.receipt,
    manifest: { ...wrongId.manifest, transferId: randomUUID() } }), { status: 200 }));
  await expect(wrongId.client.memberResultReceipt({ workspaceId: wrongId.manifest.workspaceId,
    projectId: wrongId.manifest.projectId, transferId: wrongId.manifest.transferId }))
    .rejects.toThrow('another member result');
  const absent = fixture(async () => new Response('', { status: 404 }));
  expect(await absent.client.memberResultReceipt({ workspaceId: absent.manifest.workspaceId,
    projectId: absent.manifest.projectId, transferId: absent.manifest.transferId })).toBeNull();
});

it('reports explicit server denial without attempting a retry', async () => {
  let calls = 0;
  const sample = fixture(async () => { calls++; return new Response('{}', { status: 403 }); });
  await expect(sample.client.uploadMemberResult({ workspaceId: sample.manifest.workspaceId,
    manifest: sample.manifest, bundle: sample.bundle })).rejects.toThrow('revoked or denied');
  expect(calls).toBe(1);
});
