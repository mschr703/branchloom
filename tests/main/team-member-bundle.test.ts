import { randomUUID, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { TeamMemberRun } from '../../src/main/team-workspace';
import { discardPreparedMemberBundle, prepareTeamMemberBundle } from '../../src/main/team-member-bundle';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const appDataDirectory = mkdtempSync(join(tmpdir(), 'branchloom-member-bundle-'));
  roots.push(appDataDirectory);
  const checkout = join(appDataDirectory, 'checkout');
  mkdirSync(checkout);
  const git = (cwd: string, ...args: string[]): string => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error(String(result.stderr));
    return result.stdout.trim();
  };
  git(checkout, 'init', '-q');
  writeFileSync(join(checkout, 'base.txt'), 'base\n');
  git(checkout, 'add', 'base.txt');
  git(checkout, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '-qm', 'base');
  const baseCommit = git(checkout, 'rev-parse', 'HEAD');
  const projectId = randomUUID();
  const runId = randomUUID();
  const worktreeBase = join(appDataDirectory, 'worktrees');
  mkdirSync(join(worktreeBase, projectId), { recursive: true });
  const worktree = join(worktreeBase, projectId, runId);
  git(checkout, 'worktree', 'add', '-q', '-b', `branchloom/member-${runId}`, worktree, baseCommit);
  const run: TeamMemberRun = {
    id: runId, workspaceId: randomUUID(), projectId, cardId: randomUUID(),
    actorId: randomUUID(), deviceId: randomUUID(), mutationId: randomUUID(),
    cardRevision: 0, baseCommit, cardTitle: 'Synthetic card', cardBrief: 'Synthetic brief',
    state: 'succeeded', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    expiresAt: new Date().toISOString(), exitCode: 0, changedPaths: [],
  };
  const commit = (message = 'Safe member change') => {
    git(worktree, 'add', '-A');
    git(worktree, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
      'commit', '-qm', message);
    return git(worktree, 'rev-parse', 'HEAD');
  };
  const prepare = (confirmedHeadCommit = git(worktree, 'rev-parse', 'HEAD')) =>
    prepareTeamMemberBundle({ run, worktreeBase, appDataDirectory, confirmedHeadCommit });
  return { appDataDirectory, checkout, git, worktree, worktreeBase, run, commit, prepare };
}

it('prepares a single-ref bounded Git bundle without changing either checkout', async () => {
  const f = fixture();
  mkdirSync(join(f.worktree, 'src'));
  writeFileSync(join(f.worktree, 'src', 'page.ts'), 'export const ready = true;\n');
  const head = f.commit();
  const result = await f.prepare(head);
  expect(result.manifest).toMatchObject({
    protocolVersion: 1, workspaceId: f.run.workspaceId, projectId: f.run.projectId,
    cardId: f.run.cardId, runId: f.run.id, memberId: f.run.actorId, deviceId: f.run.deviceId,
    baseCommit: f.run.baseCommit, headCommit: head, changedPaths: ['src/page.ts'],
  });
  expect(result.manifest.bundleBytes).toBeGreaterThan(0);
  expect(result.manifest.bundleSha256)
    .toBe(createHash('sha256').update(readFileSync(result.bundlePath)).digest('hex'));
  expect(f.git(f.worktree, 'bundle', 'list-heads', result.bundlePath))
    .toBe(`${head} refs/heads/branchloom/member-${f.run.id}`);
  const fetchResult = spawnSync('git', ['fetch', result.bundlePath,
    `refs/heads/branchloom/member-${f.run.id}:refs/heads/member-review`], {
    cwd: f.checkout, encoding: 'utf8', windowsHide: true,
  });
  expect(fetchResult.status).toBe(0);
  expect(f.git(f.checkout, 'rev-parse', 'refs/heads/member-review')).toBe(head);
  expect(f.git(f.checkout, 'rev-parse', 'HEAD')).toBe(f.run.baseCommit);
  expect(f.git(f.worktree, 'status', '--porcelain')).toBe('');
  expect(JSON.stringify(result.manifest)).not.toContain(f.appDataDirectory);
});

it('refuses dirty, stale, unconfirmed and outside-profile results before producing a bundle', async () => {
  const f = fixture();
  writeFileSync(join(f.worktree, 'safe.txt'), 'safe\n');
  const head = f.commit();
  writeFileSync(join(f.worktree, 'untracked.txt'), 'draft\n');
  await expect(f.prepare(head)).rejects.toThrow('not ready');
  rmSync(join(f.worktree, 'untracked.txt'));
  await expect(f.prepare(f.run.baseCommit)).rejects.toThrow('not ready');
  await expect(prepareTeamMemberBundle({ run: { ...f.run, state: 'running' },
    worktreeBase: f.worktreeBase, appDataDirectory: f.appDataDirectory,
    confirmedHeadCommit: head })).rejects.toThrow('not ready');
  const otherDirectory = mkdtempSync(join(tmpdir(), 'branchloom-outside-bundle-'));
  roots.push(otherDirectory);
  await expect(prepareTeamMemberBundle({ run: f.run, worktreeBase: f.worktreeBase,
    appDataDirectory: otherDirectory, confirmedHeadCommit: head })).rejects.toThrow('outside');
  expect(existsSync(join(f.appDataDirectory, 'team-member-bundles'))).toBe(false);
});

it('blocks a credential in an intermediate commit even when HEAD is clean', async () => {
  const f = fixture();
  const secret = `ghp_${'X'.repeat(25)}`;
  writeFileSync(join(f.worktree, 'src.txt'), `token=${secret}\n`);
  f.commit('intermediate');
  writeFileSync(join(f.worktree, 'src.txt'), 'safe content\n');
  f.commit('remove token');
  await expect(f.prepare()).rejects.toThrow('credentials, so the result cannot be sent: src.txt');
  expect(existsSync(join(f.appDataDirectory, 'team-member-bundles'))).toBe(false);
});

it('blocks a credential in commit metadata without exposing it in the error', async () => {
  const f = fixture();
  const secret = `sk-${'X'.repeat(25)}`;
  writeFileSync(join(f.worktree, 'safe.txt'), 'safe\n');
  f.commit(`Synthetic ${secret}`);
  await expect(f.prepare()).rejects.toThrow('commit message or identity');
  expect(existsSync(join(f.appDataDirectory, 'team-member-bundles'))).toBe(false);
});

it('blocks a generic API key in commit metadata before creating a bundle', async () => {
  const f = fixture();
  writeFileSync(join(f.worktree, 'safe.txt'), 'safe\n');
  f.commit(`Synthetic api_key=${'X'.repeat(25)}`);
  await expect(f.prepare()).rejects.toThrow('commit message or identity');
  expect(existsSync(join(f.appDataDirectory, 'team-member-bundles'))).toBe(false);
});

it('discards only the exact app-profile bundle after a confirmed receipt or cancellation', async () => {
  const f = fixture();
  writeFileSync(join(f.worktree, 'safe.txt'), 'safe\n');
  f.commit();
  const prepared = await f.prepare();
  expect(() => discardPreparedMemberBundle({ appDataDirectory: f.appDataDirectory,
    bundlePath: join(f.appDataDirectory, 'base.txt') })).toThrow('unsafe');
  expect(existsSync(prepared.bundlePath)).toBe(true);
  discardPreparedMemberBundle({ appDataDirectory: f.appDataDirectory,
    bundlePath: prepared.bundlePath });
  expect(existsSync(prepared.bundlePath)).toBe(false);
});
