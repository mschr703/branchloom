import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { beforeEach, expect, it, onTestFinished } from 'vitest';
import { TeamMemberDevice, memberWorktreeDestination } from '../../src/main/team-member-device';
import { TeamMemberBundleOutboxStore } from '../../src/main/team-member-bundle-outbox';
import { TeamMemberResultSharing } from '../../src/main/team-member-result-sharing';
import { jointMessage } from '../../src/shared/team-joint-messages';
import { CORRECTION_UNKNOWN } from '../../src/shared/team-result-adoption';
import { reviewBaseMessages } from '../../src/shared/team-review-base';
import { TeamResultAdoption, RESULT_MOVED, RESULT_NO_TEST } from '../../src/main/team-result-adoption';
import { TeamAgentSetupService } from '../../src/main/team-agent-setup-service';
import { makeReviewCheckout, reviewCheckoutPath } from '../../src/main/team-joint-checkout';
import { claimTeamMemberRun, reportTeamMemberRun, reserveTeamMemberRun,
  setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { hostedProject } from './agent-context-fixture';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Example', '-c',
  'user.email=test@example.invalid', '-c', 'commit.gpgSign=false', ...args], { cwd, encoding: 'utf8', windowsHide: true }).trim();
const read = (root: string, name: string) => readFileSync(join(root, name), 'utf8');
const syntheticStorage = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(value),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString(), shouldReEncrypt: false }),
};

/** Two independent Git object stores, a real HTTP coordinator and persistent device selections.
 * Only the worker and the operating system's key store are simulated. */
