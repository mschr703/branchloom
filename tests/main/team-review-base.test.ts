import Database from 'better-sqlite3';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { boardReviewData } from '../../src/main/board-reviews';
import { prepareEmptyTeamCheckout } from '../../src/main/team-agent-checkout';
import { TeamAgentSetupService } from '../../src/main/team-agent-setup-service';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { teamRunGate } from '../../src/main/team-run-gate';
import { acceptTeamMemberInvite, changeTeamMemberRole, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember, setTeamProjectAccess } from '../../src/main/team-workspace';
import { reviewBaseHistory } from '../../src/main/team-review-base';
import { jointResultRequest } from '../../src/main/team-joint-results';
import { memberWorktreeDestination } from '../../src/main/team-member-device';
import { hasSupersededInput } from '../../src/main/team-run-handoff';
import { setProjectRunPause } from '../../src/main/project-pause';
import { TEAM_RUN_WAITING } from '../../src/shared/team-run-gate';
import { prepareStagedCoordinatorCopy } from '../../src/main/team-coordinator-backup';
import { reviewBaseMessages } from '../../src/shared/team-review-base';
import { jointMessage } from '../../src/shared/team-joint-messages';
import { fixture } from './team-joint-fixture';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, windowsHide: true, encoding: 'utf8' }).trim();

async function orderedFixture() {
  const f = await fixture(false);
  const { guest, project, inventory } = f;
  const cardId = inventory.run.cardId;
  setCardRunDependencies(f.serverStore, { cardId, prerequisiteCardIds: [f.shop.run.cardId] });
  const deviceId = guest.device.deviceId();
  const { run, coordination } = await guest.remote.reserveMemberRun({ ...project, deviceId, cardId,
    mutationId: randomUUID(), expectedRevision: 1, coordinationVersion: 1 });
  const target = { ...project, deviceId, runId: run.id };
  await guest.remote.claimMemberRun({ ...target, coordination });
  await guest.remote.reportMemberRun({ ...target, state: 'running' });
  const directory = memberWorktreeDestination(guest.store.worktreeBase, project.projectId, run.id);
  mkdirSync(directory, { recursive: true });
  const file = join(directory, 'inventory.json');
  writeFileSync(file, inventory.body);
  guest.local.record(run, coordination!, ['inventory.json']);
  await guest.remote.reportMemberRun({ ...target, state: 'succeeded', exitCode: 0, changedPaths: ['inventory.json'] });
  const input = { ...inventory.input, runId: run.id };
  const both = async () => {
    await f.grant();
    const { selection, digest, approval } = await guest.local.preview(input);
    await guest.local.confirm({ ...input, selection, digest, approval, confirmed: true });
    const overview = await f.shop.share();
    return { ...f.request, fingerprint: overview.fingerprint!, confirmed: true as const };
  };
  return { ...f, inventory: { ...inventory, file, directory, run, input }, both };
}

async function pair(ordered = false) {
  const f = ordered ? await orderedFixture() : await fixture();
  const root = await f.checkout();
  const { workspaceId, projectId } = f.project;
  const other = await prepareEmptyTeamCheckout(f.guest.home, workspaceId, projectId, f.guestId);
  f.guest.device.setCheckout(workspaceId, projectId, f.guestId, other);
  const setup = (p = f.guest) => new TeamAgentSetupService(p.remote, p.device, p.home, async () => null, p.store.db);
  const selected = (p = f.guest) => p.device.checkout(workspaceId, projectId, p.memberId);
  const build = await f.both();
  const result = await f.owner.local.build(build);
  const target = { ...build, commit: result.commit };
  const peer = { ...target, memberId: f.guestId };
  const view = await f.owner.local.publish(target);
  const consent = (item: typeof f.shop, grant = true, expectedRevision = 0) => ({
    ...item.input, grant, expectedRevision, selection: view.selection, fingerprint: build.fingerprint,
    commit: result.commit, confirmed: true as const,
  });
  const owner = f.owner.local, guest = f.guest.local;
  await owner.branchConsent(consent(f.shop));
  await guest.branchConsent(consent(f.inventory));
  const { approval, branch } = await owner.prepareBranch(target);
  await owner.createBranch({ ...target, approval });
  const share = async (side: 'owner' | 'guest', grant = true) => {
    const input = side === 'owner' ? target : peer;
    const service = f[side].local;
    const { seal, revision } = (await service.reviewBaseSharing(input))!;
    return service.setReviewBaseSharing({ ...input, grant, expectedRevision: revision, seal });
  };
  const stage = async () => {
    await share('owner');
    const { seal } = await share('guest');
    return guest.stageReviewBase({ ...peer, seal });
  };
  const preview = async () => ({ ...target, approval: (await owner.prepareReviewBase(target)).approval });
  const local = { ...f.project, memberId: f.guestId, expectedRevision: 2, commit: target.commit, confirmed: true as const };
  return { ...f, root, other, setup, selected, target, peer, result, branch, share, stage, consent, preview, local };
}

