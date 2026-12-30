import { createHash, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { CORRECTION_PATHS_ACCEPT } from '../../src/shared/team-run-gate';
import { cancelTeamMemberRun, claimTeamMemberRun, reportTeamMemberRun, reserveTeamMemberRun,
  setTeamCapabilityGrant, teamMemberRunForCard } from '../../src/main/team-workspace';
import { hostedProject } from './agent-context-fixture';

async function fixture() {
  const baseCommit = 'a'.repeat(40), headCommit = 'b'.repeat(40);
  const f = await hostedProject(baseCommit, undefined, 'corrections');
  const { projectId, workspaceId, card, developer, owner } = f, deviceId = randomUUID();
  const scope = { workspaceId, projectId, cardId: card };
  const permission = (right: 'start_agent' | 'share_result', enabled: boolean) =>
    setTeamCapabilityGrant(f.store.db, owner.credential, projectId, developer.id, right, enabled);
  permission('share_result', true);
  const reserve = (cardId = card, device: string = deviceId, member = developer) => {
    const actor = { projectId, deviceId: device, credential: member.credential };
    const { run } = reserveTeamMemberRun(f.store, { ...actor, cardId, expectedRevision: f.revision(cardId),
      mutationId: randomUUID() }, new Date(), true);
    return { ...actor, runId: run.id };
  };
  const changedPaths = ['src/route.ts'];
  const succeed = (cardId: string) => {
    const target = reserve(cardId);
    claimTeamMemberRun(f.store, target, true);
    reportTeamMemberRun(f.store, { ...target, state: 'running' });
    reportTeamMemberRun(f.store, { ...target, state: 'succeeded', exitCode: 0, changedPaths });
    return target.runId;
  };
  const source = { runId: succeed(card), changedPaths, baseCommit, state: 'succeeded', exitCode: 0 };
  const upload = async (cardId: string, runId: string, commit: string) => {
    const transferId = randomUUID(), bundle = Buffer.from('synthetic package');
    await f.client(developer).uploadMemberResult({ workspaceId, bundle, manifest: {
      protocolVersion: 1, workspaceId, projectId, cardId, memberId: developer.id, deviceId,
      runId, transferId, baseCommit, headCommit: commit, changedPaths, createdAt: new Date().toISOString(),
      bundleBytes: bundle.length, bundleSha256: createHash('sha256').update(bundle).digest('hex') } });
    return transferId;
  };
  const publish = async () => {
    const cardId = f.create('Another change'), runId = succeed(cardId);
    const transferId = await upload(cardId, runId, headCommit);
    const { impact } = await f.client().inspectMemberCorrection({ ...f.scope(), cardId, transferId });
    const reply = await f.raw('/member-results/' + transferId + '/correction', {
      runId, cardId, baseCommit, headCommit, expectedRevision: 1, confirmed: true, expectedImpact: impact?.token });
    expect(reply.status).toBe(200);
  };
  const read = () => f.client(developer).memberRunForCard(scope);
  const cancel = (attempt = reserve()) => cancelTeamMemberRun(f.store, attempt);
  const request = () => ({ ...f.target(), deviceId, mutationId: randomUUID(), coordinationVersion: 1,
    replayOnly: { runId: source.runId, revision: 2 } });
  return { f, scope, source, permission, reserve, cancel, read, publish, upload, request };
}

it('binds a model-free comparison to a new run, including retry, restart and a single claim', async () => {
  const { f, source, request, read, publish } = await fixture();
  await publish();
  const input = request(), client = () => f.client(f.developer);
  const { run } = await client().reserveMemberRun(input);
  expect(run).toMatchObject({ state: 'reserved', replayOnly: true, baseCommit: 'b'.repeat(40) });
  expect(run.id).not.toBe(source.runId);
  expect(run).not.toHaveProperty('agent');
  expect(run).not.toHaveProperty('replaySource');
  expect(f.store.db.prepare('SELECT * FROM team_replay_runs').all()).toEqual([{ run_id: run.id, source_id: source.runId }]);
  expect(await read()).toMatchObject({ id: run.id, state: 'reserved', replayOnly: true });
  await expect(client().reserveMemberRun({ ...input, replayOnly: undefined })).rejects.toThrow();
  await f.restart();
  expect(await client().reserveMemberRun(input)).toMatchObject({ repeated: true, run: { id: run.id, replayOnly: true } });
  await client().cancelMemberRun({ ...input, runId: run.id });
  expect(await read()).toMatchObject({ id: run.id, state: 'cancelled', replayOnly: true, replaySource: source });
  const retry = (await client().reserveMemberRun(request())).run;
  expect(retry.id).not.toBe(run.id);
  const target = { ...input, runId: retry.id };
  expect(await client().claimMemberRun(target)).toMatchObject({ claimed: true, run: { id: retry.id, replayOnly: true } });
  expect(await client().claimMemberRun(target)).toMatchObject({ claimed: false, run: { id: retry.id, replayOnly: true } });
  const current = await read();
  expect(current).toMatchObject({ state: 'dispatching', id: retry.id, replayOnly: true });
  expect(current).not.toHaveProperty('replaySource');
  expect(current).not.toHaveProperty('agent');
});

it('blocks another source, version, member, device or intent and rechecks access before claim', async () => {
  const { f, request, publish, permission, read } = await fixture();
  const input = request(), client = f.client(f.developer);
  await expect(client.reserveMemberRun(input)).rejects.toThrow();
  await publish();
  for (const replayOnly of [{ runId: randomUUID(), revision: 2 }, { ...input.replayOnly, revision: 3 }])
    await expect(client.reserveMemberRun({ ...input, replayOnly })).rejects.toThrow();
  await expect(client.reserveMemberRun({ ...input, deviceId: randomUUID() })).rejects.toThrow();
  await expect(f.client().reserveMemberRun({ ...input, expectedMemberId: f.owner.id })).rejects.toThrow();
  const raw = (extra: object) => f.raw('/cards/' + f.card + '/member-runs', { ...input, ...extra }, f.developer,
    { Accept: CORRECTION_PATHS_ACCEPT });
  for (const extra of [{ access: 'read-only' }, { agent: { kind: 'codex' } }, { stepDigest: 'a'.repeat(64) },
    { replayOnly: { ...input.replayOnly, extra: true } }]) expect((await raw(extra)).status).toBe(400);
  expect(f.store.db.prepare('SELECT 1 FROM team_replay_runs').get()).toBeUndefined();
  const { run } = await client.reserveMemberRun(input);
  permission('share_result', false);
  await expect(client.reserveMemberRun(input)).rejects.toThrow();
  await expect(client.claimMemberRun({ ...input, runId: run.id })).rejects.toThrow();
  expect(await read()).toMatchObject({ state: 'reserved', id: run.id });
});

it('keeps the failed status and offers only its own earlier work after abandoned starts and restart', async () => {
  const { f, scope, source, reserve, cancel, read, publish, permission, upload } = await fixture();
  await upload(f.card, source.runId, 'c'.repeat(40));
  await publish();
  const cancelled = cancel();
  expect(cancelled).not.toHaveProperty('replaySource');
  expect(await read()).toMatchObject({ id: cancelled.id, state: 'cancelled', changedPaths: [], replaySource: source });
  expect(await f.client().memberRunForCard(scope)).not.toHaveProperty('replaySource');
  expect(teamMemberRunForCard(f.store.db, f.developer.credential, f.projectId, f.card)).not.toHaveProperty('replaySource');
  expect(await f.client().memberResults(f.scope())).not.toContainEqual(expect.objectContaining({ manifest: expect.objectContaining({ runId: source.runId }) }));
  const expired = reserve();
  f.store.db.prepare("UPDATE team_member_runs SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(expired.runId);
  expect(await read()).toMatchObject({ id: expired.runId, state: 'expired', replaySource: source });
  const failed = reserve();
  claimTeamMemberRun(f.store, failed, true);
  reportTeamMemberRun(f.store, { ...failed, state: 'failed' });
  await f.restart();
  expect(await read()).toMatchObject({ id: failed.runId, state: 'failed', exitCode: null, replaySource: source });
  permission('share_result', false);
  expect(await read()).not.toHaveProperty('replaySource');
  permission('share_result', true);
  expect(await read()).not.toHaveProperty('replaySource');
});

it.each(['device', 'member', 'execution', 'revision', 'access', 'decline'] as const)(
  'does not skip over a different %s when locating the previous run', async change => {
    const { f, source, reserve, cancel, read, publish, permission, upload } = await fixture();
    if (change === 'decline') {
      const transferId = await upload(f.card, source.runId, 'c'.repeat(40));
      expect((await f.raw('/member-results/' + transferId + '/decision', { decision: 'declined' })).status).toBe(200);
    }
    await publish();
    if (change === 'device') cancel(reserve(f.card, randomUUID()));
    if (change === 'member') cancel(reserve(f.card, randomUUID(), f.admin));
    if (change === 'execution') {
      const work = reserve();
      claimTeamMemberRun(f.store, work, true);
      reportTeamMemberRun(f.store, { ...work, state: 'running' });
      reportTeamMemberRun(f.store, { ...work, state: 'failed' });
    }
    cancel();
    if (change === 'access') permission('start_agent', false);
    if (change === 'revision') f.store.db.prepare('UPDATE cards SET content_revision=content_revision+1 WHERE id=?').run(f.card);
    expect(await read()).not.toHaveProperty('replaySource');
  });

it('refuses malformed earlier successes and never reads one as an active run', async () => {
  const { f, scope, source, read, cancel, publish } = await fixture();
  await publish();
  cancel();
  const run = await read();
  expect(run?.replaySource).toEqual(source);
  for (const change of [{ runId: run!.id }, { exitCode: 1 }, { state: 'failed' }, { changedPaths: ['../old'] },
    { baseCommit: run!.baseCommit }, { extra: 'untrusted' }]) {
    const client = f.client(f.developer, async () => Response.json({ run: { ...run, replaySource: { ...source, ...change } } }));
    await expect(client.memberRunForCard(scope)).rejects.toThrow();
  }
  const running = f.client(f.developer, async () => Response.json({ run: { ...run, state: 'running' } }));
  await expect(running.memberRunForCard(scope)).rejects.toThrow();
});
