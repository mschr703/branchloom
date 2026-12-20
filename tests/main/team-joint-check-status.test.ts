import { expect, it, vi } from 'vitest';
import { checkedJointOverview } from '../../src/main/team-joint-service';
import { setProjectRunPause } from '../../src/main/project-pause';
import { latestJointChecks, validJointCheckSummary } from '../../src/shared/team-joint-check-status';
import type { JointCheck } from '../../src/shared/team-joint-checks';
import { fixture } from './team-joint-fixture';

const manual = { action: 'manual' as const, witnessed: true as const, steps: [
  { state: 'failed' as const, expected: 'Visible inventory', observed: 'Private observation' },
  { state: 'open' as const, expected: 'Second private step', observed: '' },
] };

it('summarizes only the newest matching local sources and never copies their paths or notes', () => {
  const match = { revision: 3, baseCommit: 'base', commit: 'target', fingerprint: 'stamp',
    contributions: [{ cardId: 'one', runId: 'r1', commit: 'h1' }, { cardId: 'two', runId: 'r2', commit: 'h2' }] };
  const time = new Date().toISOString();
  const route: JointCheck = { ...match, checkedAt: time, source: 'route', id: 'links',
    desktop: ['visible', 'visible'], mobile: ['missing-link', 'skipped'], pages: ['internal.html', 'secret-page.html'] };
  const probe: JointCheck = { ...match, checkedAt: time, source: 'manual', id: 'manual', steps: manual.steps };
  const old = [{ ...route, baseCommit: 'other' }, { ...route, fingerprint: 'other' }, { ...route, commit: 'other' },
    { ...probe, revision: 4 }, { ...probe, contributions: [{ ...match.contributions[0]!, runId: 'changed' }, match.contributions[1]!] }];
  expect(latestJointChecks(old, 3, match)).toBeNull();
  const selected = latestJointChecks([...old, probe, route, { ...probe, id: 'earlier' }], 3, match);
  expect(selected).toEqual({ manualId: 'manual', routeId: 'links', summary: {
    manual: { checkedAt: time, counts: { passed: 0, failed: 1, open: 1 } },
    route: { checkedAt: time, desktop: { passed: 2, failed: 0, open: 0 }, mobile: { passed: 0, failed: 1, open: 1 } },
  } });
  expect(validJointCheckSummary(selected!.summary, Date.now())).toBe(true);
  for (const extra of [{ observed: 'hidden' }, { passed: -1 }, { open: 99 }, { failed: 0.1 }]) {
    const changed = structuredClone(selected!.summary);
    Object.assign(changed.manual!.counts, extra);
    expect(validJointCheckSummary(changed, Date.now())).toBe(false);
  }
});

