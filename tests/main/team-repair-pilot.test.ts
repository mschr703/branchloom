import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { fixture } from './team-joint-fixture';
import { prepareEmptyTeamCheckout } from '../../src/main/team-agent-checkout';
import { TeamRepairPilot } from '../../src/main/team-repair-pilot';
import { localMemberWorktreePath } from '../../src/main/team-member-device';
import { runTeamMemberWorker } from '../../src/main/team-member-worker';
import * as plan from '../../src/main/team-repair-plan';
import type { AgentPreset } from '../../src/shared/types';

const raw = '[{"item":"a","units":7},{"item":"b","units":"0"}]';
async function pilotFixture(source = raw) {
  const f = await fixture(true, source);
  const { guest, owner, project: { workspaceId, projectId } } = f;
  const checkoutPath = await prepareEmptyTeamCheckout(guest.home, workspaceId, projectId, guest.memberId);
  guest.device.setCheckout(workspaceId, projectId, guest.memberId, checkoutPath);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: f.inventory.directory, windowsHide: true });
  git('init','--quiet','--template=','--object-format=sha1');
  git('fetch','--quiet','--no-tags','--',checkoutPath,f.inventory.run.baseCommit);
  git('update-ref','HEAD',f.inventory.run.baseCommit);
  const scope = { ...f.guestRequest, cardId: f.inventory.run.cardId };
  const key = { ...scope, memberId: owner.memberId };
  const current = await owner.remote.checkoutSession(workspaceId);
  const previous = await owner.remote.repairStatus({ ...key, action: 'inspect', deviceId: owner.device.deviceId() },current);
  const permit = { ...key, previousId: null, action: 'permit' as const, minutes: 5, seal: previous!.seal };
  const status = await owner.remote.repairStatus(permit,current);
  const authorization = { ...scope, sourceId: f.inventory.run.id, agentId: null, minutes: 5, permitId: status!.permitId! };
  const agent: AgentPreset = { enabled: true, name: 'Local', id: 'tester', kind: 'codex', command: 'codex', model: null, args: [] };
  const reviewer = vi.spyOn(plan,'reviewRepair').mockRejectedValue(new Error('No external model in tests'));
  const loadAgent = vi.fn(() => agent);
  const usage = vi.fn();
  const beforeReport = vi.fn(async () => {});
  const outbox = { enqueue: vi.fn(async (_report: unknown, _retryCheck?: () => Promise<void>) => {}), acknowledge: vi.fn(async () => {}) };
  const worker = vi.fn<ConstructorParameters<typeof TeamRepairPilot>[4]>(async (i, correction, controller) =>
    runTeamMemberWorker({ ...i, mutationId: randomUUID(), correction, signal: controller.signal, remote: guest.remote,
      agent: correction.localOnly ? null : agent, deviceId: guest.device.deviceId(), worktreeBase: guest.store.worktreeBase,
      checkoutSession: { memberId: guest.memberId, assertCurrent: beforeReport },
      reportOutbox: outbox, onUsage: usage, checkoutPath }));
  const pilot = new TeamRepairPilot(guest.remote, guest.device, guest.store.worktreeBase, loadAgent, worker);
  onTestFinished(() => { pilot.dispose(); vi.restoreAllMocks(); });
  const read = () => pilot.read(scope);
  const waitFor = async (phase: string) => {
    await vi.waitFor(async () => { expect((await read()).activity?.phase).toBe(phase); }, { timeout: 20_000, interval: 200 });
    return read();
  };
  return { ...f, pilot, outbox, beforeReport, worker, scope, authorization, read, waitFor, loadAgent, usage, reviewer, agent };
}

it('normalizes one typed literal in another worktree, requests no model and consumes one confirmed reservation', async () => {
  const f = await pilotFixture();
  const { authorization: request, pilot, guest, reviewer } = f;
  expect((await f.read()).activity).toBeNull();
  expect(f.worker).not.toHaveBeenCalled();
  await expect(pilot.authorize({ ...request, minutes: 300 })).rejects.toThrow();
  await expect(pilot.authorize({ ...request, sourceId: randomUUID() })).rejects.toThrow();
  const auth = await pilot.authorize(request);
  expect(auth.activity?.phase).toBe('waiting');
  expect(auth.status).not.toHaveProperty('evidence');
  await expect(pilot.authorize(request)).rejects.toThrow();
  const { activity, status } = await f.waitFor('corrected');
  expect(activity?.changedValues).toBe(1);
  expect(f.worker).toHaveBeenCalledTimes(1);
  expect(f.loadAgent).not.toHaveBeenCalled();
  expect(reviewer).not.toHaveBeenCalled();
  expect(f.usage).not.toHaveBeenCalled();
  expect(readFileSync(f.inventory.file,'utf8')).toBe(raw);
  const path = localMemberWorktreePath(guest.store.worktreeBase, f.project.projectId, activity!.runId!);
  expect(readFileSync(join(path!,f.check.recordsFile), 'utf8')).toBe(raw.replace('"0"','0'));
  expect(status?.correctionId).not.toBe(f.inventory.run.id);
  expect(status?.peerId).toBe(f.shop.run.id);
  expect((await guest.remote.teamManagerCoordination(f.project)).groups[0]!.state).toBe('passed');
  const review = f.serverStore.snapshot(f.project.projectId).columns.find(c => c.name === 'Review')!;
  expect(f.serverStore.card(f.inventory.run.cardId).columnId).toBe(review.id);
  expect(f.serverStore.card(f.shop.run.cardId).columnId).toBe(review.id);
  await expect(pilot.authorize(request)).rejects.toThrow();
}, 40_000);

