import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { TeamMemberRun } from '../../src/main/team-workspace';
import { MAX_NEW_FILES } from '../../src/main/diff-review';
import { previewConnectedTeamResult, previewOwnTeamMemberResult, previewTeamMemberResult } from '../../src/main/team-member-result-preview';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture(checkoutName = 'checkout') {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-result-preview-'));
  roots.push(root);
  const checkout = join(root, checkoutName);
  mkdirSync(checkout);
  const git = (cwd: string, args: string[], input?: string): string => {
    const result = spawnSync('git', args, { cwd, input, encoding: 'utf8', windowsHide: true });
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

it('keeps an empty subject at the 20-commit boundary and counts the full longer history', () => {
  const f = fixture();
  // One import instead of starting 22 separate Git processes on Windows.
  const history = Array.from({ length: 22 }, (_, i) => {
    const subject = i === 2 ? '' : `Change ${i + 1}`;
    return ['commit refs/heads/history', `mark :${i + 1}`,
      `committer Synthetic <synthetic@example.invalid> ${2_000_000_000 + i} +0000`,
      `data ${subject.length}`, subject, `from ${i ? ':' + i : f.run.baseCommit}`,
      ...(i === 21 ? ['M 100644 inline base.txt', 'data 5', 'final'] : []), ''].join('\n');
  }).join('\n');
  f.git(f.path, ['fast-import', '--quiet'], history);
  f.git(f.path, ['merge', '--ff-only', 'history']);
  const shortBase = f.git(f.path, ['rev-parse', 'HEAD~20']);
  const short = previewTeamMemberResult({ run: { ...f.run, baseCommit: shortBase }, worktreeBase: f.worktreeBase });
  expect(short).toMatchObject({ commitCount: 20, commitsTruncated: false, eligibleForContentReview: true });
  expect(short.commits).toHaveLength(20);
  expect(short.commits[0]?.subject).toBe('Change 22');
  expect(short.commits[19]?.subject).toBe('');
  const full = previewTeamMemberResult(f);
  expect(full).toMatchObject({ commitCount: 22, commitsTruncated: true, commits: short.commits });
});

it('blocks sensitive, wrong-branch and unconfirmed results without editing the worktree', () => {
  const f = fixture();
  writeFileSync(join(f.path, '.env.local'), 'SYNTHETIC=1');
  f.git(f.path, ['add', '.env.local']);
  f.commit('Add local fixture');
  const blocked = previewTeamMemberResult({ run: f.run, worktreeBase: f.worktreeBase });
  expect(blocked.eligibleForContentReview).toBe(false);
  expect(blocked.blockers.join(' ')).toMatch(/credentials/);
  f.git(f.path, ['checkout', '-q', '-b', 'other-branch']);
  const changed = previewTeamMemberResult({ run: { ...f.run, state: 'running' }, worktreeBase: f.worktreeBase });
  expect(changed.blockers.join(' ')).toMatch(/run branch/);
  expect(changed.blockers.join(' ')).toMatch(/not confirmed/);
  expect(() => previewTeamMemberResult({ run: { ...f.run, id: randomUUID() },
    worktreeBase: f.worktreeBase })).toThrow('unavailable');
});

/** Everything Git knows about the folder and its repository, to show that looking changes nothing. */
const state = ({ git, path }: ReturnType<typeof fixture>) => [['status', '--porcelain'], ['rev-parse', 'HEAD'], ['for-each-ref'], ['count-objects', '-v'], ['ls-files', '-s']].map(args => git(path, args));

it('offers a result without any commit and writes nothing into the repository for it', () => {
  const f = fixture();
  mkdirSync(join(f.path, 'src'));
  writeFileSync(join(f.path, 'src', 'page.ts'), 'export const page = true;');
  writeFileSync(join(f.path, 'base.txt'), 'changed');
  const before = state(f), preview = previewTeamMemberResult({ run: f.run, worktreeBase: f.worktreeBase });
  expect(preview).toMatchObject({ headCommit: f.run.baseCommit, commitCount: 0, commits: [], changedPaths: ['base.txt', 'src/page.ts'],
    open: { paths: ['base.txt', 'src/page.ts'], more: false }, blockers: [], eligibleForContentReview: true });
  expect(state(f)).toEqual(before);

  // The same files give the same state, and any change to them gives another one.
  const again = () => previewTeamMemberResult({ run: f.run, worktreeBase: f.worktreeBase }).open!.seen;
  expect(again()).toBe(preview.open!.seen);
  writeFileSync(join(f.path, 'base.txt'), 'changed again');
  expect(again()).not.toBe(preview.open!.seen);
});

it('previews just the open edit using the selected worktree, global line endings and ignores', () => {
  const f = fixture();
  writeFileSync(join(f.root, '.gitconfig'), '[core]\n\tautocrlf = true\n\texcludesFile = ~/member.ignore\n');
  writeFileSync(join(f.root, 'member.ignore'), 'generated.txt\n');
  vi.stubEnv('HOME', f.root);
  vi.stubEnv('XDG_CONFIG_HOME', f.root);
  vi.stubEnv('GIT_CONFIG_GLOBAL', undefined);
  try {
    writeFileSync(join(f.path, 'base.txt'), 'first\nsecond\n');
    f.commit('Seed LF');
    const run = { ...f.run, baseCommit: f.git(f.path, ['rev-parse', 'HEAD']) };
    writeFileSync(join(f.path, 'base.txt'), 'first\r\nsecond\r\n');
    writeFileSync(join(f.path, 'generated.txt'), 'ignored');
    writeFileSync(join(f.path, 'edit.txt'), 'intentional');
    vi.stubEnv('GIT_DIR', join(f.checkout, '.git'));
    vi.stubEnv('GIT_WORK_TREE', f.checkout);
    vi.stubEnv('GIT_INDEX_FILE', join(f.checkout, '.git', 'index'));
    expect(previewTeamMemberResult({ run, worktreeBase: f.worktreeBase })).toMatchObject({
      changedPaths: ['edit.txt'], open: { paths: ['edit.txt'] }, eligibleForContentReview: true, blockers: [],
    });
  } finally { vi.unstubAllEnvs(); }
});

it('names what is open next to the commits, and nothing once the last commit holds it', () => {
  const f = fixture();
  writeFileSync(join(f.path, 'first.txt'), 'first');
  f.git(f.path, ['add', 'first.txt']);
  f.commit('First part');
  writeFileSync(join(f.path, 'second.txt'), 'second');
  rmSync(join(f.path, 'base.txt'));
  const look = () => previewTeamMemberResult({ run: f.run, worktreeBase: f.worktreeBase });
  expect(look()).toMatchObject({ commitCount: 1, changedPaths: ['base.txt', 'first.txt', 'second.txt'], open: { paths: ['base.txt', 'second.txt'] }, eligibleForContentReview: true });
  f.git(f.path, ['add', '-A']);
  f.commit('Second part');
  expect(look().open).toBeUndefined();

  // Only the notes of Git are behind here, as after a crash.
  f.git(f.path, ['read-tree', f.run.baseCommit]);
  expect(f.git(f.path, ['status', '--porcelain'])).not.toBe('');
  expect(look()).toMatchObject({ commitCount: 2, blockers: [], eligibleForContentReview: true });
  expect(look().open).toBeUndefined();
});

it('holds open files to the same rules as committed ones', () => {
  const f = fixture(), look = () => previewTeamMemberResult({ run: f.run, worktreeBase: f.worktreeBase });
  expect(look().blockers).toEqual(['The result has no commits after the reserved Git base.']);
  writeFileSync(join(f.path, '.env.local'), 'SYNTHETIC=1');
  expect(look()).toMatchObject({ open: { paths: ['.env.local'] }, blockers: [expect.stringContaining('credentials')], eligibleForContentReview: false });
  rmSync(join(f.path, '.env.local'));
  // Windows only lets some accounts make links.
  if (process.platform !== 'win32') {
    symlinkSync('../outside', join(f.path, 'link'));
    expect(look().blockers).toEqual([expect.stringContaining('Symbolic links')]);
    rmSync(join(f.path, 'link'));
  }
  for (let i = 0; i < 101; i++) writeFileSync(join(f.path, `file-${i}.txt`), String(i));
  const many = look();
  expect(many.blockers).toEqual([expect.stringContaining('too many files')]);
  expect(many.open).toMatchObject({ more: true });
  expect(many.open!.paths).toHaveLength(100);
});

it('accepts exactly the untracked file limit and blocks one more before building the open tree', () => {
  const f = fixture();
  // Restore files removed from the index. Only base.txt differs from the reserved
  // commit, so the separate limit on paths actually changed does not hide this boundary.
  const restored = join(f.path, 'restored');
  mkdirSync(restored);
  for (let i = 0; i < MAX_NEW_FILES; i++) writeFileSync(join(restored, `${i}.txt`), 'same');
  f.git(f.path, ['add', 'restored']);
  f.commit('Seed the reserved base');
  const run = { ...f.run, baseCommit: f.git(f.path, ['rev-parse', 'HEAD']) };
  f.git(f.path, ['rm', '-qr', '--cached', '--', 'restored']);
  f.git(f.path, ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qm', 'Untrack files']);
  writeFileSync(join(f.path, 'base.txt'), 'changed');
  const look = () => previewTeamMemberResult({ run, worktreeBase: f.worktreeBase });
  expect(look()).toMatchObject({ changedPaths: ['base.txt'], eligibleForContentReview: true, open: { more: true } });
  writeFileSync(join(restored, 'extra.txt'), 'same');
  const tooMany = look();
  expect(tooMany.blockers).toContainEqual(expect.stringContaining('too many files'));
  expect(tooMany.open).toBeUndefined();
});

it('ignores a branch-like rename source and checks the linked worktree index lock under a spaced path', () => {
  const f = fixture('checkout with spaces');
  const source = '# branch.head not-the-branch';
  writeFileSync(join(f.path, source), 'original');
  f.git(f.path, ['add', '--', source]);
  f.commit();
  f.git(f.path, ['mv', '--', source, 'renamed.txt']);
  expect(previewTeamMemberResult(f)).toMatchObject({ branch: `branchloom/member-${f.run.id}`,
    changedPaths: ['renamed.txt'], open: { paths: [source, 'renamed.txt'] }, eligibleForContentReview: true });
  const lock = f.git(f.path, ['rev-parse', '--path-format=absolute', '--git-path', 'index.lock']);
  writeFileSync(lock, '');
  const blocked = previewTeamMemberResult(f);
  expect(blocked.blockers).toContainEqual(expect.stringContaining('still open in this folder'));
  expect(blocked.open).toBeUndefined();
});

it('leaves an open merge to a person', () => {
  const f = fixture();
  f.git(f.path, ['checkout', '-q', '-b', 'other']);
  writeFileSync(join(f.path, 'other.txt'), 'other');
  f.git(f.path, ['add', 'other.txt']);
  f.commit('Other work');
  f.git(f.path, ['checkout', '-q', `branchloom/member-${f.run.id}`]);
  f.git(f.path, ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'merge', '-q', '--no-ff', '--no-commit', 'other']);
  const preview = previewTeamMemberResult({ run: f.run, worktreeBase: f.worktreeBase });
  expect(preview.blockers).toContainEqual(expect.stringContaining('still open in this folder'));
  expect(preview.open).toBeUndefined();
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
