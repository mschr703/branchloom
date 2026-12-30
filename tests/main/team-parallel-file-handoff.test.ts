import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it, onTestFinished } from 'vitest';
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
it('keeps the other card and its local drafts intact when two people deliver the same path before a restart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bl-race-'));
  const databases: Database.Database[] = [];
  onTestFinished(() => {
    for (const db of databases) if (db.open) db.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const seed = join(root, 'seed');
  mkdirSync(seed);
  git(seed, 'init', '-q', '--initial-branch=main', '--template=');
  writeFileSync(join(seed, file), 'Seven');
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
    expect((await sharing.send({ ...task, transferId })).manifest).toEqual(manifest);
    return { work, manifest, input: { ...f.scope(), cardId, transferId } };
  }

  const a = await send(first, f.card, 'Eight');
  const before = await lead.adoption.look(a.input);
  expect(before.correction).not.toHaveProperty('impact');
  const b = await send(peer, second, 'Central');
  const other = await lead.adoption.look(b.input);
  expect(other.files.map(item => item.path)).toEqual([file]);
  const approve = { confirm: true as const, untested: true };
  const stale = { ...b.input, ...approve, token: other.token, correction: other.correction! };

  // After sending, the second author keeps working on the same file.
  const selected = peer.checkout();
  writeFileSync(join(b.work, file), 'Central station');
  git(b.work, 'add', '--', file);
  writeFileSync(join(b.work, file), 'Central station, north exit');
  writeFileSync(join(b.work, 'private.txt'), 'Ask about signs');
  const original = drafts(b.work);
  expect(original).toMatchObject({ commit: b.manifest.headCommit, sent: 'Central', staged: 'Central station',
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
  expect(drafts(b.work)).toEqual(original);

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
  expect(read(lead.checkout(), file)).toBe('Eight');

  // The stale owner's preview may neither overwrite A nor resurrect B as an accepted input.
  await expect(lead.adoption.adopt(stale)).rejects.toThrow(reviewBaseMessages.changed);
  expect((await lead.remote.inspectMemberCorrection(b.input)).receipt)
    .toMatchObject({ decision: null, outdated: true, manifest: b.manifest });
  expect((await lead.adoption.look(a.input)).adopted).toBe(true);
  const local = await previewConnectedTeamResult(peer.remote, peer.device.deviceId(), peer.worktreeBase, {
    ...f.scope(admin), cardId: second, runId: b.manifest.runId });
  expect(local.headCommit).toBe(b.manifest.headCommit);
  expect(local.open?.paths.slice().sort()).toEqual(['private.txt', file]);
  expect(drafts(b.work)).toEqual(original);
  expect(await peer.remote.memberResults(f.scope(admin))).toMatchObject([
    { manifest: b.manifest, decision: null, outdated: true },
  ]);
  expect(await lead.remote.teamAgentBase(f.scope())).toMatchObject({ revision: 2, commit });
  const { cards } = await lead.remote.board(f.scope());
  expect(cards.find(item => item.id === routeCheck)?.runGate).toMatchObject({ canStart: true,
    dependencies: [{ runId: a.manifest.runId }] });
  expect(cards.find(item => item.id === stationCheck)?.runGate).toMatchObject({ canStart: false,
    dependencies: [{ runId: null, status: 'blocked' }] });
}, 600_000);