async function sendFromMember() {
  const root = mkdtempSync(join(tmpdir(), 'bl-fix-')), dbs: Database.Database[] = [];
  onTestFinished(() => {
    for (const db of dbs) if (db.open) db.close();
    rmSync(root, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 });
  });
  const seed = join(root, 'seed');
  mkdirSync(seed);
  git(seed, 'init', '-q', '--initial-branch=main', '--template=');
  writeFileSync(join(seed, 'map.txt'), 'seven');
  git(seed, 'add', '--', 'map.txt');
  git(seed, 'commit', '-qm', 'Shared route');
  const baseCommit = git(seed, 'rev-parse', 'HEAD');
  const f = await hostedProject(baseCommit, undefined, 'corrections');
  const { projectId, workspaceId, card: cardId } = f;
  const ownerHome = join(root, 'owner'), authorHome = join(root, 'author');
  const profile = (home: string, member: typeof f.owner) => {
    mkdirSync(home, { recursive: true });
    const db = new Database(join(home, 'device.sqlite'));
    dbs.push(db);
    const network = { loseReply: false };
    const device = new TeamMemberDevice(db), remote = f.client(member, async (url, init) => {
      const response = await fetch(url, init);
      if (network.loseReply && String(url).endsWith('/correction') && response.ok) {
        network.loseReply = false;
        await response.arrayBuffer();
        throw Error('Lost answer');
      }
      return response;
    });
    const worktreeBase = join(home, 'worktrees');
    const setup = new TeamAgentSetupService(remote, device, home, async () => null, db);
    const checkout = () => device.checkout(workspaceId, projectId, member.id)!;
    const adoption = new TeamResultAdoption({ appDataDirectory: home, worktreeBase, device, db, remote,
      busy: () => false, occupied: () => false });
    return { home, db, device, remote, checkout, setup, adoption, worktreeBase, network };
  };
  let owner = profile(ownerHome, f.owner), author = profile(authorHome, f.developer);
  for (const [person, member] of [[owner, f.owner], [author, f.developer]] as const) {
    const dir = await reviewCheckoutPath(person.home, await makeReviewCheckout(person.home, seed, baseCommit));
    person.device.setCheckout(workspaceId, projectId, member.id, dir);
    expect(git(dir, 'rev-parse', '--is-shallow-repository')).toBe('true');
    // Keep an edit to the very file being corrected, plus a staged file and a private note.
    writeFileSync(join(dir, 'map.txt'), 'my version');
    writeFileSync(join(dir, 'notes.txt'), 'private');
    writeFileSync(join(dir, 'next.txt'), 'not shared');
    git(dir, 'add', 'next.txt');
  }
  const old = [owner.checkout(), author.checkout()];
  const state = (dir: string) => [git(dir, 'status', '--porcelain=v2', '--branch', '--no-ahead-behind', '-z'),
    git(dir, 'ls-files', '--stage'), read(dir, 'map.txt'), read(dir, 'notes.txt'), read(dir, 'next.txt')];
  const unchanged = old.map(state);
  setTeamCapabilityGrant(f.store.db, f.owner.credential, projectId, f.developer.id, 'share_result', true);
  const scope = { projectId, credential: f.developer.credential, deviceId: author.device.deviceId() };
  const { run } = reserveTeamMemberRun(f.store, { ...scope, cardId, expectedRevision: f.revision(cardId), mutationId: randomUUID() }, new Date(), true);
  const runId = run.id;
  claimTeamMemberRun(f.store, { ...scope, runId }, true);
  reportTeamMemberRun(f.store, { ...scope, runId, state: 'running' });
  const work = memberWorktreeDestination(author.worktreeBase, projectId, runId);
  mkdirSync(join(work, '..'), { recursive: true });
  git(author.checkout(), 'worktree', 'add', '-q', '-b', 'branchloom/member-' + runId, work, baseCommit);
  writeFileSync(join(work, 'map.txt'), 'nine');
  git(work, 'commit', '-qam', 'Correct stop number');
  const headCommit = git(work, 'rev-parse', 'HEAD');
  reportTeamMemberRun(f.store, { ...scope, runId, state: 'succeeded', exitCode: 0, changedPaths: ['map.txt'] });

  const share = new TeamMemberResultSharing({ device: author.device, worktreeBase: author.worktreeBase, appDataDirectory: authorHome,
    remote: author.remote, connections: { get: async () => ({ workspaceId, memberId: f.developer.id }) } as never,
    outbox: new TeamMemberBundleOutboxStore(authorHome, syntheticStorage) });
  const task = { workspaceId, projectId, cardId, runId };
  const { transferId } = await share.prepare({ ...task, confirmedHeadCommit: headCommit });
  await share.send({ ...task, transferId });
  owner.db.close(); author.db.close();
  await f.restart();
  owner = profile(ownerHome, f.owner);
  author = profile(authorHome, f.developer);
  expect(git(owner.checkout(), 'rev-parse', '--is-shallow-repository')).toBe('true');
  expect(git(owner.checkout(), 'rev-list', '--all')).toBe(baseCommit);
  const input = { ...f.scope(), cardId, transferId };
  const look = await owner.adoption.look(input);
  const correction = { baseCommit, headCommit, expectedRevision: 1 };
  expect(look).toMatchObject({ correction, branch: null, adopted: false, blocker: null, openFiles: true });
  expect(look.files.map(file => file.path)).toEqual(['map.txt']);
  const apply = { ...input, token: look.token, correction, confirm: true as const, untested: true };
  return { owner, author, ownerHome, f, input, cardId, projectId, workspaceId, profile, baseCommit, headCommit, old, state, unchanged, apply };
}

// Each case gets fresh independent repositories and a fresh coordinator. Setting up
// the two real worktrees on Windows can take longer than the actual transfer.
let current: Awaited<ReturnType<typeof sendFromMember>>;
beforeEach(async () => { current = await sendFromMember(); }, 300_000);

it('refuses a downgrade, an unconfirmed review, or a staged edit during the final request before publishing', async () => {
  const { owner, ownerHome, f, apply, old } = current;
  await expect(owner.adoption.adopt({ ...apply, correction: undefined })).rejects.toThrow(RESULT_MOVED);
  await expect(owner.adoption.adopt({ ...apply, untested: false })).rejects.toThrow(RESULT_NO_TEST);
  const check = owner.remote.checkoutSession.bind(owner.remote);
  let file = '';
  owner.remote.checkoutSession = async (...args) => {
    const actor = await check(...args);
    const row = owner.db.prepare('SELECT receipt FROM local_correction_stages').pluck().get() as string | undefined;
    if (row && !file) {
      file = join(ownerHome, 'review-bases', JSON.parse(row).checkout.directory, 'map.txt');
      writeFileSync(file, 'local edit before publication');
    }
    return actor;
  };
  await expect(owner.adoption.adopt(apply)).rejects.toThrow(jointMessage.modified);
  expect(readFileSync(file, 'utf8')).toBe('local edit before publication');
  expect(owner.checkout()).toBe(old[0]);
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_corrections').pluck().get()).toBe(0);
  expect((await owner.remote.teamAgentBase(f.scope())).revision).toBe(1);
}, 300_000);

