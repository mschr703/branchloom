import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { TeamMemberRun } from '../../src/main/team-workspace';
import { previewConnectedTeamResult, previewOwnTeamMemberResult, previewTeamMemberResult } from '../../src/main/team-member-result-preview';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-result-preview-'));
  roots.push(root);
  const checkout = join(root, 'checkout');
  mkdirSync(checkout);
  const git = (cwd: string, args: string[]): string => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error(String(result.stderr));
    return result.stdout.trim();
  };
  git(checkout, ['init', '-q']);
  writeFileSync(join(checkout, 'base.txt'), 'base');
  git(checkout, ['add', 'base.txt']);
  git(checkout, ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '-qm', 'initial']);
  const baseCommit = git(checkout, ['rev-parse', 'HEAD']);
  const projectId = randomUUID();
  const runId = randomUUID();
  const worktreeBase = join(root, 'worktrees');
  const path = join(worktreeBase, projectId, runId);
  mkdirSync(join(worktreeBase, projectId), { recursive: true });
  git(checkout, ['worktree', 'add', '-q', '-b', `branchloom/member-${runId}`, path, baseCommit]);
  const run: TeamMemberRun = { id: runId, workspaceId: randomUUID(), projectId, cardId: randomUUID(),
    actorId: randomUUID(), deviceId: randomUUID(), mutationId: randomUUID(), cardRevision: 0,
    baseCommit, cardTitle: 'Synthetic result', cardBrief: 'Use sample data.', state: 'succeeded',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    expiresAt: new Date().toISOString(), exitCode: 0, changedPaths: [] };
  const commit = (message = 'Add page') => git(path, ['-c', 'user.name=Synthetic',
    '-c', 'user.email=synthetic@example.invalid', 'commit', '-qam', message]);
  return { root, checkout, path, worktreeBase, run, git, commit };
}

it('previews a clean committed member result at its reserved base without changing either checkout', () => {
  const f = fixture();
  mkdirSync(join(f.path, 'src'));
  writeFileSync(join(f.path, 'src', 'page.ts'), 'export const page = true;');
  f.git(f.path, ['add', 'src/page.ts']);
  f.commit();
  const head = f.git(f.path, ['rev-parse', 'HEAD']);
  const preview = previewTeamMemberResult({ run: f.run, worktreeBase: f.worktreeBase });
  expect(preview).toMatchObject({ runId: f.run.id, cardId: f.run.cardId,
    baseCommit: f.run.baseCommit, headCommit: head, commitCount: 1,
    commits: [{ hash: head, subject: 'Add page' }], changedPaths: ['src/page.ts'],
    blockers: [], eligibleForContentReview: true, commitsTruncated: false, pathsTruncated: false });
  expect(f.git(f.checkout, ['rev-parse', 'HEAD'])).toBe(f.run.baseCommit);
  expect(f.git(f.path, ['status', '--porcelain'])).toBe('');
  expect(JSON.stringify(preview)).not.toContain(f.root);
});

it('blocks dirty, sensitive, wrong-branch and unconfirmed results without editing the worktree', () => {
  const f = fixture();
  writeFileSync(join(f.path, '.env.local'), 'SYNTHETIC=1');
  f.git(f.path, ['add', '.env.local']);
  f.commit('Add local fixture');
  writeFileSync(join(f.path, 'untracked.txt'), 'draft');
  const blocked = previewTeamMemberResult({ run: f.run, worktreeBase: f.worktreeBase });
  expect(blocked.eligibleForContentReview).toBe(false);
  expect(blocked.blockers.join(' ')).toMatch(/Commit or remove/);
  expect(blocked.blockers.join(' ')).toMatch(/credentials/);
  f.git(f.path, ['checkout', '-q', '-b', 'other-branch']);
  const changed = previewTeamMemberResult({ run: { ...f.run, state: 'running' }, worktreeBase: f.worktreeBase });
  expect(changed.blockers.join(' ')).toMatch(/run branch/);
  expect(changed.blockers.join(' ')).toMatch(/not confirmed/);
  expect(() => previewTeamMemberResult({ run: { ...f.run, id: randomUUID() },
    worktreeBase: f.worktreeBase })).toThrow('unavailable');
});

it('rejects a missing reserved base and a committed gitlink before any transfer', () => {
  const f = fixture();
  writeFileSync(join(f.path, 'safe.txt'), 'safe');
  f.git(f.path, ['add', 'safe.txt']);
  f.commit();
  const wrongBase = previewTeamMemberResult({ run: { ...f.run, baseCommit: '0'.repeat(40) },
    worktreeBase: f.worktreeBase });
  expect(wrongBase.eligibleForContentReview).toBe(false);
  expect(wrongBase.blockers.join(' ')).toMatch(/reserved Git base/);
  f.git(f.path, ['update-index', '--add', '--cacheinfo', `160000,${f.run.baseCommit},vendor/submodule`]);
  f.git(f.path, ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '-qm', 'Add gitlink']);
  const submodule = previewTeamMemberResult({ run: f.run, worktreeBase: f.worktreeBase });
  expect(submodule.eligibleForContentReview).toBe(false);
  expect(submodule.blockers.join(' ')).toMatch(/Submodules/);
  writeFileSync(join(f.path, 'link-target.txt'), '../outside');
  const linkObject = f.git(f.path, ['hash-object', '-w', 'link-target.txt']);
  f.git(f.path, ['update-index', '--add', '--cacheinfo', `120000,${linkObject},unsafe-link`]);
  f.git(f.path, ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '-qm', 'Add symlink object']);
  const symlink = previewTeamMemberResult({ run: f.run, worktreeBase: f.worktreeBase });
  expect(symlink.blockers.join(' ')).toMatch(/Symbolic links/);
});

