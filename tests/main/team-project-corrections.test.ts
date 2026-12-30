import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { correctionProject, installCorrectionGrants } from '../../src/main/team-member-correction';
import { teamRunGate } from '../../src/main/team-run-gate';
import { addTeamProject, changeTeamAgentBase, claimTeamMemberRun, reportTeamMemberRun, reserveTeamMemberRun,
  setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { hostedProject } from './agent-context-fixture';
import type { Project } from './member-result-fixture';

const a = 'a'.repeat(40), b = 'b'.repeat(40), c = 'c'.repeat(40);
const choosesCorrections = (f: Project, projectId = f.projectId) => correctionProject(f.store.db, projectId);
const offers = (f: Project) => f.store.db.prepare('SELECT run_id FROM team_correction_offers ORDER BY rowid').pluck().all();
const publish = (f: Project, commit: string, expectedRevision: number, projectId = f.projectId) =>
  changeTeamAgentBase(f.store, f.owner.credential, projectId, true, { kind: 'commit', expectedRevision, commit });
const permit = (f: Project, enabled: boolean) =>
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.developer.id, 'share_result', enabled);

function finish(f: Project, cardId: string, projectId = f.projectId, member = f.developer) {
  const who = { credential: member.credential, projectId, deviceId: randomUUID() };
  const { run } = reserveTeamMemberRun(f.store, { ...who, cardId, expectedRevision: f.revision(cardId),
    mutationId: randomUUID() }, new Date(), true);
  const target = { ...who, runId: run.id };
  expect(claimTeamMemberRun(f.store, target, true).claimed).toBe(true);
  reportTeamMemberRun(f.store, { ...target, state: 'running' });
  reportTeamMemberRun(f.store, { ...target, state: 'succeeded', exitCode: 0, changedPaths: ['src/route.ts'] });
  return run;
}

async function submit(f: Project, cardId: string, headCommit: string, expectedRevision: number) {
  permit(f, true);
  const { id: runId, deviceId, baseCommit } = finish(f, cardId);
  const { workspaceId, projectId } = f, transferId = randomUUID(), bundle = Buffer.from('synthetic result');
  const manifest = { protocolVersion: 1 as const, transferId, runId, cardId, deviceId, memberId: f.developer.id,
    workspaceId, projectId, baseCommit, headCommit, changedPaths: ['src/route.ts'], createdAt: new Date().toISOString(),
    bundleBytes: bundle.length, bundleSha256: createHash('sha256').update(bundle).digest('hex') };
  const send = (packet = manifest) => f.client(f.developer).uploadMemberResult({ workspaceId, manifest: packet, bundle });
  await send();
  const path = '/member-results/' + transferId;
  const check = () => f.raw('/board-reviews', { action: 'check-adoption', cardId, runId, transferId });
  const approve = () => f.raw(path + '/correction', { runId, cardId, baseCommit, headCommit, expectedRevision, confirmed: true });
  const resend = () => send({ ...manifest, transferId: randomUUID(), createdAt: new Date().toISOString() });
  return { path, check, approve, resend, transferId, runId };
}

function childOf(f: Project, before: string) {
  const cardId = f.create('Use the result');
  setCardRunDependencies(f.store, { cardId, prerequisiteCardIds: [before] });
  return () => teamRunGate(f.store, f.projectId, cardId, true).canStart;
}

// Only the origin of the joint revision is synthetic. No group approval or input proof is implied by this row.
function jointMarker(f: Project, previousRun: string, commit = b) {
  f.store.db.prepare('INSERT INTO team_review_base_sources (project_id,base_revision,base_commit,previous_revision,previous_commit,run_id,group_id,group_revision) VALUES (?,2,?,1,?,?,?,1)')
    .run(f.projectId, commit, a, previousRun, randomUUID());
}

