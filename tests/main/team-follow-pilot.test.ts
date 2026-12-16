import { randomUUID } from 'node:crypto';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { fixture } from './team-joint-fixture';
import { prepareEmptyTeamCheckout } from '../../src/main/team-agent-checkout';
import { TeamFollowPilot } from '../../src/main/team-follow-pilot';
import type { AgentPreset } from '../../src/shared/types';

async function setup() {
  const f = await fixture(false);
  const { guest, owner, project: { workspaceId, projectId } } = f;
  const checkout = await prepareEmptyTeamCheckout(guest.home, workspaceId, projectId, guest.memberId);
  guest.device.setCheckout(workspaceId, projectId, guest.memberId, checkout);
  const sourceCardId = f.shop.run.cardId, cardId = f.inventory.run.cardId;
  await owner.remote.changeTeamRunOrder({ ...f.project, expectedMemberId: owner.memberId, action: 'add',
    childCardId: cardId, prerequisiteCardId: sourceCardId, expectedChildRevision: 0, expectedPrerequisiteRevision: 0,
    confirmed: true, mutationId: randomUUID() });
  const actor = await owner.remote.checkoutSession(workspaceId);
  const deviceId = owner.device.deviceId();
  const reserved = await owner.remote.reserveMemberRun({ ...f.project, deviceId, cardId: sourceCardId,
    expectedRevision: 0, mutationId: randomUUID(), coordinationVersion: 1 });
  const source = { ...f.project, deviceId, runId: reserved.run.id };
  await owner.remote.claimMemberRun({ ...source, coordination: reserved.coordination });
  await owner.remote.reportMemberRun({ ...source, state: 'running' });
  const profile: AgentPreset = { enabled: true, name: 'CLI', command: 'codex', args: [], kind: 'codex', id: 'one', model: null };
  let local = { ...profile };
  const scope = { ...f.project, memberId: guest.memberId, cardId };
  const starter = vi.fn<ConstructorParameters<typeof TeamFollowPilot>[3]>(async (input, control, stop) => {
    stop.signal.throwIfAborted();
    const res = await control.reserve(randomUUID());
    const target = { ...f.project, deviceId: guest.device.deviceId(), runId: res.run.id };
    const claim = await guest.remote.claimMemberRun({ ...target, coordination: res.coordination });
    if (claim.handoff?.predecessors[0]?.runId !== source.runId || input.expectedMemberId !== guest.memberId)
      throw Error('Wrong launch binding');
    const { group } = await guest.remote.readTeamRunCoordination({ ...target, cardId, groupId: f.request.groupId, revision: 1 });
    await expect(control.check(claim.run)).rejects.toThrow();
    await expect(control.check(claim.run, claim.handoff, { ...group!, messages: [] })).rejects.toThrow();
    await expect(control.check(claim.run, { ...claim.handoff!, predecessors: [{ cardId: sourceCardId, runId: randomUUID() }] },
      group!)).rejects.toThrow();
    await control.check(claim.run, claim.handoff, group!);
    control.started();
    await guest.remote.reportMemberRun({ ...target, state: 'running' });
    await control.check(claim.run, claim.handoff, group!);
    control.reporting();
    await guest.remote.reportMemberRun({ ...target, state: 'succeeded', exitCode: 0, changedPaths: ['result.json'] });
    return { runId: claim.run.id, state: 'succeeded', exitCode: 0, worktreePath: '',
      changedPaths: ['result.json'], reportConfirmed: true };
  });
  const make = () => new TeamFollowPilot(guest.remote, guest.device, () => local, starter);
  const pilot = make();
  onTestFinished(() => { pilot.dispose(); vi.restoreAllMocks(); });
  const read = async () => pilot.read(scope);
  const first = (await read()).status!;
  expect(first).toMatchObject({ phase: 'available', sourceId: source.runId, sourceCardId, cardId });
  const consent = { ...scope, profile, minutes: 5, confirmed: true as const, sourceId: source.runId, seal: first.seal };
  const finish = async (note = true) => {
    if (note) await owner.remote.postTeamCoordination({ ...source, cardId: sourceCardId, groupId: f.request.groupId,
      revision: 1, kind: 'note', text: 'Schema field units.', mutationId: randomUUID() });
    await owner.remote.reportMemberRun({ ...source, state: 'succeeded', exitCode: 0, changedPaths: ['shop.json'] });
  };
  return { ...f, actor, scope, profile, source, starter, pilot, read, consent, finish, make,
    updateProfile: (next: AgentPreset) => { local = next; } };
}

// Give each isolated SQLite, HTTP and Git setup its own deadline. The shorter
// test deadlines still cover authorization, handoff, dispatch and cancellation.
let prepared: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  prepared = await setup();
}, 60_000);

