import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { ancestryOf, commitTree, contains, gitIn, line, standingOf, topFiles } from '../../src/main/project-git';
import { removeFolder } from '../../src/main/remove-folder';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) removeFolder(root); });

function repository(format = 'sha1') {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'branchloom-project-git-'))), path = join(root, 'project');
  roots.push(root);
  const git = (cwd: string, ...args: string[]) => {
    const { status, stdout, stderr } = spawnSync('git', ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', windowsHide: true });
    if (status !== 0) throw new Error(stderr);
    return stdout.trim();
  };
  git(root, 'init', '-q', '-b', 'main', `--object-format=${format}`, path);
  const commit = (files: Record<string, string>) => {
    for (const [name, text] of Object.entries(files)) { mkdirSync(join(path, name, '..'), { recursive: true }); writeFileSync(join(path, name), text); }
    git(path, 'add', '-A'); git(path, 'commit', '-q', '--allow-empty', '-m', 'work');
    return git(path, 'rev-parse', 'HEAD');
  };
  return { root, path, git: (...args: string[]) => git(path, ...args), commit };
}

it.each(['sha1', 'sha256'])('reads files of several states at once (%s)', format => {
  const { path, git, commit } = repository(format);
  // The second text looks like what Git writes between two files.
  const odd = `${'a'.repeat(40)} blob 5\nGr\u00fc\u00dfe \ud83d\ude82\n\n`;
  const first = commit({ 'package.json': '{"name":"Zürich"}', 'package-lock.json': odd, 'empty.json': '' });
  const second = commit({ 'package.json': '{}', 'package.json.bak/package.json': 'deeper' });
  const read = topFiles(gitIn(path), [first, `${second}^{tree}`, first], ['package.json', 'package-lock.json', 'empty.json', 'missing.json', 'package.json.bak']);
  expect(read(first, 'package.json')).toBe('{"name":"Zürich"}');
  expect(read(first, 'package-lock.json')).toBe(odd);
  expect(read(first, 'empty.json')).toBe('');
  expect(read(first, 'missing.json')).toBeNull();
  const tree = git('rev-parse', `${second}^{tree}`), again = topFiles(gitIn(path), [tree], ['package.json', 'package.json.bak']);
  expect(again(tree, 'package.json')).toBe('{}');
  // A folder is no file.
  expect(again(tree, 'package.json.bak')).toBeNull();
});

it('takes no link for a file, whatever it points to', () => {
  const { path, git, commit } = repository();
  commit({ 'real.json': '{"scripts":{"test":"real"}}' });
  const link = spawnSync('git', ['hash-object', '-w', '--stdin'], { cwd: path, input: 'real.json', encoding: 'utf8' }).stdout.trim();
  git('update-index', '--add', '--cacheinfo', `120000,${link},package.json`); git('update-index', '--add', '--cacheinfo', `160000,${git('rev-parse', 'HEAD')},module`);
  git('update-index', '--chmod=+x', 'real.json');
  const tree = git('write-tree'), read = topFiles(gitIn(path), [tree], ['package.json', 'module', 'real.json']);
  expect(read(tree, 'package.json')).toBeNull();
  expect(read(tree, 'module')).toBeNull();
  expect(read(tree, 'real.json')).toBe('{"scripts":{"test":"real"}}');
  expect(() => topFiles(gitIn(join(path, '..')), [tree], ['package.json'])).toThrow('could not be read');
});

it('knows how two commits stand to each other, like Git with two questions', () => {
  const { path, git, commit } = repository(), base = commit({ 'a.txt': 'a' }), left = commit({ 'b.txt': 'b' });
  git('checkout', '-q', '-b', 'other', base);
  const right = commit({ 'c.txt': 'c' }), own = gitIn(path);
  git('merge', '-q', '--no-edit', 'main');
  const joined = git('rev-parse', 'HEAD');
  git('checkout', '-q', '--orphan', 'alone');
  const alone = commit({ 'd.txt': 'd' }), all = [base, left, right, joined, alone];
  for (const target of all) for (const head of all) expect(ancestryOf(own, target, head)).toBe(contains(own, head, target) ? 'inside' : contains(own, target, head) ? 'ahead' : 'apart');
  expect(ancestryOf(own, base, 'f'.repeat(40))).toBe('apart');
});

it('says in one question where a folder belongs and what it stands on', () => {
  const { root, path, git, commit } = repository(), head = commit({ 'a.txt': 'a' }), same = (one: string, other: string) => expect(realpathSync.native(one)).toBe(realpathSync.native(other));
  // A tag with the name of the branch does not change the name of the branch.
  git('tag', 'main');
  const at = standingOf(path);
  expect(at).toMatchObject({ head, branch: 'main' });
  same(at.root, path); same(at.gitDir, join(path, '.git')); same(at.commonDir, join(path, '.git')); same(at.objects, join(path, '.git', 'objects')); same(at.index, join(path, '.git', 'index'));
  const card = join(root, 'card');
  git('worktree', 'add', '-q', '-b', 'Card/One.2', card);
  const there = standingOf(card);
  expect(there).toMatchObject({ head, branch: 'Card/One.2', objects: at.objects });
  same(there.root, card); same(there.commonDir, at.commonDir);
  expect(there.gitDir).not.toBe(at.gitDir); expect(there.index).toBe(`${there.gitDir}/index`);
  git('checkout', '-q', '--detach');
  expect(standingOf(path)).toMatchObject({ head, branch: null });
  git('checkout', '-q', '--orphan', 'empty');
  expect(() => standingOf(path)).toThrow('could not be read');
  expect(() => standingOf(root)).toThrow('could not be read');
});

it('makes a commit also for somebody without a name in Git', () => {
  const { path, git, commit } = repository(), head = commit({ 'a.txt': 'a' }), tree = git('rev-parse', 'HEAD^{tree}');
  const by = (made: string) => git('log', '-1', '--format=%an <%ae>, %cn', made);
  spawnSync('git', ['config', 'user.useConfigOnly', 'true'], { cwd: path });
  const nobody = gitIn(path, { GIT_CONFIG_GLOBAL: join(path, 'none'), GIT_CONFIG_NOSYSTEM: '1' });
  expect(by(commitTree(nobody, tree, '-p', head, '-m', 'One'))).toBe('Branchloom <integration@branchloom.invalid>, Branchloom');
  git('config', 'user.name', 'Mara'); git('config', 'user.email', 'mara@example.invalid');
  expect(by(commitTree(nobody, tree, '-p', head, '-m', 'Two'))).toBe('Mara <mara@example.invalid>, Mara');
  expect(() => commitTree(nobody, 'f'.repeat(40), '-m', 'Three')).toThrow('could not be read');
  expect(line(nobody, 'rev-parse', 'HEAD')).toBe(head);
});
