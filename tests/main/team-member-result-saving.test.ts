import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { TeamMemberRunSummary } from '../../src/main/team-workspace';
import { folderWork } from '../../src/main/finished-work';
import { previewOwnTeamMemberResult, previewTeamMemberResult } from '../../src/main/team-member-result-preview';
import { saveOpenMemberResult } from '../../src/main/team-member-result-saving';
import { TeamMemberResultSharing, type TeamMemberResultSharingDependencies } from '../../src/main/team-member-result-sharing';
import type { PendingTeamMemberBundle } from '../../src/main/team-member-bundle-outbox';
import { changeUnnoticed } from './unnoticed-change';

const roots: string[] = [];
afterEach(() => { vi.unstubAllEnvs(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

/** A member run whose agent wrote files and made no commit, as Claude Code does when nobody can answer it. */
function fixture({ cardTitle = 'Show the opening hours', named = true, correction = false } = {}) {
  const appDataDirectory = mkdtempSync(join(tmpdir(), 'branchloom-member-save-test-'));
  roots.push(appDataDirectory);
  const checkout = join(appDataDirectory, 'checkout');
  mkdirSync(checkout);
  const git = (cwd: string, ...args: string[]): string => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error(String(result.stderr));
    return result.stdout.trim();
  };
  // The files stay as they were written, also where Git is set to Windows line ends.
  git(checkout, 'init', '-q'); git(checkout, 'config', 'core.autocrlf', 'false');
  if (named) { git(checkout, 'config', 'user.name', 'Synthetic Member'); git(checkout, 'config', 'user.email', 'member@example.invalid'); }
  writeFileSync(join(checkout, 'hours.txt'), 'closed\n');
  git(checkout, 'add', '-A');
  git(checkout, '-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qm', 'base');
  const baseCommit = git(checkout, 'rev-parse', 'HEAD'), projectId = randomUUID(), runId = randomUUID(), worktreeBase = join(appDataDirectory, 'worktrees');
  mkdirSync(join(worktreeBase, projectId), { recursive: true });
  const path = join(worktreeBase, projectId, runId), branch = `branchloom/member-${runId}`;
  git(checkout, 'worktree', 'add', '-q', '-b', branch, path, baseCommit);
  const at = new Date().toISOString();
  const run: TeamMemberRunSummary = { id: runId, workspaceId: randomUUID(), projectId, cardId: randomUUID(), actorId: randomUUID(), deviceId: randomUUID(), mutationId: randomUUID(),
    cardRevision: 0, baseCommit, cardTitle, state: 'succeeded', createdAt: at, updatedAt: at, expiresAt: at, exitCode: 0, changedPaths: correction ? ['hours.txt', 'new.txt'] : [] };
  writeFileSync(join(path, 'hours.txt'), 'open\n');
  writeFileSync(join(path, 'new.txt'), 'new\n');
  const look = () => previewTeamMemberResult({ run, worktreeBase });
  const save = (seen = look().open!.seen, headCommit = look().headCommit) => saveOpenMemberResult({ run, worktreeBase, headCommit, seen });

  let saved: PendingTeamMemberBundle | null = null;
  const target = { workspaceId: run.workspaceId, projectId, cardId: run.cardId, runId };
  const sharing = new TeamMemberResultSharing({
    connections: { get: async () => ({ workspaceId: run.workspaceId, memberId: run.actorId }) }, device: { deviceId: () => run.deviceId },
    outbox: { list: async () => saved ? [saved] : [], get: async () => saved, enqueue: async (item: PendingTeamMemberBundle) => { saved = item; }, acknowledge: async () => { saved = null; } },
    remote: { workspace: async () => ({ ...(correction && { memberCorrections: true, resultPickup: true }), member: { id: run.actorId, workspaceId: run.workspaceId, displayName: 'Synthetic member', role: 'developer', revokedAt: null },
      projects: [{ id: projectId, name: 'Synthetic project', canEditDraft: true, canManageTask: false, canStartAgent: true, canShareResult: true }] }), memberRunForCard: async () => run },
    worktreeBase, appDataDirectory,
  } as unknown as TeamMemberResultSharingDependencies);
  const prepare = (preview = look()) => sharing.prepare({ ...target, confirmedHeadCommit: preview.headCommit, confirmedOpen: preview.open?.seen });
  return { checkout, path, branch, run, worktreeBase, look, save, sharing, target, prepare, pending: () => saved, git: (...args: string[]) => git(path, ...args) };
}

it('packs a result that has no commit at all, exactly as the member saw it', async () => {
  const f = fixture(), seen = f.look();
  const strayIndex = join(f.checkout, '..', 'stray-index');
  vi.stubEnv('GIT_INDEX_FILE', strayIndex);
  vi.stubEnv('GIT_DIR', join(f.checkout, '.git'));
  vi.stubEnv('GIT_WORK_TREE', f.checkout);
  const manifest = await f.prepare(seen);
  vi.unstubAllEnvs();
  expect(existsSync(strayIndex)).toBe(false);
  expect(manifest).toMatchObject({ baseCommit: f.run.baseCommit, headCommit: f.git('rev-parse', 'HEAD'), changedPaths: ['hours.txt', 'new.txt'] });
  expect(f.git('rev-parse', 'HEAD^{tree}')).toBe(seen.open!.seen);
  expect(f.git('log', '--format=%s|%an|%ae|%cn', `${f.run.baseCommit}..HEAD`)).toBe('Show the opening hours|Synthetic Member|member@example.invalid|Synthetic Member');
  expect(f.git('status', '--porcelain')).toBe('');
  expect(f.git('symbolic-ref', '--short', 'HEAD')).toBe(f.branch);
  // The project of the member stays where it was.
  expect(readFileSync(join(f.checkout, 'hours.txt'), 'utf8')).toBe('closed\n');

  // What travels holds the same files.
  const received = join(f.checkout, '..', 'received');
  f.git('clone', '-q', '--bare', f.checkout, received);
  const inbox = (...args: string[]) => f.git('--git-dir', received, ...args);
  inbox('fetch', '-q', f.pending()!.bundlePath, `refs/heads/${f.branch}:refs/heads/received`);
  expect(inbox('show', 'received:hours.txt')).toBe('open');
  expect(inbox('show', 'received:new.txt')).toBe('new');
  // A second click finds the package.
  expect(await f.prepare()).toEqual(manifest);
});

it('adds the open rest to the commits of the agent', async () => {
  const f = fixture();
  f.git('add', 'new.txt'); f.git('commit', '-qm', 'New file');
  await f.prepare();
  expect(f.git('log', '--format=%s', `${f.run.baseCommit}..HEAD`).split('\n')).toEqual(['Show the opening hours', 'New file']);
});

it('packs a change of the same length that came right after Git last looked', async () => {
  const f = fixture();
  f.git('checkout', '-q', '--', 'hours.txt');
  changeUnnoticed(f.path, 'hours.txt', 'locked\n');
  await f.prepare();
  expect(f.git('show', 'HEAD:hours.txt')).toBe('locked');
  expect(readFileSync(join(f.path, 'hours.txt'), 'utf8')).toBe('locked\n');
});

it('saves nothing when somebody went on after looking', async () => {
  const f = fixture(), seen = f.look();
  writeFileSync(join(f.path, 'new.txt'), 'newer\n');
  await expect(f.prepare(seen)).rejects.toThrow('changed after inspection');
  // Also between the check and the commit.
  expect(() => f.save(seen.open!.seen)).toThrow('changed after inspection');
  // And without the state that was looked at.
  await expect(f.sharing.prepare({ ...f.target, confirmedHeadCommit: seen.headCommit })).rejects.toThrow('changed after inspection');
  await expect(f.sharing.prepare({ ...f.target, confirmedHeadCommit: seen.headCommit, confirmedOpen: '--all' })).rejects.toThrow('Invalid');
  expect(f.git('rev-parse', 'HEAD')).toBe(f.run.baseCommit);
  expect(f.git('status', '--porcelain')).toBe('M hours.txt\n?? new.txt');
  expect(f.pending()).toBeNull();
});

it('says which file cannot be sent, and why', async () => {
  const f = fixture();
  writeFileSync(join(f.path, 'old.zip'), Buffer.from([80, 75, 3, 4, 0, 0]));
  await expect(f.prepare()).rejects.toThrow('These files are something else: old.zip');
  expect(f.git('rev-parse', 'HEAD')).toBe(f.run.baseCommit);
});

it('finds credentials before there is a commit, so the result can still be shared after they are gone', async () => {
  const f = fixture();
  writeFileSync(join(f.path, 'new.txt'), `token = ghp_${'a1'.repeat(15)}\n`);
  await expect(f.prepare()).rejects.toThrow('credentials, so the result cannot be sent: new.txt');
  expect(f.git('rev-parse', 'HEAD')).toBe(f.run.baseCommit);
  expect(f.git('status', '--porcelain')).toBe('M hours.txt\n?? new.txt');
  writeFileSync(join(f.path, 'new.txt'), 'token = from the settings\n');
  expect((await f.prepare()).changedPaths).toEqual(['hours.txt', 'new.txt']);

  const titled = fixture({ cardTitle: `Use ghp_${'a1'.repeat(15)}` });
  await expect(titled.prepare()).rejects.toThrow('commit message or identity');
  expect(titled.git('rev-parse', 'HEAD')).toBe(titled.run.baseCommit);
});

it.each([false, true])('rescans a revised correction after removing a blocked file (already committed=%s)', async committed => {
  const f = fixture({ correction: true });
  const blocked = join(f.path, 'new.txt');
  writeFileSync(blocked, 'token = ghp_' + 'a1'.repeat(15));
  if (committed) {
    f.git('add', 'new.txt');
    f.git('commit', '-qm', 'Intermediate');
  } else {
    await expect(f.prepare()).rejects.toThrow('credentials');
    expect(f.git('rev-parse', 'HEAD')).toBe(f.run.baseCommit);
  }
  rmSync(blocked);
  writeFileSync(join(f.path, 'route.ts'), 'export const route = true;');
  const preview = await previewOwnTeamMemberResult({ ...f.target, worktreeBase: f.worktreeBase,
    memberId: f.run.actorId, deviceId: f.run.deviceId, readRun: async () => f.run });
  expect(preview.fileReview).toMatchObject({ state: 'changed', added: ['route.ts'], removed: ['new.txt'] });
  if (preview.fileReview?.state !== 'changed') throw Error('Expected revised files.');
  const attempt = f.sharing.prepare({ ...f.target, confirmedHeadCommit: preview.headCommit,
    confirmedOpen: preview.open?.seen, confirmedFileSet: preview.fileReview.token });
  if (committed) {
    await expect(attempt).rejects.toThrow('credentials');
    expect(f.pending()).toBeNull();
    expect(f.git('rev-parse', 'HEAD')).toBe(preview.headCommit);
  } else await expect(attempt).resolves.toMatchObject({ changedPaths: ['hours.txt', 'route.ts'] });
});

it('goes on after a crash between the commit and the notes of Git', async () => {
  const f = fixture(), index = readFileSync(f.git('rev-parse', '--path-format=absolute', '--git-path', 'index'));
  const head = f.save();
  writeFileSync(f.git('rev-parse', '--path-format=absolute', '--git-path', 'index'), index);
  expect(f.git('status', '--porcelain')).not.toBe('');
  const again = f.look();
  expect(again).toMatchObject({ headCommit: head, commitCount: 1, eligibleForContentReview: true });
  expect(again.open).toBeUndefined();
  expect((await f.prepare(again)).headCommit).toBe(head);
});

it('leaves a package alone that already waits, until the member gives it up', async () => {
  const f = fixture(), first = await f.prepare();
  writeFileSync(join(f.path, 'new.txt'), 'better\n');
  await expect(f.prepare()).rejects.toThrow('Another package for this run is pending');
  expect(f.git('rev-parse', 'HEAD')).toBe(first.headCommit);
  expect(f.git('status', '--porcelain')).toBe('M new.txt');
  await f.sharing.cancel({ ...f.target, transferId: first.transferId });
  const second = await f.prepare();
  expect(second.headCommit).not.toBe(first.headCommit);
  expect(f.git('rev-parse', 'HEAD^')).toBe(first.headCommit);
});

it('runs no hook and needs no name in Git', async () => {
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(tmpdir(), 'branchloom-no-such-config')); vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1'); vi.stubEnv('EMAIL', '');
  const f = fixture({ named: false, cardTitle: ' \n ' }), hooks = join(f.checkout, '.git', 'hooks'), ran = join(f.checkout, 'hook-ran');
  // The saving process ignores GIT_CONFIG_* inherited from another session.
  vi.stubEnv('HOME', f.checkout);
  vi.stubEnv('XDG_CONFIG_HOME', f.checkout);
  f.git('config', 'user.useConfigOnly', 'true');
  const { headCommit, open } = f.look();
  mkdirSync(hooks, { recursive: true });
  for (const name of ['pre-commit', 'commit-msg', 'post-commit', 'reference-transaction', 'post-index-change']) {
    writeFileSync(join(hooks, name), `#!/bin/sh\ntouch '${ran.replaceAll('\\', '/')}'\n`); chmodSync(join(hooks, name), 0o755);
  }
  f.save(open!.seen, headCommit);
  expect(existsSync(ran)).toBe(false);
  expect(f.git('log', '-1', '--format=%s|%an|%ae')).toBe('Card changes|Branchloom|member-result@branchloom.invalid');
});

it('keeps what a review saw, and notices what comes after it', async () => {
  const f = fixture(), print = async () => { const work = await folderWork(f.run.cardId, f.path, f.run.baseCommit!); if ('missing' in work) throw new Error(work.missing); return work.fingerprint; };
  const reviewed = await print();
  f.save();
  expect(await print()).toBe(reviewed);
  writeFileSync(join(f.path, 'new.txt'), 'better\n');
  const changed = await print();
  expect(changed).not.toBe(reviewed);
  f.save();
  expect(await print()).toBe(changed);
});
