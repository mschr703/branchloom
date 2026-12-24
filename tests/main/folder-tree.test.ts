import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { readChanges } from '../../src/main/diff-review';
import { withFolderTree } from '../../src/main/folder-tree';
import { removeFolder } from '../../src/main/remove-folder';

let root: string, repo: string, folder: string;
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'branchloom-tree-test-')); repo = join(root, 'repo'); folder = join(root, 'the folder');
  mkdirSync(repo); git(repo, 'init', '-q', '-b', 'main');
  for (const [name, value] of [['core.autocrlf', 'false'], ['user.name', 'Synthetic Person'], ['user.email', 'person@example.invalid']]) git(repo, 'config', name!, value!);
  writeFileSync(join(repo, 'page.css'), 'one\n'); writeFileSync(join(repo, 'old.txt'), 'old\n'); writeFileSync(join(repo, '.gitignore'), 'out/\n');
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'base'); git(repo, 'worktree', 'add', '-q', '-b', 'side', folder);
});
afterEach(() => removeFolder(root));

it('names everything a commit would hold and leaves the repository as it is', () => {
  writeFileSync(join(folder, 'page.css'), 'two\n'); writeFileSync(join(folder, 'neu ä.ts'), 'new\n'); unlinkSync(join(folder, 'old.txt'));
  mkdirSync(join(folder, 'out')); writeFileSync(join(folder, 'out', 'big.js'), 'ignored\n');
  const state = () => [git(folder, 'status', '--porcelain'), git(folder, 'count-objects'), git(folder, 'ls-files', '--stage')];
  const before = state(), base = git(folder, 'rev-parse', 'HEAD');
  const { tree, files } = withFolderTree(folder, (tree, read) => ({ tree, files: readChanges(read, [base, tree], false).files }));
  expect(files.map(file => [file.path, file.status, file.added, file.removed])).toEqual([['neu ä.ts', 'added', 1, 0], ['old.txt', 'deleted', 0, 1], ['page.css', 'modified', 1, 1]]);
  expect(state()).toEqual(before);
  expect(withFolderTree(folder, again => again)).toBe(tree);
  // It is the tree of the real commit, so whoever looked at it knows exactly what will be saved.
  git(folder, 'add', '-A'); git(folder, 'commit', '-qm', 'all');
  expect(git(folder, 'rev-parse', 'HEAD^{tree}')).toBe(tree);
  expect(withFolderTree(folder, again => again)).toBe(tree);
  writeFileSync(join(folder, 'page.css'), 'three\n');
  expect(withFolderTree(folder, again => again)).not.toBe(tree);
});
