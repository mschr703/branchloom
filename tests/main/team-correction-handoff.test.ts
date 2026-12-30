import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { beforeEach, expect, it, onTestFinished } from 'vitest';
import { TeamCorrectionRecovery } from '../../src/main/team-correction-recovery';
import { teamTerminalMessages } from '../../src/shared/team-terminal';
import { TeamMemberDevice, memberWorktreeDestination } from '../../src/main/team-member-device';
import { TeamMemberBundleOutboxStore } from '../../src/main/team-member-bundle-outbox';
import { TeamMemberResultSharing } from '../../src/main/team-member-result-sharing';
import { previewConnectedTeamResult } from '../../src/main/team-member-result-preview';
import { RESULT_CHANGED } from '../../src/main/team-member-result-saving';
import { jointMessage } from '../../src/shared/team-joint-messages';
import { CORRECTION_UNKNOWN } from '../../src/shared/team-result-adoption';
import { reviewBaseMessages } from '../../src/shared/team-review-base';
import { TeamResultAdoption, RESULT_MOVED, RESULT_NO_TEST, RESULT_UNTESTED } from '../../src/main/team-result-adoption';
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
async function sendFromMember(amended = false) {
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
  if (amended) {
    // No dependencies or lockfile. Only the original check in the base may run.
    writeFileSync(join(seed, 'draft.txt'), 'original');
    writeFileSync(join(seed, 'package.json'), JSON.stringify({ private: true, scripts: { test: 'node check.cjs' } }));
    writeFileSync(join(seed, 'check.cjs'), [
      "const assert = require('node:assert/strict');",
      "const read = path => require('node:fs').readFileSync(path, 'utf8');",
      "assert.equal(read('map.txt'), 'nine');",
      "assert.equal(read('draft.txt'), 'original');",
      "console.log('Verified stop nine and unchanged draft');",
    ].join('\n'));
    git(seed, 'add', '--', 'draft.txt', 'package.json', 'check.cjs');
  }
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
  if (amended) writeFileSync(join(work, 'draft.txt'), 'temporary');
  git(work, 'commit', '-qam', 'Correct stop number');
  const reported = amended ? ['draft.txt', 'map.txt'] : ['map.txt'];
  if (amended) expect(git(work, 'diff', '--name-only', baseCommit, 'HEAD').split(/\r?\n/)).toEqual(reported);
  reportTeamMemberRun(f.store, { ...scope, runId, state: 'succeeded', exitCode: 0, changedPaths: reported });

  const share = new TeamMemberResultSharing({ device: author.device, worktreeBase: author.worktreeBase, appDataDirectory: authorHome,
    remote: author.remote, connections: { get: async () => ({ workspaceId, memberId: f.developer.id }) } as never,
    outbox: new TeamMemberBundleOutboxStore(authorHome, syntheticStorage) });
  const task = { workspaceId, projectId, cardId, runId };
  let confirmedFileSet: string | undefined, reviewedHead: string | undefined;
  if (amended) {
    // Both choices remove one file. Approval of the other choice must not cover this one.
    const preview = () => previewConnectedTeamResult(author.remote, scope.deviceId, author.worktreeBase,
      { ...task, expectedMemberId: f.developer.id });
    writeFileSync(join(work, 'map.txt'), 'seven');
    git(work, 'commit', '-qa', '--amend', '--no-edit');
    const prior = (await preview()).fileReview;
    if (prior?.state !== 'changed') throw Error('Missing first file review');
    expect(prior.removed).toEqual(['map.txt']);

    writeFileSync(join(work, 'map.txt'), 'nine');
    writeFileSync(join(work, 'draft.txt'), 'original');
    git(work, 'commit', '-qa', '--amend', '--no-edit');
    const latest = await preview();
    expect(latest).toMatchObject({ eligibleForContentReview: true, changedPaths: ['map.txt'],
      fileReview: { state: 'changed', before: 2, added: [], removed: ['draft.txt'] } });
    if (latest.fileReview?.state !== 'changed') throw Error('Missing updated file review');
    confirmedFileSet = latest.fileReview.token;
    reviewedHead = latest.headCommit;
    expect(confirmedFileSet).not.toBe(prior.token);
    const prepare = { ...task, confirmedHeadCommit: latest.headCommit };
    await expect(share.prepare(prepare)).rejects.toThrow(RESULT_CHANGED);
    await expect(share.prepare({ ...prepare, confirmedFileSet: prior.token })).rejects.toThrow(RESULT_CHANGED);
    expect(await share.pending(task)).toBeNull();
  }
  const headCommit = reviewedHead ?? git(work, 'rev-parse', 'HEAD');
  const reviewed = confirmedFileSet ? { ...task, confirmedFileSet } : task;
  const { transferId } = await share.prepare({ ...reviewed, confirmedHeadCommit: headCommit });
  if (amended) {
    await expect(share.send({ ...task, transferId })).rejects.toThrow(RESULT_CHANGED);
    expect(await share.pending(task)).toMatchObject({ transferId, changedPaths: ['map.txt'] });
    expect(f.store.db.prepare('SELECT count(*) FROM team_member_result_transfers').pluck().get()).toBe(0);
  }
  const receipt = await share.send({ ...reviewed, transferId });
  if (amended) {
    expect(receipt.manifest).toMatchObject({ transferId, headCommit, changedPaths: ['map.txt'] });
    expect((await author.remote.memberRunForCard(task))?.changedPaths).toEqual(reported);
  }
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
  return { owner, author, ownerHome, f, input, cardId, projectId, workspaceId, profile, baseCommit, headCommit, old, state, unchanged, apply, look };
}

