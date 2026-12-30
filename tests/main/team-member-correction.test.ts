import { createHash, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { CORRECTION_UNKNOWN } from '../../src/shared/team-result-adoption';
import { reviewBaseMessages } from '../../src/shared/team-review-base';
import { checkedTeamRunGate, TEAM_RUN_BLOCKED } from '../../src/shared/team-run-gate';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { currentMemberEvidence, teamRunGate } from '../../src/main/team-run-gate';
import { hasSupersededInput } from '../../src/main/team-run-handoff';
import { changeTeamAgentBase, claimTeamMemberRun, reportTeamMemberRun, reserveTeamMemberRun,
  setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';
import { hostedProject } from './agent-context-fixture';
import type { Project } from './member-result-fixture';

const before = 'a'.repeat(40), after = 'b'.repeat(40);
const project = (guard?: () => boolean) => hostedProject(before, guard, 'corrections');
const permissions = (f: Project, grant: 'start_agent' | 'share_result', enabled: boolean) =>
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.developer.id, grant, enabled);

function start(f: Project, cardId = f.card) {
  const author = { projectId: f.projectId, credential: f.developer.credential, deviceId: randomUUID() };
  const { run } = reserveTeamMemberRun(f.store, { ...author, cardId, expectedRevision: f.revision(cardId), mutationId: randomUUID() }, new Date(), true);
  const target = { ...author, runId: run.id };
  claimTeamMemberRun(f.store, target, true);
  reportTeamMemberRun(f.store, { ...target, state: 'running' });
  return target;
}

// The coordinator checks the receipt and never checks out other people's code.
async function send(f: Project, beforeUpload?: () => void, reported = ['src/route.ts'], final = ['src/route.ts']) {
  permissions(f, 'share_result', true);
  const { runId, deviceId } = start(f), { projectId, workspaceId, card: cardId } = f;
  const changedPaths = final, bundle = Buffer.from('synthetic package');
  reportTeamMemberRun(f.store, { credential: f.developer.credential, projectId, runId, deviceId, state: 'succeeded', exitCode: 0, changedPaths: reported });
  const transferId = randomUUID(), manifest = { protocolVersion: 1 as const, transferId, workspaceId, projectId, cardId, runId,
    memberId: f.developer.id, deviceId, baseCommit: before, headCommit: after, bundleBytes: bundle.length,
    bundleSha256: createHash('sha256').update(bundle).digest('hex'), changedPaths, createdAt: new Date().toISOString() };
  const transmit = (next = manifest) => f.client(f.developer).uploadMemberResult({ workspaceId, manifest: next, bundle });
  beforeUpload?.();
  const receipt = await transmit();
  const path = '/member-results/' + transferId;
  const confirmation = { cardId, runId, baseCommit: before, headCommit: after, expectedRevision: 1, confirmed: true };
  const approve = (change = {}, actor = f.owner) => f.raw(path + '/correction', { ...confirmation, ...change }, actor);
  return { path, manifest, transmit, receipt, approve, confirmation };
}

async function unchanged(f: Project) {
  expect(await f.client().teamAgentBase(f.scope())).toMatchObject({ commit: before, revision: 1 });
  expect((await f.client().memberResults(f.scope())).every(r => r.decision === null)).toBe(true);
}

it('negotiates the separate single-result path and keeps the ordinary pickup contract unchanged', async () => {
  for (const [service, expected] of [['corrections', 'memberCorrections'], [true, 'memberResults']] as const) {
    const f = await hostedProject(before, undefined, service);
    const workspace = new URL('/v1/workspace', (await f.raw('/board')).url);
    const response = await fetch(workspace, { headers: { authorization: 'Bearer ' + f.owner.credential } });
    const data = await response.json() as { protocolCapabilities: Record<string, unknown> };
    expect(data.protocolCapabilities[expected]).toBe(1);
    expect(data.protocolCapabilities[service === true ? 'memberCorrections' : 'memberResults']).toBeUndefined();
    const item = await send(f);
    const { cardId, runId, transferId } = item.manifest;
    const raw = await f.raw('/board-reviews', { action: 'check-adoption', cardId, runId, transferId });
    const check = await raw.json() as { checked?: true; correctionChecked?: true };
    expect(check.checked).toBe(service === true ? true : undefined);
    expect(check.correctionChecked).toBe(service === true ? undefined : true);
    if (service === true) expect((await item.approve()).status).toBe(404);
    else expect((await f.raw(item.path + '/decision', { decision: 'adopted' })).status).not.toBe(200);
    await unchanged(f);
  }
});

it('negotiates the accepted file list again on reserve and claim, even with a cached checkout', async () => {
  const f = await project(), { workspaceId, projectId, developer } = f, deviceId = randomUUID();
  const client = f.client(developer);
  const request = (cardId: string) => ({ deviceId, mutationId: randomUUID(), expectedRevision: f.revision(cardId) });
  const denied = async (response: Response) => {
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'Team coordination needs review.' });
  };
  const failed = { deviceId, state: 'failed', exitCode: 1 };

  // Before any correction the previous client can still reserve, claim and report.
  const plain = f.create('Read the original map');
  const legacy = await f.raw('/cards/' + plain + '/member-runs', request(plain), developer);
  expect(legacy.status).toBe(201);
  const old = '/member-runs/' + ((await legacy.json()) as { run: { id: string } }).run.id;
  expect((await f.raw(old + '/claim', { deviceId }, developer)).status).toBe(200);
  expect((await f.raw(old + '/report', failed, developer)).status).toBe(200);

  const child = f.create('Use the changed route');
  setCardRunDependencies(f.store, { cardId: child, prerequisiteCardIds: [f.card] });
  const item = await send(f, undefined, ['docs/removed.ts']);
  const { amendment } = await f.client().inspectMemberCorrection({ ...f.scope(), cardId: f.card, transferId: item.manifest.transferId });
  expect((await item.approve({ expectedAmendment: amendment!.token })).status).toBe(200);
  const endpoint = '/cards/' + child + '/member-runs', value = request(child);
  const scope = { projectId, workspaceId, cardId: child };
  await denied(await f.raw(endpoint, value, developer));
  await denied(await f.raw(endpoint, value, developer, { Accept: 'application/json; branchloom-correction-paths=10' }));
  const pilot = { ...scope, memberId: developer.id, action: 'reserve', deviceId, mutationId: randomUUID(), permitId: randomUUID() };
  await denied(await f.raw('/manager/follow', pilot, developer));
  await denied(await f.raw('/manager/repair', { ...pilot, groupId: randomUUID(), revision: 1, sourceId: randomUUID(),
    peerId: randomUUID(), digest: 'd'.repeat(64) }, developer));
  expect(await client.memberRunForCard(scope)).toBeNull();

  // A new worker needs neither setup nor any extra field in the JSON body.
  const { run, repeated } = await client.reserveMemberRun({ ...scope, ...value });
  expect(repeated).toBe(false);
  expect(run.task?.predecessors?.[0]?.correction?.paths).toEqual(['src/route.ts']);
  const saved = await client.memberRunForCard(scope), path = '/member-runs/' + run.id;
  expect(saved).toMatchObject({ id: run.id, state: 'reserved', baseCommit: after });
  await denied(await f.raw(path + '/claim', { deviceId }, developer));
  expect(await client.memberRunForCard(scope)).toEqual(saved);
  const accept = 'application/json, application/json; branchloom-correction-paths=1';
  expect((await f.raw(path + '/claim', { deviceId }, f.viewer, { Accept: accept })).status).toBe(403);
  expect(await client.memberRunForCard(scope)).toEqual(saved);
  expect((await f.raw(endpoint, value, developer, { Accept: accept })).status).toBe(200);
  expect(await client.claimMemberRun({ workspaceId, projectId, runId: run.id, deviceId }))
    .toMatchObject({ claimed: true, run: { baseCommit: after, state: 'dispatching' } });
  expect((await f.raw(path + '/report', failed, developer)).status).toBe(200);
});

it('preserves the original JSON, join-point and read capabilities alongside the worker header', async () => {
  const f = await project(), { developer, workspaceId, projectId, card: cardId } = f;
  const seen: { accept: string | null; join: string | null; body?: unknown }[] = [];
  const remote = f.client(developer, async (_url, init) => {
    const headers = new Headers(init?.headers);
    seen.push({ accept: headers.get('accept'), join: headers.get('x-branchloom-join-point'),
      ...(init?.body && { body: JSON.parse(String(init.body)) }) });
    return new Response(null, { status: 403 });
  });
  const session = await remote.checkoutSession(workspaceId);
  const scope = { workspaceId, projectId, memberId: developer.id, cardId, deviceId: randomUUID() };
  const follow = { ...scope, action: 'reserve' as const, permitId: randomUUID(), mutationId: randomUUID() };
  const repair = { ...follow, groupId: randomUUID(), revision: 1, sourceId: randomUUID(), peerId: randomUUID(), digest: 'd'.repeat(64) };
  const inspect = { ...scope, action: 'inspect' as const };
  await expect(remote.reserveFollow(follow, session)).rejects.toThrow();
  await expect(remote.reserveRepair(repair, session)).rejects.toThrow();
  await expect(remote.followStatus(inspect, session)).rejects.toThrow();
  await expect(remote.repairStatus(inspect, session)).rejects.toThrow();
  await expect(remote.board(f.scope(developer))).rejects.toThrow();
  await expect(remote.teamManagerCoordination(f.scope(developer))).rejects.toThrow();
  const accept = 'application/json; branchloom-correction-paths=1, application/json';
  expect(seen).toEqual([
    { accept, join: '1', body: follow }, { accept, join: null, body: repair },
    { accept: null, join: '1', body: inspect }, { accept: null, join: null, body: inspect },
    { accept: 'application/vnd.branchloom.team-board+json; workflow-gates=1', join: null },
    { accept: 'application/json; branchloom-manager-checks=1', join: '1' },
  ]);
});

