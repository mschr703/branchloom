import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { branchesInside, commitOf, oncePerLook, withBranchLook } from '../../src/main/git-defaults';
import { hasCommit } from '../../src/main/queue-width';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
function git(cwd: string, ...args: string[]) {
  const { status, stdout, stderr } = spawnSync('git', ['-c', 'user.name=Example', '-c', 'user.email=qa@example.invalid', ...args], { cwd, encoding: 'utf8', windowsHide: true });
  if (status) throw new Error(stderr);
  return stdout.trim();
}
const save = (path: string, file: string) => { writeFileSync(join(path, file), file); git(path, 'add', '-A'); git(path, 'commit', '-qm', file); return git(path, 'rev-parse', 'HEAD'); };
function empty() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-look-')), path = join(root, 'zug');
  roots.push(root); mkdirSync(path);
  git(path, 'init', '-q', '-b', 'main');
  return path;
}

it('knows during a look where the branches stand and what a commit contains, exactly as Git says it', () => {
  const path = empty(), base = save(path, 'base');
  git(path, 'checkout', '-qb', 'waggon'); const waggon = save(path, 'waggon');
  git(path, 'checkout', '-q', '-b', 'fahrt', base); const fahrt = save(path, 'fahrt');
  git(path, 'checkout', '-q', 'main'); git(path, 'merge', '-q', '--no-ff', '-m', 'Adopt', 'waggon');
  git(path, 'tag', '-am', 'A tag is no branch', 'v1');
  const refs = ['HEAD', 'refs/heads/main', 'refs/heads/waggon', 'refs/heads/fahrt', 'refs/heads/gone', 'refs/tags/v1', waggon];
  const plain = refs.map(ref => commitOf(path, ref)), head = git(path, 'rev-parse', 'HEAD');
  expect(plain).toEqual([head, head, waggon, fahrt, null, head, waggon]);
  // Outside of a look nothing is known in advance.
  expect(branchesInside(path, head)).toBeUndefined();
  withBranchLook(() => {
    expect(refs.map(ref => commitOf(path, ref))).toEqual(plain);
    expect([...branchesInside(path, head)!].sort()).toEqual(['refs/heads/main', 'refs/heads/waggon']);
    expect([...branchesInside(path, fahrt)!]).toEqual(['refs/heads/fahrt']);
    expect(branchesInside(path, 'f'.repeat(40))).toBeNull();
  });
  git(path, 'checkout', '-q', '--detach', waggon);
  withBranchLook(() => expect(commitOf(path, 'HEAD')).toBe(waggon));
});

it('keeps one state for a whole look and sees everything new in the next one', () => {
  const path = empty(), first = save(path, 'first');
  let asked = 0;
  const status = () => oncePerLook(path, () => ++asked);
  withBranchLook(() => {
    expect([commitOf(path, 'HEAD'), commitOf(path, 'refs/heads/main')]).toEqual([first, first]);
    git(path, 'commit', '-q', '--allow-empty', '-m', 'meanwhile');
    expect([commitOf(path, 'HEAD'), commitOf(path, 'refs/heads/main')]).toEqual([first, first]);
    // A branch that moved during the look does not count as adopted by it.
    expect(branchesInside(path, git(path, 'rev-parse', 'HEAD'))!.size).toBe(0);
    expect([status(), status()]).toEqual([1, 1]);
    // A look within a look is the same one.
    withBranchLook(() => expect(status()).toBe(1));
    expect(status()).toBe(1);
  });
  expect(commitOf(path, 'HEAD')).not.toBe(first);
  expect([status(), status()]).toEqual([2, 3]);
  expect(() => withBranchLook(() => { throw new Error('Git was too slow'); })).toThrow('Git was too slow');
  expect(branchesInside(path, first)).toBeUndefined();
});

it('remembers that a project has a commit only as long as HEAD names the same branch', () => {
  const path = empty(), inside = join(path, 'server');
  mkdirSync(inside);
  expect(hasCommit(path)).toBe(false);
  save(path, 'first');
  expect([hasCommit(path), hasCommit(path), hasCommit(inside)]).toEqual([true, true, true]);
  git(path, 'checkout', '-q', '--orphan', 'neu');
  expect([hasCommit(path), hasCommit(inside)]).toEqual([false, false]);
  git(path, 'checkout', '-qf', 'main');
  git(path, 'worktree', 'add', '-q', '-b', 'karte', join(path, '..', 'karte'));
  expect([hasCommit(path), hasCommit(join(path, '..', 'karte'))]).toEqual([true, true]);
  rmSync(join(path, '.git'), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  expect(hasCommit(path)).toBe(false);
  git(path, 'init', '-q', '-b', 'main');
  expect(hasCommit(path)).toBe(false);
});