it('prepares the same approved commit on two devices, protects local changes and strips activation from backup', async () => {
  const f = await pair();
  const { owner, guest, project, result, local, selected } = f;
  const before = [f.root, f.other].map(path => {
    writeFileSync(join(path, 'local.txt'), 'staged');
    git(path, 'add', '--', 'local.txt');
    writeFileSync(join(path, 'local.txt'), 'changed');
    return git(path, 'status', '--porcelain');
  });
  expect(await owner.local.reviewBaseSharing(f.target)).toMatchObject({
    mine: false, peer: false, baseRevision: 1, staged: false, peerId: f.guestId,
  });
  const initialGuestView = (await guest.local.reviewBaseSharing(f.peer))!;
  const first = await f.share('owner');
  await expect(guest.local.stageReviewBase({ ...f.peer, seal: first.seal })).rejects.toThrow();
  await expect(f.preview()).rejects.toThrow(reviewBaseMessages.pending);
  // The guest clicked on the same snapshot as the owner. Only the other's initial grant intervened.
  const second = await guest.local.setReviewBaseSharing({ ...f.peer, grant: true, seal: initialGuestView.seal,
    expectedRevision: initialGuestView.revision });
  expect(second).toMatchObject({ mine: true, peer: true, staged: false });
  await expect(f.preview()).rejects.toThrow(reviewBaseMessages.pending);
  const session = await guest.remote.checkoutSession(project.workspaceId);
  const { selection } = await guest.local.overview(f.peer);
  const transfer = { action: 'stage-review-base', confirmed: true, selection, commit: result.commit,
    fingerprint: f.target.fingerprint, deviceId: guest.device.deviceId(), seal: second.seal };
  const admin = acceptTeamMemberInvite(f.serverStore.db, createTeamMemberInvite(f.serverStore.db,
    f.credential, project.workspaceId, 'admin').secret, 'Different admin');
  const history = (credential: string) => reviewBaseHistory(f.serverStore, credential, project.projectId);
  expect(history(f.credential)).toEqual({ projectId: project.projectId, entries: [], truncated: false });
  // Even an admin with the original device identifier, both grants and the seal is not a contributor.
  expect(() => jointResultRequest(f.serverStore, admin.credential, project.projectId, true,
    { ...f.guestRequest, ...transfer, memberId: admin.member.id })).toThrow('not permitted');
  const current = jointResultRequest(f.serverStore, f.credential, project.projectId, true,
    { ...f.target, action: 'review-base', deviceId: owner.device.deviceId(), selection }) as { proof: string };
  expect(() => jointResultRequest(f.serverStore, f.credential, project.projectId, true, { ...f.target, selection,
    action: 'promote-base', deviceId: owner.device.deviceId(), proof: current.proof, expectedRevision: 1 })).toThrow('changed');
  // Only the latest response carrying the contributions authorizes an acknowledgement.
  const ready = (stageId: string) => guest.remote.jointResult(f.guestRequest,
    { ...transfer, action: 'review-base-ready', stageId }, session);
  await expect(ready(randomUUID())).rejects.toThrow(jointMessage.conflict);
  const early = await guest.remote.jointResult(f.guestRequest, transfer, session) as { stageId: string };
  await guest.remote.jointResult(f.guestRequest, transfer, session);
  await expect(ready(early.stageId)).rejects.toThrow(jointMessage.conflict);
  const staged = await guest.local.stageReviewBase({ ...f.peer, seal: second.seal });
  expect(staged).toEqual({ commit: result.commit, expectedRevision: 2, fileCount: 2 });
  expect(selected()).toBe(f.other);
  expect(await owner.local.reviewBaseSharing(f.target)).toMatchObject({ mine: true, peer: true, staged: true });
  await expect(f.setup().useLocalReviewBase(local)).rejects.toThrow();
  const preview = await owner.local.prepareReviewBase(f.target);
  expect(preview).toMatchObject({ commit: result.commit, baseCommit: result.baseCommit, fileCount: 2,
    expectedRevision: 1, branch: f.branch });
  const request = { ...f.target, approval: preview.approval };
  const saved = await owner.local.promoteReviewBase(request);
  expect(saved).toMatchObject({ ready: true, localCommit: result.commit, revision: 2, commit: result.commit });
  await expect(owner.local.promoteReviewBase(request)).rejects.toThrow();
  expect(selected()).toBe(f.other);
  expect(await f.setup().read(project)).toMatchObject({ ready: false, localCommit: result.baseCommit, commit: result.commit });

  const db = f.serverStore.db;
  const count = 'SELECT COUNT(*) FROM team_review_base_activations';
  expect(db.prepare('SELECT COUNT(*) FROM team_joint_contributions').pluck().get()).toBe(0);
  expect(db.prepare('SELECT COUNT(*) FROM team_review_base_consents').pluck().get()).toBe(0);
  expect(db.prepare(count).pluck().get()).toBe(1);
  const sources = [f.shop.run, f.inventory.run].sort((a, b) => a.cardId < b.cardId ? -1 : 1);
  const expected = { projectId: project.projectId, truncated: false, entries: [{ revision: 2, commit: result.commit,
    adoptedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/), groupId: f.request.groupId, groupRevision: f.request.revision,
    sources: sources.map(r => ({ cardId: r.cardId, runId: r.id })) }] };
  expect(history(f.credential)).toEqual(expected);
  expect(await guest.remote.reviewBaseHistory({ ...project, expectedMemberId: f.guestId })).toEqual(expected);
  setTeamProjectAccess(db, f.credential, project.projectId, admin.member.id, 'read');
  expect(history(admin.credential)).toEqual(expected);
  setTeamProjectAccess(db, f.credential, project.projectId, admin.member.id, 'none');
  expect(() => history(admin.credential)).toThrow();
  setTeamProjectAccess(db, f.credential, project.projectId, admin.member.id, 'read');
  revokeTeamMember(db, f.credential, admin.member.id);
  expect(() => history(admin.credential)).toThrow();
  const path = join(f.owner.home, 'other-project');
  mkdirSync(path);
  const other = f.serverStore.createProject({ name: 'Other project', path }).id;
  const outsider = createTeamWorkspace(db, { projectId: other, workspaceName: 'Separate', ownerName: 'Other' });
  expect(() => history(outsider.credential)).toThrow();
  expect(() => reviewBaseHistory(f.serverStore, f.credential, other)).toThrow();
  expect(reviewBaseHistory(f.serverStore, outsider.credential, other)).toEqual({ projectId: other, entries: [], truncated: false });
  const backup = join(f.root, '..', 'copy.sqlite');
  await db.backup(backup);
  const snapshot = new Database(backup);
  try {
    expect(snapshot.prepare(count).pluck().get()).toBe(1);
    prepareStagedCoordinatorCopy(snapshot, 'backup');
    expect(snapshot.prepare(count).pluck().get()).toBe(0);
    expect(snapshot.prepare('SELECT COUNT(*) FROM team_review_base_sources').pluck().get()).toBe(2);
    expect(snapshot.prepare('SELECT COUNT(*) FROM team_review_base_history').pluck().get()).toBe(1);
    expect(snapshot.pragma('foreign_key_check')).toEqual([]);
  } finally { snapshot.close(); }
  expect(db.prepare(count).pluck().get()).toBe(1);

  const activated = await f.setup().useLocalReviewBase(local);
  expect(activated).toMatchObject({ ready: true, localCommit: result.commit, revision: 2, commit: result.commit });
  expect(await f.setup().read(project)).toEqual(activated);
  expect(selected()).not.toBe(selected(owner));
  for (const [i, path] of [f.root, f.other].entries()) {
    const linked = selected(i === 0 ? owner : guest)!;
    expect(linked).not.toBe(path);
    expect(git(linked, 'rev-parse', 'HEAD')).toBe(result.commit);
    expect(git(linked, 'branch', '--show-current')).toBe('');
    expect(git(linked, 'remote')).toBe('');
    expect(git(linked, 'config', '--local', 'core.autocrlf')).toBe('false');
    expect(git(linked, 'config', '--local', 'core.hooksPath')).toBe(process.platform === 'win32' ? 'NUL' : '/dev/null');
    expect(git(linked, 'check-attr', 'filter', '--', 'shop.json')).toBe('shop.json: filter: unset');
    expect(readFileSync(join(linked, 'shop.json'), 'utf8')).toBe(f.shop.body);
    expect(readFileSync(join(linked, 'inventory.json'), 'utf8')).toBe(f.inventory.body);
    expect(existsSync(join(linked, 'local.txt'))).toBe(false);
    expect(git(path, 'rev-parse', 'HEAD')).toBe(result.baseCommit);
    expect(existsSync(join(path, '.git', 'info', 'attributes'))).toBe(false);
    expect(git(path, 'status', '--porcelain')).toBe(before[i]);
    expect(git(path, 'show', ':local.txt')).toBe('staged');
    expect(readFileSync(join(path, 'local.txt'), 'utf8')).toBe('changed');
    expect(existsSync(join(path, 'shop.json'))).toBe(false);
  }
  const columnId = f.serverStore.snapshot(project.projectId).columns.find(c => c.name === 'Executing')!.id;
  const cardId = f.serverStore.createCard({ projectId: project.projectId, title: 'Next', description: '', columnId }).id;
  const deviceId = guest.device.deviceId();
  const { run } = await guest.remote.reserveMemberRun({ ...project, deviceId, cardId, mutationId: randomUUID(), expectedRevision: 0 });
  expect(run.baseCommit).toBe(result.commit);
  await guest.remote.claimMemberRun({ ...project, deviceId, runId: run.id });
}, 90_000);