it('rejects a replaced owner session before dispatch and distinguishes refusal from a lost reply', async () => {
  const f = await project(), item = await send(f);
  const target = { ...f.scope(), ...item.confirmation, confirmed: true as const, transferId: item.manifest.transferId };
  const session = await f.client().checkoutSession(f.workspaceId);
  let sends = 0;
  const remote = f.client(f.owner, async (url, init) => { ++sends; return fetch(url, init); });
  await expect(remote.shareMemberCorrection(target, { ...session, fingerprint: 'previous' })).rejects.toMatchObject({ status: 403 });
  await expect(remote.shareMemberCorrection(target, session, () => false)).rejects.toMatchObject({ status: 403 });
  expect(sends).toBe(0);
  await expect(remote.shareMemberCorrection({ ...target, expectedRevision: 7 }, session)).rejects.toThrow(reviewBaseMessages.changed);
  expect(sends).toBe(1);
  await unchanged(f);
  const unreliable = f.client(f.owner, async (url, init) => {
    const saved = await fetch(url, init);
    expect(saved.ok).toBe(true);
    await saved.arrayBuffer();
    return new Response('cut');
  });
  await expect(unreliable.shareMemberCorrection(target, session)).rejects.toThrow(CORRECTION_UNKNOWN);
  expect((await remote.inspectMemberCorrection(target)).receipt.decision).toBe('adopted');
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_corrections').pluck().get()).toBe(1);
});

it('keeps only the pending work on the same base when switching a running team to correction pickup', async () => {
  // This store already knows the table layout. No transfer or correction has been recorded yet.
  const f = await project();
  await f.restart(true);
  const oldCard = f.create('No longer in use');
  reportTeamMemberRun(f.store, { ...start(f, oldCard), state: 'succeeded', exitCode: 0, changedPaths: ['docs.ts'] });
  f.store.setCardArchived({ id: oldCard, archived: true });
  const active = f.create('In progress'), pending = f.create('Reserved'), next = f.create('Fresh');
  for (const cardId of [active, pending, next])
    setCardRunDependencies(f.store, { cardId, prerequisiteCardIds: [f.card] });
  const old = await send(f);
  const started = start(f, active);
  const actor = { credential: f.developer.credential, projectId: f.projectId, deviceId: randomUUID() };
  const reserved = reserveTeamMemberRun(f.store, { ...actor, cardId: pending,
    expectedRevision: f.revision(pending), mutationId: randomUUID() }, new Date(), true);
  expect(teamRunGate(f.store, f.projectId, next, true).canStart).toBe(true);
  await f.restart('corrections');
  const offers = () => f.store.db.prepare('SELECT run_id FROM team_correction_offers').pluck().all();
  expect(offers()).toEqual([old.manifest.runId]);
  expect(f.store.db.prepare('SELECT 1 FROM team_correction_grants').get()).toBeUndefined();
  expect(teamRunGate(f.store, f.projectId, next, true).canStart).toBe(false);
  expect(() => start(f, next)).toThrow(TEAM_RUN_BLOCKED);
  expect(() => claimTeamMemberRun(f.store, { ...actor, runId: reserved.run.id }, true)).toThrow(TEAM_RUN_BLOCKED);
  reportTeamMemberRun(f.store, { ...started, state: 'succeeded', exitCode: 0, changedPaths: [] });
  expect(hasSupersededInput(f.store.db, started.runId)).toBe(false);
  expect(currentMemberEvidence(f.store, f.projectId, [{ id: old.manifest.runId, cardId: f.card }], true)).toBe(true);
  expect(await f.client().memberResults(f.scope())).toEqual([]);
  expect((await old.approve()).status).not.toBe(200);
  await f.restart();
  expect(offers()).toEqual([old.manifest.runId]);
  const fresh = { ...old.manifest, transferId: randomUUID(), createdAt: new Date().toISOString() };
  await old.transmit(fresh);
  expect((await f.client().memberResults(f.scope())).map(item => item.manifest.transferId)).toEqual([fresh.transferId]);
  expect(teamRunGate(f.store, f.projectId, next, true).canStart).toBe(false);
});

it('binds one exact result to one new base even after a restart and repeated confirmation', async () => {
  const f = await project(), child = f.create('Read the corrected route');
  setCardRunDependencies(f.store, { cardId: child, prerequisiteCardIds: [f.card] });
  const item = await send(f, () => {
    expect(teamRunGate(f.store, f.projectId, child, true)).toMatchObject({ canStart: false });
    expect(() => start(f, child)).toThrow();
  });
  await f.restart();
  const { transferId, runId } = item.manifest;
  expect(teamRunGate(f.store, f.projectId, child, true)).toMatchObject({ canStart: false });
  expect(() => start(f, child)).toThrow();
  const target = { ...f.scope(), transferId, cardId: f.card };
  expect(await f.client().inspectMemberCorrection(target)).toMatchObject({ receipt: { decision: null }, revision: 1 });
  expect((await f.raw(item.path + '/inspection', undefined, f.admin)).status).toBe(403);
  expect((await f.raw(item.path + '/inspection', undefined, f.developer)).status).toBe(403);
  await expect(f.client().inspectMemberCorrection({ ...target, cardId: child })).rejects.toThrow();
  const a = await item.approve();
  expect(a.status).toBe(200);
  const receipt = await a.json();
  expect(receipt).toEqual({ transferId, runId, cardId: f.card, projectId: f.projectId, commit: after, revision: 2 });
  await f.restart();
  expect(await (await item.approve()).json()).toEqual(receipt);
  expect(await (await f.raw('/agent-base')).json()).toMatchObject({ kind: 'correction', revision: 2 });
  expect(await f.client().teamAgentBase(f.scope())).toMatchObject({ kind: 'commit', commit: after, revision: 2,
    corrected: true, correctionSource: { transferId, cardId: f.card, runId, baseCommit: before } });
  expect(await (await f.raw('/agent-base', undefined, f.developer)).json()).not.toHaveProperty('correctionSource');
  for (const mode of [true, false]) expect(() => new TeamCoordinatorHttp(f.store, undefined, Date.now,
    undefined, null, true, undefined, undefined, undefined, mode)).toThrow('requires correction support');
  expect(await f.client().inspectMemberCorrection(target)).toMatchObject({ receipt: { decision: 'adopted' }, revision: 1 });
  expect((await f.client().memberResults(f.scope()))[0]).toMatchObject({ decision: 'adopted' });
  expect(teamRunGate(f.store, f.projectId, child, true)).toMatchObject({ canStart: true, dependencies: [{ runId }] });
  const next = start(f, child);
  reportTeamMemberRun(f.store, { ...next, state: 'succeeded', exitCode: 0, changedPaths: ['map.json'] });
  expect(hasSupersededInput(f.store.db, next.runId)).toBe(false);
  expect(currentMemberEvidence(f.store, f.projectId, [{ id: next.runId, cardId: child }], true)).toBe(true);
  changeTeamAgentBase(f.store, f.owner.credential, f.projectId, true, { kind: 'commit', commit: after, expectedRevision: 2 });
  expect(teamRunGate(f.store, f.projectId, child, true).canStart).toBe(false);
  expect((await item.approve()).status).toBe(409);
});

it('recovers the exact current publication after archiving, while still enforcing withdrawal', async () => {
  const f = await project(), item = await send(f);
  const target = { ...f.scope(), cardId: f.card, transferId: item.manifest.transferId, runId: item.manifest.runId };
  expect((await item.approve()).ok).toBe(true);
  f.store.setCardArchived({ id: f.card, archived: true });
  await f.restart();
  expect(await f.client().checkResultAdoption(target)).toMatchObject({ accepted: true, revision: 1 });
  expect((await f.client().inspectMemberCorrection(target)).receipt.decision).toBe('adopted');
  expect((await f.client().teamAgentBase(f.scope())).correctionSource?.transferId).toBe(item.manifest.transferId);
  permissions(f, 'share_result', false);
  expect(await f.client().teamAgentBase(f.scope())).not.toHaveProperty('correctionSource');
  permissions(f, 'share_result', true);
  await expect(f.client().checkResultAdoption(target)).rejects.toThrow();
  await expect(f.client().inspectMemberCorrection(target)).rejects.toThrow();
  expect((await item.approve()).ok).toBe(false);
  expect((await f.client().teamAgentBase(f.scope())).revision).toBe(2);
});

it('rechecks the owner, the author and the exact contents before changing the team', async () => {
  let active = true;
  const f = await project(() => active), item = await send(f);
  for (const actor of [f.admin, f.viewer, f.developer]) expect((await item.approve({}, actor)).status).toBe(403);
  for (const change of [{ expectedRevision: 2 }, { cardId: randomUUID() }, { runId: randomUUID() },
    { baseCommit: 'c'.repeat(40) }, { headCommit: 'c'.repeat(40) }]) expect((await item.approve(change)).status).toBe(409);
  expect((await item.approve({ confirmed: false })).status).toBe(400);
  expect((await item.approve({ unrelated: true })).status).toBe(400);
  active = false;
  expect((await item.approve()).ok).toBe(false);
  active = true;
  await unchanged(f);
});

it.each(['share_result', 'start_agent', 'project', 'code'] as const)(
  'requires a fresh transfer after losing and regaining %s', async loss => {
    const f = await project(), item = await send(f);
    const change = (allowed: boolean) => {
      if (loss === 'project') setTeamProjectAccess(f.store.db, f.owner.credential, f.projectId, f.developer.id, allowed ? 'edit' : 'read');
      else if (loss === 'code') {
        if (allowed) f.store.db.prepare('DELETE FROM team_member_code_access WHERE member_id=?').run(f.developer.id);
        else f.store.db.prepare("INSERT INTO team_member_code_access(member_id,state) VALUES (?, 'paused')").run(f.developer.id);
      } else permissions(f, loss, allowed);
    };
    expect((await f.raw(item.path + '/package')).status).toBe(200);
    expect((await f.raw(item.path, undefined, f.developer)).status).toBe(200);
    expect(await f.client().memberResults(f.scope())).toHaveLength(1);
    change(false);
    expect((await f.raw(item.path + '/package')).ok).toBe(false);
    expect((await item.approve()).ok).toBe(false);
    change(true);
    await f.restart();
    expect((await f.raw(item.path + '/package')).ok).toBe(false);
    expect((await f.raw(item.path, undefined, f.developer)).ok).toBe(false);
    expect((await f.raw(item.path + '/inspection')).ok).toBe(false);
    expect(await f.client().memberResults(f.scope())).toHaveLength(0);
    expect((await item.approve()).ok).toBe(false);
    await expect(item.transmit()).rejects.toThrow();
    await unchanged(f);
    const freshId = randomUUID();
    await item.transmit({ ...item.manifest, transferId: freshId });
    expect((await item.approve()).ok).toBe(false);
    expect((await f.raw('/member-results/' + freshId + '/correction', item.confirmation)).status).toBe(200);
  });

