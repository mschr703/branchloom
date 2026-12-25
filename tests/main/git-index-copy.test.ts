import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { previewCardDiff } from '../../src/main/diff-review';
import { madeByGit } from '../../src/main/divergent-integration';
import { withFolderTree } from '../../src/main/folder-tree';
import { copyGitIndex } from '../../src/main/git-index-copy';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { changeUnnoticed } from './unnoticed-change';

let root: string, repo: string;
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
const commit = (files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) writeFileSync(join(repo, name), text);
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'Synthetic change');
  return git(repo, 'rev-parse', 'HEAD');
};
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'branchloom-index-copy-')); repo = join(root, 'repo'); mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  for (const [name, value] of [['core.autocrlf', 'false'], ['user.name', 'Synthetic Person'], ['user.email', 'person@example.invalid']]) git(repo, 'config', name!, value!);
  commit({ 'stop.txt': 'stop 3\n', 'menu.txt': 'soup\n' });
});
afterEach(() => removeFolder(root));

describe('a change of the same length right after Git last looked', () => {
  it('is seen with a copy of the index', () => {
    changeUnnoticed(repo, 'stop.txt', 'stop 4\n');
    const copy = join(root, 'index');
    copyGitIndex(join(repo, '.git', 'index'), copy);
    expect(readFileSync(copy).equals(readFileSync(join(repo, '.git', 'index')))).toBe(true);
    const names = spawnSync('git', ['diff', '--name-only'], { cwd: repo, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_INDEX_FILE: copy } });
    expect(names.stdout.trim()).toBe('stop.txt');
  });

  it('belongs to what a folder holds', () => {
    changeUnnoticed(repo, 'stop.txt', 'stop 4\n');
    expect(withFolderTree(repo, (tree, read) => read(['diff', '--name-only', 'HEAD', tree], 1_000).trim())).toBe('stop.txt');
  });

  it('is in the comparison of a card that also has new files', () => {
    const store = new StudioStore(join(root, 'studio.sqlite'));
    try {
      const projectId = store.createProject({ name: 'Synthetic', path: repo }).id;
      const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Stops' });
      const { path } = ensureCardWorktree(store, card.id);
      writeFileSync(join(path, 'new.txt'), 'new\n');
      changeUnnoticed(path, 'stop.txt', 'stop 4\n');
      expect(previewCardDiff(store, card.id)!.files.map(file => file.path)).toEqual(['new.txt', 'stop.txt']);
    } finally { store.close(); }
  });

  it('keeps the folder of a merge in which somebody worked', () => {
    const base = git(repo, 'rev-parse', 'HEAD'), target = commit({ 'stop.txt': 'stop 5\n', 'menu.txt': 'cake\n' });
    git(repo, 'checkout', '-qb', 'card', base);
    const source = commit({ 'stop.txt': 'stop 6\n' }), folder = join(root, 'merge');
    git(repo, 'worktree', 'add', '-q', '-b', 'joined', folder, target);
    expect(spawnSync('git', ['merge', '--no-commit', source], { cwd: folder, windowsHide: true }).status).toBe(1);
    // Git names both sides in the marks of the conflict, and so does the check.
    expect(madeByGit(folder, { target, source })).toBe(true);
    changeUnnoticed(folder, 'menu.txt', 'stew\n');
    expect(madeByGit(folder, { target, source })).toBe(false);
  });
});