it('hands a corrected file to the owner, survives a lost reply and switches both profiles without moving either old folder', async () => {
  const { author, ownerHome, f, input, cardId, projectId, workspaceId, profile, baseCommit, headCommit, old, state, unchanged, apply } = current;
  let { owner } = current;
  expect((await owner.remote.teamAgentBase(f.scope())).revision).toBe(1);

  owner.network.loseReply = true;
  await expect(owner.adoption.adopt(apply)).rejects.toThrow(CORRECTION_UNKNOWN);
  expect(owner.network.loseReply).toBe(false);
  owner.db.close();
  // The card may already be filed away by the time the owner comes back.
  f.store.setCardArchived({ id: cardId, archived: true });
  owner = profile(ownerHome, f.owner);
  expect((await owner.adoption.look(input)).adopted).toBe(true);
  expect(await owner.setup.read(f.scope())).toMatchObject({ ready: false, corrected: true, correctionReady: true, revision: 2 });
  expect(await author.setup.read(f.scope(f.developer))).toMatchObject({ ready: true, corrected: true, localCommit: baseCommit, commit: headCommit });
  const choose = (memberId: string, path: string) => ({ workspaceId, projectId, memberId,
    commit: headCommit, expectedRevision: 2, confirmed: true as const, expectedCheckout: { path, head: baseCommit } });
  const confirmation = choose(f.owner.id, old[0]!);
  await expect(owner.setup.useLocalReviewBase(confirmation, () => 'worker')).rejects.toThrow(reviewBaseMessages.active);
  await expect(owner.setup.useLocalReviewBase({ ...confirmation, expectedCheckout: { path: old[1]!, head: baseCommit } })).rejects.toThrow(reviewBaseMessages.changed);
  expect(owner.checkout()).toBe(old[0]);
  // A local edit while the last authorization is on the wire must prevent the switch.
  const row = owner.db.prepare('SELECT receipt FROM local_correction_stages').pluck().get() as string;
  const candidate = join(ownerHome, 'review-bases', JSON.parse(row).checkout.directory, 'map.txt');
  expect(readFileSync(candidate, 'utf8')).toBe('nine');
  const check = owner.remote.checkResultAdoption.bind(owner.remote);
  let checked = 0;
  owner.remote.checkResultAdoption = async scope => {
    const proof = await check(scope);
    if (++checked === 3) writeFileSync(candidate, 'local edit after review');
    return proof;
  };
  await expect(owner.setup.useLocalReviewBase(confirmation)).rejects.toThrow(reviewBaseMessages.missing);
  expect(owner.checkout()).toBe(old[0]);
  expect(readFileSync(candidate, 'utf8')).toBe('local edit after review');
  owner.remote.checkResultAdoption = check;
  expect(await owner.setup.read(f.scope())).not.toHaveProperty('correctionReady');
  const approved = await owner.adoption.look(input);
  expect(approved.adopted).toBe(true);
  await owner.adoption.adopt({ ...apply, prepareOnly: true, token: approved.token });
  expect(await owner.setup.read(f.scope())).toMatchObject({ correctionReady: true });
  const changed = await owner.setup.useLocalReviewBase(confirmation);
  expect(readFileSync(candidate, 'utf8')).toBe('local edit after review');
  expect(changed.ready).toBe(true);
  await author.setup.useLocalReviewBase(choose(f.developer.id, old[1]!));
  for (const person of [owner, author]) {
    expect(old).not.toContain(person.checkout());
    expect(git(person.checkout(), 'rev-parse', 'HEAD')).toBe(headCommit);
    expect(read(person.checkout(), 'map.txt')).toBe('nine');
    expect(git(person.checkout(), 'status', '--porcelain')).toBe('');
  }
  expect((await owner.adoption.look(input)).adopted).toBe(true);
  expect(old.map(state)).toEqual(unchanged);
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_runs').pluck().get()).toBe(1);
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_corrections').pluck().get()).toBe(1);
  expect(owner.db.prepare('SELECT count(*) FROM local_correction_stages').pluck().get()).toBe(0);
}, 300_000);