it('invalidates an outstanding reviewer signature across a temporary loss of project access', async () => {
  const f = await project(), item = await send(f);
  const admin = f.client(f.admin), scope = f.scope(f.admin);
  const before = await admin.boardReviews(scope, { action: 'list' });
  const result = await admin.boardReviews(scope, { action: 'assign', revision: before.revision,
    role: 'qa', cardIds: [f.card], instruction: 'Check the route', required: true });
  const { id, version } = result.reviews[0]!;
  await admin.boardReviews(scope, { action: 'sign', revision: result.revision, id, version, confirmed: true });
  const check = () => f.client().checkResultAdoption({ ...f.scope(), transferId: item.manifest.transferId,
    cardId: f.card, runId: item.manifest.runId });
  expect(await check()).toMatchObject({ accepted: false, revision: 1, headCommit: after });
  for (const access of ['read','edit'] as const) setTeamProjectAccess(f.store.db, f.owner.credential, f.projectId, f.admin.id, access);
  await expect(check()).rejects.toThrow();
  expect((await item.approve()).ok).toBe(false);
  await unchanged(f);
  const stale = await admin.boardReviews(scope, { action: 'list' });
  expect(stale.reviews[0]?.status).toBe('stale');
  await admin.boardReviews(scope, { action: 'sign', revision: stale.revision, id, version: stale.reviews[0]!.version, confirmed: true });
  expect((await item.approve()).status).toBe(200);
  expect(await check()).toMatchObject({ accepted: true, revision: 1, headCommit: after });
});

it('requires a new owner confirmation for files corrected after the run without rewriting the report', async () => {
  const f = await project(), client = f.client(), reported = ['config/sample.json', 'src/route.ts'];
  const item = await send(f, undefined, reported, ['src/route.ts', 'maps/stop.json']);
  const { transferId, runId, cardId } = item.manifest;
  const target = { ...f.scope(), transferId, cardId };
  const proposal = await client.inspectMemberCorrection(target);
  expect(proposal.amendment).toEqual({ token: expect.any(String), added: 1, removed: 1 });
  expect(proposal.receipt.manifest.changedPaths).toEqual(['src/route.ts', 'maps/stop.json']);
  expect((await item.approve()).status).toBe(409);
  expect((await item.approve({ expectedAmendment: 'e'.repeat(64) })).status).toBe(409);
  await unchanged(f);
  await f.restart();
  const expectedAmendment = proposal.amendment!.token;
  expect((await f.client().inspectMemberCorrection(target)).amendment?.token).toBe(expectedAmendment);
  await expect(f.client().shareMemberCorrection({ ...target, ...item.confirmation, confirmed: true, expectedAmendment }))
    .resolves.toMatchObject({ commit: after, revision: 2, runId });
  expect((await f.client().inspectMemberCorrection(target)).amendment).toBeUndefined();
  expect((await item.approve({ expectedAmendment })).status).toBe(200);
  expect(JSON.parse(f.store.db.prepare('SELECT changed_paths_json FROM team_member_runs WHERE id=?').pluck().get(runId) as string))
    .toEqual(reported);
});

it('can drop a file from a pending delivery but must renew the required review for the new package', async () => {
  const f = await project(), scope = f.scope(), client = f.client();
  const reported = ['src/route.ts', 'config/sample.json'];
  const item = await send(f, undefined, reported, reported);
  const reviews = await client.boardReviews(scope, { action: 'list' });
  const marked = await client.boardReviews(scope, { action: 'assign', revision: reviews.revision,
    role: 'qa', cardIds: [f.card], instruction: 'Check the route', required: true });
  const sign = async (result: typeof marked) => {
    const { id, version } = result.reviews[0]!;
    await client.boardReviews(scope, { action: 'sign', revision: result.revision, id, version, confirmed: true });
  };
  await sign(marked);
  const transferId = randomUUID(), headCommit = 'd'.repeat(40);
  await item.transmit({ ...item.manifest, headCommit, transferId, changedPaths: ['src/route.ts'] });
  const target = { ...scope, transferId, cardId: f.card };
  const { amendment } = await client.inspectMemberCorrection(target);
  expect(amendment).toMatchObject({ added: 0, removed: 1 });
  const approve = () => client.shareMemberCorrection({ ...target, ...item.confirmation, headCommit,
    expectedAmendment: amendment!.token, confirmed: true });
  await expect(approve()).rejects.toThrow();
  expect((await item.approve()).ok).toBe(false);
  await unchanged(f);
  const latest = await client.boardReviews(scope, { action: 'list' });
  expect(latest.reviews[0]?.status).toBe('stale');
  await sign(latest);
  await expect(approve()).resolves.toMatchObject({ commit: headCommit, revision: 2 });
});

it.each([
  { paths: ['src/ä.ts', 'src/a\u0308.ts'] },
  { paths: ['docs/file:info'] },
])('rejects a correction that a dependent worker cannot consume ($paths)', async ({ paths }) => {
  const f = await project();
  await expect(send(f, undefined, ['src/route.ts'], paths)).rejects.toThrow();
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_result_transfers').pluck().get()).toBe(0);
  await unchanged(f);
});

it('allows inspection and refusal of a legacy offer with ambiguous paths but never publishes it', async () => {
  const f = await project(), item = await send(f);
  const { transferId, cardId } = item.manifest, db = f.store.db;
  // Simulate a valid receipt from before the follow-up worker required unambiguous Unicode names.
  const saved = db.prepare('SELECT manifest_json FROM team_member_result_transfers WHERE transfer_id=?').pluck().get(transferId) as string;
  const updated = JSON.stringify({ ...JSON.parse(saved), changedPaths: ['src/ä.ts', 'src/a\u0308.ts'] });
  db.prepare('UPDATE team_member_result_transfers SET manifest_json=?, manifest_hash=? WHERE transfer_id=?')
    .run(updated, createHash('sha256').update(updated).digest('hex'), transferId);
  const proposal = await f.client().inspectMemberCorrection({ ...f.scope(), transferId, cardId });
  expect(proposal.amendment).toMatchObject({ added: 2, removed: 1 });
  expect((await item.approve({ expectedAmendment: proposal.amendment!.token })).status).toBe(409);
  await unchanged(f);
  expect(await (await f.raw(item.path + '/decision', { decision: 'declined' })).json())
    .toMatchObject({ transferId, decision: 'declined' });
});

it('keeps the team revision readable without authorizing recovery from an inconsistent receipt', async () => {
  const f = await project(), child = f.create('Read the route');
  setCardRunDependencies(f.store, { cardId: child, prerequisiteCardIds: [f.card] });
  const item = await send(f), { transferId, cardId } = item.manifest;
  expect((await item.approve()).status).toBe(200);
  const client = f.client(), scope = f.scope(), db = f.store.db;
  expect((await client.teamAgentBase(scope)).correctionSource?.transferId).toBe(transferId);
  expect(teamRunGate(f.store, f.projectId, child, true).canStart).toBe(true);
  const unavailable = async () => {
    const base = await client.teamAgentBase(scope);
    expect(base).toMatchObject({ commit: after, revision: 2, corrected: true });
    expect(base).not.toHaveProperty('correctionSource');
    await expect(client.inspectMemberCorrection({ ...scope, transferId, cardId })).rejects.toThrow();
    expect((await item.approve()).ok).toBe(false);
    expect(teamRunGate(f.store, f.projectId, child, true).canStart).toBe(false);
  };
  db.prepare('UPDATE team_member_result_decisions SET decided_at=? WHERE transfer_id=?')
    .run('2000-01-01T00:00:00.000Z', transferId);
  await unavailable();
  db.prepare(`UPDATE team_member_result_decisions SET decided_at=(
    SELECT adopted_at FROM team_member_corrections WHERE transfer_id=?) WHERE transfer_id=?`).run(transferId, transferId);
  expect((await client.teamAgentBase(scope)).correctionSource?.transferId).toBe(transferId);
  db.prepare('UPDATE team_member_result_transfers SET manifest_hash=? WHERE transfer_id=?').run('0'.repeat(64), transferId);
  await unavailable();
});

it('cannot convert a no-file completion into a new result after the fact', async () => {
  const f = await project();
  await expect(send(f, undefined, [])).rejects.toThrow();
  expect(await f.client().memberResults(f.scope())).toHaveLength(0);
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_result_transfers').pluck().get()).toBe(0);
  await unchanged(f);
});

it('does not use a superseded package or a newer run even without a mandatory reviewer', async () => {
  const f = await project(), item = await send(f);
  const next = randomUUID();
  await item.transmit({ ...item.manifest, transferId: next });
  expect((await item.approve()).ok).toBe(false);
  const later = start(f);
  reportTeamMemberRun(f.store, { ...later, state: 'failed', exitCode: 1 });
  expect((await f.raw('/member-results/' + next + '/correction', item.confirmation)).status).toBe(409);
  expect(await f.client().memberResults(f.scope())).toHaveLength(0);
  await unchanged(f);
});

it('drops an obsolete offer from the inbox even after unarchiving its card', async () => {
  const f = await project(), item = await send(f);
  expect(await f.client().memberResults(f.scope())).toHaveLength(1);
  for (const archived of [true, false]) {
    f.store.setCardArchived({ id: f.card, archived });
    expect(await f.client().memberResults(f.scope())).toHaveLength(0);
    expect((await item.approve()).ok).toBe(false);
  }
  await unchanged(f);
});