it('rechecks required reviews on every contributing run at promotion, even after the owner preview', async () => {
  const f = await pair();
  const { serverStore, credential, owner, project: { projectId } } = f;
  const { selection } = await owner.local.overview(f.target);
  const request = { ...f.target, selection, deviceId: owner.device.deviceId() };
  const { proof } = jointResultRequest(serverStore, credential, projectId, true,
    { ...request, action: 'review-base' }) as { proof: string };
  const promote = () => jointResultRequest(serverStore, credential, projectId, true,
    { ...request, action: 'promote-base', proof, expectedRevision: 1 });
  let revision = 0;
  for (const cardId of [f.shop.run.cardId, f.inventory.run.cardId]) {
    const assigned = boardReviewData(serverStore.db, projectId,
      { action: 'assign', role: 'qa', cardIds: [cardId], required: true, revision }, true, f.ownerId);
    const { id, version } = assigned.reviews.find(review => review.cardId === cardId)!;
    expect(promote).toThrow('Pflichtprüfung');
    expect(reviewBaseHistory(serverStore, credential, projectId).entries).toEqual([]);
    revision = boardReviewData(serverStore.db, projectId,
      { action: 'sign', id, version, revision: assigned.revision, confirmed: true }, true, f.ownerId).revision;
  }
  expect(promote()).toMatchObject({ commit: f.result.commit, revision: 2 });
}, 90_000);