async function workspace(f: Project) {
  const url = new URL('/v1/workspace', (await f.raw('/board')).url);
  const response = await fetch(url, { headers: { authorization: 'Bearer ' + f.owner.credential } });
  expect(response.status).toBe(200);
  const wire = await response.json() as { protocolCapabilities: Record<string, unknown>; projects: { id: string }[] };
  expect(wire.protocolCapabilities).toMatchObject({ memberResults: 1, projectCorrections: 1, ownerCorrectionPickup: 1 });
  expect(wire.protocolCapabilities).not.toHaveProperty('memberCorrections');
  const local = await f.client().workspace(f.workspaceId);
  expect(local).toMatchObject({ resultPickup: true, ownerCorrectionPickup: true });
  return (id: string, special: boolean) => {
    const row = wire.projects.find(item => item.id === id), project = local.projects.find(item => item.id === id);
    expect(row).toBeDefined();
    expect(project).toBeDefined();
    if (special) {
      expect(row).toMatchObject({ memberCorrections: 1 });
      expect(project).toMatchObject({ memberCorrections: true });
    } else {
      expect(row).not.toHaveProperty('memberCorrections');
      expect(project).not.toHaveProperty('memberCorrections');
    }
  };
}

it('keeps ordinary teams on regular pickup through rollout, new reports and a restart', async () => {
  const f = await hostedProject(a, undefined, true);
  const ready = childOf(f, f.card);
  const packet = await submit(f, f.card, b, 1);
  expect(ready()).toBe(true);
  await f.restart('project');
  (await workspace(f))(f.projectId, false);
  expect(choosesCorrections(f)).toBe(false);
  expect(offers(f)).toEqual([]);
  expect(ready()).toBe(true);
  expect((await f.raw(packet.path + '/inspection')).status).toBe(404);
  expect((await f.raw('/member-results/current-release', undefined, f.developer)).status).toBe(404);
  expect((await packet.approve()).status).toBe(404);
  expect(await (await packet.check()).json()).toMatchObject({ checked: true });
  expect((await f.raw(packet.path + '/decision', { decision: 'adopted' })).status).toBe(200);
  const card = f.create('Regular work'), next = childOf(f, card);
  finish(f, card);
  expect(next()).toBe(true);
  expect(offers(f)).toEqual([]);
  await f.restart();
  expect(offers(f)).toEqual([]);
  expect(next()).toBe(true);
  expect(f.store.db.prepare('SELECT 1 FROM team_correction_grants').get()).toBeUndefined();
});

it('selects only the project whose current revision and commit match, including the first report after a joint publication', async () => {
  const f = await hostedProject(a, undefined, 'project');
  const source = finish(f, f.card);
  const path = join(f.store.appDataDirectory, 'project-' + randomUUID());
  mkdirSync(path);
  const twin = f.store.createProject({ path, name: 'Same commit' }).id;
  addTeamProject(f.store.db, f.owner.credential, twin);
  publish(f, a, 0, twin);
  publish(f, b, 1, twin);
  publish(f, b, 1);
  jointMarker(f, source.id, c);
  expect(choosesCorrections(f)).toBe(false);
  f.store.db.prepare('UPDATE team_review_base_sources SET base_commit=? WHERE run_id=?').run(b, source.id);
  const check = await workspace(f);
  check(f.projectId, true);
  check(twin, false);
  expect(choosesCorrections(f)).toBe(true);
  expect(choosesCorrections(f, twin)).toBe(false);
  const column = f.store.snapshot(twin).columns.find(item => item.name === 'Executing')!;
  const ordinary = f.store.createCard({ title: 'Separate', description: 'Unrelated', projectId: twin, columnId: column.id });
  finish(f, ordinary.id, twin, f.owner);
  const task = f.create('First correction'), ready = childOf(f, task);
  const packet = await submit(f, task, c, 2);
  expect(offers(f)).toEqual([packet.runId]);
  expect(ready()).toBe(false);
  expect((await f.raw(packet.path + '/inspection')).status).toBe(200);
  expect((await f.raw(packet.path + '/decision', { decision: 'adopted' })).ok).toBe(false);
  expect((await packet.approve()).status).toBe(200);
  await f.restart();
  expect(choosesCorrections(f)).toBe(true);
  expect(choosesCorrections(f, twin)).toBe(false);
  expect(offers(f)).toEqual([packet.runId]);
  expect(ready()).toBe(true);
});