it('respects mandatory approval and rolls back both records while another run owns the base', async () => {
  const f = await project(), item = await send(f), client = f.client(), scope = f.scope();
  const reviews = await client.boardReviews(scope, { action: 'list' });
  const assigned = await client.boardReviews(scope, { action: 'assign', revision: reviews.revision,
    role: 'qa', cardIds: [f.card], instruction: 'Check the route', required: true });
  expect((await item.approve()).ok).toBe(false);
  await unchanged(f);
  const { id, version } = assigned.reviews[0]!;
  await client.boardReviews(scope, { action: 'sign', revision: assigned.revision, id, version, confirmed: true });
  const other = start(f, f.create('Other task'));
  expect((await item.approve()).status).toBe(423);
  await unchanged(f);
  reportTeamMemberRun(f.store, { ...other, state: 'failed', exitCode: 1 });
  expect((await item.approve()).status).toBe(200);
});

it('keeps new starts paused and preflight checks intact while approving an independent pinned copy', async () => {
  const { projectRunPause, setProjectRunPause } = await import('../../src/main/project-pause');
  const f = await project(), item = await send(f), { projectId } = f;
  const peer = f.create('Independent platform');
  const ticket = { credential: f.developer.credential, projectId, deviceId: randomUUID() };
  const { run } = reserveTeamMemberRun(f.store, { ...ticket, cardId: peer,
    expectedRevision: f.revision(peer), mutationId: randomUUID() }, new Date(), true);
  expect((await item.approve()).status).toBe(423);
  const target = { ...ticket, runId: run.id };
  claimTeamMemberRun(f.store, target, true);
  expect((await item.approve()).status).toBe(423);
  reportTeamMemberRun(f.store, { ...target, state: 'running' });
  const approval = { ...f.scope(), ...item.confirmation, confirmed: true as const, transferId: item.manifest.transferId };
  const impact = (await f.client().inspectMemberCorrection(approval)).impact!;
  expect(impact).toMatchObject({ running: 1, count: 1, titles: ['Independent platform'] });
  await expect(f.client().shareMemberCorrection({ ...approval, expectedImpact: impact.token })).rejects.toThrow();
  expect(() => changeTeamAgentBase(f.store, f.owner.credential, projectId, true,
    { kind: 'commit', expectedRevision: 1, commit: after })).toThrow(/active/);
  const publish = { ...approval, expectedImpact: impact.token, expectedRunning: 1 };
  f.store.db.prepare('UPDATE team_member_runs SET updated_at=? WHERE id=?')
    .run(new Date(Date.now() - 46_000).toISOString(), run.id);
  await expect(f.client().shareMemberCorrection(publish)).rejects.toThrow();
  expect((await f.client().inspectMemberCorrection(approval)).impact).toBeUndefined();
  reportTeamMemberRun(f.store, { ...target, state: 'running' });
  // A heartbeat from the exact same copy keeps the approved choice current.
  expect((await f.client().inspectMemberCorrection(approval)).impact?.token).toBe(impact.token);
  await f.client().shareMemberCorrection(publish);
  expect(f.store.db.prepare('SELECT state,base_revision,base_commit FROM team_member_runs WHERE id=?').get(run.id))
    .toMatchObject({ state: 'running', base_revision: 1, base_commit: before });
  reportTeamMemberRun(f.store, { ...target, state: 'succeeded', exitCode: 0, changedPaths: ['other.ts'] });
  expect(await f.client().teamAgentBase(f.scope())).toMatchObject({ revision: 2, commit: after });
  const older = { ...f.scope(f.developer), cardId: peer };
  expect(await f.client(f.developer).memberRunForCard(older)).toMatchObject({ earlierCorrection: true });
  expect(await f.client().memberRunForCard({ ...f.scope(), cardId: peer })).not.toHaveProperty('earlierCorrection');
  const quiet = await project(), change = await send(quiet);
  setProjectRunPause(quiet.store, { projectId: quiet.projectId, paused: true });
  expect((await change.approve()).status).toBe(200);
  expect(projectRunPause(quiet.store, quiet.projectId).state).toBe('paused');
  expect(() => start(quiet, quiet.create('Still paused'))).toThrow();
});

it('blocks an active peer even after a newly added dependency is removed again', async () => {
  const f = await project(), item = await send(f), peer = f.create('Independent platform');
  const current = start(f, peer);
  const target = { ...f.scope(), ...item.confirmation, confirmed: true as const, transferId: item.manifest.transferId };
  const { impact } = await f.client().inspectMemberCorrection(target);
  expect(impact?.running).toBe(1);
  const publish = { ...target, expectedImpact: impact!.token, expectedRunning: 1 };
  setCardRunDependencies(f.store, { cardId: peer, prerequisiteCardIds: [f.card] });
  await expect(f.client().shareMemberCorrection(publish)).rejects.toThrow();
  // Removing the link again doesn't restore the revision the agent started with.
  setCardRunDependencies(f.store, { cardId: peer, prerequisiteCardIds: [] });
  await expect(f.client().shareMemberCorrection(publish)).rejects.toThrow();
  await unchanged(f);
  reportTeamMemberRun(f.store, { ...current, state: 'failed', exitCode: 1 });
  expect((await item.approve()).status).toBe(200);
});

it('cannot convert a run from a removed workflow to a standalone correction', async () => {
  const f = await project(), item = await send(f);
  // A step reservation is a historical record. Archiving the plan drops the current binding.
  f.store.db.prepare(`INSERT INTO team_workflow_worker_steps
    (run_id, plan_id, plan_revision, step, step_revision, reopen, digest)
    VALUES (?, ?, 1, 1, 1, 0, ?)`).run(item.manifest.runId, randomUUID(), 'a'.repeat(64));
  expect((await item.approve()).ok).toBe(false);
  await unchanged(f);
});

it('does not treat a manually published commit as a correction receipt', async () => {
  const f = await project(), child = f.create('Waiting');
  setCardRunDependencies(f.store, { cardId: child, prerequisiteCardIds: [f.card] });
  const item = await send(f);
  changeTeamAgentBase(f.store, f.owner.credential, f.projectId, true, { kind: 'commit', commit: after, expectedRevision: 1 });
  expect((await item.approve()).status).toBe(409);
  expect(teamRunGate(f.store, f.projectId, child, true).canStart).toBe(false);
  // Even an identical manually announced SHA is not the confirmed handover.
  const { cardId, runId, transferId } = item.manifest;
  expect(await f.client().memberResults(f.scope())).toMatchObject([
    { manifest: item.manifest, decision: null, outdated: true },
  ]);
  expect((await f.raw(item.path + '/package')).ok).toBe(false);
  expect((await f.raw('/board-reviews', { action: 'check-adoption', cardId, runId, transferId })).ok).toBe(false);
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_result_decisions').pluck().get()).toBe(0);
});