it('supports explicit owner-only promotion, but the partner must already have the exact commit locally', async () => {
  const f = await pair();
  const remote = f.guest.remote;
  const requests = vi.spyOn(remote, 'jointResult');
  const { projectId } = f.project;
  const columnId = f.serverStore.snapshot(projectId).columns.find(c => c.name === 'Executing')!.id;
  const cardId = f.serverStore.createCard({ projectId, title: 'Continuation', description: '', columnId }).id;
  setCardRunDependencies(f.serverStore, { cardId, prerequisiteCardIds: [f.shop.run.cardId, f.inventory.run.cardId] });
  const gate = () => teamRunGate(f.serverStore, projectId, cardId, true);
  expect(gate().canStart).toBe(true);
  // Legacy client with no local predecessor preflight. The two verified files are
  // separate until the owner actually promotes the test commit.
  const deviceId = f.guest.device.deviceId();
  const expectedRevision = f.serverStore.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(cardId) as number;
  const reserve = () => remote.reserveMemberRun({ ...f.project, cardId, deviceId, expectedRevision, mutationId: randomUUID() });
  await expect(reserve()).rejects.toThrow('Team data changed.');
  expect(await remote.memberRunForCard({ ...f.project, cardId })).toBeNull();
  await f.owner.local.promoteReviewBase(await f.preview());
  expect(gate().canStart).toBe(true);
  expect(gate().dependencies.map(d => d.runId).sort()).toEqual([f.shop.run.id, f.inventory.run.id].sort());
  expect(f.serverStore.db.prepare('SELECT 1 FROM team_review_base_activations').get()).toBeUndefined();
  await expect(f.setup().useLocalReviewBase(f.local)).rejects.toThrow(reviewBaseMessages.missing);
  expect(f.selected()).toBe(f.other);
  expect(git(f.other, 'rev-parse', 'HEAD')).toBe(f.result.baseCommit);
  // Simulate an existing local object from an independent Git workflow. The app has no transport for it.
  git(f.other, 'fetch', '--no-tags', '--no-write-fetch-head', '--', f.root, f.branch);
  const local = await f.setup().useLocalReviewBase(f.local);
  expect(local).toMatchObject({ ready: true, commit: f.result.commit, revision: 2, localCommit: f.result.commit });
  expect(requests).not.toHaveBeenCalled();
  expect(f.selected()).not.toBe(f.other);
  expect(git(f.other, 'rev-parse', 'HEAD')).toBe(f.result.baseCommit);
  expect(git(f.selected()!, 'rev-parse', 'HEAD')).toBe(f.result.commit);
  expect(git(f.selected()!, 'remote')).toBe('');
  await expect(f.setup().useLocalReviewBase({ ...f.local, expectedRevision: 3 })).rejects.toThrow();
  await expect(f.setup().useLocalReviewBase({ ...f.local, memberId: f.ownerId })).rejects.toThrow();
  const { run } = await reserve();
  expect(run.baseCommit).toBe(f.result.commit);
  await remote.cancelMemberRun({ ...f.project, deviceId, runId: run.id });
  await f.owner.remote.saveTeamAgentBase({ ...f.project, kind: 'commit', expectedRevision: 2, commit: f.result.commit });
  expect(gate().dependencies.map(d => d.detail)).toEqual([TEAM_RUN_WAITING.base, TEAM_RUN_WAITING.base]);
  expect(f.serverStore.db.prepare('SELECT COUNT(*) FROM team_review_base_sources').pluck().get()).toBe(2);
  expect(reviewBaseHistory(f.serverStore, f.credential, projectId).entries.map(row => row.revision)).toEqual([2]);
  f.serverStore.db.prepare('DELETE FROM team_review_base_sources WHERE run_id = ?').run(f.shop.run.id);
  expect(reviewBaseHistory(f.serverStore, f.credential, projectId).entries).toEqual([]);
}, 90_000);

