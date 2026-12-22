import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { fixture } from './team-joint-fixture';
import { setProjectRunPause } from '../../src/main/project-pause';
import { setTeamMemberCodeAccess } from '../../src/main/team-code-access';
import { collectManagerProof } from '../../src/main/team-manager-check';
import { teamRepairRequest } from '../../src/main/team-repair';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const mismatch = '[{"item":"a","units":7},{"item":"b","units":"0"}]';

async function setup() {
  const f = await fixture(true, mismatch);
  const { guest, owner, project, check, request } = f;
  const scope = { ...project, cardId: check.recordsCardId };
  const read = async (profile: typeof guest, deviceId = profile.device.deviceId()) =>
    (await profile.remote.repairStatus({ ...scope, action: 'inspect', memberId: profile.memberId,
      deviceId }, await profile.remote.checkoutSession(project.workspaceId)))!;
  const before = await read(owner);
  expect(before.phase).toBe('off');
  const permit = { ...request, ...scope, action: 'permit' as const, minutes: 5, previousId: null, seal: before.seal };
  const session = await owner.remote.checkoutSession(project.workspaceId);
  const guestSession = await guest.remote.checkoutSession(project.workspaceId);
  const opened = await owner.remote.repairStatus(permit, session);
  expect(opened?.phase).toBe('ready');
  const status = await read(guest);
  expect(status.evidence).toMatchObject({ sourceId: f.inventory.run.id, peerId: f.shop.run.id });
  const reserve = { ...scope, ...f.guestRequest, deviceId: guest.device.deviceId(),
    action: 'reserve' as const, sourceId: f.inventory.run.id, peerId: f.shop.run.id, digest: status.evidence!.digest,
    permitId: status.permitId!, mutationId: randomUUID() };
  const start = () => guest.remote.reserveRepair(reserve, guestSession);
  const revoke = () => owner.remote.repairStatus({ ...permit, action: 'revoke', previousId: opened!.permitId }, session);
  return { ...f, scope, session, guestSession, permit, opened, read, status, reserve, start, revoke };
}

it('limits the field diff to the records owner on this device and consumes the window once', async () => {
  const f = await setup();
  expect((await f.read(f.owner)).evidence).toBeNull();
  expect((await f.read(f.guest, randomUUID())).evidence).toBeNull();
  expect(JSON.stringify(f.status.evidence)).not.toContain('units');
  await expect(f.guest.remote.repairStatus({ ...f.permit, memberId: f.guestId }, f.guestSession)).rejects.toThrow();
  await expect(f.owner.remote.repairStatus(f.permit, f.session)).rejects.toThrow();
  for (const change of [{ digest: '0'.repeat(64) }, { deviceId: randomUUID() }, { peerId: randomUUID() },
    { sourceId: randomUUID() }, { permitId: randomUUID() }, { cardId: f.check.mappingCardId }])
    await expect(f.guest.remote.reserveRepair({ ...f.reserve, ...change }, f.guestSession)).rejects.toThrow();
  const attempts = await Promise.allSettled([f.start(), f.start()]);
  expect(attempts.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect((await f.read(f.owner)).phase).toBe('running');
});

it('rechecks the corrected records with the original peer and moves the two cards together only after success', async () => {
  const f = await setup();
  const { run, coordination } = await f.start();
  const target = { ...f.project, runId: run.id, deviceId: f.reserve.deviceId };
  const client = f.guest.remote;
  await client.claimMemberRun({ ...target, coordination });
  await client.reportMemberRun({ ...target, state: 'running' });
  const file = f.check.recordsFile;
  const report = () => client.reportMemberRun({ ...target, state: 'succeeded', exitCode: 0, changedPaths: [file],
    managerProof: collectManagerProof({ check: f.check, cardId: run.cardId, groupId: coordination.id,
      revision: coordination.revision, worktreePath: f.inventory.directory, changedPaths: [file] })! });
  await expect(report()).rejects.toThrow();
  expect(f.serverStore.card(run.cardId).columnId).toBe(f.serverStore.card(f.shop.run.cardId).columnId);
  writeFileSync(join(f.inventory.directory, file), mismatch.replace('"0"', '0'));
  await report();
  expect((await f.read(f.guest))).toMatchObject({ phase: 'corrected', correctionId: run.id,
    originalId: f.inventory.run.id, peerId: f.shop.run.id });
  const review = f.serverStore.snapshot(f.project.projectId).columns.find(c => c.name === 'Review')!;
  expect(f.serverStore.card(run.cardId).columnId).toBe(review.id);
  expect(f.serverStore.card(f.shop.run.cardId).columnId).toBe(review.id);
  await report();
  await expect(f.start()).rejects.toThrow();
});

it('withdraws an unused window across pause and resume and rejects a late claim', async () => {
  const f = await setup();
  const { run, coordination } = await f.start();
  const target = { ...f.project, runId: run.id, deviceId: f.reserve.deviceId };
  await f.revoke();
  await expect(f.guest.remote.claimMemberRun({ ...target, coordination })).rejects.toThrow();
  await f.guest.remote.cancelMemberRun(target);
  const status = await f.read(f.owner);
  const next = await f.owner.remote.repairStatus({ ...f.permit, previousId: status.permitId, seal: status.seal }, f.session);
  expect(next?.phase).toBe('ready');
  setProjectRunPause(f.serverStore, { projectId: f.project.projectId, paused: true });
  setProjectRunPause(f.serverStore, { projectId: f.project.projectId, paused: false });
  expect((await f.read(f.owner)).phase).toBe('revoked');
});

it('withdraws an unused window when a participant loses code access, even if it returns', async () => {
  const f = await setup();
  for (const allowed of [false, true]) setTeamMemberCodeAccess(f.serverStore.db, f.guestId, allowed);
  expect((await f.read(f.owner)).phase).toBe('revoked');
  await expect(f.start()).rejects.toThrow();
});

it('rejects expired, stale or unbounded permission before another reservation', async () => {
  const f = await setup();
  await expect(f.owner.remote.repairStatus({ ...f.permit, previousId: f.status.permitId, minutes: 3000 }, f.session)).rejects.toThrow();
  const now = new Date(Date.parse(f.status.expiresAt!) + 1);
  const command = { ...f.scope, memberId: f.ownerId, deviceId: f.owner.device.deviceId(), action: 'inspect' as const };
  expect(teamRepairRequest(f.serverStore, f.credential, f.project.projectId, command, true, now).status?.phase).toBe('expired');
  await f.complete(f.owner, f.check.mappingCardId, f.check.mappingFile, '{"field":"item"}');
  await expect(f.start()).rejects.toThrow();
});