// Each case gets fresh independent repositories and a fresh coordinator. Setting up
// the two real worktrees on Windows can take longer than the actual transfer.
let current: Awaited<ReturnType<typeof sendFromMember>>;
const amendedReport = it.extend<{ amended: boolean }>({ amended: true });
beforeEach<{ amended?: boolean }>(async ({ amended }) => { current = await sendFromMember(amended); }, 300_000);

it('shows only the correction on a different local HEAD and requires a fresh review in a separate team copy', async () => {
  const { f, owner, input, baseCommit, headCommit, apply, state } = current;
  const original = owner.checkout();
  // Commit an unrelated local file and part of the very file changed by the
  // sender. Keep a staged change, an edit and the private untracked note.
  git(original, 'add', '--', 'map.txt');
  git(original, 'commit', '-qm', 'Private route');
  const head = git(original, 'rev-parse', 'HEAD');
  writeFileSync(join(original, 'next.txt'), 'staged on owner device');
  git(original, 'add', '--', 'next.txt');
  writeFileSync(join(original, 'map.txt'), 'unfinished');
  const saved = state(original);
  const comparison = await owner.adoption.look(input);
  expect(comparison).toMatchObject({ from: baseCommit, head: { commit: headCommit }, joined: false, conflicts: [],
    adopted: false, test: null, blocker: { reason: 'Choose a separate copy of the current team version.', files: [] } });
  expect(comparison.files.map(file => file.path)).toEqual(['map.txt']);
  expect(JSON.stringify(comparison)).not.toContain('unfinished');
  await expect(owner.adoption.adopt({ ...apply, token: comparison.token })).rejects.toThrow('separate copy');
  await expect(owner.adoption.test({ ...input, token: comparison.token })).rejects.toThrow('separate copy');
  expect(owner.checkout()).toBe(original);
  expect(state(original)).toEqual(saved);
  expect(await owner.setup.read(f.scope())).toMatchObject({ ready: true, localCommit: head, commit: baseCommit });
  const choice = { workspaceId: f.workspaceId, projectId: f.projectId, memberId: f.owner.id,
    commit: baseCommit, expectedRevision: 1, expectedCheckout: { path: original, head }, confirmed: true as const };
  await owner.setup.useLocalReviewBase(choice);
  expect(owner.checkout()).not.toBe(original);
  expect(git(owner.checkout(), 'rev-parse', 'HEAD')).toBe(baseCommit);
  await expect(owner.adoption.adopt({ ...apply, token: comparison.token })).rejects.toThrow(RESULT_MOVED);
  const currentLook = await owner.adoption.look(input);
  expect(currentLook.blocker).toBeNull();
  await expect(owner.adoption.adopt({ ...apply, token: currentLook.token })).resolves.toMatchObject({ commit: headCommit, revision: 2 });
  expect(git(owner.checkout(), 'rev-parse', 'HEAD')).toBe(baseCommit);
  expect(state(original)).toEqual(saved);
}, 300_000);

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
  // A prior interrupted attempt can share the commit and revision, but not
  // the source receipt. It must not hide recovery of the accepted transfer.
  const replaceReceipt = owner.db.prepare('UPDATE local_correction_stages SET receipt = ? WHERE receipt = ?');
  const stale = JSON.stringify({ ...JSON.parse(row), transferId: randomUUID() });
  expect(replaceReceipt.run(stale, row).changes).toBe(1);
  const mismatch = await owner.setup.read(f.scope());
  expect(mismatch.correctionSource?.transferId).toBe(input.transferId);
  expect(mismatch.correctionReady).not.toBe(true);
  await expect(owner.setup.useLocalReviewBase(confirmation)).rejects.toThrow(reviewBaseMessages.changed);
  expect(owner.checkout()).toBe(old[0]);
  expect(replaceReceipt.run(row, stale).changes).toBe(1);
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