it('refuses a legacy response, a replaced branch, expired approvals and a forgotten device', async () => {
  const f = await pair();
  const { local, remote } = f.owner;
  const request = remote.jointResult.bind(remote);
  const legacy = vi.spyOn(remote, 'jointResult').mockImplementation((scope, input, actor) =>
    request(scope, input.action === 'review-base' ? { action: 'status' } : input, actor));
  await expect(f.preview()).rejects.toThrow(reviewBaseMessages.legacy);
  legacy.mockRestore();
  const expired = await f.preview();
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 121_000);
  try { await expect(local.promoteReviewBase(expired)).rejects.toThrow(); }
  finally { now.mockRestore(); }
  await expect(local.promoteReviewBase(expired)).rejects.toThrow();
  const stale = await f.preview();
  git(f.root, 'branch', '-f', f.branch, f.result.baseCommit);
  await expect(local.promoteReviewBase(stale)).rejects.toThrow();
  await expect(f.preview()).rejects.toThrow();
  git(f.root, 'branch', '-f', f.branch, f.result.commit);
  const preview = await f.preview();
  const changed = vi.spyOn(f.owner.device, 'deviceId').mockReturnValue(randomUUID());
  await expect(local.promoteReviewBase(preview)).rejects.toThrow();
  changed.mockRestore();
  expect(f.selected(f.owner)).toBe(f.root);
  expect((await remote.teamAgentBase(f.project)).commit).toBe(f.result.baseCommit);
  const prompt = await f.preview();
  f.advance(24 * 60 * 60 * 1000);
  await expect(local.promoteReviewBase(prompt)).rejects.toThrow();
  expect(f.selected(f.owner)).toBe(f.root);
}, 90_000);

it('revalidates consent and rejects changed or unconfirmed contribution bytes before a partner can stage', async () => {
  const f = await pair();
  const { remote, local } = f.guest;
  const original = (await f.owner.local.reviewBaseSharing(f.target))!;
  const delayed = { ...f.target, grant: true, expectedRevision: original.revision, seal: original.seal };
  await f.share('guest');
  await f.share('guest', false);
  await expect(f.owner.local.setReviewBaseSharing(delayed)).rejects.toThrow(jointMessage.conflict);
  const guest = await f.share('guest');
  await expect(f.owner.local.setReviewBaseSharing(delayed)).rejects.toThrow(jointMessage.conflict);
  await expect(local.stageReviewBase({ ...f.peer, seal: guest.seal })).rejects.toThrow();
  const current = await f.share('owner');
  await expect(local.stageReviewBase({ ...f.peer, seal: guest.seal })).rejects.toThrow();
  await expect(f.owner.local.stageReviewBase({ ...f.target, seal: current.seal })).rejects.toThrow();
  const changed = vi.spyOn(f.guest.device, 'deviceId').mockReturnValue(randomUUID());
  await expect(local.stageReviewBase({ ...f.peer, seal: current.seal })).rejects.toThrow();
  changed.mockRestore();
  const request = remote.jointResult.bind(remote);
  const tampered = vi.spyOn(remote, 'jointResult').mockImplementation(async (scope, input, actor) => {
    const packet = await request(scope, input, actor);
    if (input.action === 'stage-review-base') {
      const wrong = packet as { contributions: { files: { data: string }[] }[] };
      wrong.contributions[0]!.files[0]!.data = Buffer.from('{"field":"different"}').toString('base64');
    }
    return packet;
  });
  await expect(local.stageReviewBase({ ...f.peer, seal: current.seal })).rejects.toThrow();
  tampered.mockRestore();
  expect(existsSync(join(f.guest.home, 'review-bases'))).toBe(false);
  await local.stageReviewBase({ ...f.peer, seal: current.seal });
  const granted = await f.preview();
  await f.share('guest', false);
  await expect(f.owner.local.promoteReviewBase(granted)).rejects.toThrow();
  const again = await f.share('guest');
  expect(again).toMatchObject({ mine: true, peer: true, staged: false });
  expect(again.seal).not.toBe(current.seal);
  await expect(f.preview()).rejects.toThrow(reviewBaseMessages.pending);
  await local.branchConsent(f.consent(f.inventory, false, 1));
  await expect(local.stageReviewBase({ ...f.peer, seal: again.seal })).rejects.toThrow();
  await local.branchConsent(f.consent(f.inventory, true, 2));
  expect(await local.reviewBaseSharing(f.peer)).toMatchObject({ mine: false, peer: false, staged: false });
  expect(f.selected()).toBe(f.other);
  expect((await remote.teamAgentBase(f.project)).commit).toBe(f.result.baseCommit);
}, 90_000);

