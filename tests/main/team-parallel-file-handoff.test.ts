import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it, onTestFinished, vi } from 'vitest';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { TeamAgentSetupService } from '../../src/main/team-agent-setup-service';
import { makeReviewCheckout, reviewCheckoutPath } from '../../src/main/team-joint-checkout';
import { TeamMemberBundleOutboxStore } from '../../src/main/team-member-bundle-outbox';
import { memberGitEnvironment } from '../../src/main/team-member-content-scan';
import { TeamMemberDevice, memberWorktreeDestination } from '../../src/main/team-member-device';
import { previewConnectedTeamResult } from '../../src/main/team-member-result-preview';
import { TeamMemberResultSharing } from '../../src/main/team-member-result-sharing';
import { RESULT_MOVED, TeamResultAdoption } from '../../src/main/team-result-adoption';
import { claimTeamMemberRun, reportTeamMemberRun, reserveTeamMemberRun, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { reviewBaseMessages } from '../../src/shared/team-review-base';
import { StudioStore } from '../../src/main/store';
import { readOwnReplay } from '../../src/main/team-replay-selection';
import { previewMemberStart } from '../../src/main/team-start-preview';
import { runTeamMemberWorker } from '../../src/main/team-member-worker';
import { hostedProject } from './agent-context-fixture';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Example',
  '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgSign=false', '-c', 'core.autocrlf=false', ...args],
  { cwd, env: memberGitEnvironment(), encoding: 'utf8', windowsHide: true }).trim();
const storage = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(value),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString(), shouldReEncrypt: false }),
};
const file = 'stops.txt';
const read = (dir: string, name: string) => readFileSync(join(dir, name), 'utf8');

// Check three distinct versions of the same file, plus a note that has never been staged.
function drafts(dir: string) {
  return {
    commit: git(dir, 'rev-parse', 'HEAD'),
    sent: git(dir, 'show', 'HEAD:' + file),
    staged: git(dir, 'show', ':' + file),
    open: read(dir, file),
    note: read(dir, 'private.txt'),
    status: git(dir, 'status', '--porcelain', '-z'),
  };
}

