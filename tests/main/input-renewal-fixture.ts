import { createHash, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { teamRunGate, teamRunGates } from '../../src/main/team-run-gate';
import { selectedWorkerStep } from '../../src/main/team-workflow-worker';
import { workflowStepDigest } from '../../src/main/workflow-step-digest';
import { claimTeamMemberRun, reportTeamMemberRun, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { Project } from './member-result-fixture';

export async function withdrawnInput(f: Project, parent: string, child: string, confirm?: () => void, keepGrant = false) {
  const baseCommit = 'a'.repeat(40), headCommit = 'b'.repeat(40);
  const { workspaceId, projectId, owner, developer } = f;
  const grant = (yes: boolean) => setTeamCapabilityGrant(f.store.db, owner.credential, projectId, developer.id, 'share_result', yes);
  grant(true);
  const reserve = (cardId: string, actor = owner, deviceId = randomUUID()) => {
    const worker = selectedWorkerStep(f.store.db, workspaceId, projectId, actor.id, cardId, f.revision(cardId));
    return f.client(actor).reserveMemberRun({ ...f.target(actor, cardId), deviceId, mutationId: randomUUID(),
      stepDigest: worker && workflowStepDigest(worker) });
  };
  const finish = async (cardId: string, actor = owner) => {
    const deviceId = randomUUID();
    const { run } = await reserve(cardId, actor, deviceId);
    const input = { credential: actor.credential, projectId, deviceId, runId: run.id };
    expect(claimTeamMemberRun(f.store, input, true).claimed).toBe(true);
    reportTeamMemberRun(f.store, { ...input, state: 'running' });
    reportTeamMemberRun(f.store, { ...input, state: 'succeeded', exitCode: 0, changedPaths: ['src/route.ts'] });
    return { run, deviceId };
  };
  const { run, deviceId } = await finish(parent, developer);
  confirm?.();
  const transferId = randomUUID(), bundle = Buffer.from('synthetic package');
  const ids = { cardId: parent, runId: run.id, transferId, baseCommit, headCommit };
  await f.client(developer).uploadMemberResult({ workspaceId, bundle, manifest: {
    ...ids, projectId, workspaceId, protocolVersion: 1, memberId: developer.id, deviceId,
    changedPaths: ['src/route.ts'], bundleBytes: bundle.length,
    bundleSha256: createHash('sha256').update(bundle).digest('hex'), createdAt: new Date().toISOString() } });
  await f.client().shareMemberCorrection({ ...f.scope(), ...ids, expectedRevision: 1, confirmed: true });
  const gate = (card = child) => teamRunGate(f.store, projectId, card, true);
  expect(gate().canStart).toBe(true);
  if (!keepGrant) { grant(false); grant(true); }
  const review = async () => {
    const list = await f.client().boardReviews(f.scope(), { action: 'list' });
    const data = list.reviews.length ? list : await f.client().boardReviews(f.scope(), { action: 'assign',
      revision: list.revision, role: 'qa', cardIds: [parent], instruction: 'Check the route', required: true });
    const { id, version } = data.reviews[0]!;
    await f.client().boardReviews(f.scope(), { action: 'sign', revision: data.revision, id, version, confirmed: true });
  };
  const release = (card = child) => ({ ...f.target(owner, parent), cardIds: [card], released: true });
  const inspect = async () => (await f.client().releaseTeamCards({ ...release(), renewal: { action: 'inspect' } })).renewal!;
  const approve = (token: string, card = child) => f.client().releaseTeamCards({ ...release(card), renewal: { action: 'approve', token } });
  const board = () => teamRunGates(f.store, projectId, [child], true).get(child)!;
  return { grant, review, release, inspect, approve, gate, board, reserve, finish };
}