it('recovers a lost stage acknowledgement after restart and rejects changes to the candidate including its Git metadata', async () => {
  const f = await pair();
  const remote = f.guest.remote;
  const request = remote.jointResult.bind(remote);
  const lost = vi.spyOn(remote, 'jointResult').mockImplementation(async (scope, input, actor) => {
    const response = await request(scope, input, actor);
    if (input.action === 'review-base-ready') throw Error('No response');
    return response;
  });
  await expect(f.stage()).rejects.toThrow('No response');
  lost.mockRestore();
  const sharing = await f.guest.service().reviewBaseSharing(f.peer);
  expect(sharing?.staged).toBe(true);
  await expect(f.guest.local.stageReviewBase({ ...f.peer, seal: sharing!.seal })).rejects.toThrow();
  await f.owner.local.promoteReviewBase(await f.preview());
  const parent = join(f.guest.home, 'review-bases');
  const folders = readdirSync(parent);
  expect(folders).toHaveLength(1);
  // Windows can expose the same temporary profile through a short (8.3) path.
  // The selected checkout must be the canonical path of the one staged folder.
  const root = realpathSync.native(join(parent, folders[0]!));
  for (const file of [join(root, 'shop.json'), join(root, '.git', 'config')]) {
    const saved = readFileSync(file);
    writeFileSync(file, 'changed');
    await expect(f.setup().useLocalReviewBase(f.local)).rejects.toThrow();
    expect(f.selected()).toBe(f.other);
    expect(readFileSync(file, 'utf8')).toBe('changed');
    writeFileSync(file, saved);
  }
  expect((await f.setup().useLocalReviewBase(f.local)).ready).toBe(true);
  expect(f.selected()).toBe(root);
}, 90_000);

it('carries only the ordered A and B through to C and D, preserving transitive checks and revoking a changed role', async () => {
  const f = await pair(true);
  const { project, serverStore, owner } = f;
  const { projectId } = project;
  const columnId = serverStore.snapshot(projectId).columns.find(c => c.name === 'Executing')!.id;
  const create = (title: string, prerequisiteCardIds: string[] = []) => {
    const cardId = serverStore.createCard({ projectId, title, description: '', columnId }).id;
    if (prerequisiteCardIds.length) setCardRunDependencies(serverStore, { cardId, prerequisiteCardIds });
    return cardId;
  };
  const gate = (cardId: string) => teamRunGate(serverStore, projectId, cardId, true);
  const finish = async (cardId: string, expectedRevision = 1) => {
    const deviceId = owner.device.deviceId();
    const { run } = await owner.remote.reserveMemberRun({ ...project, deviceId, cardId, mutationId: randomUUID(), expectedRevision });
    const target = { ...project, deviceId, runId: run.id };
    await owner.remote.claimMemberRun(target);
    await owner.remote.reportMemberRun({ ...target, state: 'running' });
    await owner.remote.reportMemberRun({ ...target, state: 'succeeded', exitCode: 0, changedPaths: ['result.json'] });
    return run;
  };
  const unrelated = await finish(create('Other work'), 0);
  const unrelatedChild = create('Independent successor', [unrelated.cardId]);
  expect(gate(unrelatedChild).canStart).toBe(true);
  const a = f.shop.run, b = f.inventory.run;
  const edges = serverStore.db.prepare('SELECT predecessor_id FROM team_member_prerequisites WHERE run_id = ?');
  expect(edges.pluck().all(b.id)).toEqual([a.id]);
  const c = create('C', [a.cardId, b.cardId]);
  const d = create('D', [c]);
  expect(gate(c).canStart).toBe(true);
  expect(gate(d).canStart).toBe(false);
  // This pair shared the files explicitly without a manager file check.
  await expect(owner.remote.reserveMemberRun({ ...project, deviceId: owner.device.deviceId(), cardId: c,
    mutationId: randomUUID(), expectedRevision: 1 })).rejects.toThrow('Team data changed.');
  expect(await owner.remote.memberRunForCard({ ...project, cardId: c })).toBeNull();
  await f.stage();
  await owner.local.promoteReviewBase(await f.preview());
  expect(gate(unrelatedChild).dependencies[0]?.detail).toBe(TEAM_RUN_WAITING.base);
  expect(gate(c).canStart).toBe(true);
  const runC = await finish(c);
  expect(runC.baseCommit).toBe(f.result.commit);
  expect(edges.pluck().all(runC.id).sort()).toEqual([a.id, b.id].sort());
  expect(hasSupersededInput(serverStore.db, runC.id)).toBe(false);
  expect(gate(d).canStart).toBe(true);
  // C reported result.json after the promotion. The A+B receipt cannot cover this new file.
  const bound = create('Workflow successor', [c]);
  const flow = serverStore.createWorkflow({ projectId, name: 'Local route', cardIds: [bound],
    steps: [{ id: randomUUID(), columnId, agentId: null, requireApproval: false }] });
  serverStore.setWorkflowState(flow.id, 'done');
  await expect(owner.remote.reserveMemberRun({ ...project, deviceId: owner.device.deviceId(), cardId: bound,
    mutationId: randomUUID(), expectedRevision: 1 })).rejects.toThrow('Team data changed.');
  expect(await owner.remote.memberRunForCard({ ...project, cardId: bound })).toBeNull();
  // An unbound direct run remains possible. Its success proves the order of the links only.
  const runD = await finish(d);
  expect(hasSupersededInput(serverStore.db, runD.id)).toBe(false);
  expect(serverStore.db.prepare('SELECT run_id FROM team_review_base_sources').pluck().all().sort()).toEqual([a.id, b.id].sort());

  // Becoming an admin conveys start permission, but does not restore the former role's proof or its stage.
  changeTeamMemberRole(serverStore.db, { credential: f.credential, memberId: f.guestId, role: 'admin',
    expectedRevision: 0, mutationId: randomUUID() });
  await expect(f.setup().useLocalReviewBase(f.local)).rejects.toThrow();
  expect(f.selected()).toBe(f.other);
  expect(gate(c).canStart).toBe(false);
  expect(gate(d).canStart).toBe(false);
  expect(hasSupersededInput(serverStore.db, runD.id)).toBe(true);
}, 90_000);