it('checks the corrected files against the next agent’s selected folders even without a Git report', async () => {
  const { finishedTeamCards } = await import('../../src/main/team-finished-cards');
  const { requireSelectedResults } = await import('../../src/main/team-result-checkout');
  const { vi } = await import('vitest');
  const paths = await import('../../src/main/git-paths');
  const f = await project(), child = f.create('Use the route');
  setCardRunDependencies(f.store, { cardId: child, prerequisiteCardIds: [f.card] });
  const item = await send(f, undefined, ['docs/removed.ts']);
  const { amendment } = await f.client().inspectMemberCorrection({ ...f.scope(), cardId: f.card, transferId: item.manifest.transferId });
  expect((await item.approve({ expectedAmendment: amendment!.token })).status).toBe(200);
  await f.restart();
  const { checkedFinishedCards } = await import('../../src/shared/team-finished-card');
  const cards = checkedFinishedCards(finishedTeamCards(f.store, child, true));
  const { runId, transferId } = item.manifest;
  const accepted = { runId, transferId, revision: 2, commit: after, paths: ['src/route.ts'] };
  expect(cards).toMatchObject([{ cardId: f.card, done: 'run', git: null, code: { commit: after, reason: null }, correction: accepted }]);
  const gate = JSON.stringify(teamRunGate(f.store, f.projectId, child, true));
  expect(gate).not.toContain('src/route.ts');
  expect(gate).not.toContain(transferId);
  for (const bad of [{ paths: [] }, { paths: ['../local'] }, { paths: ['A', 'a'] }, { revision: 1 }, { commit: before }])
    expect(() => checkedFinishedCards([{ ...cards[0]!, correction: { ...accepted, ...bad } }])).toThrow();
  const input = { projectId: f.projectId, workspaceId: f.workspaceId, remote: f.client() };
  const folder = f.store.project(f.projectId).path;
  const check = (selected: string[]) => requireSelectedResults(input, cards, new Map(), folder, after, selected);
  // Only the recipient's Git tree is synthetic. The file report comes from the restarted coordinator.
  const lookup = vi.spyOn(paths, 'pathsInCommit').mockReturnValue(['src/route.ts']);
  try {
    await expect(check(['src'])).resolves.toBeUndefined();
    expect(lookup).not.toHaveBeenCalled();
    const selected = ['docs'];
    await expect(check(selected)).rejects.toThrow('Die Git-Auswahl lässt Dateien der Vorgänger aus');
    expect(lookup).toHaveBeenCalledWith(folder, after, ['src/route.ts']);
    expect(selected).toEqual(['docs']);
    const source = cards[0]!;
    const summary = await input.remote.memberRunForCard({ ...f.scope(), cardId: f.card });
    if (!summary) throw Error('Run missing');
    const remote = vi.spyOn(input.remote, 'memberRunForCard');
    try {
      // The old processor reported a different list. Neither that list nor a
      // complete-looking short Git note can replace the reviewed receipt.
      const legacy = { ...summary, changedPaths: ['docs/removed.ts'] };
      const clipped = [{ ...source, git: { head: after, committed: true, dirty: false,
        files: legacy.changedPaths, fileCount: 1 } }];
      const exact = (folders: string[]) => requireSelectedResults(input, clipped, new Map(), folder, after, folders);
      remote.mockResolvedValue(legacy);
      lookup.mockClear();
      await expect(exact(['src'])).resolves.toBeUndefined();
      expect(lookup).not.toHaveBeenCalled();
      await expect(exact(['docs'])).rejects.toThrow('Die Git-Auswahl lässt Dateien der Vorgänger aus');
      expect(lookup).toHaveBeenLastCalledWith(folder, after, ['src/route.ts']);
      remote.mockResolvedValueOnce({ ...summary, id: randomUUID() });
      await expect(exact(['src'])).rejects.toThrow('Dateiliste');
      remote.mockResolvedValueOnce({ ...summary, codeHidden: true, changedPaths: [] });
      await expect(exact(['src'])).rejects.toThrow('Dateiliste');
      await expect(requireSelectedResults(input, cards, new Map(), folder, before, ['src'])).rejects.toThrow('Dateiliste');
      const { correction: _receipt, ...without } = source;
      await expect(requireSelectedResults(input, checkedFinishedCards([without]), new Map(), folder, after, ['docs']))
        .resolves.toBeUndefined();
    } finally { remote.mockRestore(); }
    lookup.mockReturnValue([]);
    await expect(check(selected)).resolves.toBeUndefined();
  } finally { lookup.mockRestore(); }

  const db = f.store.db;
  const hash = db.prepare('SELECT manifest_hash FROM team_member_result_transfers WHERE transfer_id=?').pluck().get(transferId);
  const replace = db.prepare('UPDATE team_member_result_transfers SET manifest_hash=? WHERE transfer_id=?');
  replace.run('0'.repeat(64), transferId);
  expect(teamRunGate(f.store, f.projectId, child, true).canStart).toBe(false);
  expect(finishedTeamCards(f.store, child, true)).toEqual([]);
  replace.run(hash, transferId);
  expect(teamRunGate(f.store, f.projectId, child, true).canStart).toBe(true);

  // The owner runs both descendants. Losing the author's sharing grant must
  // invalidate the frozen input even though the children's own grants survive.
  const grandchild = f.create('Check the route');
  setCardRunDependencies(f.store, { cardId: grandchild, prerequisiteCardIds: [child] });
  const startOwner = (cardId: string) => {
    const owner = { projectId: f.projectId, credential: f.owner.credential, deviceId: randomUUID() };
    const { run } = reserveTeamMemberRun(f.store, { ...owner, cardId, expectedRevision: f.revision(cardId),
      mutationId: randomUUID() }, new Date(), true);
    const target = { ...owner, runId: run.id };
    claimTeamMemberRun(f.store, target, true);
    reportTeamMemberRun(f.store, { ...target, state: 'running' });
    return target;
  };
  const direct = startOwner(child);
  reportTeamMemberRun(f.store, { ...direct, state: 'succeeded', exitCode: 0, changedPaths: ['src/child.ts'] });
  expect(teamRunGate(f.store, f.projectId, grandchild, true).canStart).toBe(false);
  const bundle = Buffer.from('second package'), nextTransfer = randomUUID(), headCommit = 'c'.repeat(40);
  const next = { ...item.manifest, transferId: nextTransfer, runId: direct.runId, deviceId: direct.deviceId,
    memberId: f.owner.id, cardId: child, baseCommit: after, headCommit, changedPaths: ['src/child.ts'],
    createdAt: new Date().toISOString(), bundleBytes: bundle.length, bundleSha256: createHash('sha256').update(bundle).digest('hex') };
  await f.client().uploadMemberResult({ workspaceId: f.workspaceId, manifest: next, bundle });
  await f.client().shareMemberCorrection({ ...f.scope(), cardId: child, runId: direct.runId, transferId: nextTransfer,
    baseCommit: after, headCommit, expectedRevision: 2, confirmed: true });
  expect(teamRunGate(f.store, f.projectId, grandchild, true).canStart).toBe(true);
  const indirect = startOwner(grandchild);
  const stale = () => [direct, indirect].map(run => hasSupersededInput(db, run.runId));
  expect(stale()).toEqual([false, false]);
  replace.run('0'.repeat(64), transferId);
  expect(stale()).toEqual([true, true]);
  replace.run(hash, transferId);
  expect(stale()).toEqual([false, false]);
  permissions(f, 'share_result', false);
  expect(teamRunGate(f.store, f.projectId, child, true).canStart).toBe(false);
  expect(stale()).toEqual([true, true]);
  permissions(f, 'share_result', true);
  expect(finishedTeamCards(f.store, child, true)).toEqual([]);
  expect(stale()).toEqual([true, true]);
  expect(db.prepare('SELECT state FROM team_member_runs WHERE id=?').pluck().get(direct.runId)).toBe('succeeded');
  expect(await f.client().teamAgentBase(f.scope())).toMatchObject({ commit: headCommit, revision: 3 });
});

it('does not present an older correction as current after publishing the same commit again', async () => {
  const { memberCode } = await import('../../src/main/team-member-code');
  const f = await project(), item = await send(f);
  const code = (commit: string) => memberCode(f.store, f.card, { project: f.store.project(f.projectId).path, commit });
  expect((await item.approve()).status).toBe(200);
  expect(code(before)).toEqual({ commit: null, reason: 'apart' });
  expect(code(after)).toEqual({ commit: after, reason: null });
  changeTeamAgentBase(f.store, f.owner.credential, f.projectId, true, { kind: 'commit', commit: after, expectedRevision: 2 });
  expect(code(after)).toEqual({ commit: null, reason: 'apart' });
});

it('requires current producer access before reporting a correction to a dependent card', async () => {
  const { finishedTeamCards } = await import('../../src/main/team-finished-cards');
  const { memberCode } = await import('../../src/main/team-member-code');
  const f = await project(), child = f.create('Follow the route');
  setCardRunDependencies(f.store, { cardId: child, prerequisiteCardIds: [f.card] });
  const item = await send(f);
  expect((await item.approve()).status).toBe(200);
  const place = { project: f.store.project(f.projectId).path, commit: after };
  expect(memberCode(f.store, f.card, place)).toEqual({ commit: after, reason: null });
  permissions(f, 'start_agent', false);
  expect(finishedTeamCards(f.store, child, true)).toEqual([]);
  expect(memberCode(f.store, f.card, place)).toEqual({ commit: null, reason: 'apart' });
});

it('keeps a card-specific branch separate from the corrected project revision, even at the same commit', async () => {
  const { setTeamCardBase } = await import('../../src/main/team-card-base');
  const { finishedTeamCards } = await import('../../src/main/team-finished-cards');
  const f = await project(), child = f.create('Check the branch');
  setCardRunDependencies(f.store, { cardId: child, prerequisiteCardIds: [f.card] });
  const item = await send(f);
  expect((await item.approve()).status).toBe(200);
  const choose = (base: { branch: string; commit: string } | null) => setTeamCardBase(f.store, f.owner.credential,
    { ...f.scope(), cardId: child, expectedRevision: f.revision(child), mutationId: randomUUID(), base }, true);
  choose({ branch: 'release/2', commit: after });
  expect(teamRunGate(f.store, f.projectId, child, true).canStart).toBe(false);
  expect(finishedTeamCards(f.store, child, true)).toEqual([]);
  choose(null);
  expect(finishedTeamCards(f.store, child, true)).toMatchObject([{ cardId: f.card, code: { commit: after, reason: null } }]);
});


// Append to tests/main/team-member-correction.test.ts. No new top-level imports.
// Synthetic package bytes and reports, real hosted coordinator and SQLite.
// Git itself must separately prove rename/deletion coverage.
async function offerStationAfterRoute(f: Project, changedPath: string, expectedRevision = 2,
  baseCommit = after, headCommit = 'c'.repeat(40), dependencies: string[] = [], cardId = f.create('Station')) {
  const { projectId, workspaceId, admin } = f, deviceId = randomUUID();
  if (dependencies.length) setCardRunDependencies(f.store, { cardId, prerequisiteCardIds: dependencies });
  setTeamCapabilityGrant(f.store.db, f.owner.credential, projectId, admin.id, 'share_result', true);
  const scope = { projectId, credential: admin.credential, deviceId };
  const { run } = reserveTeamMemberRun(f.store, { ...scope, cardId, expectedRevision: f.revision(cardId),
    mutationId: randomUUID() }, new Date(), true);
  expect(run.baseCommit).toBe(baseCommit);
  const runId = run.id, target = { ...scope, runId };
  claimTeamMemberRun(f.store, target, true);
  reportTeamMemberRun(f.store, { ...target, state: 'running' });
  const changedPaths = [changedPath];
  reportTeamMemberRun(f.store, { ...target, state: 'succeeded', exitCode: 0, changedPaths });
  const bundle = Buffer.from('second contributor'), transferId = randomUUID();
  const manifest = { protocolVersion: 1 as const, transferId, workspaceId, projectId, cardId, runId, deviceId,
    memberId: admin.id, baseCommit, headCommit, changedPaths, createdAt: new Date().toISOString(),
    bundleBytes: bundle.length, bundleSha256: createHash('sha256').update(bundle).digest('hex') };
  await f.client(admin).uploadMemberResult({ workspaceId, manifest, bundle });
  const request = { ...f.scope(), transferId, runId, cardId, baseCommit, headCommit, expectedRevision, confirmed: true as const };
  const submit = (answer: Record<string, string>, actor = f.owner) => f.raw('/member-results/' + transferId + '/correction', {
    runId, cardId, baseCommit, headCommit, expectedRevision, confirmed: true, ...answer }, actor);
  return { manifest, request, submit };
}

async function stationAfterRoute(f: Project, changedPath: string, expectedRevision = 2,
  baseCommit = after, headCommit = 'c'.repeat(40), replace = false) {
  const { manifest, request, submit } = await offerStationAfterRoute(f, changedPath, expectedRevision, baseCommit, headCommit);
  if (replace) {
    const { continuation } = await f.client().inspectMemberCorrection(request);
    expect(continuation?.paths).toEqual([changedPath]);
    await expect(f.client().shareMemberCorrection({ ...request, expectedReplacement: continuation!.token }))
      .resolves.toMatchObject({ commit: headCommit, revision: expectedRevision + 1 });
  } else {
    expect((await submit({})).status).toBe(200);
  }
  return manifest;
}

