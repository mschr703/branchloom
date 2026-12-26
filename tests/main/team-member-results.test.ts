import { randomUUID } from 'node:crypto';
import { rmSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { pendingReview } from '../../src/main/board-reviews';
import type { MemberTransferManifest } from '../../src/main/team-member-transfer-store';
import { claimTeamMemberRun, reportTeamMemberRun, reserveTeamMemberRun, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { hostedProject } from './agent-context-fixture';
import { handOver, of, type Project } from './member-result-fixture';

it('checks the exact handover before adoption and checks again when recording it', async () => {
  const f = await hostedProject(), { manifest } = await handOver(f, f.developer);
  const { cardId, runId, transferId } = manifest, owner = f.client(), scope = f.scope();
  const check = () => owner.checkResultAdoption({ ...scope, cardId, runId, transferId });
  const decide = () => owner.decideMemberResult(of(f, manifest), 'adopted');
  const reviews = await owner.boardReviews(scope, { action: 'list' });
  const assigned = await owner.boardReviews(scope, { action: 'assign', revision: reviews.revision,
    role: 'qa', cardIds: [cardId], instruction: 'Check the route', required: true });
  await expect(decide()).rejects.toThrow(pendingReview);
  await expect(check()).rejects.toThrow(pendingReview);
  expect((await owner.memberResults(scope))[0]!.decision).toBeNull();
  await owner.decideMemberResult(of(f, manifest), 'declined');
  const { id, version } = assigned.reviews[0]!;
  await owner.boardReviews(scope, { action: 'sign', revision: assigned.revision, id, version, confirmed: true });
  await check();
  expect((await owner.memberResults(scope))[0]!.decision).toBe('declined');
  // The next handover of the same run invalidates the approval, even with no card edit.
  const next = { ...manifest, transferId: randomUUID() };
  await f.client(f.developer).uploadMemberResult({ workspaceId: f.workspaceId, manifest: next, bundle: Buffer.from('package') });
  await expect(decide()).rejects.toThrow(pendingReview);
  const changed = await owner.boardReviews(scope, { action: 'list' });
  await owner.boardReviews(scope, { action: 'sign', revision: changed.revision, id, version: changed.reviews[0]!.version, confirmed: true });
  await expect(check()).rejects.toThrow(pendingReview);
  await expect(decide()).rejects.toThrow(pendingReview);
  await owner.checkResultAdoption({ ...scope, cardId, runId, transferId: next.transferId });
  expect((await owner.decideMemberResult(of(f, next), 'adopted')).decision).toBe('adopted');
});

it('binds an adoption check to the owner, the card and the source of the result', async () => {
  let writable = true;
  const f = await hostedProject(undefined, () => writable), { manifest } = await handOver(f, f.developer);
  const { cardId, runId, transferId } = manifest, input = { ...f.scope(), cardId, runId, transferId };
  await f.client().checkResultAdoption(input);
  for (const actor of [f.viewer, f.developer, f.admin]) {
    await expect(f.client(actor).checkResultAdoption({ ...input, ...f.scope(actor) })).rejects.toThrow();
  }
  for (const change of [{ transferId: null }, { cardId: f.create('Another card') }, { runId: randomUUID() }, { transferId: randomUUID() }]) {
    await expect(f.client().checkResultAdoption({ ...input, ...change })).rejects.toThrow();
  }
  writable = false;
  await expect(f.client().checkResultAdoption(input)).rejects.toThrow();
});

it('checks a run of the owner even when no package needs to be picked up', async () => {
  const f = await hostedProject(undefined, undefined, false), cardId = f.card;
  const at = { credential: f.owner.credential, projectId: f.projectId, deviceId: randomUUID() };
  const { run } = reserveTeamMemberRun(f.store, { ...at, cardId, expectedRevision: f.revision(cardId), mutationId: randomUUID() }, new Date(), true);
  claimTeamMemberRun(f.store, { ...at, runId: run.id }, true);
  const check = () => f.client().checkResultAdoption({ ...f.scope(), cardId, runId: run.id, transferId: null });
  await expect(check()).rejects.toThrow();
  reportTeamMemberRun(f.store, { ...at, runId: run.id, state: 'succeeded', exitCode: 0, changedPaths: ['src/route.ts'] });
  await check();
  const { revision } = await f.client().boardReviews(f.scope(), { action: 'list' });
  await f.client().boardReviews(f.scope(), { action: 'assign', revision, role: 'qa', cardIds: [cardId], instruction: 'Check the route', required: true });
  await expect(check()).rejects.toThrow(pendingReview);
});

it('never accepts a legacy reply or permission for another result', async () => {
  const f = await hostedProject(), input = { ...f.scope(), cardId: f.card, runId: randomUUID(), transferId: randomUUID() };
  const request = vi.spyOn(globalThis, 'fetch');
  try {
    for (const [status, response] of [[400, {}], [404, {}], [200, { reviews: [] }],
      [200, { ...input, checked: true, transferId: randomUUID() }]] as const) {
      request.mockResolvedValueOnce(Response.json(response, { status }));
      await expect(f.client().checkResultAdoption(input)).rejects.toThrow('Bitte den Teamserver aktualisieren.');
    }
  } finally { request.mockRestore(); }
});

it('shows the owner what a colleague handed over, with the package itself, also after a restart', async () => {
  const f = await hostedProject(), { manifest, bundle, receipt } = await handOver(f, f.developer);
  await f.restart();
  expect(await f.client().memberResults(f.scope())).toEqual([{ ...receipt, decision: null, decidedAt: null }]);
  expect(await f.client().memberResultPackage(f.scope(), receipt)).toEqual(bundle);
  expect((await f.client().board(f.scope())).cards.find(card => card.id === f.card)?.lastResult)
    .toEqual({ transferId: manifest.transferId, runId: manifest.runId, memberId: f.developer.id, receivedAt: receipt.receivedAt, decision: null });
});

const announced = async (f: Project) => (await (await fetch(new URL('/v1/workspace', (await f.raw('/board')).url), { headers: { Authorization: `Bearer ${f.owner.credential}` } })).json() as { protocolCapabilities: Record<string, unknown> }).protocolCapabilities.memberResults;

it('announces that a cloud project hands results over', async () => {
  expect(await announced(await hostedProject())).toBe(1);
});

it('offers nothing and lets nothing wait as long as the service in front does not pass results on', async () => {
  const f = await hostedProject(undefined, undefined, false), { manifest } = await handOver(f, f.developer);
  expect(await announced(f)).toBeUndefined();
  expect((await f.client().board(f.scope())).cards.find(card => card.id === f.card)).not.toHaveProperty('lastResult');
  for (const path of ['', `/${manifest.transferId}/package`]) expect((await f.raw(`/member-results${path}`)).status).toBe(404);
});

it('gives the package and the decision to the owner alone', async () => {
  const f = await hostedProject(), { manifest, receipt } = await handOver(f, f.developer), path = `/member-results/${manifest.transferId}`;
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.admin.id, 'share_result', true);
  for (const member of [f.admin, f.developer, f.viewer]) {
    expect((await f.raw(`${path}/package`, undefined, member)).status).toBe(403);
    expect((await f.raw(`${path}/decision`, { decision: 'adopted' }, member)).status).toBe(403);
  }
  // Whoever may send sees the own results, nobody else's.
  expect(await f.client(f.developer).memberResults(f.scope(f.developer))).toHaveLength(1);
  expect(await f.client(f.admin).memberResults(f.scope(f.admin))).toEqual([]);
  expect((await f.raw('/member-results', undefined, f.viewer)).status).toBe(403);
  expect((await f.raw('/member-results', undefined, { ...f.owner, credential: 'x'.repeat(43) })).status).toBe(401);
  expect(await f.client().memberResults(f.scope())).toEqual([{ ...receipt, decision: null, decidedAt: null }]);
});

it('names nothing of a result to somebody without access to the project', async () => {
  const f = await hostedProject(), { manifest } = await handOver(f, f.developer), other = randomUUID();
  for (const path of [`/member-results/${other}/package`, `/member-results/${manifest.transferId}/other`]) expect((await f.raw(path)).status).toBe(404);
  const elsewhere = (await f.raw('/member-results')).url.replace(f.projectId, other), headers = { Authorization: `Bearer ${f.owner.credential}` };
  for (const url of [elsewhere, `${elsewhere}/${manifest.transferId}/package`]) expect((await fetch(url, { headers })).status).toBe(403);
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.developer.id, 'share_result', false);
  expect((await f.raw('/member-results', undefined, f.developer)).status).toBe(403);
});