it.each(['missing field','changed source','different checkout','stop','dispose'] as const)('starts no model or new worker on %s', async which => {
  const f = await pilotFixture(which === 'missing field' ? raw.replace(',"units":"0"', '') : raw);
  const { pilot, authorization } = f;
  if (which === 'changed source') writeFileSync(f.inventory.file, raw.replace('"0"', '"2"'));
  await pilot.authorize({ ...authorization, agentId: f.agent.id, profile: f.agent });
  if (which === 'different checkout') f.guest.device.setCheckout(f.project.workspaceId, f.project.projectId, f.guestId, f.guest.home);
  if (which === 'stop') {
    expect(pilot.stop({ ...authorization, permitId: randomUUID() })).toBe(false);
    expect(pilot.stop(authorization)).toBe(true);
  }
  if (which === 'dispose') {
    pilot.dispose();
    await expect(f.read()).rejects.toThrow();
  } else await f.waitFor(which === 'stop' ? 'stopped' : 'review');
  expect(f.worker).not.toHaveBeenCalled();
  expect(f.reviewer).not.toHaveBeenCalled();
}, 30_000);

it('does not apply an optional model decision after the original changed during review', async () => {
  const f = await pilotFixture();
  f.reviewer.mockImplementationOnce(async () => { writeFileSync(f.inventory.file, raw + '\n'); });
  await f.pilot.authorize({ ...f.authorization, agentId: f.agent.id, profile: f.agent });
  const { status } = await f.waitFor('review');
  expect(status?.phase).toBe('stopped');
  expect(f.reviewer).toHaveBeenCalledOnce();
  expect(readFileSync(f.inventory.file,'utf8')).toBe(raw + '\n');
  expect((await f.guest.remote.teamManagerCoordination(f.project)).groups[0]!.state).toBe('failed');
}, 35_000);

it('refuses a saved admin stop before a fast model answer can cause a write', async () => {
  const f = await pilotFixture();
  f.reviewer.mockImplementationOnce(async () => {
    const { status } = await f.read();
    await f.owner.remote.requestMemberRunStop({ ...f.project, mutationId: randomUUID(), runId: status!.correctionId! });
    expect((await f.read()).status?.phase).toBe('stopping');
  });
  await f.pilot.authorize({ ...f.authorization, agentId: f.agent.id, profile: f.agent });
  const { status } = await f.waitFor('review');
  expect(f.reviewer).toHaveBeenCalledOnce();
  const path = localMemberWorktreePath(f.guest.store.worktreeBase, f.project.projectId, status!.correctionId!);
  expect(existsSync(join(path!,f.check.recordsFile))).toBe(false);
  expect(status?.phase).toBe('stopped');
}, 35_000);

it('pins the selected profile before the initial async server request', async () => {
  const f = await pilotFixture();
  const profile = { ...f.agent };
  const consent = f.pilot.authorize({ ...f.authorization, agentId: profile.id, profile });
  f.agent.model = 'changed-model';
  await expect(consent).rejects.toThrow();
  await expect(f.pilot.authorize({ ...f.authorization, agentId: profile.id, profile })).rejects.toThrow();
  expect(f.worker).not.toHaveBeenCalled();
  expect(f.reviewer).not.toHaveBeenCalled();
}, 30_000);

it('cancels during the final session check, with no pending success to replay', async () => {
  const f = await pilotFixture();
  let stopped: boolean | undefined;
  f.reviewer.mockImplementationOnce(async () => {
    f.beforeReport.mockImplementationOnce(async () => { stopped = f.pilot.stop(f.authorization); });
  });
  await f.pilot.authorize({ ...f.authorization, agentId: f.agent.id, profile: f.agent });
  const { status } = await f.waitFor('stopped');
  expect(stopped).toBe(true);
  expect(status?.phase).toBe('stopped');
  expect(f.outbox.enqueue).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ state: 'failed', exitCode: null, actorId: f.guest.memberId }), expect.any(Function));
  const [report, retryCheck] = f.outbox.enqueue.mock.calls[0]!;
  expect(report).not.toHaveProperty('managerProof');
  f.beforeReport.mockRejectedValueOnce(new Error('Membership changed'));
  await expect(retryCheck!()).rejects.toThrow('Membership changed');
}, 35_000);

it('does not claim to stop after dispatch, and reconciles a lost reply from authenticated state', async () => {
  const f = await pilotFixture();
  const report = f.guest.remote.reportMemberRun.bind(f.guest.remote);
  let stopResponse: boolean | undefined;
  vi.spyOn(f.guest.remote, 'reportMemberRun').mockImplementation(async input => {
    if (input.state !== 'succeeded') return report(input);
    stopResponse = f.pilot.stop(f.authorization);
    await report(input);
    throw new Error('test reply lost');
  });
  await f.pilot.authorize(f.authorization);
  const { status } = await f.waitFor('corrected');
  expect(status?.phase).toBe('corrected');
  expect(stopResponse).toBe(false);
  expect(f.outbox.enqueue).not.toHaveBeenCalled();
  expect(f.worker).toHaveBeenCalledOnce();
}, 35_000);