// The coordinator uses HTTP and SQLite. Each worker has a separate Git object store,
// device and outbox. Only the worker reports and operating system key store are synthetic.
async function parallel(initial: string, mode: 'drafts' | 'combine') {
  const root = mkdtempSync(join(tmpdir(), 'bl-race-'));
  const databases: Database.Database[] = [];
  onTestFinished(() => {
    for (const db of databases) if (db.open) db.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const seed = join(root, 'seed');
  mkdirSync(seed);
  git(seed, 'init', '-q', '--initial-branch=main', '--template=');
  writeFileSync(join(seed, file), initial);
  git(seed, 'add', '--', file);
  git(seed, 'commit', '-qm', 'Starting route');
  const baseCommit = git(seed, 'rev-parse', 'HEAD');
  const f = await hostedProject(baseCommit, undefined, 'corrections');
  const { workspaceId, projectId, owner, developer, admin } = f;
  const second = f.create('Station names');
  const routeCheck = f.create('Check route'), stationCheck = f.create('Check names');
  setCardRunDependencies(f.store, { cardId: routeCheck, prerequisiteCardIds: [f.card] });
  setCardRunDependencies(f.store, { cardId: stationCheck, prerequisiteCardIds: [second] });

  function profile(member: typeof owner) {
    const home = join(root, member === owner ? 'o' : member === developer ? 'a' : 'b');
    const worktreeBase = join(home, 'worktrees');
    mkdirSync(home, { recursive: true });
    const db = new Database(join(home, 'device.sqlite'));
    databases.push(db);
    const device = new TeamMemberDevice(db), remote = f.client(member);
    const checkout = () => device.checkout(workspaceId, projectId, member.id)!;
    const adoption = new TeamResultAdoption({ appDataDirectory: home, worktreeBase, device, db, remote,
      busy: () => false, occupied: () => false });
    return { member, home, db, worktreeBase, device, remote, checkout, adoption };
  }
  const first = profile(developer);
  let lead = profile(owner), peer = profile(admin);
  for (const p of [lead, first, peer]) {
    const path = await reviewCheckoutPath(p.home, await makeReviewCheckout(p.home, seed, baseCommit));
    p.device.setCheckout(workspaceId, projectId, p.member.id, path);
  }

  async function send(p: ReturnType<typeof profile>, cardId: string, text: string) {
    const { member, device, remote, worktreeBase, home } = p;
    setTeamCapabilityGrant(f.store.db, owner.credential, projectId, member.id, 'share_result', true);
    const at = { credential: member.credential, projectId, deviceId: device.deviceId() };
    const { run } = reserveTeamMemberRun(f.store, { ...at, cardId, expectedRevision: f.revision(cardId),
      mutationId: randomUUID() }, new Date(), true);
    expect(run.baseCommit).toBe(baseCommit);
    const runId = run.id;
    expect(claimTeamMemberRun(f.store, { ...at, runId }, true).claimed).toBe(true);
    reportTeamMemberRun(f.store, { ...at, runId, state: 'running' });
    const work = memberWorktreeDestination(worktreeBase, projectId, runId);
    mkdirSync(join(work, '..'), { recursive: true });
    git(p.checkout(), 'worktree', 'add', '-q', '-b', 'branchloom/member-' + runId, work, baseCommit);
    writeFileSync(join(work, file), text);
    git(work, 'commit', '-qam', 'Update route');
    const headCommit = git(work, 'rev-parse', 'HEAD');
    reportTeamMemberRun(f.store, { ...at, runId, state: 'succeeded', exitCode: 0, changedPaths: [file] });
    const sharing = new TeamMemberResultSharing({ device, remote, worktreeBase, appDataDirectory: home,
      connections: { get: async () => ({ workspaceId, memberId: member.id }) } as never,
      outbox: new TeamMemberBundleOutboxStore(home, storage) });
    const task = { workspaceId, projectId, cardId, runId };
    const manifest = await sharing.prepare({ ...task, confirmedHeadCommit: headCommit });
    expect(manifest).toMatchObject({ headCommit, baseCommit, changedPaths: [file] });
    const { transferId } = manifest;
    expect((await sharing.send({ ...task, transferId,
      ...(mode === 'combine' && p === first && { allowOwnerShare: true as const }) })).manifest).toEqual(manifest);
    return { work, manifest, input: { ...f.scope(), cardId, transferId } };
  }

  const firstText = initial.replace('Seven', 'Eight'), secondText = initial.replace('South', 'Central');
  const a = await send(first, f.card, firstText);
  const before = await lead.adoption.look(a.input);
  expect(before.correction).not.toHaveProperty('impact');
  const b = await send(peer, second, mode === 'combine' ? secondText : 'Central');
  const other = await lead.adoption.look(b.input);
  expect(other.files.map(item => item.path)).toEqual([file]);
  const approve = { confirm: true as const, untested: true };
  const stale = { ...b.input, ...approve, token: other.token, correction: other.correction! };

  // After sending, the second author keeps working on the same file.
  const selected = peer.checkout();
  if (mode === 'drafts') {
    writeFileSync(join(b.work, file), 'Central station');
    git(b.work, 'add', '--', file);
    writeFileSync(join(b.work, file), 'Central station, north exit');
    writeFileSync(join(b.work, 'private.txt'), 'Ask about signs');
  }
  const original = mode === 'drafts' ? drafts(b.work) : null;
  if (original) expect(original).toMatchObject({ commit: b.manifest.headCommit, sent: 'Central', staged: 'Central station',
    open: 'Central station, north exit', note: 'Ask about signs' });

  // Arrival of B invalidates the first owner's review. The next one must identify the displaced card.
  await expect(lead.adoption.adopt({ ...a.input, ...approve, token: before.token, correction: before.correction! }))
    .rejects.toThrow(RESULT_MOVED);
  expect(await lead.remote.teamAgentBase(f.scope())).toMatchObject({ revision: 1, commit: baseCommit });
  const updated = await lead.adoption.look(a.input);
  expect(updated.token).not.toBe(before.token);
  expect(updated.correction?.impact).toMatchObject({ count: 1, titles: ['Station names'] });
  const commit = a.manifest.headCommit;
  await expect(lead.adoption.adopt({ ...a.input, ...approve, token: updated.token, correction: updated.correction! }))
    .resolves.toMatchObject({ revision: 2, commit });
  if (original) expect(drafts(b.work)).toEqual(original);

  for (const p of [lead, first, peer]) p.db.close();
  await f.restart();
  lead = profile(owner);
  peer = profile(admin);
  expect(peer.checkout()).toBe(selected);
  expect(peer.device.deviceId()).toBe(b.manifest.deviceId);
  const setup = new TeamAgentSetupService(lead.remote, lead.device, lead.home, async () => null, lead.db);
  const pick = { workspaceId, projectId, memberId: owner.id, commit, expectedRevision: 2,
    expectedCheckout: { path: lead.checkout(), head: baseCommit }, confirmed: true as const };
  // Restart can change the loopback address. Only a fresh preview of the already
  // accepted package may prepare the owner's copy for the new connection.
  const current = await lead.adoption.look(a.input);
  expect(current.adopted).toBe(true);
  if (!(await setup.read(f.scope())).correctionReady) {
    await expect(setup.useLocalReviewBase(pick)).rejects.toThrow(reviewBaseMessages.missing);
    await lead.adoption.adopt({ ...a.input, ...approve, prepareOnly: true,
      token: current.token, correction: current.correction! });
  }
  expect((await setup.useLocalReviewBase(pick)).ready).toBe(true);
  expect(read(lead.checkout(), file)).toBe(firstText);

  // The stale owner's preview may neither overwrite A nor resurrect B as an accepted input.
  await expect(lead.adoption.adopt(stale)).rejects.toThrow(reviewBaseMessages.changed);
  expect((await lead.remote.inspectMemberCorrection(b.input)).receipt)
    .toMatchObject({ decision: null, outdated: true, manifest: b.manifest });
  expect((await lead.adoption.look(a.input)).adopted).toBe(true);
  const local = await previewConnectedTeamResult(peer.remote, peer.device.deviceId(), peer.worktreeBase, {
    ...f.scope(admin), cardId: second, runId: b.manifest.runId });
  expect(local.headCommit).toBe(b.manifest.headCommit);
  if (original) {
    expect(local.open?.paths.slice().sort()).toEqual(['private.txt', file]);
    expect(drafts(b.work)).toEqual(original);
  }
  expect(await peer.remote.memberResults(f.scope(admin))).toMatchObject([
    { manifest: b.manifest, decision: null, outdated: true },
  ]);
  expect(await lead.remote.teamAgentBase(f.scope())).toMatchObject({ revision: 2, commit });
  const { cards } = await lead.remote.board(f.scope());
  expect(cards.find(item => item.id === routeCheck)?.runGate).toMatchObject({ canStart: true,
    dependencies: [{ runId: a.manifest.runId }] });
  expect(cards.find(item => item.id === stationCheck)?.runGate).toMatchObject({ canStart: false,
    dependencies: [{ runId: null, status: 'blocked' }] });
  return { root, peer, lead, f, second, routeCheck, stationCheck, commit, transferId: a.manifest.transferId, b, firstText, secondText, approve };
}

it('keeps the other card and its local drafts intact when two people deliver the same path before a restart', async () => {
  await parallel('Seven', 'drafts');
}, 600_000);

it.each([true, false])('previews, starts, resubmits and accepts the second contribution without switching the checkout (local only: %s)', async localOnly => {
  const { root, peer, lead, f, second, routeCheck, stationCheck, commit, transferId, b, firstText, secondText, approve } =
    await parallel('Seven\nPlatform\nLine\nStop\nSouth\n', 'combine');
  const { member, remote, device, worktreeBase, home } = peer;
  const grant = { ...f.scope(), transferId, expectedRevision: 2, commit };
  const entry = (await lead.remote.manageOwnerCopy({ ...grant, action: 'list' })).members.find(row => row.memberId === member.id)!;
  await lead.remote.manageOwnerCopy({ ...grant, action: 'allow', confirmed: true, memberId: member.id, token: entry.token });
  const scope = f.scope(member);
  const setup = new TeamAgentSetupService(remote, device, home, async () => null, peer.db, undefined,
    (target, approved, source) => peer.adoption.importApproved(target, approved, source));
  const offer = await setup.read(scope);
  const old = peer.checkout();
  writeFileSync(join(old, 'notes.txt'), 'personal');
  const ready = await setup.fetchShared({ ...scope, grantId: offer.incomingCorrection!.grantId, packetTarget: offer.packetTarget });
  expect(ready.ready).toBe(true);
  expect(read(old, 'notes.txt')).toBe('personal');
  let local = new StudioStore(join(root, 'profile.sqlite'));
  const check = join(root, 'check.cjs'), combined = firstText.replace('South', 'Central');
  // A real child process verifies the exact file on arrival and contributes no changes of its own.
  const marker = join(root, 'invoked.txt');
  writeFileSync(check, "require('node:fs').writeFileSync(" + JSON.stringify(marker) + ",'started');if(require('node:fs').readFileSync('stops.txt','utf8').replace(/\\r\\n/g,'\\n')!==" + JSON.stringify(combined) + ")process.exit(7);");
  const agent = local.saveAgent({ name: 'Check the route', command: process.execPath, args: [check, '{prompt}'], enabled: true, kind: 'custom', model: null });
  const request = { ...scope, ...(localOnly && { replayOnly: true as const }), cardId: second, expectedRevision: f.revision(second), agentId: agent.id, replayRunId: b.manifest.runId };
  const sharing = new TeamMemberResultSharing({ device, remote, worktreeBase, appDataDirectory: home,
    connections: { get: async () => ({ workspaceId: f.workspaceId, memberId: member.id }) } as never,
    outbox: new TeamMemberBundleOutboxStore(home, storage) });
  const readReplay = readOwnReplay(request, remote, worktreeBase, device.deviceId(), target => sharing.pending(target))!;
  const preview = () => previewMemberStart(local, remote, request, async () => undefined, async () => peer.checkout(),
    undefined, undefined, undefined, undefined, readReplay);
  try {
    const view = await preview();
    if (localOnly) {
      const other = { ...request, replayOnly: undefined };
      const withModel = await previewMemberStart(local, remote, other, async () => undefined, async () => peer.checkout(),
        undefined, undefined, undefined, undefined, readOwnReplay(other, remote, worktreeBase, device.deviceId(), target => sharing.pending(target)));
      expect(withModel?.memberTask).not.toBe(view?.memberTask);
    }
    expect(view?.replay).toEqual({ status: 'ready', files: [{ path: file, combined: true, before: firstText, after: combined }] });
    expect(view?.memberTask).toMatch(/^[a-f0-9]{64}$/);
    const launch = (expectedMemberTask = view!.memberTask, signal?: AbortSignal) => runTeamMemberWorker({ ...request, signal, mutationId: randomUUID(), deviceId: device.deviceId(), checkoutPath: peer.checkout(),
      worktreeBase, agent, remote, readReplay, expectedMemberTask });
    writeFileSync(join(b.work, file), firstText.replace('Eight', 'Nine'));
    expect((await preview())?.replay).toEqual({ status: 'conflict', paths: [file] });
    await expect(launch()).rejects.toThrow();
    writeFileSync(join(b.work, file), secondText.replace('Central', 'East'));
    await expect(launch()).rejects.toThrow();
    writeFileSync(join(b.work, file), secondText);
    expect((await remote.memberRunForCard(request))?.id).toBe(b.manifest.runId);
    // Cancel after a successful reservation has already hidden the original result.
    const stop = new AbortController(), reserve = remote.reserveMemberRun.bind(remote);
    const attempt = vi.spyOn(remote, 'reserveMemberRun').mockImplementationOnce(async input => {
      const reserved = await reserve(input);
      stop.abort();
      return reserved;
    });
    try { await expect(launch(view!.memberTask, stop.signal)).rejects.toThrow(); }
    finally { attempt.mockRestore(); }
    expect(await remote.memberRunForCard(request)).toMatchObject({ state: 'cancelled' });
    local.close();
    await f.restart();
    local = new StudioStore(join(root, 'profile.sqlite'));
    expect(await remote.memberRunForCard(request)).toMatchObject({ state: 'cancelled', replaySource: { runId: b.manifest.runId } });
    expect(await lead.remote.memberRunForCard({ ...f.scope(), cardId: second })).not.toHaveProperty('replaySource');
    const fresh = await preview();
    expect(fresh?.replay).toEqual(view?.replay);
    expect(fresh?.memberTask).not.toBe(view!.memberTask);
    await expect(launch()).rejects.toThrow();
    const result = await launch(fresh!.memberTask);
    expect(result).toMatchObject({ state: 'succeeded', exitCode: 0, changedPaths: [file] });
    expect(existsSync(marker)).toBe(!localOnly);
    const reported = await remote.memberRunForCard(request);
    if (localOnly) {
      expect(reported?.replayOnly).toBe(true);
      expect(reported?.agent).toBeUndefined();
    } else expect(reported?.replayOnly).toBeUndefined();
    const target = { workspaceId: f.workspaceId, projectId: f.projectId, cardId: second, runId: result.runId };
    const seen = await previewConnectedTeamResult(remote, device.deviceId(), worktreeBase, target);
    expect(seen.baseCommit).toBe(commit);
    const next = await sharing.prepare({ ...target, confirmedHeadCommit: seen.headCommit, confirmedOpen: seen.open!.seen });
    await sharing.send({ ...target, transferId: next.transferId });
    const confirmation = { ...f.scope(), cardId: second, transferId: next.transferId };
    const current = await lead.adoption.look(confirmation);
    expect(current.canContinue).toBe(true);
    await expect(lead.adoption.adopt({ ...confirmation, ...approve, token: current.token, correction: current.correction!,
      continuationDecision: 'continue' }))
      .resolves.toMatchObject({ revision: 3, commit: next.headCommit });
    const { cards } = await lead.remote.board(f.scope());
    for (const id of [stationCheck, routeCheck]) expect(cards.find(item => item.id === id)?.runGate?.canStart).toBe(true);
    expect(git(result.worktreePath, 'show', next.headCommit + ':' + file)).toBe(combined.trim());
    expect(read(b.work, file)).toBe(secondText);
    expect(read(old, 'notes.txt')).toBe('personal');
    expect(read(lead.checkout(), file)).toBe(firstText);
  } finally { local.close(); }
}, 600_000);