it('shares only owner-confirmed counts, checks freshness, permits withdrawal on pause and blocks stale replies', async () => {
  const f = await fixture();
  await f.checkout();
  const build = await f.both();
  const result = await f.owner.local.build(build);
  const target = { ...build, commit: result.commit };
  const first = await f.owner.local.check({ ...target, ...manual });
  const published = await f.owner.local.publish(target);
  expect(published.checkStatus).toEqual({ revision: 0, sharedAt: null, summary: null });
  const share = { ...target, action: 'share-checks' as const, expectedRevision: 0, reviewed: first.localChecks! };
  const recent = await f.owner.local.check({ ...target, ...manual });
  await expect(f.owner.local.setCheckStatus(share)).rejects.toThrow();
  const current = { ...share, reviewed: recent.localChecks! };
  await f.owner.local.branchConsent({ ...f.shop.input, selection: published.selection, fingerprint: build.fingerprint,
    commit: result.commit, grant: true, expectedRevision: 0, confirmed: true });
  const wire = vi.spyOn(f.owner.remote, 'jointResult');
  const sent = await f.owner.local.setCheckStatus(current);
  const payload = wire.mock.calls.find(([, body]) => body.action === 'share-checks')![1];
  expect(JSON.stringify(payload)).not.toMatch(/Private|inventory|\.json|manualId|routeId|expected"|observed"/i);
  expect(sent.checkStatus).toMatchObject({ revision: 1, summary: current.reviewed.summary });
  expect(sent.report).toEqual(published.report);
  expect((await f.guest.local.overview(f.guestRequest)).checkStatus).toEqual(sent.checkStatus);
  expect((await f.owner.service().build(build)).localChecks).toEqual(current.reviewed);
  expect((await f.owner.service().setCheckStatus(current)).checkStatus).toEqual(sent.checkStatus);
  const guest = await f.guest.remote.checkoutSession(f.project.workspaceId);
  await expect(f.guest.remote.jointResult(f.guestRequest, payload, guest)).rejects.toMatchObject({ status: 403 });
  const actor = await f.owner.remote.checkoutSession(f.project.workspaceId);
  for (const change of [{ summary: { ...current.reviewed.summary, paths: ['private'] } }, { observed: 'private' },
    { commit: 'a'.repeat(40) }, { fingerprint: 'c'.repeat(64) }, { confirmed: false }]) {
    await expect(f.owner.remote.jointResult(f.request, { ...payload, ...change }, actor)).rejects.toThrow();
  }
  expect(JSON.stringify(f.serverStore.db.prepare('SELECT * FROM team_joint_check_status').all()))
    .not.toMatch(/Private|inventory|\.json|manualId|routeId|expected"|observed"/i);
  const second = await f.owner.local.check({ ...target, ...manual, steps: [
    { expected: 'Run', observed: 'Success', state: 'passed' },
  ] });
  const update = { ...current, reviewed: second.localChecks!, expectedRevision: 1 };
  const changed = await f.owner.local.setCheckStatus(update);
  expect(changed.checkStatus).toMatchObject({ revision: 2, summary: { manual: { counts: { passed: 1, failed: 0 } } } });
  const remove = { ...target, action: 'withdraw-checks' as const, expectedRevision: 2 };
  await expect(f.owner.local.setCheckStatus({ ...remove, expectedRevision: 1 })).rejects.toThrow();
  setProjectRunPause(f.serverStore, { projectId: target.projectId, paused: true });
  const revoked = await f.owner.local.setCheckStatus(remove);
  expect(revoked.checkStatus).toEqual({ revision: 3, sharedAt: null, summary: null });
  expect(revoked.parts.find(p => p.actorId === f.ownerId)?.branchConsent).toEqual({ revision: 1, granted: true });
  expect(revoked.parts.find(p => p.actorId === f.guestId)?.branchConsent?.granted).toBe(false);
  expect((await f.owner.local.setCheckStatus(remove)).checkStatus).toEqual(revoked.checkStatus);
  expect((await f.guest.local.overview(f.guestRequest)).report).toEqual(published.report);
  setProjectRunPause(f.serverStore, { projectId: target.projectId, paused: false });
  await expect(f.owner.remote.jointResult(f.request, payload, actor)).rejects.toThrow();
  expect(f.serverStore.db.prepare('SELECT summary_json FROM team_joint_check_status').pluck().get()).toBeNull();
  await f.owner.local.setCheckStatus({ ...update, expectedRevision: 3 });
  await f.grant(false);
  expect((await f.owner.local.overview(f.request)).checkStatus).toBeUndefined();
  expect(f.serverStore.db.prepare('SELECT count(*) FROM team_joint_check_status').pluck().get()).toBe(0);
  expect(f.owner.store.db.prepare('SELECT count(*) FROM local_joint_checks').pluck().get()).toBe(3);
}, 120_000);

it('keeps older servers local only and rejects unsupported, malformed or unrelated receipts', async () => {
  const f = await fixture(false);
  await f.checkout();
  const build = await f.both();
  const result = await f.owner.local.build(build);
  const target = { ...build, commit: result.commit };
  const book = await f.owner.local.check({ ...target, ...manual });
  const { checkStatus, ...legacy } = await f.owner.local.publish(target);
  expect(checkedJointOverview(legacy, f.request).checkStatus).toBeUndefined();
  expect(() => checkedJointOverview({ ...legacy, report: undefined, checkStatus }, f.request)).toThrow();
  expect(() => checkedJointOverview({ ...legacy, checkStatus: { ...checkStatus, secret: 'private' } }, f.request)).toThrow();
  const request = vi.spyOn(f.owner.remote, 'jointResult').mockResolvedValue(legacy);
  await expect(f.owner.local.setCheckStatus({ ...target, action: 'share-checks', expectedRevision: 0, reviewed: book.localChecks! })).rejects.toThrow();
  expect(request.mock.calls.every(([, body]) => body.action === 'verify')).toBe(true);
  expect((await f.owner.local.check({ ...target, action: 'list' })).localChecks).toEqual(book.localChecks);
}, 120_000);