it('refuses active and paused projects, unbound original runs and a late change to either approved contribution', async () => {
  const f = await pair();
  const { owner, serverStore, project } = f;
  const { projectId } = project;
  const { db } = serverStore;
  const columnId = serverStore.snapshot(projectId).columns.find(c => c.name === 'Executing')!.id;
  const cardId = serverStore.createCard({ projectId, title: 'Busy', description: '', columnId }).id;
  const deviceId = owner.device.deviceId();
  const active = await f.preview();
  const { run } = await owner.remote.reserveMemberRun({ ...project, deviceId, cardId, mutationId: randomUUID(), expectedRevision: 0 });
  await expect(owner.local.promoteReviewBase(active)).rejects.toThrow(reviewBaseMessages.active);
  expect(reviewBaseHistory(serverStore, f.credential, projectId).entries).toEqual([]);
  expect(f.selected(owner)).toBe(f.root);
  expect(readdirSync(join(owner.home, 'review-bases'))).toEqual([]);
  expect(db.prepare('SELECT 1 FROM team_review_base_sources').get()).toBeUndefined();
  await owner.remote.claimMemberRun({ ...project, deviceId, runId: run.id });
  await owner.remote.reportMemberRun({ ...project, deviceId, runId: run.id, state: 'running' });
  await owner.remote.reportMemberRun({ ...project, deviceId, runId: run.id, state: 'succeeded', exitCode: 0, changedPaths: ['other.txt'] });

  const granted = await f.share('owner');
  setProjectRunPause(serverStore, { projectId, paused: true });
  await expect(f.preview()).rejects.toThrow();
  expect(await owner.local.setReviewBaseSharing({ ...f.target, grant: false, seal: granted.seal,
    expectedRevision: granted.revision })).toMatchObject({ mine: false });
  setProjectRunPause(serverStore, { projectId, paused: false });
  const a = f.shop.run.id;
  const approved = await f.preview();
  const request = owner.remote.jointResult.bind(owner.remote);
  const tamper = vi.spyOn(owner.remote, 'jointResult').mockImplementation((scope, input, actor) => {
    if (input.action === 'promote-base') db.prepare("UPDATE team_joint_contributions SET files_json = '[]' WHERE run_id = ?").run(a);
    return request(scope, input, actor);
  });
  await expect(owner.local.promoteReviewBase(approved)).rejects.toThrow();
  expect(tamper.mock.calls.some(([, input]) => input.action === 'promote-base')).toBe(true);
  tamper.mockRestore();
  expect((await owner.remote.teamAgentBase(project)).commit).toBe(f.result.baseCommit);
  expect(f.selected(owner)).toBe(f.root);
  expect(db.prepare('SELECT 1 FROM team_review_base_sources').get()).toBeUndefined();
  db.prepare("DELETE FROM team_member_run_events WHERE run_id = ? AND kind = 'running'").run(a);
  await expect(f.preview()).rejects.toThrow();
}, 90_000);

it('does not trust an ambiguous promotion response, can recover from the local branch and blocks an edited predecessor', async () => {
  const f = await pair();
  const { project, owner, serverStore } = f;
  const request = owner.remote.jointResult.bind(owner.remote);
  const stale = vi.spyOn(owner.remote, 'jointResult').mockImplementation(async (scope, input, actor) => {
    const response = await request(scope, input, actor);
    if (input.action === 'promote-base') return { ...(response as object), revision: 1 };
    return response;
  });
  const approve = await f.preview();
  await expect(owner.local.promoteReviewBase(approve)).rejects.toThrow(reviewBaseMessages.unconfirmed);
  expect(f.selected(owner)).toBe(f.root);
  expect(readdirSync(join(owner.home, 'review-bases'))).toEqual([]);
  expect(git(f.root, 'rev-parse', 'HEAD')).toBe(f.result.baseCommit);
  await expect(owner.local.promoteReviewBase(approve)).rejects.toThrow();
  expect(stale.mock.calls.filter(([, input]) => input.action === 'promote-base')).toHaveLength(1);
  stale.mockRestore();
  const recovered = await f.setup(owner).useLocalReviewBase({ ...f.local, memberId: f.ownerId });
  expect(recovered).toMatchObject({ ready: true, commit: f.result.commit, revision: 2 });
  const { projectId } = project;
  const columnId = serverStore.snapshot(projectId).columns.find(c => c.name === 'Executing')!.id;
  const cardId = serverStore.createCard({ projectId, title: 'C', columnId, description: '' }).id;
  setCardRunDependencies(serverStore, { cardId, prerequisiteCardIds: [f.shop.run.cardId] });
  expect(teamRunGate(serverStore, projectId, cardId, true).canStart).toBe(true);
  serverStore.updateCard({ id: f.shop.run.cardId, title: 'New requirements' });
  expect(teamRunGate(serverStore, projectId, cardId, true).canStart).toBe(false);
}, 90_000);

