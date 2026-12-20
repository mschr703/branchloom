import { expect, it } from 'vitest';
import { teamManagerCoordination } from '../../src/main/team-manager-coordination';
import { checkedManagerOverview } from '../../src/main/team-manager-response';
import { revokeTeamMember } from '../../src/main/team-workspace';
import { managerSignals } from '../../src/renderer/team-manager-attention';
import { fixture } from './team-joint-fixture';

it('projects only the current shared counts to the manager, leaving check results and legacy clients unchanged', async () => {
  const f = await fixture();
  await f.checkout();
  const build = await f.both();
  const result = await f.owner.local.build(build);
  const target = { ...build, commit: result.commit };
  const reviewed = await f.owner.local.check({ ...target, action: 'manual', witnessed: true,
    steps: [{ state: 'failed', expected: 'Visible inventory', observed: 'Private observation' }] });
  const published = await f.owner.local.publish(target);
  const read = (user = f.owner) => user.remote.teamManagerCoordination({ ...f.project, expectedMemberId: user.memberId });
  const before = await read();
  expect(before.groups[0]!.state).toBe('passed');
  expect(before.groups[0]!.sharedChecks).toBeUndefined();
  const share = (expectedRevision: number) => f.owner.local.setCheckStatus({ ...target, action: 'share-checks',
    expectedRevision, reviewed: reviewed.localChecks! });
  const sent = await share(0);
  const db = f.serverStore.db;
  const legacy = teamManagerCoordination(f.serverStore, f.credential, f.project.projectId, false, true);
  expect(legacy).toEqual(before);
  const changes = () => db.prepare('SELECT total_changes()').pluck().get();
  const count = changes();
  const current = teamManagerCoordination(f.serverStore, f.credential, f.project.projectId, false, true, true);
  expect(changes()).toBe(count);
  expect(await read()).toEqual(current);
  const { sharedChecks, ...state } = current.groups[0]!;
  expect(state).toEqual(before.groups[0]);
  expect(sharedChecks).toEqual({ commit: result.commit, outcome: 'fields-passed',
    reportSharedAt: published.report!.sharedAt, status: sent.checkStatus });
  expect(JSON.stringify(sharedChecks)).not.toMatch(/Private|inventory|\.json|manualId|routeId|expected"|observed"|fingerprint/i);
  const fromMember = await read(f.guest);
  expect(fromMember.canManage).toBe(false);
  expect(fromMember.groups[0]!.sharedChecks).toEqual(sharedChecks);
  const liveBoard = await f.guest.remote.board({ ...f.project, expectedMemberId: f.guestId });
  const [discrepancy] = managerSignals(liveBoard, fromMember);
  expect(discrepancy).toMatchObject({ kind: 'joint', results: 'report' });
  expect(discrepancy!.title).toContain(result.commit.slice(0, 10));
  expect(discrepancy!.reason).toContain('Manuelle Probe');
  const invalid = (payload: unknown, extra = {}) => () => checkedManagerOverview({ ...current,
    groups: [{ ...state, sharedChecks: payload, ...extra }] }, f.project);
  for (const change of [{ commit: 'main' }, { commit: '0'.repeat(40) }, { outcome: 'assembled' },
    { reportSharedAt: 'bad' }, { privateNotes: ['hidden'] }, { status: { ...sent.checkStatus, summary: null } },
    { status: { ...sent.checkStatus, summary: { ...sent.checkStatus!.summary, path: 'hidden' } } }])
    expect(invalid({ ...sharedChecks, ...change })).toThrow();
  expect(invalid(sharedChecks, { locked: true })).toThrow();
  expect(invalid(sharedChecks, { state: 'unchecked' })).toThrow();
  await f.owner.local.setCheckStatus({ ...target, action: 'withdraw-checks', expectedRevision: 1 });
  const removed = await read(f.guest);
  expect(removed.groups[0]!.sharedChecks).toBeUndefined();
  expect(managerSignals(liveBoard, removed).some(signal => signal.kind === 'joint')).toBe(false);
  await share(2);
  expect((await read()).groups[0]!.sharedChecks?.status.revision).toBe(3);
  // Simulate the transport of a second owner's summary. Only aggregate counts can arrive from the client.
  await f.owner.remote.jointResult(f.request, { action: 'share-checks', expectedRevision: 3, confirmed: true,
    fingerprint: target.fingerprint, commit: result.commit, selection: published.selection,
    summary: { manual: null, route: { checkedAt: sent.checkStatus!.sharedAt, desktop: { passed: 2, failed: 0, open: 0 },
      mobile: { passed: 0, failed: 1, open: 1 } } } }, await f.owner.remote.checkoutSession(f.project.workspaceId));
  const [mobile] = managerSignals(liveBoard, await read(f.guest));
  expect(mobile!.title).toContain(result.commit.slice(0, 10));
  expect(mobile!.reason).toContain('Mobile Linkfolge');
  expect(mobile!.reason).not.toContain('Manuelle Probe');
  const replace = db.prepare('UPDATE team_joint_check_status SET result_commit=? WHERE group_id=?');
  replace.run('f'.repeat(40), target.groupId);
  expect((await read()).groups[0]!.sharedChecks).toBeUndefined();
  replace.run(result.commit, target.groupId);
  expect((await read()).groups[0]!.sharedChecks?.commit).toBe(result.commit);
  f.advance(86_400_000);
  expect((await read()).groups[0]!.sharedChecks).toBeUndefined();
  expect(db.prepare('SELECT count(*) FROM team_joint_contributions').pluck().get()).toBe(2);
  f.advance(-86_400_000);
  await f.grant(false);
  expect((await read()).groups[0]!.sharedChecks).toBeUndefined();
  revokeTeamMember(db, f.credential, f.guestId);
  await expect(read(f.guest)).rejects.toThrow();
}, 120_000);