it('tells the colleague what the owner decided, and an adopted result stays adopted', async () => {
  const f = await hostedProject(), { manifest } = await handOver(f, f.developer);
  const read = async () => (await f.client(f.developer).memberResults(f.scope(f.developer)))[0]!.decision;
  expect(await f.client().decideMemberResult(of(f, manifest), 'declined')).toMatchObject({ decision: 'declined' });
  expect(await read()).toBe('declined');
  const adopted = await f.client().decideMemberResult(of(f, manifest), 'adopted');
  expect(await f.client().decideMemberResult(of(f, manifest), 'adopted')).toEqual(adopted);
  expect(await read()).toBe('adopted');
  // Another device of the owner may still show it as open.
  await expect(f.client().decideMemberResult(of(f, manifest), 'declined')).rejects.toThrow('already in the project');
  expect((await f.client(f.viewer).board(f.scope(f.viewer))).cards.find(card => card.id === f.card)?.lastResult?.decision).toBe('adopted');
  expect((await f.raw(`/member-results/${manifest.transferId}/decision`, { decision: 'deleted' })).status).toBe(400);
});

it('tells the colleague when the owner took a result out of the project again, and it can go in once more', async () => {
  const f = await hostedProject(), { manifest } = await handOver(f, f.developer), take = () => f.client().decideMemberResult(of(f, manifest), 'taken-back');
  const read = async () => (await f.client(f.developer).memberResults(f.scope(f.developer)))[0]!.decision;
  await f.client().decideMemberResult(of(f, manifest), 'adopted');
  await expect(f.client(f.developer).decideMemberResult({ ...of(f, manifest), expectedMemberId: f.developer.id }, 'taken-back')).rejects.toThrow();
  expect(await read()).toBe('adopted');
  const out = await take();
  expect(out).toMatchObject({ transferId: manifest.transferId, decision: 'declined' });
  expect(await take()).toEqual(out);
  expect(await read()).toBe('declined');
  expect(await f.client().decideMemberResult(of(f, manifest), 'adopted')).toMatchObject({ decision: 'adopted' });
});