it('guides the author of a hidden pre-joint upload to the new base without offering to resend it', async () => {
  const f = await hostedProject(a, undefined, 'project');
  const source = finish(f, f.card);
  const old = f.create('Ordinary upload'), decided = f.create('Already declined');
  const pending = await submit(f, old, c, 1), declined = await submit(f, decided, c, 1);
  expect((await f.raw(declined.path + '/decision', { decision: 'declined' })).status).toBe(200);
  const ownStatus = (cardId: string) => f.client(f.developer).memberRunForCard({ ...f.scope(f.developer), cardId });
  expect(await ownStatus(old)).not.toHaveProperty('earlierCorrection');
  expect(await f.client().memberResults(f.scope())).toHaveLength(2);
  publish(f, b, 1);
  jointMarker(f, source.id);

  expect(await ownStatus(old)).toMatchObject({ id: pending.runId, earlierCorrection: true });
  expect(await f.client().memberRunForCard({ ...f.scope(), cardId: old })).not.toHaveProperty('earlierCorrection');
  expect(await ownStatus(decided)).not.toHaveProperty('earlierCorrection');
  expect(await f.client().memberResults(f.scope())).toMatchObject([
    { manifest: { transferId: declined.transferId }, decision: 'declined' },
  ]);
  expect((await f.raw(pending.path + '/package')).ok).toBe(false);
  await expect(pending.resend()).rejects.toThrow();
  expect(offers(f)).toEqual([]);
  await f.restart();
  expect(await ownStatus(old)).toMatchObject({ id: pending.runId, earlierCorrection: true });
  const active = f.create('Current upload'), incoming = await submit(f, active, c, 2);
  expect(await ownStatus(active)).not.toHaveProperty('earlierCorrection');
  expect(offers(f)).toEqual([incoming.runId]);
});

it('backfills only current joint work and never grants a pre-existing package', async () => {
  const f = await hostedProject(a, undefined, true);
  const source = finish(f, f.card);
  publish(f, b, 1);
  jointMarker(f, source.id);
  const task = f.create('Before rollout'), ready = childOf(f, task);
  const old = await submit(f, task, c, 2);
  expect(ready()).toBe(true);
  await f.restart('project');
  expect(offers(f)).toEqual([old.runId]);
  expect(ready()).toBe(false);
  expect(f.store.db.prepare('SELECT 1 FROM team_correction_grants').get()).toBeUndefined();
  expect((await f.raw(old.path + '/package')).ok).toBe(false);
  expect((await old.approve()).ok).toBe(false);
  await f.restart();
  expect(offers(f)).toEqual([old.runId]);
});

it.each([false, true])('never downgrades an outstanding transfer after a same-commit reset (withdrawn: %s)', async revoked => {
  const f = await hostedProject(a, undefined, 'corrections');
  const ready = childOf(f, f.card), accepted = await submit(f, f.card, b, 1);
  expect((await accepted.approve()).status).toBe(200);
  await f.restart('project');
  expect(choosesCorrections(f)).toBe(true);
  expect(ready()).toBe(true);
  const pending = await submit(f, f.create('Before reset'), c, 2);
  if (revoked) {
    permit(f, false);
    permit(f, true);
    expect(ready()).toBe(false);
    expect(choosesCorrections(f)).toBe(true);
    expect(f.store.db.prepare('SELECT 1 FROM team_correction_grants').get()).toBeUndefined();
  }
  publish(f, b, 2);
  await f.restart();
  (await workspace(f))(f.projectId, false);
  expect(choosesCorrections(f)).toBe(false);
  expect(ready()).toBe(false);
  expect((await f.raw('/member-results/current-release', undefined, f.developer)).status).toBe(404);
  expect((await f.raw(pending.path + '/inspection')).status).toBe(404);
  expect((await f.raw(pending.path + '/package')).ok).toBe(false);
  expect((await pending.check()).ok).toBe(false);
  expect((await f.raw(pending.path + '/decision', { decision: 'adopted' })).ok).toBe(false);
  await expect(pending.resend()).rejects.toThrow();
  const normal = f.create('After reset'), next = childOf(f, normal);
  finish(f, normal);
  expect(next()).toBe(true);
  expect(offers(f)).toEqual([accepted.runId, pending.runId]);
});

it('replaces the connection-local trigger when the coordinator changes mode', async () => {
  const f = await hostedProject(a, undefined, 'project');
  installCorrectionGrants(f.store.db);
  const special = finish(f, f.card);
  expect(offers(f)).toEqual([special.id]);
  installCorrectionGrants(f.store.db, 'project');
  const card = f.create('Ordinary after switch'), ready = childOf(f, card);
  finish(f, card);
  expect(offers(f)).toEqual([special.id]);
  expect(ready()).toBe(true);
});