it('starts exactly once after a successful handoff and never replays across restart', async () => {
  const f = prepared;
  const auth = await f.pilot.authorize(f.consent);
  expect(auth.local?.phase).toBe('waiting');
  expect(f.starter).not.toHaveBeenCalled();
  await expect(f.pilot.authorize(f.consent)).rejects.toThrow();
  expect(await f.pilot.activity({ ...f.scope, projectId: randomUUID() })).toBeNull();
  await f.finish();
  await vi.waitFor(async () => expect((await f.read()).local?.phase).toBe('succeeded'), { timeout: 15_000, interval: 300 });
  expect((await f.read()).status?.phase).toBe('spent');
  f.pilot.dispose();
  const restarted = f.make();
  expect(await restarted.activity(f.scope)).toBeNull();
  await expect(restarted.authorize(f.consent)).rejects.toThrow();
  restarted.dispose();
  expect(f.starter).toHaveBeenCalledOnce();
}, 30_000);

it('pins the displayed model and profile and denies custom arguments and unbounded grants', async () => {
  const f = prepared;
  for (const change of [{ minutes: -1 }, { confirmed: false }, { sourceId: randomUUID() },
    { profile: { ...f.profile, model: 'another' } }, { model: 'invalid profile override' }]) {
    await expect(f.pilot.authorize({ ...f.consent, ...change } as typeof f.consent)).rejects.toThrow();
  }
  f.updateProfile({ ...f.profile, args: ['--custom'] });
  await expect(f.pilot.authorize(f.consent)).rejects.toThrow();
  expect((await f.read()).status?.phase).toBe('available');
  expect(f.starter).not.toHaveBeenCalled();
}, 20_000);

it.each(['profile', 'admin stop', 'no handoff', 'local stop', 'signout'] as const)('abandons the waiting card on %s', async which => {
  const f = prepared;
  const { local } = await f.pilot.authorize(f.consent);
  const permitId = local!.permitId;
  if (which === 'local stop') {
    expect(await f.pilot.stop({ ...f.scope, permitId })).toBe(true);
    expect((await f.read()).status?.phase).toBe('stopped');
  }
  if (which === 'admin stop') {
    await f.owner.remote.followStatus({ ...f.scope, deviceId: f.owner.device.deviceId(), memberId: f.ownerId,
      action: 'stop', permitId }, f.actor);
  }
  if (which === 'profile') f.updateProfile({ ...f.profile, model: 'changed' });
  if (which === 'signout') vi.spyOn(f.guest.remote, 'followStatus').mockRejectedValue(new Error('offline'));
  await f.finish(which !== 'no handoff');
  await vi.waitFor(async () => expect(['failed','stopped']).toContain((await f.pilot.activity(f.scope))?.phase),
    { timeout: 15_000, interval: 320 });
  expect(f.starter).not.toHaveBeenCalled();
  expect((await f.owner.remote.memberRunForCard(f.scope))?.id).toBe(f.inventory.run.id);
}, 25_000);

it('cannot resume an orphaned permit after a restart, even if a handoff arrives in time', async () => {
  const f = prepared;
  const { local } = await f.pilot.authorize(f.consent);
  f.pilot.dispose();
  const reopened = f.make();
  onTestFinished(() => reopened.dispose());
  await f.finish();
  expect(await reopened.read(f.scope)).toMatchObject({ local: null, status: { phase: 'ready', mine: true } });
  await expect(reopened.authorize(f.consent)).rejects.toThrow();
  expect(await reopened.stop({ ...f.scope, permitId: local!.permitId })).toBe(true);
  expect((await reopened.read(f.scope)).status?.phase).toBe('stopped');
  expect(f.starter).not.toHaveBeenCalled();
}, 25_000);

it('cancels the local start even when the server does not acknowledge the stop', async () => {
  const f = prepared;
  const { local } = await f.pilot.authorize(f.consent);
  const permitId = local!.permitId;
  const remote = vi.spyOn(f.guest.remote, 'followStatus');
  let rejectStop!: (error: Error) => void;
  const response = new Promise<never>((_, reject) => { rejectStop = reject; });
  const sent = new Promise<void>(resolve => {
    remote.mockImplementationOnce(() => { resolve(); return response; });
  });
  const stopping = f.pilot.stop({ ...f.scope, permitId });
  await sent;
  try {
    expect(remote).toHaveBeenCalledWith(expect.objectContaining({ action: 'stop', permitId }), expect.anything());
    expect(await f.pilot.activity(f.scope)).toMatchObject({ permitId, phase: 'stopped' });
    // Let the real coordinator make the handoff ready while the stop is still unanswered.
    await f.finish();
    expect(await f.read()).toMatchObject({
      status: { permitId, phase: 'ready', mine: true }, local: { permitId, phase: 'stopped' },
    });
    expect(f.starter).not.toHaveBeenCalled();
  } finally {
    rejectStop(new Error('offline'));
    remote.mockRestore();
  }
  expect(await stopping).toBe(true);
  expect((await f.read()).local?.phase).toBe('stopped');
  expect(f.starter).not.toHaveBeenCalled();
  expect((await f.owner.remote.memberRunForCard(f.scope))?.id).toBe(f.inventory.run.id);
}, 25_000);