// Coordinator-only scenario. A new complete delivery on the same task may replace
// lost evidence. The old transfer and every job started with it must stay stale.
it.each(['promotion', 'permission'] as const)('requires fresh work, review and adoption on the same card after %s', async reason => {
  const f = await project(), scope = f.scope();
  const a = await send(f, undefined, ['docs/old.ts']);
  const list = () => f.client().boardReviews(scope, { action: 'list' });
  const marked = await f.client().boardReviews(scope, { action: 'assign', revision: (await list()).revision,
    role: 'qa', cardIds: [f.card], instruction: 'Check the route', required: true });
  const sign = async (result: typeof marked) => {
    const { id, version } = result.reviews[0]!;
    await f.client().boardReviews(scope, { action: 'sign', revision: result.revision, id, version, confirmed: true });
  };
  await sign(marked);
  const first = await f.client().inspectMemberCorrection({ ...scope, cardId: f.card, transferId: a.manifest.transferId });
  expect((await a.approve({ expectedAmendment: first.amendment!.token })).status).toBe(200);
  const b = await stationAfterRoute(f, 'docs/old.ts');
  const both = f.create('Both'), justB = f.create('Only station'), justA = f.create('Only route');
  setCardRunDependencies(f.store, { cardId: both, prerequisiteCardIds: [f.card, b.cardId] });
  setCardRunDependencies(f.store, { cardId: justA, prerequisiteCardIds: [f.card] });
  setCardRunDependencies(f.store, { cardId: justB, prerequisiteCardIds: [b.cardId] });
  const gate = (card: string) => teamRunGate(f.store, f.projectId, card, true);
  const reserve = (cardId: string, deviceId = randomUUID()) => f.client().reserveMemberRun({
    ...f.target(f.owner, cardId), deviceId, mutationId: randomUUID() });
  const worker = { credential: f.owner.credential, projectId: f.projectId, deviceId: randomUUID() };
  const old = (await reserve(both, worker.deviceId)).run;
  expect(old.task?.predecessors?.find(p => p.cardId === f.card)?.correction).toMatchObject({
    transferId: a.manifest.transferId, paths: ['src/route.ts'], revision: 2, carriedTo: { revision: 3, commit: b.headCommit } });
  const frozen = { ...worker, runId: old.id };
  expect(claimTeamMemberRun(f.store, frozen, true).claimed).toBe(true);
  reportTeamMemberRun(f.store, { ...frozen, state: 'running' });
  reportTeamMemberRun(f.store, { ...frozen, state: 'succeeded', exitCode: 0, changedPaths: ['built.ts'] });
  const stale = () => hasSupersededInput(f.store.db, old.id);
  expect(stale()).toBe(false);
  if (reason === 'promotion') {
    await f.client().changeMemberRole({ workspaceId: f.workspaceId, memberId: f.developer.id, role: 'admin',
      projectScope: { projectId: f.projectId, expectedMemberId: f.owner.id }, mutationId: randomUUID(), expectedRevision: 0 });
  } else {
    permissions(f, 'share_result', false);
    expect(stale()).toBe(true);
    permissions(f, 'share_result', true);
  }
  const revoked = async () => {
    expect(stale()).toBe(true);
    expect((await f.raw(a.path + '/package')).ok).toBe(false);
    expect((await a.approve()).ok).toBe(false);
    expect(currentMemberEvidence(f.store, f.projectId, [{ id: a.manifest.runId, cardId: f.card }], true)).toBe(false);
    expect(f.store.db.prepare('SELECT 1 FROM team_correction_grants WHERE transfer_id=?').get(a.manifest.transferId)).toBeUndefined();
    expect(gate(justB).canStart).toBe(true);
  };
  const blocked = async () => {
    await revoked();
    expect(gate(justA).canStart).toBe(false);
    expect(gate(both).canStart).toBe(false);
    await expect(reserve(justA)).rejects.toThrow();
    expect(await f.client().teamAgentBase(scope)).toMatchObject({ commit: b.headCommit, revision: 3 });
  };
  await f.restart('project');
  await blocked();

  const edge = gate(justA).dependencies[0]!;
  expect(edge).toMatchObject({ status: 'blocked', withdrawn: true, runId: null });
  const board = await f.client().board(scope);
  expect(board.cards.find(entry => entry.id === justA)?.runGate).toEqual(gate(justA));
  const raw = await (await f.raw('/board')).json();
  const waiting = raw.cards.find((entry: { id: string }) => entry.id === justA);
  expect(waiting.withdrawnInputs).toEqual([f.card]);
  expect(waiting.runGate.dependencies[0]).not.toHaveProperty('withdrawn');
  expect(() => checkedTeamRunGate(waiting.runGate, justA, true, [f.card], [f.card])).toThrow();
  for (const invalid of [[b.cardId], [f.card, f.card], f.card, false]) {
    expect(() => checkedTeamRunGate(waiting.runGate, justA, true, undefined, invalid)).toThrow();
  }
  await expect(f.client().releaseTeamCards({ ...f.target(f.owner, f.card), cardIds: [justA], released: true })).rejects.toThrow();

  // A different authorized contributor does new work on the current revision.
  // Never reuse the first actor, offer, signature, or any of the old child jobs.
  const next = await offerStationAfterRoute(f, 'src/route.ts', 3, b.headCommit, 'd'.repeat(40), [], f.card);
  const { runId, transferId, headCommit } = next.manifest;
  expect(runId).not.toBe(a.manifest.runId);
  expect(transferId).not.toBe(a.manifest.transferId);
  expect(next.manifest.memberId).toBe(f.admin.id);
  const inspection = await f.client().inspectMemberCorrection(next.request);
  expect(inspection.continuation).toBeUndefined();
  expect(inspection.impact).toMatchObject({ count: 1, titles: ['Both'] });
  const publish = { ...next.request, expectedImpact: inspection.impact!.token };
  const review = await list();
  expect(review.reviews.find(item => item.cardId === f.card)).toMatchObject({ status: 'stale', required: true });
  await expect(f.client().shareMemberCorrection(publish)).rejects.toThrow();
  await blocked();
  await sign(review);
  await expect(f.client().shareMemberCorrection(next.request)).rejects.toThrow();
  await blocked();
  await expect(f.client().shareMemberCorrection(publish)).resolves.toMatchObject({ revision: 4, commit: headCommit });
  await f.restart();
  await revoked();
  expect(gate(justA)).toMatchObject({ canStart: true, dependencies: [{ prerequisiteCardId: f.card, runId }] });
  expect(gate(both).canStart).toBe(true);
  const deviceId = randomUUID();
  const fresh = (await reserve(both, deviceId)).run;
  expect(fresh.id).not.toBe(old.id);
  expect(fresh.baseCommit).toBe(headCommit);
  const inputs = fresh.task?.predecessors;
  expect(inputs).toHaveLength(2);
  expect(inputs?.find(p => p.cardId === f.card)?.correction).toEqual({
    runId, transferId, paths: ['src/route.ts'], revision: 4, commit: headCommit });
  expect(inputs?.find(p => p.cardId === b.cardId)?.correction).toMatchObject({
    transferId: b.transferId, paths: ['docs/old.ts'], revision: 3, carriedTo: { revision: 4, commit: headCommit } });
  expect(claimTeamMemberRun(f.store, { ...worker, deviceId, runId: fresh.id }, true).claimed).toBe(true);
  expect(hasSupersededInput(f.store.db, fresh.id)).toBe(false);
  expect(stale()).toBe(true);
});

it.each(['promotion', 'permission'] as const)('renews only the reviewed input for a chosen card after %s', async reason => {
  const f = await project(), client = () => f.client(), scope = f.scope();
  const a = await send(f);
  const review = async () => {
    const list = await client().boardReviews(scope, { action: 'list' });
    const data = list.reviews.length ? list : await client().boardReviews(scope, { action: 'assign',
      revision: list.revision, role: 'qa', cardIds: [f.card], instruction: 'Check the route', required: true });
    const { id, version } = data.reviews[0]!;
    await client().boardReviews(scope, { action: 'sign', revision: data.revision, id, version, confirmed: true });
  };
  await review();
  expect((await a.approve()).status).toBe(200);
  const b = await stationAfterRoute(f, 'docs/old.ts');
  const c = f.create('Both'), d = f.create('Use both'), e = f.create('Only route');
  setCardRunDependencies(f.store, { cardId: c, prerequisiteCardIds: [f.card, b.cardId] });
  setCardRunDependencies(f.store, { cardId: d, prerequisiteCardIds: [c] });
  setCardRunDependencies(f.store, { cardId: e, prerequisiteCardIds: [f.card] });
  const gate = (card: string) => teamRunGate(f.store, f.projectId, card, true);
  const run = async (cardId: string) => {
    const deviceId = randomUUID();
    const { run } = await client().reserveMemberRun({ ...f.target(f.owner, cardId), deviceId, mutationId: randomUUID() });
    const target = { credential: f.owner.credential, projectId: f.projectId, deviceId, runId: run.id };
    expect(claimTeamMemberRun(f.store, target, true).claimed).toBe(true);
    reportTeamMemberRun(f.store, { ...target, state: 'running' });
    reportTeamMemberRun(f.store, { ...target, state: 'succeeded', exitCode: 0, changedPaths: [] });
    return run;
  };
  const old = await run(c);
  if (reason === 'promotion') {
    await client().changeMemberRole({ workspaceId: f.workspaceId, memberId: f.developer.id, role: 'admin',
      projectScope: { projectId: f.projectId, expectedMemberId: f.owner.id }, mutationId: randomUUID(), expectedRevision: 0 });
  } else {
    permissions(f, 'share_result', false);
    permissions(f, 'share_result', true);
  }
  const input = (child: string) => ({ ...f.target(f.owner, f.card), cardIds: [child], released: true });
  const inspect = () => client().releaseTeamCards({ ...input(c), renewal: { action: 'inspect' } });
  const approve = (token: string, child = c) => client().releaseTeamCards({ ...input(child), renewal: { action: 'approve', token } });
  expect(gate(c).canStart).toBe(false);
  await expect(inspect()).rejects.toThrow();
  await review();
  const preview = (await inspect()).renewal!;
  expect(preview).toMatchObject({ commit: b.headCommit, revision: 3, paths: ['src/route.ts'] });
  expect(gate(c).canStart).toBe(false);
  await expect(approve(preview.token, e)).rejects.toThrow();
  if (reason === 'permission') {
    permissions(f, 'share_result', false);
    permissions(f, 'share_result', true);
    await expect(approve(preview.token)).rejects.toThrow();
    await expect(inspect()).rejects.toThrow();
    await review();
    const newer = (await inspect()).renewal!;
    expect(newer.token).not.toBe(preview.token);
    await expect(approve(preview.token)).rejects.toThrow();
    await expect(approve(newer.token)).resolves.toMatchObject({ free: [c] });
    const inputRun = await run(c);
    permissions(f, 'share_result', false);
    permissions(f, 'share_result', true);
    expect(hasSupersededInput(f.store.db, inputRun.id)).toBe(true);
    expect(gate(c).canStart).toBe(false);
    return;
  }
  await expect(approve(preview.token)).resolves.toMatchObject({ free: [c] });
  await f.restart('project');
  expect(gate(c).canStart).toBe(true);
  expect(gate(e).canStart).toBe(false);
  expect(gate(d).canStart).toBe(false);
  expect(hasSupersededInput(f.store.db, old.id)).toBe(true);
  expect((await f.raw(a.path + '/package')).ok).toBe(false);
  const fresh = await run(c);
  const checked = fresh.task?.predecessors?.find(p => p.cardId === f.card);
  expect(checked).toMatchObject({ done: 'confirmed', git: null, notes: null, code: { commit: b.headCommit, reason: null },
    reviewed: { revision: 3, paths: ['src/route.ts'] } });
  expect(checked).not.toHaveProperty('correction');
  expect(hasSupersededInput(f.store.db, fresh.id)).toBe(false);
  const last = await run(d);
  expect(hasSupersededInput(f.store.db, last.id)).toBe(false);
  await expect(approve(preview.token)).resolves.toMatchObject({ free: [c] });
  expect(hasSupersededInput(f.store.db, last.id)).toBe(false);
  await client().releaseTeamCards({ ...input(c), released: false });
  await expect(approve(preview.token)).rejects.toThrow();
  expect(gate(c).canStart).toBe(false);
  expect(hasSupersededInput(f.store.db, fresh.id)).toBe(true);
  expect(hasSupersededInput(f.store.db, last.id)).toBe(true);
});