it('uses original Git objects despite a local replace ref', () => {
  const f = fixture();
  writeFileSync(join(f.path, 'original.txt'), 'actual result');
  f.git(f.path, ['add', 'original.txt']);
  f.commit('Original result');
  const originalHead = f.git(f.path, ['rev-parse', 'HEAD']);
  f.git(f.path, ['checkout', '-q', '-b', 'alternative', f.run.baseCommit]);
  writeFileSync(join(f.path, 'replacement.txt'), 'different result');
  f.git(f.path, ['add', 'replacement.txt']);
  f.commit('Replacement result');
  const replacementHead = f.git(f.path, ['rev-parse', 'HEAD']);
  f.git(f.path, ['checkout', '-q', `branchloom/member-${f.run.id}`]);
  f.git(f.path, ['replace', originalHead, replacementHead]);
  const preview = previewTeamMemberResult({ run: f.run, worktreeBase: f.worktreeBase });
  expect(preview.headCommit).toBe(originalHead);
  expect(preview.changedPaths).toEqual(['original.txt']);
  expect(preview.commits[0]?.subject).toBe('Original result');
});

it('pins the profile across the coordinator read and takes the device and path only from main', async () => {
  const { run, worktreeBase } = fixture();
  const session = { memberId: run.actorId, fingerprint: 'local-only' };
  const remote = { checkoutSession: vi.fn().mockResolvedValue(session), memberRunForCard: vi.fn().mockResolvedValue(run) };
  const scope = { workspaceId: run.workspaceId, projectId: run.projectId, cardId: run.cardId };
  const input = { ...scope, runId: run.id, expectedMemberId: run.actorId, worktreeBase: 'untrusted', deviceId: randomUUID() };
  const inspect = (target = input) => previewConnectedTeamResult(remote, run.deviceId, worktreeBase, target);
  await expect(inspect({ ...input, expectedMemberId: randomUUID() })).rejects.toThrow('account changed');
  expect(remote.memberRunForCard).not.toHaveBeenCalled();
  remote.checkoutSession.mockResolvedValueOnce(session).mockRejectedValueOnce(Error('switched'));
  await expect(inspect()).rejects.toThrow('switched');
  expect(remote.memberRunForCard).toHaveBeenCalledExactlyOnceWith(scope, session);
  expect(remote.checkoutSession).toHaveBeenLastCalledWith(run.workspaceId, session);
  expect((await inspect()).headCommit).toBe(run.baseCommit);
});

it('allows only the signed-in member and local device to preview the exact successful run', async () => {
  const f = fixture();
  writeFileSync(join(f.path, 'safe.txt'), 'safe');
  f.git(f.path, ['add', 'safe.txt']);
  f.commit();
  const target = { workspaceId: f.run.workspaceId, projectId: f.run.projectId,
    cardId: f.run.cardId, runId: f.run.id, memberId: f.run.actorId,
    deviceId: f.run.deviceId, worktreeBase: f.worktreeBase,
    readRun: async () => f.run };
  expect((await previewOwnTeamMemberResult(target)).eligibleForContentReview).toBe(true);
  await expect(previewOwnTeamMemberResult({ ...target, memberId: randomUUID() }))
    .rejects.toThrow('unavailable on this device');
  await expect(previewOwnTeamMemberResult({ ...target, deviceId: randomUUID() }))
    .rejects.toThrow('unavailable on this device');
  await expect(previewOwnTeamMemberResult({ ...target, runId: randomUUID() }))
    .rejects.toThrow('unavailable on this device');
  await expect(previewOwnTeamMemberResult({ ...target, cardId: randomUUID() }))
    .rejects.toThrow('unavailable on this device');
  await expect(previewOwnTeamMemberResult({ ...target, workspaceId: randomUUID() }))
    .rejects.toThrow('unavailable on this device');
  await expect(previewOwnTeamMemberResult({ ...target, projectId: randomUUID() }))
    .rejects.toThrow('unavailable on this device');
  await expect(previewOwnTeamMemberResult({ ...target, readRun: async () => null }))
    .rejects.toThrow('unavailable on this device');
  await expect(previewOwnTeamMemberResult({ ...target, readRun: async () => ({ ...f.run,
    state: 'running' }) })).rejects.toThrow('not confirmed');
  await expect(previewOwnTeamMemberResult({ ...target, readRun: async () => ({ ...f.run,
    exitCode: 1 }) })).rejects.toThrow('not confirmed');
  await expect(previewOwnTeamMemberResult({ ...target, readRun: async () => {
    throw new Error('Access revoked');
  } })).rejects.toThrow('Access revoked');
});