it('recovers the approved correction from a chosen previous copy without binding it, even after the inbox was closed', async () => {
  const { owner, author, ownerHome, f, input, cardId, projectId, profile, baseCommit, headCommit, old, state, unchanged, apply } = current;
  await owner.adoption.adopt(apply);
  f.store.setCardArchived({ id: cardId, archived: true });
  await f.restart();
  let fresh = profile(join(ownerHome, '..', 'next-owner-device'), f.owner);
  const scope = { ...f.scope(), transferId: input.transferId, expectedRevision: 2, commit: headCommit };
  const make = (user: typeof owner, picker: () => Promise<string | null>, busy = () => false) =>
    new TeamCorrectionRecovery({ device: user.device, remote: user.remote, db: user.db, appData: user.home,
      pickFolder: picker, requireIdle: (target, id) => user.setup.requireIdle(target, id, busy),
      importApproved: (target, approved, source) => user.adoption.importApproved(target, approved, source) });
  const prepare = { ...scope, action: 'prepare' as const, pickPrevious: true };
  const denied = make(author, async () => { throw Error('must not open the picker'); });
  await expect(denied.handle({ ...prepare, expectedMemberId: f.developer.id })).rejects.toThrow(reviewBaseMessages.denied);
  await expect(make(fresh, async () => null).handle(prepare)).resolves.toBeNull();
  const picked = old[0]!;
  let active = false;
  const first = make(fresh, async () => picked);
  await expect(first.handle({ ...prepare, expectedRevision: 9 })).rejects.toThrow(reviewBaseMessages.changed);
  const preview = await first.handle(prepare);
  expect(preview).toMatchObject({ step: 'review', revision: 2, commit: headCommit, baseCommit, files: ['map.txt'], fileCount: 1 });
  expect(JSON.stringify(preview)).not.toContain(ownerHome);
  expect(fresh.checkout()).toBeNull();
  if (preview?.step !== 'review') throw Error('Review missing');
  const oldChoice = { ...scope, action: 'use' as const, confirmed: true as const, choiceId: preview.choiceId };
  const saved = () => fresh.db.prepare('SELECT receipt FROM local_correction_stages').pluck().get();
  const staged = saved();
  expect(typeof staged).toBe('string');
  fresh.db.close();
  fresh = profile(fresh.home, f.owner);
  fresh.adoption.importApproved = async () => { throw Error('A verified copy must not need a second import'); };
  const recovery = make(fresh, async () => picked, () => active);
  await expect(recovery.handle(oldChoice)).rejects.toThrow(reviewBaseMessages.changed);
  const resumed = await recovery.handle(prepare);
  if (resumed?.step !== 'review') throw Error('Fresh review missing');
  expect(resumed.choiceId).not.toBe(preview.choiceId);
  expect(saved()).toBe(staged);
  expect(fresh.checkout()).toBeNull();
  const use = { ...oldChoice, choiceId: resumed.choiceId };
  active = true;
  await expect(recovery.handle(use)).rejects.toThrow(teamTerminalMessages.active);
  expect(fresh.checkout()).toBeNull();
  active = false;
  await expect(recovery.handle(use)).resolves.toMatchObject({ step: 'active', setup: { ready: true, localCommit: headCommit } });
  await expect(recovery.handle(use)).rejects.toThrow(reviewBaseMessages.changed);
  expect(fresh.checkout()).not.toBe(picked);
  expect(read(fresh.checkout(), 'map.txt')).toBe('nine');
  expect(git(fresh.checkout(), 'rev-parse', 'HEAD')).toBe(headCommit);
  expect(owner.checkout()).toBe(old[0]);

  // A different checkout X was selected before the owner chose A as the source.
  // Advancing X in place must cancel the choice, even though A and B are intact.
  const other = join(ownerHome, '..', 'seed');
  git(other, 'commit', '--allow-empty', '-qm', 'Intermediate work');
  owner.device.setCheckout(f.workspaceId, projectId, f.owner.id, other);
  const replacement = make(owner, async () => picked);
  const check = await replacement.handle(prepare);
  if (check?.step !== 'review') throw Error('Replacement review missing');
  git(other, 'commit', '--allow-empty', '-qm', 'More local work');
  const advanced = git(other, 'rev-parse', 'HEAD');
  await expect(replacement.handle({ ...use, choiceId: check.choiceId })).rejects.toThrow(reviewBaseMessages.changed);
  expect(owner.checkout()).toBe(other);
  expect(git(other, 'rev-parse', 'HEAD')).toBe(advanced);

  // A previously moved folder must not leave the owner permanently stuck.
  const missing = join(ownerHome, 'moved-away');
  owner.device.setCheckout(f.workspaceId, projectId, f.owner.id, missing);
  const retry = await replacement.handle(prepare);
  if (retry?.step !== 'review') throw Error('Moved folder review missing');
  expect(owner.checkout()).toBe(missing);
  await expect(replacement.handle({ ...use, choiceId: retry.choiceId })).resolves.toMatchObject({
    step: 'active', setup: { ready: true, localCommit: headCommit },
  });
  expect(owner.checkout()).not.toBe(picked);
  expect(old.map(state)).toEqual(unchanged);
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_corrections').pluck().get()).toBe(1);
}, 300_000);