it('does not replace a withdrawn adoption with a report that changed no files', async () => {
  const f = await project();
  const a = await send(f);
  expect((await a.approve()).status).toBe(200);
  const child = f.create('Use the route');
  setCardRunDependencies(f.store, { cardId: child, prerequisiteCardIds: [f.card] });
  const gate = () => teamRunGate(f.store, f.projectId, child, true);
  expect(gate().canStart).toBe(true);
  permissions(f, 'share_result', false);
  permissions(f, 'share_result', true);
  expect(gate().dependencies[0]?.withdrawn).toBe(true);
  const report = start(f);
  reportTeamMemberRun(f.store, { ...report, state: 'succeeded', exitCode: 0, changedPaths: [] });
  await f.restart();
  expect(gate()).toMatchObject({ canStart: false, dependencies: [{ withdrawn: true, runId: null }] });
  const input = { ...f.target(f.owner, f.card), cardIds: [child], released: true };
  const inspect = () => f.client().releaseTeamCards({ ...input, renewal: { action: 'inspect' } });
  await expect(inspect()).rejects.toThrow();
  const scope = f.scope();
  const list = await f.client().boardReviews(scope, { action: 'list' });
  const data = await f.client().boardReviews(scope, { action: 'assign',
    revision: list.revision, role: 'qa', cardIds: [f.card], instruction: 'Check the route', required: true });
  const { id, version } = data.reviews[0]!;
  await f.client().boardReviews(scope, { action: 'sign', revision: data.revision, id, version, confirmed: true });
  const preview = (await inspect()).renewal!;
  expect(preview.paths).toEqual(['src/route.ts']);
  expect(gate().canStart).toBe(false);
  const decision = { ...input, renewal: { action: 'approve' as const, token: preview.token } };
  await f.client().releaseTeamCards(decision);
  await f.restart();
  expect(gate()).toMatchObject({ canStart: true, dependencies: [{ status: 'approved', runId: null }] });
  const next = start(f);
  reportTeamMemberRun(f.store, { ...next, state: 'succeeded', exitCode: 0, changedPaths: [] });
  expect(gate().canStart).toBe(false);
  await expect(f.client().releaseTeamCards(decision)).rejects.toThrow();
  await expect(inspect()).rejects.toThrow();
});

it('keeps only the approved paths across another member’s adoption, including frozen inputs', async () => {
  const { finishedTeamCards } = await import('../../src/main/team-finished-cards');
  const f = await project(), a = await send(f, undefined, ['docs/old.ts']);
  const check = await f.client().inspectMemberCorrection({ ...f.scope(), cardId: f.card, transferId: a.manifest.transferId });
  expect((await a.approve({ expectedAmendment: check.amendment!.token })).status).toBe(200);
  const b = await stationAfterRoute(f, 'docs/old.ts');
  const both = f.create('Both'), justB = f.create('Only station'), justA = f.create('Only route');
  setCardRunDependencies(f.store, { cardId: justA, prerequisiteCardIds: [f.card] });
  setCardRunDependencies(f.store, { cardId: both, prerequisiteCardIds: [f.card, b.cardId] });
  setCardRunDependencies(f.store, { cardId: justB, prerequisiteCardIds: [b.cardId] });
  await f.restart();
  const gate = (card: string) => teamRunGate(f.store, f.projectId, card, true);
  expect(gate(justA).canStart).toBe(true);
  expect(gate(both).canStart).toBe(true);
  const { checkedFinishedCards } = await import('../../src/shared/team-finished-card');
  const cards = checkedFinishedCards(finishedTeamCards(f.store, both, true));
  expect(cards.find(item => item.cardId === f.card)).toMatchObject({
    correction: { runId: a.manifest.runId, transferId: a.manifest.transferId, paths: ['src/route.ts'],
      revision: 2, commit: after, carriedTo: { commit: b.headCommit, revision: 3 } },
    code: { reason: null, commit: b.headCommit } });
  expect(cards.find(item => item.cardId === b.cardId)?.correction).not.toHaveProperty('carriedTo');
  const original = cards.find(item => item.cardId === f.card)!;
  for (const carriedTo of [{ commit: b.headCommit, revision: 2 }, { commit: after, revision: 3 },
    { commit: 'e'.repeat(40), revision: 3 }, { revision: 3 }, { commit: b.headCommit }, undefined]) {
    expect(() => checkedFinishedCards([{ ...original, correction: { ...original.correction, carriedTo } }])).toThrow();
  }
  // An old approval remains evidence only. Replaying it must not replace the current publication.
  expect((await a.approve()).ok).toBe(false);
  const cap = { projectId: f.projectId, credential: f.owner.credential, deviceId: randomUUID() };
  const { run } = await f.client().reserveMemberRun({ workspaceId: f.workspaceId, projectId: f.projectId, deviceId: cap.deviceId,
    cardId: both, expectedRevision: f.revision(both), mutationId: randomUUID() });
  expect(run.task?.predecessors).toContainEqual(original);
  const child = { ...cap, runId: run.id };
  claimTeamMemberRun(f.store, child, true);
  reportTeamMemberRun(f.store, { ...child, state: 'running' });
  reportTeamMemberRun(f.store, { ...child, state: 'succeeded', exitCode: 0, changedPaths: ['built.ts'] });
  const stale = () => hasSupersededInput(f.store.db, run.id);
  expect(stale()).toBe(false);
  const db = f.store.db;
  const key = b.transferId;
  const stamp = db.prepare('SELECT manifest_hash FROM team_member_result_transfers WHERE transfer_id=?').pluck().get(key);
  const replace = db.prepare('UPDATE team_member_result_transfers SET manifest_hash=? WHERE transfer_id=?');
  replace.run('0'.repeat(64), key);
  expect(stale()).toBe(true);
  expect(gate(justA).canStart).toBe(false);
  replace.run(stamp, key);
  expect(stale()).toBe(false);
  expect(gate(justA).canStart).toBe(true);
  permissions(f, 'share_result', false);
  expect(stale()).toBe(true);
  permissions(f, 'share_result', true);
  expect(stale()).toBe(true);
  expect(gate(both).canStart).toBe(false);
  expect(gate(justB).canStart).toBe(true);
  expect(await f.client().teamAgentBase(f.scope())).toMatchObject({ commit: b.headCommit, revision: 3 });
});

it('does not bridge a manual announcement of the exact same SHA between two real approvals', async () => {
  const f = await project(), a = await send(f);
  expect((await a.approve()).status).toBe(200);
  changeTeamAgentBase(f.store, f.owner.credential, f.projectId, true,
    { kind: 'commit', commit: after, expectedRevision: 2 });
  const b = await stationAfterRoute(f, 'src/station.ts', 3);
  const follow = (parent: string) => {
    const cardId = f.create('Follow ' + parent);
    setCardRunDependencies(f.store, { cardId, prerequisiteCardIds: [parent] });
    return teamRunGate(f.store, f.projectId, cardId, true).canStart;
  };
  expect(follow(f.card)).toBe(false);
  expect(follow(b.cardId)).toBe(true);
});

it('carries an untouched file through two updates to another path and rejects a repeated head', async () => {
  const f = await project(), a = await send(f);
  expect((await a.approve()).status).toBe(200);
  const child = f.create('Follow route');
  setCardRunDependencies(f.store, { cardId: child, prerequisiteCardIds: [f.card] });
  const gate = () => teamRunGate(f.store, f.projectId, child, true);
  const b = await stationAfterRoute(f, 'src/station.ts');
  const c = await stationAfterRoute(f, 'src/station.ts', 3, b.headCommit, 'd'.repeat(40), true);
  expect(gate().canStart).toBe(true);
  // No real Git ancestry can contain such a cycle. The server sees only receipts.
  await stationAfterRoute(f, 'assets/gate.ts', 4, c.headCommit, b.headCommit);
  expect(gate().canStart).toBe(false);
});

