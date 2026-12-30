import { createHash, randomUUID } from 'node:crypto';
import { posix } from 'node:path';
import { expect, it } from 'vitest';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { teamRunGate } from '../../src/main/team-run-gate';
import { claimTeamMemberRun, reportTeamMemberRun, reserveTeamMemberRun, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { hostedProject } from './agent-context-fixture';

const base = 'a'.repeat(40);

// Two real coordinator uploads with synthetic run reports and package bytes.
// The server must decide by the exact handovers, without opening a Git checkout.
async function waitingPair(mode: true | 'corrections') {
  const f = await hostedProject(base, undefined, mode);
  const { projectId, workspaceId } = f;
  const map = f.create('Station map'), routeChild = f.create('Follow route'), mapChild = f.create('Check map');
  setCardRunDependencies(f.store, { cardId: routeChild, prerequisiteCardIds: [f.card] });
  setCardRunDependencies(f.store, { cardId: mapChild, prerequisiteCardIds: [map] });
  async function send(member: typeof f.owner, cardId: string, headCommit: string, path: string) {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, projectId, member.id, 'share_result', true);
    const deviceId = randomUUID(), at = { credential: member.credential, projectId, deviceId };
    const { run } = reserveTeamMemberRun(f.store, { ...at, cardId, expectedRevision: f.revision(cardId), mutationId: randomUUID() }, new Date(), true);
    const runId = run.id, changedPaths = [path], bundle = Buffer.from(path), transferId = randomUUID();
    expect(run.baseCommit).toBe(base);
    claimTeamMemberRun(f.store, { ...at, runId }, true);
    reportTeamMemberRun(f.store, { ...at, runId, state: 'running' });
    reportTeamMemberRun(f.store, { ...at, runId, state: 'succeeded', exitCode: 0, changedPaths });
    const manifest = { protocolVersion: 1 as const, transferId, workspaceId, projectId, cardId, runId,
      memberId: member.id, deviceId, baseCommit: base, headCommit, bundleBytes: bundle.length, changedPaths,
      bundleSha256: createHash('sha256').update(bundle).digest('hex'), createdAt: new Date().toISOString() };
    const receipt = await f.client(member).uploadMemberResult({ workspaceId, manifest, bundle });
    expect(receipt.manifest).toEqual(manifest);
    const route = '/member-results/' + transferId;
    const confirmation = { cardId, runId, baseCommit: base, headCommit, expectedRevision: 1, confirmed: true };
    return { manifest, route, confirmation };
  }
  const first = await send(f.developer, f.card, 'b'.repeat(40), 'src/route.ts');
  // The first comparison was valid when opened. A second result arrives while it is on screen.
  if (mode === 'corrections') {
    const response = await f.raw(first.route + '/inspection');
    expect(response.status).toBe(200);
    expect(await response.json()).not.toHaveProperty('impact');
  }
  const second = await send(f.admin, map, 'c'.repeat(40), 'src/map.ts');
  const list = (member = f.owner) => f.client(member).memberResults(f.scope(member));
  const gate = (cardId: string) => teamRunGate(f.store, projectId, cardId, true);
  const state = () => f.client().teamAgentBase(f.scope());
  return { f, first, second, list, state, gate, mapChild, routeChild };
}

it('keeps ordinary member pickup independent of other waiting results', async () => {
  const { f, first, second, list, state } = await waitingPair(true);
  expect((await f.raw(first.route + '/correction', first.confirmation)).status).toBe(404);
  expect((await f.raw(first.route + '/decision', { decision: 'adopted' })).status).toBe(200);
  const own = await list(f.admin);
  expect(own).toMatchObject([{ manifest: second.manifest, decision: null }]);
  expect(own[0]).not.toHaveProperty('outdated');
  expect(await list()).toContainEqual(own[0]);
  expect((await f.raw(second.route + '/decision', { decision: 'adopted' })).status).toBe(200);
  expect((await list()).map(item => item.decision)).toEqual(['adopted', 'adopted']);
  expect(await state()).toMatchObject({ commit: base, revision: 1 });
});