amendedReport('requires the exact revised file list on both sides and tests the approved content in a separate copy', async () => {
  const { owner, author, f, input, apply, look, baseCommit, headCommit, old, state, unchanged } = current;
  const { correction, token } = look;
  expect(correction?.amendment).toEqual({ added: 0, removed: 1, token: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect(look.test).toMatchObject({ script: 'test', changed: null, state: 'open' });
  const approve = { ...input, token, correction, confirm: true as const };
  await expect(owner.adoption.adopt({ ...approve, untested: true })).rejects.toThrow(RESULT_UNTESTED);
  const tested = await owner.adoption.test({ ...input, token });
  expect(tested).toMatchObject({ state: 'passed', output: expect.stringContaining('Verified stop nine and unchanged draft') });

  // Even the exact tested commit and revision cannot replace confirmation of the amendment.
  await expect(owner.adoption.adopt({ ...approve, correction: apply.correction })).rejects.toThrow(RESULT_MOVED);
  expect(await owner.remote.teamAgentBase(f.scope())).toMatchObject({ revision: 1, commit: baseCommit });
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_corrections').pluck().get()).toBe(0);
  await expect(owner.adoption.adopt(approve)).resolves.toMatchObject({ commit: headCommit, revision: 2, told: true });
  expect((await owner.adoption.look(input)).adopted).toBe(true);
  expect(await author.remote.teamAgentBase(f.scope(f.developer))).toMatchObject({ revision: 2, commit: headCommit, corrected: true });
  expect(f.store.db.prepare('SELECT count(*) FROM team_member_corrections').pluck().get()).toBe(1);
  expect([owner.checkout(), author.checkout()]).toEqual(old);
  expect(old.map(state)).toEqual(unchanged);
}, 300_000);