it.each(['src/route.ts', 'SRC/ROUTE.ts', 'src/route.ts/child', 'src'])(
  'does not automatically count an earlier input touched by a later correction at %s', async path => {
    const f = await project(), a = await send(f);
    expect((await a.approve()).status).toBe(200);
    const child = f.create('Needs the original route');
    setCardRunDependencies(f.store, { cardId: child, prerequisiteCardIds: [f.card] });
    expect(teamRunGate(f.store, f.projectId, child, true).canStart).toBe(true);
    await stationAfterRoute(f, path, 2, after, 'c'.repeat(40), path === 'src/route.ts');
    const gate = teamRunGate(f.store, f.projectId, child, true);
    expect(gate.canStart).toBe(false);
    expect(gate.dependencies[0]).toMatchObject({ status: 'blocked', overlap: true });
    const onBoard = (await f.client().board(f.scope())).cards.find(card => card.id === child);
    expect(onBoard?.runGate).toEqual(gate);
    const raw = await (await f.raw('/board')).json();
    const card = raw.cards.find((entry: { id: string }) => entry.id === child);
    expect(card.overlappingInputs).toEqual([f.card]);
    expect(card.runGate.dependencies[0]).not.toHaveProperty('overlap');
    changeTeamAgentBase(f.store, f.owner.credential, f.projectId, true,
      { kind: 'commit', commit: 'd'.repeat(40), expectedRevision: 3 });
    const manual = teamRunGate(f.store, f.projectId, child, true);
    expect(manual.canStart).toBe(false);
    expect(manual.dependencies[0]).not.toHaveProperty('overlap');
  });

// The coordinator can authenticate an exact owner decision. The actual tree and
// regular file checks belong to the desktop import, not these synthetic bundles.
async function linkedStation() {
  const f = await project(), a = await send(f);
  expect((await a.approve()).status).toBe(200);
  const b = await offerStationAfterRoute(f, 'src/route.ts', 2, after, 'c'.repeat(40), [f.card]);
  const { cardId, runId } = b.manifest;
  expect(f.store.db.prepare('SELECT predecessor_id FROM team_member_prerequisites WHERE run_id=? AND card_id=?')
    .pluck().get(runId, f.card)).toBe(a.manifest.runId);
  const both = f.create('Use route and station'), justA = f.create('Use the route');
  setCardRunDependencies(f.store, { cardId: both, prerequisiteCardIds: [f.card, cardId] });
  setCardRunDependencies(f.store, { cardId: justA, prerequisiteCardIds: [f.card] });
  const gate = (id: string) => teamRunGate(f.store, f.projectId, id, true);
  const inspection = await f.client().inspectMemberCorrection(b.request);
  expect(inspection).toMatchObject({ revision: 2, receipt: { decision: null },
    continuation: { count: 1, titles: ['Route'], paths: ['src/route.ts'], token: expect.stringMatching(/^[a-f0-9]{64}$/) } });
  return { f, a, b, both, justA, gate, token: inspection.continuation!.token };
}

it('requires exactly one matching owner decision to continue or replace a shared file', async () => {
  const { f, b, gate, both, justA, token } = await linkedStation();
  const wrong = (token[0] === '0' ? '1' : '0') + token.slice(1);
  const stillPending = async () => {
    expect(await f.client().teamAgentBase(f.scope())).toMatchObject({ revision: 2, commit: after });
    expect(await f.client().inspectMemberCorrection(b.request)).toMatchObject({
      receipt: { decision: null }, continuation: { token },
    });
    expect(f.store.db.prepare('SELECT count(*) FROM team_member_corrections WHERE project_id=?').pluck().get(f.projectId)).toBe(1);
    expect(gate(justA).canStart).toBe(true);
    expect(gate(both).canStart).toBe(false);
  };
  await stillPending();
  const invalid: Record<string, string>[] = [{}, { expectedContinuation: wrong }, { expectedReplacement: wrong },
    { expectedContinuation: token, expectedReplacement: token }];
  for (const answer of invalid) {
    expect([400, 409]).toContain((await b.submit(answer)).status);
    await stillPending();
  }
  expect((await b.submit({ expectedContinuation: token }, f.admin)).status).toBe(403);
  await stillPending();
  // Choosing replacement deliberately does not preserve the old input.
  await expect(f.client().shareMemberCorrection({ ...b.request, expectedReplacement: token }))
    .resolves.toMatchObject({ revision: 3, commit: b.manifest.headCommit });
  await f.restart();
  expect(gate(both).canStart).toBe(false);
  expect(gate(justA)).toMatchObject({ canStart: false, dependencies: [{ status: 'blocked', overlap: true }] });
  // A later continuation of B must not quietly restore the predecessor B replaced.
  const next = await offerStationAfterRoute(f, 'src/route.ts', 3, b.manifest.headCommit, 'd'.repeat(40), [b.manifest.cardId]);
  const { continuation } = await f.client().inspectMemberCorrection(next.request);
  expect(continuation?.paths).toEqual(['src/route.ts']);
  await f.client().shareMemberCorrection({ ...next.request, expectedContinuation: continuation!.token });
  expect(gate(justA).canStart).toBe(false);
  expect(gate(both).canStart).toBe(false);
});

it('carries both real predecessor receipts through a confirmed edit and honours a later withdrawal', async () => {
  const { f, a, b, gate, both, justA, token } = await linkedStation();
  await expect(f.client().shareMemberCorrection({ ...b.request, expectedContinuation: token }))
    .resolves.toMatchObject({ revision: 3, commit: b.manifest.headCommit });
  await f.restart();
  expect(gate(justA)).toMatchObject({ canStart: true, dependencies: [{ status: 'member', runId: a.manifest.runId }] });
  expect(gate(both).canStart).toBe(true);
  const live = (await f.client().board(f.scope())).cards.find(card => card.id === both);
  expect(live?.runGate).toEqual(gate(both));
  const owner = { projectId: f.projectId, credential: f.owner.credential, deviceId: randomUUID() };
  const { run } = await f.client().reserveMemberRun({ workspaceId: f.workspaceId, projectId: f.projectId,
    cardId: both, deviceId: owner.deviceId, expectedRevision: f.revision(both), mutationId: randomUUID() });
  const child = { ...owner, runId: run.id };
  const claimed = claimTeamMemberRun(f.store, child, true);
  expect(claimed.claimed).toBe(true);
  for (const task of [run.task, claimed.run.task]) {
    expect(task?.predecessors).toHaveLength(2);
    for (const m of [a.manifest, b.manifest]) {
      const card = task?.predecessors?.find(item => item.cardId === m.cardId);
      expect(card).toMatchObject({ code: { reason: null, commit: b.manifest.headCommit },
        correction: { paths: ['src/route.ts'], runId: m.runId, transferId: m.transferId, commit: m.headCommit } });
      if (m === a.manifest) expect(card?.correction?.carriedTo).toEqual({ revision: 3, commit: b.manifest.headCommit });
      else expect(card?.correction).not.toHaveProperty('carriedTo');
    }
  }
  reportTeamMemberRun(f.store, { ...child, state: 'running' });
  reportTeamMemberRun(f.store, { ...child, state: 'succeeded', exitCode: 0, changedPaths: ['built.ts'] });
  expect(hasSupersededInput(f.store.db, run.id)).toBe(false);
  permissions(f, 'share_result', false);
  expect(hasSupersededInput(f.store.db, run.id)).toBe(true);
  permissions(f, 'share_result', true);
  expect(hasSupersededInput(f.store.db, run.id)).toBe(true);
  expect(gate(justA).canStart).toBe(false);
  expect(gate(both).canStart).toBe(false);
  expect(await f.client().teamAgentBase(f.scope())).toMatchObject({ revision: 3, commit: b.manifest.headCommit });
});

it('asks again on a further edit of the same file and never carries the decision across a manual reset', async () => {
  const { f, b, gate, both, justA, token } = await linkedStation();
  await f.client().shareMemberCorrection({ ...b.request, expectedContinuation: token });
  const next = await offerStationAfterRoute(f, 'src/route.ts', 3, b.manifest.headCommit, 'd'.repeat(40), [b.manifest.cardId]);
  const { continuation } = await f.client().inspectMemberCorrection(next.request);
  expect(continuation?.paths).toEqual(['src/route.ts']);
  expect(continuation!.token).not.toBe(token);
  expect((await next.submit({ expectedContinuation: token })).status).toBe(409);
  expect(await f.client().teamAgentBase(f.scope())).toMatchObject({ revision: 3, commit: b.manifest.headCommit });
  expect((await f.client().inspectMemberCorrection(next.request)).receipt.decision).toBeNull();
  await expect(f.client().shareMemberCorrection({ ...next.request, expectedContinuation: continuation!.token }))
    .resolves.toMatchObject({ revision: 4, commit: next.manifest.headCommit });
  expect(gate(justA).canStart).toBe(true);
  expect(gate(both).canStart).toBe(true);
  changeTeamAgentBase(f.store, f.owner.credential, f.projectId, true,
    { kind: 'commit', commit: next.manifest.headCommit, expectedRevision: 4 });
  expect(gate(justA).canStart).toBe(false);
  expect(gate(both).canStart).toBe(false);
});

it('refuses the previewed continuation if the original grant is withdrawn before approval', async () => {
  const { f, b, gate, both, justA, token } = await linkedStation();
  permissions(f, 'share_result', false);
  permissions(f, 'share_result', true);
  expect(hasSupersededInput(f.store.db, b.manifest.runId)).toBe(true);
  expect((await b.submit({ expectedContinuation: token })).ok).toBe(false);
  expect(await f.client().teamAgentBase(f.scope())).toMatchObject({ revision: 2, commit: after });
  expect(f.store.db.prepare('SELECT decision FROM team_member_result_decisions WHERE transfer_id=?')
    .get(b.manifest.transferId)).toBeUndefined();
  expect(gate(justA).canStart).toBe(false);
  expect(gate(both).canStart).toBe(false);
});
