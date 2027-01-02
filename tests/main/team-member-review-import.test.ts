import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it, vi } from 'vitest';
import type { TeamMemberRun } from '../../src/main/team-workspace';
import { prepareTeamMemberBundle } from '../../src/main/team-member-bundle';
import { TeamMemberTransferStore, type MemberTransferManifest } from '../../src/main/team-member-transfer-store';
import { importTeamMemberResultForReview, importTeamMemberResultInTurns } from '../../src/main/team-member-review-import';

const fixtures: Array<{ root: string; db: Database.Database }> = [];
afterEach(() => { for (const item of fixtures.splice(0)) {
  item.db.close(); rmSync(item.root, { recursive: true, force: true });
} });

function fixture(withParent = false) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-review-import-'));
  const host = join(root, 'host');
  const hostData = join(root, 'host-app-data');
  const memberData = join(root, 'member-app-data');
  mkdirSync(host); mkdirSync(hostData); mkdirSync(memberData);
  const db = new Database(join(hostData, 'team.sqlite'));
  fixtures.push({ root, db });
  const git = (cwd: string, ...args: string[]) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error(String(result.stderr));
    return result.stdout.trim();
  };
  git(host, 'init', '-q');
  writeFileSync(join(host, 'base.txt'), 'base\n');
  git(host, 'add', 'base.txt');
  git(host, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qm', 'base');
  if (withParent) git(host, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '--allow-empty', '-qm', 'Shared planning result');
  const baseCommit = git(host, 'rev-parse', 'HEAD');
  const member = join(root, 'member');
  git(root, 'clone', '-q', host, member);
  const projectId = randomUUID();
  const runId = randomUUID();
  const worktreeBase = join(memberData, 'worktrees');
  mkdirSync(join(worktreeBase, projectId), { recursive: true });
  const worktree = join(worktreeBase, projectId, runId);
  git(member, 'worktree', 'add', '-q', '-b', `branchloom/member-${runId}`, worktree, baseCommit);
  const run: TeamMemberRun = { id: runId, workspaceId: randomUUID(), projectId, cardId: randomUUID(),
    actorId: randomUUID(), deviceId: randomUUID(), mutationId: randomUUID(), cardRevision: 0,
    baseCommit, cardTitle: 'Synthetic task', cardBrief: 'Synthetic brief', state: 'succeeded',
    createdAt: new Date().toISOString(), expiresAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(), exitCode: 0, changedPaths: [] };
  const commit = (cwd: string, message: string) => {
    git(cwd, 'add', '-A');
    git(cwd, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qm', message);
    return git(cwd, 'rev-parse', 'HEAD');
  };
  const transferStore = new TeamMemberTransferStore(db, hostData);
  const prepare = async (head = git(worktree, 'rev-parse', 'HEAD')) => {
    const prepared = await prepareTeamMemberBundle({ run, worktreeBase,
      appDataDirectory: memberData, confirmedHeadCommit: head });
    const receipt = transferStore.receive(prepared.manifest, readFileSync(prepared.bundlePath));
    return { prepared, receipt };
  };
  const importResult = (transferId: string) => importTeamMemberResultForReview({
    transferStore, transferId, hostCheckoutPath: host, appDataDirectory: hostData });
  return { root, host, hostData, member, memberData, worktree, run, git, commit,
    transferStore, prepare, importResult };
}

it('keeps managed team checkouts separate from imports and rejects all other nested locations', async () => {
  const f = fixture();
  writeFileSync(join(f.worktree, 'page.txt'), 'reviewed');
  f.commit(f.worktree, 'Add a page');
  const { receipt: { manifest } } = await f.prepare();
  const folder = 'a'.repeat(24);
  const review = (host: string) => importTeamMemberResultForReview({
    transferStore: f.transferStore, transferId: manifest.transferId, hostCheckoutPath: host, appDataDirectory: f.hostData,
  });
  for (const host of [f.root, f.hostData, join(f.hostData, 'team-member-reviews'),
    join(f.hostData, 'team-result-packages'), join(f.hostData, 'data'), join(f.hostData, 'blgit', 'other'),
    join(f.hostData, 'review-bases', 'other'), join(f.hostData, 'team-agent-checkouts', randomUUID(), folder),
    join(f.hostData, 'team-agent-checkouts', manifest.workspaceId, folder, 'nested')]) {
    mkdirSync(host, { recursive: true });
    expect(() => review(host)).toThrow('Review import must stay outside');
  }
  expect(readdirSync(join(f.hostData, 'team-member-reviews'))).toEqual([]);
  for (const host of [join(f.hostData, 'team-agent-checkouts', manifest.workspaceId, 'b'.repeat(24)),
    join(f.hostData, 'blgit', folder), join(f.hostData, 'review-bases', 'base-ABC123')]) {
    f.git(f.root, 'clone', '-q', f.host, host);
    expect(review(host).headCommit).toBe(manifest.headCommit);
    expect(existsSync(join(host, 'page.txt'))).toBe(false);
  }
});

it('imports a verified member bundle into a separate review checkout and repeats exactly', async () => {
  const f = fixture();
  mkdirSync(join(f.worktree, 'src'));
  writeFileSync(join(f.worktree, 'src', 'page.ts'), 'export const reviewed = true;\n');
  const memberHead = f.commit(f.worktree, 'Add reviewed page');
  const { receipt } = await f.prepare();
  const hostHead = f.git(f.host, 'rev-parse', 'HEAD');
  const result = f.importResult(receipt.manifest.transferId);
  expect(result).toMatchObject({ transferId: receipt.manifest.transferId,
    baseCommit: hostHead, headCommit: memberHead, hostHeadAtImport: hostHead,
    hostHeadNow: hostHead, hostAdvancedSinceBase: false });
  expect(relative(realpathSync.native(f.hostData), realpathSync.native(result.reviewPath)))
    .toMatch(/^team-member-reviews[\\/]/i);
  expect(f.git(result.reviewPath, 'rev-parse', 'HEAD')).toBe(memberHead);
  expect(readFileSync(join(result.reviewPath, 'src', 'page.ts'), 'utf8'))
    .toBe('export const reviewed = true;\n');
  expect(f.git(f.host, 'rev-parse', 'HEAD')).toBe(hostHead);
  expect(existsSync(join(f.host, 'src', 'page.ts'))).toBe(false);
  expect(f.importResult(receipt.manifest.transferId)).toEqual(result);
});

it('imports a correction on a shallow team base without changing the owner checkout or its history boundary', async () => {
  const f = fixture(true);
  const base = f.run.baseCommit;
  const chosen = join(f.root, 'shallow');
  f.git(f.root, 'clone', '--quiet', '--no-local', '--depth=1', f.host, chosen);
  f.git(chosen, 'checkout', '--quiet', '--detach', base);
  writeFileSync(join(f.worktree, 'base.txt'), 'Accepted correction\n');
  const head = f.commit(f.worktree, 'Correct the result');
  writeFileSync(join(chosen, 'base.txt'), 'Owner draft\n');
  const boundary = readFileSync(join(chosen, '.git', 'shallow'));
  const unrelatedIndex = join(f.root, 'outside-index');
  vi.stubEnv('GIT_DIR', join(f.root, 'not-a-repository'));
  vi.stubEnv('GIT_INDEX_FILE', unrelatedIndex);
  const result = await (async () => {
    try {
      const { receipt } = await f.prepare(head);
      return await importTeamMemberResultInTurns({ transferStore: f.transferStore, transferId: receipt.manifest.transferId,
        hostCheckoutPath: chosen, appDataDirectory: f.hostData });
    } finally { vi.unstubAllEnvs(); }
  })();
  expect(existsSync(unrelatedIndex)).toBe(false);
  expect(f.git(result.reviewPath, 'rev-parse', 'HEAD', 'HEAD^').split(/\r?\n/)).toEqual([head, base]);
  expect(f.git(chosen, 'rev-parse', 'HEAD')).toBe(base);
  expect(readFileSync(join(chosen, '.git', 'shallow'))).toEqual(boundary);
  expect(readFileSync(join(chosen, 'base.txt'), 'utf8')).toBe('Owner draft\n');
});

it('keeps a host advance separate from the member review result', async () => {
  const f = fixture();
  writeFileSync(join(f.worktree, 'member.txt'), 'member result\n');
  const memberHead = f.commit(f.worktree, 'Member result');
  const { receipt } = await f.prepare();
  writeFileSync(join(f.host, 'host.txt'), 'new host work\n');
  const advanced = f.commit(f.host, 'Host advanced');
  const result = f.importResult(receipt.manifest.transferId);
  expect(result.hostHeadNow).toBe(advanced);
  expect(result.hostAdvancedSinceBase).toBe(true);
  expect(f.git(result.reviewPath, 'rev-parse', 'HEAD')).toBe(memberHead);
  expect(f.git(f.host, 'rev-parse', 'HEAD')).toBe(advanced);
  expect(existsSync(join(f.host, 'member.txt'))).toBe(false);
});

it('rejects a manifest path mismatch without creating a review checkout', async () => {
  const f = fixture();
  writeFileSync(join(f.worktree, 'actual.txt'), 'result\n');
  f.commit(f.worktree, 'Result');
  const prepared = await prepareTeamMemberBundle({ run: f.run,
    worktreeBase: join(f.memberData, 'worktrees'), appDataDirectory: f.memberData,
    confirmedHeadCommit: f.git(f.worktree, 'rev-parse', 'HEAD') });
  const forged: MemberTransferManifest = { ...prepared.manifest, transferId: randomUUID(),
    changedPaths: ['different.txt'] };
  f.transferStore.receive(forged, readFileSync(prepared.bundlePath));
  expect(() => f.importResult(forged.transferId)).toThrow('changed paths');
  expect(existsSync(join(f.hostData, 'team-member-reviews', forged.transferId))).toBe(false);
});

it('rejects a bundle with a different advertised ref and a changed quarantined file', async () => {
  const f = fixture();
  writeFileSync(join(f.worktree, 'actual.txt'), 'result\n');
  f.commit(f.worktree, 'Result');
  const { prepared } = await f.prepare();
  const wrongBundle = join(f.memberData, 'wrong-ref.bundle');
  f.git(f.worktree, 'bundle', 'create', wrongBundle, 'HEAD', `^${f.run.baseCommit}`);
  const bytes = readFileSync(wrongBundle);
  const forged: MemberTransferManifest = { ...prepared.manifest, transferId: randomUUID(),
    bundleBytes: bytes.length, bundleSha256: createHash('sha256').update(bytes).digest('hex') };
  f.transferStore.receive(forged, bytes);
  expect(() => f.importResult(forged.transferId)).toThrow('unexpected Git ref');
  const received = f.transferStore.bundleForImport(prepared.manifest.transferId)!;
  writeFileSync(received.path, Buffer.alloc(received.receipt.manifest.bundleBytes, 0x58));
  expect(() => f.importResult(prepared.manifest.transferId)).toThrow('missing or changed');
});

it('rejects an unrelated member history even with a matching run ref', async () => {
  const f = fixture();
  writeFileSync(join(f.worktree, 'actual.txt'), 'result\n');
  f.commit(f.worktree, 'Result');
  const { prepared } = await f.prepare();
  const unrelated = join(f.root, 'unrelated');
  mkdirSync(unrelated);
  f.git(unrelated, 'init', '-q');
  f.git(unrelated, 'checkout', '-q', '-b', `branchloom/member-${f.run.id}`);
  writeFileSync(join(unrelated, 'rogue.txt'), 'independent history\n');
  const unrelatedHead = f.commit(unrelated, 'Independent result');
  const bundle = join(f.memberData, 'unrelated.bundle');
  f.git(unrelated, 'bundle', 'create', bundle, `refs/heads/branchloom/member-${f.run.id}`);
  const bytes = readFileSync(bundle);
  const forged: MemberTransferManifest = { ...prepared.manifest, transferId: randomUUID(),
    headCommit: unrelatedHead, changedPaths: ['rogue.txt'], bundleBytes: bytes.length,
    bundleSha256: createHash('sha256').update(bytes).digest('hex') };
  f.transferStore.receive(forged, bytes);
  expect(() => f.importResult(forged.transferId)).toThrow('does not descend');
  expect(existsSync(join(f.hostData, 'team-member-reviews', forged.transferId))).toBe(false);
});

it('screens commit metadata again on the host instead of trusting the member preview', async () => {
  const f = fixture();
  writeFileSync(join(f.worktree, 'safe.txt'), 'safe content\n');
  const secret = `ghp_${'X'.repeat(25)}`;
  const head = f.commit(f.worktree, `Synthetic ${secret}`);
  const bundle = join(f.memberData, 'forged-metadata.bundle');
  f.git(f.worktree, 'bundle', 'create', bundle,
    `refs/heads/branchloom/member-${f.run.id}`, `^${f.run.baseCommit}`);
  const bytes = readFileSync(bundle);
  const manifest: MemberTransferManifest = { protocolVersion: 1, transferId: randomUUID(),
    workspaceId: f.run.workspaceId, projectId: f.run.projectId, cardId: f.run.cardId,
    runId: f.run.id, memberId: f.run.actorId, deviceId: f.run.deviceId,
    baseCommit: f.run.baseCommit, headCommit: head, changedPaths: ['safe.txt'],
    bundleBytes: bytes.length, bundleSha256: createHash('sha256').update(bytes).digest('hex'),
    createdAt: new Date().toISOString() };
  f.transferStore.receive(manifest, bytes);
  expect(() => f.importResult(manifest.transferId)).toThrow('commit metadata');
  expect(existsSync(join(f.hostData, 'team-member-reviews', manifest.transferId))).toBe(false);
});

it('never runs a member-supplied post-checkout hook during isolated import', async () => {
  const f = fixture();
  writeFileSync(join(f.worktree, 'post-checkout'),
    '#!/bin/sh\nprintf triggered > hook-executed.txt\n');
  f.git(f.worktree, 'add', 'post-checkout');
  f.git(f.worktree, 'update-index', '--chmod=+x', 'post-checkout');
  f.git(f.worktree, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '-qm', 'Add an executable checkout hook');
  const { receipt } = await f.prepare();
  const result = f.importResult(receipt.manifest.transferId);
  expect(existsSync(join(result.reviewPath, 'post-checkout'))).toBe(true);
  expect(existsSync(join(result.reviewPath, 'hook-executed.txt'))).toBe(false);
  expect(existsSync(join(f.host, 'hook-executed.txt'))).toBe(false);
});

it('does not treat a locally edited review checkout as an exact repeated import', async () => {
  const f = fixture();
  writeFileSync(join(f.worktree, 'result.txt'), 'member result\n');
  f.commit(f.worktree, 'Result');
  const { receipt } = await f.prepare();
  const result = f.importResult(receipt.manifest.transferId);
  writeFileSync(join(result.reviewPath, 'result.txt'), 'locally edited\n');
  expect(() => f.importResult(receipt.manifest.transferId)).toThrow('local changes');
  expect(readFileSync(join(result.reviewPath, 'result.txt'), 'utf8')).toBe('locally edited\n');
});

it('does not take over a review checkout that stands on another commit', async () => {
  const f = fixture();
  writeFileSync(join(f.worktree, 'result.txt'), 'member result\n');
  f.commit(f.worktree, 'Result');
  const { receipt } = await f.prepare(), result = f.importResult(receipt.manifest.transferId);
  // Match the importer's line endings so switching commits changes only HEAD and its tracked files.
  const reviewGit = (...args: string[]) => f.git(result.reviewPath, '-c', 'core.autocrlf=false', ...args);
  reviewGit('checkout', '-q', '--detach', f.run.baseCommit);
  expect(reviewGit('status', '--porcelain')).toBe('');
  expect(() => f.importResult(receipt.manifest.transferId)).toThrow('changed its Git HEAD');
  expect(reviewGit('rev-parse', 'HEAD')).toBe(f.run.baseCommit);
  reviewGit('checkout', '-q', '--detach', receipt.manifest.headCommit);
  expect(readFileSync(join(result.reviewPath, 'result.txt'), 'utf8')).toBe('member result\n');
  expect(f.importResult(receipt.manifest.transferId)).toEqual(result);
});

it('says why the project folder does not fit', async () => {
  const f = fixture();
  writeFileSync(join(f.worktree, 'result.txt'), 'member result\n');
  f.commit(f.worktree, 'Result');
  const { receipt: { manifest } } = await f.prepare(), other = join(f.root, 'other'), into = (hostCheckoutPath: string) => () =>
    importTeamMemberResultForReview({ transferStore: f.transferStore, transferId: manifest.transferId, hostCheckoutPath, appDataDirectory: f.hostData });
  f.git(f.root, 'init', '-q', other); writeFileSync(join(other, 'else.txt'), 'something else\n'); f.commit(other, 'Something else');
  expect(into(other)).toThrow('reserved base is unavailable');
  mkdirSync(join(f.host, 'inside'));
  expect(into(join(f.host, 'inside'))).toThrow('not the Git checkout root');
  expect(existsSync(join(f.hostData, 'team-member-reviews', manifest.transferId))).toBe(false);
});

it('lets the app go on during an import, also when two ask for the same result', async () => {
  const f = fixture();
  writeFileSync(join(f.worktree, 'result.txt'), 'member result\n');
  f.commit(f.worktree, 'Result');
  const { receipt: { manifest } } = await f.prepare(), { transferId } = manifest;
  const inTurns = (hostCheckoutPath = f.host) => importTeamMemberResultInTurns({ transferStore: f.transferStore, transferId, hostCheckoutPath, appDataDirectory: f.hostData });
  let turns = 0, on = true;
  const next = () => { turns++; if (on) setImmediate(next); };
  setImmediate(next);
  const [refused, first, second] = await Promise.allSettled([inTurns(f.root), inTurns(), inTurns()]);
  on = false;
  expect(refused.status).toBe('rejected');
  expect(first).toMatchObject({ status: 'fulfilled', value: { transferId, headCommit: manifest.headCommit } });
  expect(second).toEqual(first);
  expect(turns).toBeGreaterThan(5);
  // Nothing half done stays behind.
  expect(readdirSync(join(f.hostData, 'team-member-reviews')).sort()).toEqual(['.disabled-hooks', transferId].sort());
});