it('lists the open results first and keeps the list when one package is gone', async () => {
  const f = await hostedProject(), first = await handOver(f, f.developer, f.card, 'first'), second = await handOver(f, f.developer, f.create('Fahrplan'), 'second'), third = await handOver(f, f.developer, f.create('Halte'), 'third');
  await f.client().decideMemberResult(of(f, third.manifest), 'adopted');
  rmSync(join(f.store.appDataDirectory, 'member-result-transfers', `${first.manifest.transferId}.bundle`));
  const listed = await f.client().memberResults(f.scope());
  expect(listed.map(result => [result.manifest.transferId, result.missing ?? false])).toEqual([[second.manifest.transferId, false], [first.manifest.transferId, true], [third.manifest.transferId, false]]);
  await expect(f.client().memberResultPackage(f.scope(), first.receipt)).rejects.toThrow('no longer');
});

it('says plainly why the server takes no more results', async () => {
  const f = await hostedProject(), folder = join(f.store.appDataDirectory, 'member-result-transfers'), { manifest } = await handOver(f, f.developer);
  const next = (transferId = randomUUID()) => ({ ...manifest, transferId }), send = (item: MemberTransferManifest) =>
    f.client(f.developer).uploadMemberResult({ workspaceId: f.workspaceId, manifest: item, bundle: Buffer.from('package') });
  // An empty file of that size takes no room on the disk of the test.
  const rest = join(folder, `${randomUUID()}.bundle`);
  writeFileSync(rest, ''); truncateSync(rest, 256 * 1024 * 1024 - 8);
  await expect(send(next())).rejects.toThrow('The team server has no room left for results. Your result stays on this device.');
  // The one that arrived before the room ran out is still there.
  expect(await send(manifest)).toMatchObject({ state: 'quarantined' });
  rmSync(rest);
  await send(next()); await send(next());
  await expect(send(next())).rejects.toThrow('The team server has three results of this run already.');
});

it('says when the server takes no more for the moment', async () => {
  const f = await hostedProject(), { manifest, bundle } = await handOver(f, f.developer);
  const busy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 429 }));
  try { await expect(f.client(f.developer).uploadMemberResult({ workspaceId: f.workspaceId, manifest, bundle })).rejects.toThrow('The team server takes no more results right now. Try again later. Your result stays on this device.'); }
  finally { busy.mockRestore(); }
});