it('requires the current impact before publishing and keeps the displaced result visible but blocked', async () => {
  const { f, first, second, list, state, gate, mapChild, routeChild } = await waitingPair('corrections');
  async function untouched() {
    expect(await state()).toMatchObject({ commit: base, revision: 1 });
    const all = await list();
    expect(all).toHaveLength(2);
    for (const [member, offer] of [[f.developer, first], [f.admin, second]] as const) {
      const mine = await list(member);
      expect(mine).toMatchObject([{ manifest: offer.manifest, decision: null }]);
      expect(mine[0]).not.toHaveProperty('outdated', true);
      expect(all).toContainEqual(mine[0]);
    }
    expect(gate(routeChild).canStart).toBe(false);
    expect(gate(mapChild).canStart).toBe(false);
  }
  await untouched();
  const route = first.route + '/correction';
  expect((await f.raw(route, first.confirmation)).status).toBe(409);
  await untouched();
  const response = await f.raw(first.route + '/inspection');
  expect(response.status).toBe(200);
  const { impact } = await response.json() as { impact: { count: number; titles: string[]; token: string } };
  expect(impact).toEqual({ count: 1, titles: ['Station map'], token: expect.any(String) });
  expect(impact.token.length).toBeGreaterThan(0);
  const wrong = (impact.token.startsWith('a') ? 'b' : 'a') + impact.token.slice(1);
  expect((await f.raw(route, { ...first.confirmation, expectedImpact: wrong })).status).toBe(409);
  const owner = f.client(), one = { ...f.scope(), transferId: first.manifest.transferId, cardId: f.card };
  expect((await owner.inspectMemberCorrection(one)).impact).toEqual(impact);
  const approve = { ...first.confirmation, expectedImpact: impact.token };
  expect((await f.raw(first.route + '/inspection', undefined, f.admin)).status).toBe(403);
  expect((await f.raw(route, approve, f.admin)).status).toBe(403);
  await untouched();
  await expect(owner.shareMemberCorrection({ ...one, ...approve, confirmed: true })).resolves.toMatchObject({ transferId: first.manifest.transferId, runId: first.manifest.runId,
    cardId: f.card, commit: first.manifest.headCommit, revision: 2 });
  async function displaced() {
    expect(await state()).toMatchObject({ commit: first.manifest.headCommit, revision: 2, corrected: true });
    const all = await list(), own = await list(f.admin);
    expect(own).toMatchObject([{ manifest: second.manifest, decision: null, outdated: true }]);
    expect(all).toHaveLength(2);
    expect(all).toContainEqual(own[0]);
    const old = { ...f.scope(), transferId: second.manifest.transferId, cardId: second.manifest.cardId };
    expect((await f.client().inspectMemberCorrection(old)).receipt.outdated).toBe(true);
    expect(await f.client(f.admin).memberResultReceipt({ ...f.scope(f.admin), transferId: old.transferId }))
      .toMatchObject({ manifest: second.manifest });
    expect(await list(f.developer)).toMatchObject([{ manifest: first.manifest, decision: 'adopted' }]);
    expect(gate(routeChild)).toMatchObject({ canStart: true, dependencies: [{ runId: first.manifest.runId }] });
    expect(gate(mapChild)).toMatchObject({ canStart: false, dependencies: [{ status: 'blocked', runId: null }] });
  }
  await displaced();
  expect((await f.raw(route, approve)).status).toBe(200);
  await f.restart();
  await displaced();
  expect((await f.raw(second.route + '/correction', second.confirmation)).status).toBe(409);
  expect((await f.raw(second.route + '/decision', { decision: 'declined' }, f.developer)).status).toBe(403);
  expect((await f.raw(second.route + '/package', undefined, f.developer)).status).toBe(403);
  expect((await f.raw('/member-results', undefined, f.viewer)).status).toBe(403);
  await displaced();
  const refusal = await f.raw(second.route + '/decision', { decision: 'declined' });
  expect(refusal.status).toBe(200);
  expect(await refusal.json()).toMatchObject({ decision: 'declined', transferId: second.manifest.transferId });
  expect(await list(f.admin)).toMatchObject([{ manifest: second.manifest, decision: 'declined' }]);
  expect((await list()).find(row => row.manifest.transferId === second.manifest.transferId)?.decision).toBe('declined');
  expect(await state()).toMatchObject({ commit: first.manifest.headCommit, revision: 2 });
  expect(gate(mapChild).canStart).toBe(false);
});

it('uses the same redaction for a competing legacy title as the team board before shortening it', async () => {
  const { f, first, second } = await waitingPair('corrections');
  const exampleFile = posix.join('/home', 'example', 'private', 'map');
  const title = 'Station ' + 'x'.repeat(90) + ' ' + exampleFile;
  // Model an old, still matching run. A real title edit increments the card revision
  // and would deliberately remove this delivery from the pending set.
  f.store.db.prepare('UPDATE cards SET title=? WHERE id=?').run(title, second.manifest.cardId);
  f.store.db.prepare('UPDATE team_member_runs SET card_title=?, card_revision=? WHERE id=?')
    .run(title, f.revision(second.manifest.cardId), second.manifest.runId);
  const scope = { ...f.scope(), transferId: first.manifest.transferId, cardId: f.card };
  const inspection = await f.client().inspectMemberCorrection(scope);
  expect(inspection.impact?.titles).toEqual(['[Sensitive title hidden]']);
  expect(JSON.stringify(inspection)).not.toContain('example/private');
});

it('requires a new choice after a competing handover is withdrawn', async () => {
  const { f, first: withdrawn, second: pending, state } = await waitingPair('corrections');
  const scope = { ...f.scope(), transferId: pending.manifest.transferId, cardId: pending.manifest.cardId };
  const { impact } = await f.client().inspectMemberCorrection(scope);
  expect(impact?.count).toBe(1);
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, withdrawn.manifest.memberId, 'share_result', false);
  expect((await f.raw('/member-results', undefined, f.developer)).status).toBe(403);
  expect((await f.raw(pending.route + '/correction', { ...pending.confirmation, expectedImpact: impact!.token })).status).toBe(409);
  expect(await state()).toMatchObject({ commit: base, revision: 1 });
  expect(await f.client().inspectMemberCorrection(scope)).not.toHaveProperty('impact');
  expect((await f.raw(pending.route + '/correction', pending.confirmation)).status).toBe(200);
  expect((await f.raw(withdrawn.route + '/inspection')).status).toBe(403);
  expect((await f.raw(withdrawn.route + '/decision', { decision: 'declined' })).status).toBe(403);
});
