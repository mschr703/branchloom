import { createHash, randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { teamRunGate } from '../../src/main/team-run-gate';
import { hasSupersededInput } from '../../src/main/team-run-handoff';
import { changeTeamAgentBase, changeTeamMemberRole, claimTeamMemberRun, reportTeamMemberRun, reserveTeamMemberRun,
  setTeamCapabilityGrant, setTeamProjectAccess, teamMemberHasProjectCapability } from '../../src/main/team-workspace';
import { hostedProject } from './agent-context-fixture';
import type { Project } from './member-result-fixture';

const initial = 'a'.repeat(40), route = 'b'.repeat(40), station = 'c'.repeat(40);

// Real hosted coordinator, roles and run receipts. Bundle bytes are synthetic.
// The separate desktop handoff test must verify actual Git objects and working folders.
function contribution(f: Project, member: Project['owner'], cardId: string, file: string,
  baseCommit: string, headCommit: string, expectedRevision: number) {
  const { projectId, workspaceId } = f, deviceId = randomUUID();
  const scope = { projectId, deviceId, credential: member.credential };
  const { run } = reserveTeamMemberRun(f.store, { ...scope, cardId, expectedRevision: f.revision(cardId),
    mutationId: randomUUID() }, new Date(), true);
  expect(run.baseCommit).toBe(baseCommit);
  const runId = run.id, actor = { ...scope, runId };
  expect(claimTeamMemberRun(f.store, actor, true).claimed).toBe(true);
  reportTeamMemberRun(f.store, { ...actor, state: 'running' });
  reportTeamMemberRun(f.store, { ...actor, state: 'succeeded', exitCode: 0, changedPaths: [file] });
  const transferId = randomUUID(), bundle = Buffer.from('synthetic ' + file);
  const manifest = { protocolVersion: 1 as const, workspaceId, projectId, transferId, runId, deviceId, cardId,
    memberId: member.id, baseCommit, headCommit, changedPaths: [file], createdAt: new Date().toISOString(),
    bundleBytes: bundle.length, bundleSha256: createHash('sha256').update(bundle).digest('hex') };
  const upload = () => f.client(member).uploadMemberResult({ workspaceId, manifest, bundle });
  const target = { ...f.scope(), transferId, runId, cardId };
  const approval = { ...target, baseCommit, headCommit, expectedRevision, confirmed: true as const };
  return { manifest, bundle, upload, target, approval };
}

async function afterMember() {
  const f = await hostedProject(initial, undefined, 'corrections');
  const first = contribution(f, f.admin, f.card, 'src/route.ts', initial, route, 1);
  await first.upload();
  await expect(f.client().shareMemberCorrection(first.approval)).resolves.toMatchObject({ revision: 2, commit: route });
  const own = f.create('Station'), next = f.create('Check both changes');
  setCardRunDependencies(f.store, { cardId: own, prerequisiteCardIds: [f.card] });
  setCardRunDependencies(f.store, { cardId: next, prerequisiteCardIds: [f.card, own] });
  const second = contribution(f, f.owner, own, 'src/station.ts', route, station, 2);
  return { f, first, second, own, next, gate: () => teamRunGate(f.store, f.projectId, next, true) };
}

it('keeps the owner’s own correction pending until the exact package passes review, then delivers both inputs', async () => {
  const { f, first, second, own, next, gate } = await afterMember();
  const { workspaceId, projectId } = f, { target, approval, manifest, bundle } = second;
  const { runId, transferId } = target;
  expect(await f.client().memberRunForCard(target)).toMatchObject({ id: runId, ownerCorrection: 'ready' });
  expect(await f.client(f.admin).memberRunForCard(target)).not.toHaveProperty('ownerCorrection');
  // The owner has the normal project rights already. There is no self-grant.
  expect(gate().canStart).toBe(false);
  await f.restart();
  expect(gate().canStart).toBe(false);
  await expect(f.client().uploadMemberResult({ workspaceId, bundle,
    manifest: { ...manifest, deviceId: randomUUID() } })).rejects.toThrow();
  await expect(f.client(f.admin).uploadMemberResult({ workspaceId, bundle,
    manifest: { ...manifest, memberId: f.admin.id } })).rejects.toThrow();
  expect(await f.client().memberResultReceipt(target)).toBeNull();

  const receipt = await second.upload();
  expect(await f.client().memberResultReceipt(target)).toEqual(receipt);
  expect(await f.client().memberResultPackage(f.scope(), receipt)).toEqual(bundle);
  expect(await f.client().inspectMemberCorrection(target)).toMatchObject({
    revision: 2, receipt: { decision: null, manifest: { memberId: f.owner.id, runId, transferId } },
  });
  const prefix = '/member-results/' + transferId;
  for (const suffix of ['/inspection', '/package']) {
    expect((await f.raw(prefix + suffix, undefined, f.admin)).status).toBe(403);
  }
  expect((await f.raw(prefix + '/correction', { runId, cardId: own, baseCommit: route, headCommit: station,
    expectedRevision: 2, confirmed: true }, f.admin)).status).toBe(403);

  const admin = f.client(f.admin), scope = f.scope(f.admin);
  const reviews = await admin.boardReviews(scope, { action: 'list' });
  const required = await admin.boardReviews(scope, { action: 'assign', revision: reviews.revision,
    role: 'qa', cardIds: [own], instruction: 'Check the station', required: true });
  await expect(f.client().checkResultAdoption(target)).rejects.toThrow();
  await expect(f.client().shareMemberCorrection(approval)).rejects.toThrow();
  expect(await f.client().teamAgentBase(f.scope())).toMatchObject({ revision: 2, commit: route });
  const { id, version } = required.reviews[0]!;
  await admin.boardReviews(scope, { action: 'sign', id, version, revision: required.revision, confirmed: true });

  // Even a signed result cannot go through the legacy in-place owner operation.
  await expect(f.client().checkResultAdoption({ ...target, transferId: null })).rejects.toThrow();
  expect(await f.client().checkResultAdoption(target)).toMatchObject({
    revision: 2, accepted: false, baseCommit: route, headCommit: station,
  });
  expect(gate().canStart).toBe(false);
  const published = await f.client().shareMemberCorrection(approval);
  expect(published).toMatchObject({ projectId, cardId: own, transferId, runId, revision: 3, commit: station });
  await f.restart();
  expect(await f.client().shareMemberCorrection(approval)).toEqual(published);
  expect(await f.client().checkResultAdoption(target)).toMatchObject({ accepted: true, revision: 2 });
  expect(await f.client().teamAgentBase(f.scope())).toMatchObject({ commit: station, revision: 3,
    corrected: true, correctionSource: { transferId, cardId: own, runId, baseCommit: route } });
  expect(await f.client(f.admin).teamAgentBase(f.scope(f.admin))).not.toHaveProperty('correctionSource');
  expect(gate().canStart).toBe(true);

  const deviceId = randomUUID();
  const { run } = await f.client(f.admin).reserveMemberRun({ workspaceId, projectId, cardId: next, deviceId,
    expectedRevision: f.revision(next), mutationId: randomUUID() });
  const claim = claimTeamMemberRun(f.store, { credential: f.admin.credential, projectId, deviceId, runId: run.id }, true);
  expect(claim.claimed).toBe(true);
  for (const task of [run.task, claim.run.task]) {
    expect(task?.predecessors).toHaveLength(2);
    for (const item of [first.manifest, manifest]) {
      expect(task?.predecessors?.find(card => card.cardId === item.cardId)).toMatchObject({
        code: { reason: null, commit: station },
        correction: { transferId: item.transferId, runId: item.runId, commit: item.headCommit, paths: item.changedPaths },
      });
    }
  }
  const child = { credential: f.admin.credential, projectId, deviceId, runId: run.id };
  reportTeamMemberRun(f.store, { ...child, state: 'running' });
  reportTeamMemberRun(f.store, { ...child, state: 'succeeded', exitCode: 0, changedPaths: ['result.ts'] });
  expect(hasSupersededInput(f.store.db, run.id)).toBe(false);
});

it('does not let the owner publish an older separate checkout after another correction advances the team', async () => {
  const { f, second, gate } = await afterMember();
  await second.upload();
  const owner = f.client();
  expect(await owner.checkResultAdoption(second.target)).toMatchObject({ accepted: false, revision: 2 });
  const replacement = 'd'.repeat(40);
  const other = contribution(f, f.admin, f.create('Signals'), 'src/signals.ts', route, replacement, 2);
  await other.upload();
  const { impact } = await owner.inspectMemberCorrection(other.target);
  expect(impact?.count).toBe(1);
  await expect(owner.shareMemberCorrection(other.approval)).rejects.toThrow();
  await owner.shareMemberCorrection({ ...other.approval, expectedImpact: impact!.token });
  await f.restart();
  const current = f.client();
  expect(await current.memberRunForCard(second.target)).toMatchObject({ ownerCorrection: 'stale' });
  expect(await current.inspectMemberCorrection(second.target)).toMatchObject({ receipt: { decision: null, outdated: true } });
  await expect(current.checkResultAdoption(second.target)).rejects.toThrow();
  await expect(current.shareMemberCorrection(second.approval)).rejects.toThrow();
  await expect(current.shareMemberCorrection({ ...second.approval, expectedRevision: 3 })).rejects.toThrow();
  await expect(current.checkResultAdoption({ ...second.target, transferId: null })).rejects.toThrow();
  expect(await current.teamAgentBase(f.scope())).toMatchObject({ revision: 3, commit: replacement });
  expect(gate().canStart).toBe(false);
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_corrections WHERE run_id=?').pluck().get(second.target.runId)).toBe(0);
});

// The recipient tests below exercise the real HTTP coordinator and the client.
// Only the worker result, payload bytes and session transitions are synthetic.
async function namedOwnerGrant(canAccess?: () => boolean) {
  const f = await hostedProject(initial, canAccess, 'corrections');
  const self = contribution(f, f.owner, f.card, 'src/route.ts', initial, route, 1);
  const receipt = await self.upload();
  const client = f.client();
  await client.shareMemberCorrection(self.approval);
  const { transferId } = self.target;
  const scope = { ...f.scope(), transferId, expectedRevision: 2, commit: route };
  const list = () => client.manageOwnerCopy({ ...scope, action: 'list' });
  const selected = (await list()).members.find(row => row.memberId === f.developer.id);
  if (!selected || selected.grantId !== null) throw Error('Expected the developer to be available, with no grant');
  const choice = { ...scope, memberId: selected.memberId, token: selected.token, confirmed: true as const, action: 'allow' as const };
  const updated = await client.manageOwnerCopy(choice);
  const issued = updated.members.find(row => row.memberId === selected.memberId);
  if (!issued?.grantId) throw Error('Expected a personal grant');
  return { f, client, list, scope, choice, issued, grantId: issued.grantId, receipt, bundle: self.bundle };
}

it('withdraws the owner link, inspection and personal pickup together after a source is removed', async () => {
  const { f, scope, grantId, receipt } = await namedOwnerGrant();
  const client = f.client(), recipient = f.client(f.developer);
  const target = { ...f.scope(), cardId: receipt.manifest.cardId, transferId: scope.transferId };
  expect((await client.teamAgentBase(f.scope())).correctionSource?.canOffer).toBe(true);
  await expect(client.inspectMemberCorrection(target)).resolves.toMatchObject({ receipt: { decision: 'adopted' } });
  f.store.db.prepare('INSERT INTO run_reference_access(run_id, member, source_id, withdrawn) VALUES (?,1,?,1)')
    .run(receipt.manifest.runId, randomUUID());
  expect((await client.teamAgentBase(f.scope())).correctionSource).toBeUndefined();
  await expect(client.inspectMemberCorrection(target)).rejects.toThrow();
  await expect(client.checkResultAdoption({ ...target, runId: receipt.manifest.runId })).rejects.toThrow();
  await expect(client.memberResultPackage(f.scope(), receipt)).rejects.toThrow();
  await expect(recipient.downloadOwnerCopy(f.scope(f.developer), receipt, grantId)).rejects.toThrow();
  expect(await recipient.currentOwnerCopy(f.scope(f.developer))).toBeNull();
});

it('discards an owner copy grant if the same account reconnects while reading the project base', async () => {
  const { TeamAgentSetupService } = await import('../../src/main/team-agent-setup-service');
  const checkout = await import('../../src/main/team-agent-checkout');
  const { reviewBaseMessages } = await import('../../src/shared/team-review-base');
  const { f, client, choice } = await namedOwnerGrant();
  let generation = 1;
  client.sessionGuard = () => {
    const initial = generation;
    return () => initial === generation;
  };
  const lookup = client.teamAgentBase.bind(client);
  client.teamAgentBase = async (...args) => { const result = await lookup(...args); generation++; return result; };
  const dispatch = vi.spyOn(client, 'manageOwnerCopy');
  const id = randomUUID();
  const setup = new TeamAgentSetupService(client, { deviceId: () => id, checkout: () => 'copy', setCheckout: vi.fn() },
    f.store.appDataDirectory, async () => null);
  const read = vi.spyOn(checkout, 'readTeamCheckoutHead').mockResolvedValue(choice.commit);
  const same = vi.spyOn(checkout, 'stillAtTeamCheckout').mockReturnValue(true);
  try {
    await expect(setup.manageOwnerCopy({ ...choice, expectedMemberId: f.owner.id })).rejects.toThrow(reviewBaseMessages.changed);
    expect(generation).toBe(2);
    expect(dispatch).not.toHaveBeenCalled();
  } finally { read.mockRestore(); same.mockRestore(); dispatch.mockRestore(); }
});

it('does not send an owner copy grant when the selected connection changes just before dispatch', async () => {
  const { f, receipt, grantId, bundle } = await namedOwnerGrant();
  const recipient = f.scope(f.developer);
  expect(await f.client(f.developer).downloadOwnerCopy(recipient, receipt, grantId)).toEqual(bundle);
  // Same member id and project, but the second lookup sees a different login.
  let dispatches = 0, reads = 0;
  const replacement = randomUUID();
  const changing = f.client({ id: f.developer.id,
    get credential() { return ++reads === 1 ? f.developer.credential : replacement; },
  }, async () => { dispatches++; return new Response(null, { status: 403 }); });
  await expect(changing.downloadOwnerCopy(recipient, receipt, grantId)).rejects.toMatchObject({ status: 403 });
  expect(dispatches).toBe(0);
});

it('stops both recipient reads as soon as the project is suspended, even with a known grant', async () => {
  let active = true;
  const { f, scope, grantId, bundle } = await namedOwnerGrant(() => active);
  const available = () => f.raw('/member-results/current-release', undefined, f.developer);
  const download = () => f.raw('/member-results/' + scope.transferId + '/checkout', undefined, f.developer,
    { 'x-branchloom-grant': grantId });
  expect(await (await available()).json()).toMatchObject({ release: { grantId, revision: 2 } });
  const prior = await download();
  expect(prior.status).toBe(200);
  expect(Buffer.from(await prior.arrayBuffer())).toEqual(bundle);
  active = false;
  for (const read of [available, download]) {
    const response = await read();
    expect(response.status).toBe(403);
    const message = await response.text();
    for (const withheld of [grantId, scope.transferId, bundle.toString()]) expect(message).not.toContain(withheld);
  }
});

it('rejects a stale owner choice after a grant was issued and withdrawn in another window', async () => {
  const { f, client, list, scope, choice, issued } = await namedOwnerGrant();
  const recipient = f.client(f.developer);
  await client.manageOwnerCopy({ ...scope, action: 'revoke', memberId: issued.memberId,
    confirmed: true, token: issued.token });
  await expect(client.manageOwnerCopy(choice)).rejects.toThrow();
  expect(await recipient.currentOwnerCopy(f.scope(f.developer))).toBeNull();
  const fresh = (await list()).members.find(row => row.memberId === issued.memberId)!;
  expect(fresh.grantId).toBeNull();
  expect(fresh.token).not.toBe(choice.token);
  const start = (value: boolean) => setTeamCapabilityGrant(f.store.db, f.owner.credential,
    f.projectId, f.developer.id, 'start_agent', value);
  start(false);
  start(true);
  await expect(client.manageOwnerCopy({ ...choice, token: fresh.token })).rejects.toThrow();
  const renewed = (await list()).members.find(row => row.memberId === issued.memberId)!;
  await f.restart();
  await expect(f.client().manageOwnerCopy({ ...choice, token: renewed.token })).rejects.toThrow();
  const afterRestart = (await f.client().manageOwnerCopy({ ...scope, action: 'list' })).members.find(row => row.memberId === issued.memberId)!;
  const result = await f.client().manageOwnerCopy({ ...choice, token: afterRestart.token });
  const next = result.members.find(row => row.memberId === issued.memberId)!;
  expect(next.grantId).toBeTruthy();
  expect(next.grantId).not.toBe(issued.grantId);
});

it('ends an unconfirmed recipient choice when the session is replaced during folder selection', async () => {
  const { TeamCorrectionRecovery } = await import('../../src/main/team-correction-recovery');
  const { reviewBaseMessages } = await import('../../src/shared/team-review-base');
  const { f, scope, grantId } = await namedOwnerGrant();
  const remote = f.client(f.developer);
  let generation = 0, imports = 0, switches = 0, picks = 0;
  // A logout followed by login may restore the same member id. The open dialog still belongs to the old session.
  remote.sessionGuard = () => {
    const captured = generation;
    return () => generation === captured;
  };
  const deviceId = randomUUID();
  const recovery = new TeamCorrectionRecovery({
    remote, db: f.store.db, appData: f.store.appDataDirectory,
    device: { checkout: () => null, deviceId: () => deviceId, setCheckout: () => { switches++; return 'unused'; } },
    pickFolder: async () => { picks++; generation++; return 'unused-folder'; },
    requireIdle: () => { throw Error('No switch was requested'); },
    importApproved: async () => { imports++; throw Error('The previous session cannot prepare a new checkout'); },
  });
  await expect(recovery.handle({ ...scope, expectedMemberId: f.developer.id, grantId, action: 'prepare',
    pickPrevious: true })).rejects.toThrow(reviewBaseMessages.changed);
  expect([picks, imports, switches]).toEqual([1, 0, 0]);
  expect((await remote.currentOwnerCopy(f.scope(f.developer)))?.grantId).toBe(grantId);
});

it('keeps ordinary hosted owner review available without an upload on the older pickup service', async () => {
  const f = await hostedProject(initial, undefined, true);
  const { target } = contribution(f, f.owner, f.card, 'src/route.ts', initial, route, 1);
  expect(await f.client().memberRunForCard(target)).not.toHaveProperty('ownerCorrection');
  await expect(f.client().checkResultAdoption({ ...target, transferId: null })).resolves.toBeUndefined();
  expect((await f.raw('/member-results/' + target.transferId + '/inspection')).status).toBe(404);
  expect(await f.client().memberResults(f.scope())).toHaveLength(0);
  expect(await f.client().teamAgentBase(f.scope())).toMatchObject({ revision: 1, commit: initial });
});

// A release lets one existing programmer collect the owner's approved delta.
// It is neither an invitation nor permission to inspect ordinary member packages.
type ReleaseMember = { memberId: string; name: string; token: string; grantId: string | null };
const releaseList = { action: 'list', expectedRevision: 3, commit: station };
const currentRelease = '/member-results/current-release';
const releaseEdit = (member: ReleaseMember, action: 'allow' | 'revoke' = 'allow') => ({
  ...releaseList, action, memberId: member.memberId, token: member.token, confirmed: true,
});

async function releaseMember(response: Response, f: Project): Promise<ReleaseMember> {
  expect(response.status).toBe(200);
  const { members } = await response.json() as { members: ReleaseMember[] };
  expect(members.map(item => item.memberId).sort()).toEqual([f.admin.id, f.developer.id].sort());
  const item = members.find(member => member.memberId === f.developer.id)!;
  expect(item).toMatchObject({ name: 'developer', token: expect.stringMatching(/^[0-9a-f]{64}$/) });
  return item;
}

async function publishedOwnerResult() {
  const { f, first, second } = await afterMember();
  const receipt = await second.upload();
  const base = '/member-results/' + second.target.transferId;
  const release = base + '/release';
  await f.client().shareMemberCorrection(second.approval);
  const listed = () => f.raw(release, releaseList).then(response => releaseMember(response, f));
  const allow = (member: ReleaseMember) => f.raw(release, releaseEdit(member)).then(response => releaseMember(response, f));
  const checkout = (grantId: string, who = f.developer, path = base) =>
    f.raw(path + '/checkout', undefined, who, { 'x-branchloom-grant': grantId });
  const granted = async (member: ReleaseMember) => {
    const row = await allow(member);
    expect(row.grantId).toBeTypeOf('string');
    expect(row.grantId).toBeTruthy();
    return row.grantId!;
  };
  return { f, first, second, base, release, receipt, listed, checkout, granted };
}

it('delivers only the current owner package to the named programmer and keeps review and other submissions private', async () => {
  const { f, first, second, base, release, receipt, listed, checkout, granted } = await publishedOwnerResult();
  const maySend = () => teamMemberHasProjectCapability(f.store.db, f.developer.id, f.projectId, 'share_result');
  expect(maySend()).toBe(false);
  const member = await listed();
  expect(member.grantId).toBeNull();
  const request = releaseEdit(member);
  for (const actor of [f.admin, f.developer, f.viewer]) {
    expect((await f.raw(release, releaseList, actor)).ok).toBe(false);
    expect((await f.raw(release, request, actor)).ok).toBe(false);
  }
  for (const changed of [{ memberId: f.viewer.id }, { memberId: f.admin.id }, { memberId: f.owner.id },
    { confirmed: false }, { expectedRevision: 2 }, { commit: route }, { token: '0'.repeat(64) }]) {
    expect((await f.raw(release, { ...request, ...changed })).ok).toBe(false);
  }
  expect(await (await f.raw(currentRelease, undefined, f.developer)).json()).toEqual({ release: null });
  expect((await checkout(randomUUID())).ok).toBe(false);
  const grantId = await granted(member);
  await f.restart();
  expect((await listed()).grantId).toBe(grantId);
  const accepted = await f.client().inspectMemberCorrection(second.target);
  const mine = await f.raw(currentRelease, undefined, f.developer);
  expect(mine.status).toBe(200);
  expect(await mine.json()).toEqual({ release: { grantId, revision: 3, receipt, decidedAt: accepted.receipt.decidedAt } });
  expect(await (await f.raw(currentRelease, undefined, f.admin)).json()).toEqual({ release: null });
  expect((await f.raw(base + '/checkout', undefined, f.developer)).ok).toBe(false);
  expect((await checkout(randomUUID())).ok).toBe(false);
  for (const actor of [f.admin, f.viewer]) expect((await checkout(grantId, actor)).ok).toBe(false);
  expect((await checkout(grantId, f.developer, '/member-results/' + first.target.transferId)).ok).toBe(false);
  const bytes = await checkout(grantId);
  expect(bytes.status).toBe(200);
  expect(bytes.headers.get('cache-control')).toContain('no-store');
  expect(Buffer.from(await bytes.arrayBuffer())).toEqual(second.bundle);
  for (const suffix of ['/inspection', '/package']) expect((await f.raw(base + suffix, undefined, f.developer)).ok).toBe(false);
  expect(await f.client(f.developer).teamAgentBase(f.scope(f.developer))).not.toHaveProperty('correctionSource');
  expect(maySend()).toBe(false);
});

it('does not release an already accepted member submission or the as yet unapproved owner contribution', async () => {
  const { f, first, second } = await afterMember();
  await second.upload();
  const old = '/member-results/' + first.target.transferId;
  const pending = '/member-results/' + second.target.transferId;
  const expected = { action: 'list', expectedRevision: 2, commit: route };
  for (const path of [old, pending]) {
    expect((await f.raw(path + '/release', expected)).ok).toBe(false);
    expect((await f.raw(path + '/release', { ...expected, action: 'allow', confirmed: true,
      memberId: f.developer.id, token: '0'.repeat(64) })).ok).toBe(false);
    expect((await f.raw(path + '/checkout', undefined, f.developer, { 'x-branchloom-grant': randomUUID() })).ok).toBe(false);
  }
  expect(await (await f.raw(currentRelease, undefined, f.developer)).json()).toEqual({ release: null });
  expect(await f.client().teamAgentBase(f.scope())).toMatchObject({ revision: 2, commit: route });
});

it('revokes an individual download and never reuses its grant after renewed consent or a same-SHA reset', async () => {
  const { f, release, listed, checkout, granted } = await publishedOwnerResult();
  const old = await granted(await listed());
  const row = await listed(), revoke = releaseEdit(row, 'revoke');
  expect((await f.raw(release, revoke, f.admin)).ok).toBe(false);
  expect((await checkout(old)).ok).toBe(true);
  const updated = await releaseMember(await f.raw(release, revoke), f);
  expect(updated.grantId).toBeNull();
  await f.restart();
  expect((await checkout(old)).ok).toBe(false);
  expect(await (await f.raw(currentRelease, undefined, f.developer)).json()).toEqual({ release: null });
  const active = await granted(await listed());
  expect(active).not.toBe(old);
  expect((await checkout(old)).ok).toBe(false);
  expect((await checkout(active)).ok).toBe(true);
  changeTeamAgentBase(f.store, f.owner.credential, f.projectId, true,
    { kind: 'commit', expectedRevision: 3, commit: station });
  expect((await f.raw(release, releaseList)).ok).toBe(false);
  expect((await checkout(active)).ok).toBe(false);
  expect(await (await f.raw(currentRelease, undefined, f.developer)).json()).toEqual({ release: null });
});

it.each(['start_agent', 'project', 'code', 'account', 'role'] as const)(
  'requires a new owner decision after temporary loss of the recipient’s %s', async loss => {
    const { f, listed, checkout, granted } = await publishedOwnerResult();
    const old = await granted(await listed());
    const { db } = f.store, { projectId, owner, developer } = f;
    const change = (allowed: boolean) => {
      if (loss === 'project') setTeamProjectAccess(db, owner.credential, projectId, developer.id, allowed ? 'edit' : 'read');
      else if (loss === 'start_agent') setTeamCapabilityGrant(db, owner.credential, projectId, developer.id, 'start_agent', allowed);
      else if (loss === 'account') {
        db.prepare('UPDATE hosted_accounts SET disabled_at=? WHERE id=(SELECT hosted_account_id FROM team_members WHERE id=?)')
          .run(allowed ? null : new Date().toISOString(), developer.id);
      } else if (loss === 'role') {
        changeTeamMemberRole(db, { credential: owner.credential, memberId: developer.id, mutationId: randomUUID(),
          expectedRevision: allowed ? 1 : 0, role: allowed ? 'developer' : 'viewer' });
        if (allowed) setTeamCapabilityGrant(db, owner.credential, projectId, developer.id, 'start_agent', true);
      } else if (!allowed) db.prepare("INSERT INTO team_member_code_access(member_id,state) VALUES (?, 'paused')").run(developer.id);
      else db.prepare('DELETE FROM team_member_code_access WHERE member_id=?').run(developer.id);
    };
    expect((await checkout(old)).status).toBe(200);
    change(false);
    expect((await checkout(old)).ok).toBe(false);
    const hidden = await f.raw(currentRelease, undefined, developer);
    if (hidden.ok) expect(await hidden.json()).toEqual({ release: null });
    change(true);
    await f.restart();
    expect((await listed()).grantId).toBeNull();
    expect((await checkout(old)).ok).toBe(false);
    expect(await (await f.raw(currentRelease, undefined, developer)).json()).toEqual({ release: null });
    expect(await f.client().teamAgentBase(f.scope())).toMatchObject({ revision: 3, commit: station });
  });
