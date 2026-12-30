import { createHash, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { CORRECTION_UNKNOWN } from '../../src/shared/team-result-adoption';
import { reviewBaseMessages } from '../../src/shared/team-review-base';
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
async function send(f: Project, beforeUpload?: () => void) {
  permissions(f, 'share_result', true);
  const { runId, deviceId } = start(f), { projectId, workspaceId, card: cardId } = f;
  const changedPaths = ['src/route.ts'], bundle = Buffer.from('synthetic package');
  reportTeamMemberRun(f.store, { credential: f.developer.credential, projectId, runId, deviceId, state: 'succeeded', exitCode: 0, changedPaths });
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
  expect(await f.client().teamAgentBase(f.scope())).toMatchObject({ kind: 'commit', commit: after, revision: 2, corrected: true });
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
  permissions(f, 'share_result', false);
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
  const item = await send(f);
  expect((await item.approve()).status).toBe(200);
  await f.restart();
  const cards = finishedTeamCards(f.store, child, true);
  expect(cards).toMatchObject([{ cardId: f.card, done: 'run', git: null, code: { commit: after, reason: null } }]);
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
    lookup.mockReturnValue([]);
    await expect(check(selected)).resolves.toBeUndefined();
  } finally { lookup.mockRestore(); }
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