it('invalidates transfer permission on revocation and cannot restore a previous stage by regranting', async () => {
  const f = await pair();
  const { owner, guest, project } = f;
  const start = (grant: boolean) => owner.remote.setTeamAgentStart({ ...project, memberId: f.guestId, grant,
    expectedRoleRevision: 0, expectedCanStartAgent: !grant });
  const first = await f.share('owner');
  const second = await f.share('guest');
  await start(false);
  await expect(f.preview()).rejects.toThrow();
  await start(true);
  const reset = await owner.local.reviewBaseSharing(f.target);
  expect(reset).toMatchObject({ mine: false, peer: false, staged: false });
  expect(reset!.seal).not.toBe(first.seal);
  await expect(guest.local.stageReviewBase({ ...f.peer, seal: second.seal })).rejects.toThrow();
  await f.stage();
  await owner.local.promoteReviewBase(await f.preview());
  await start(false);
  await start(true);
  await expect(f.setup().useLocalReviewBase(f.local)).rejects.toThrow();
  expect(f.selected()).toBe(f.other);
  expect(f.serverStore.db.prepare('SELECT 1 FROM team_review_base_activations').get()).toBeUndefined();
  expect(f.serverStore.db.prepare('SELECT COUNT(*) FROM team_review_base_sources').pluck().get()).toBe(2);
}, 90_000);

it('limits history to twenty complete adoptions, without manufacturing dates for older source-only records', async () => {
  const f = await fixture(false);
  const { db } = f.serverStore;
  const { projectId } = f.project;
  // Seed the historical receipts directly so this pagination check needs no additional Git processes.
  const source = db.prepare(`INSERT INTO team_member_runs
    (id, workspace_id, project_id, card_id, actor_id, device_id, mutation_id, card_revision, base_commit,
     base_revision, card_title, card_brief, state, created_at, expires_at, updated_at, exit_code)
    SELECT ?, workspace_id, project_id, card_id, actor_id, device_id, ?, card_revision, ?, ?, card_title, card_brief,
      state, created_at, expires_at, updated_at, exit_code FROM team_member_runs WHERE id = ?`);
  const hash = (n: number) => n.toString(16).padStart(40, '0');
  const originalSources = new Map<string, string>();
  db.transaction(() => {
    for (let revision = 2; revision <= 23; revision++) {
      for (const run of [f.shop.run, f.inventory.run]) {
        const id = randomUUID();
        originalSources.set(revision + ':' + run.cardId, id);
        source.run(id, randomUUID(), hash(revision - 1), revision - 1, run.id);
        db.prepare(`INSERT INTO team_member_start_scopes (run_id, role_revision, group_id, group_revision)
          SELECT ?, role_revision, group_id, group_revision FROM team_member_start_scopes WHERE run_id = ?`).run(id, run.id);
        db.prepare('INSERT INTO team_review_base_sources VALUES (?,?,?,?,?,?,?,?)')
          .run(projectId, revision, hash(revision), revision - 1, hash(revision - 1), id, f.request.groupId, f.request.revision);
      }
      if (revision !== 23) db.prepare('INSERT INTO team_review_base_history VALUES (?,?,?,?,?)')
        .run(projectId, revision, hash(revision), new Date(1_700_000_000_000 + revision * 1000).toISOString(), 2);
    }
  })();
  const read = () => reviewBaseHistory(f.serverStore, f.credential, projectId);
  const first = read();
  expect(first.truncated).toBe(true);
  for (const entry of first.entries) {
    expect(entry.groupId).toBe(f.request.groupId);
    expect(entry.groupRevision).toBe(f.request.revision);
    expect(new Set(entry.sources.map(s => s.runId)).size).toBe(2);
    for (const { cardId, runId } of entry.sources)
      expect(runId).toBe(originalSources.get(entry.revision + ':' + cardId));
  }
  expect(await f.guest.remote.reviewBaseHistory({ ...f.project, expectedMemberId: f.guestId })).toEqual(first);
  expect(first.entries.map(entry => entry.revision)).toEqual(Array.from({ length: 20 }, (_, i) => 22 - i));
  db.prepare('DELETE FROM team_review_base_history WHERE project_id = ? AND base_revision = 22').run(projectId);
  expect(read().truncated).toBe(false);
  expect(read().entries.at(-1)?.revision).toBe(2);
});
