import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { publicCoreRevision } from '../../scripts/public-core-revision.mjs';

const official = 'https://github.com/mschr703/branchloom.git';
const folders: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of folders.splice(0)) rmSync(root, { force: true, recursive: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-core-'));
  folders.push(root);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const git = (...args: string[]) => execFileSync('git', [
    '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgSign=false',
    '-c', 'core.hooksPath=.git/disabled-hooks', '-c', 'core.autocrlf=false', ...args,
  ], { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...env, GIT_ALLOW_PROTOCOL: '' } }).trim();
  const renderer = join(root, 'src', 'renderer');
  mkdirSync(renderer, { recursive: true });
  writeFileSync(join(renderer, 'index.html'), 'fixture\n');
  writeFileSync(join(root, 'vite.config.mts'), 'export default {};\n');
  git('init', '-q');
  git('add', '.');
  git('commit', '-qm', 'Fixture');
  git('remote', 'add', 'origin', official);
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  return { root, renderer, git, head: git('rev-parse', 'HEAD') };
}

it('uses the exact clean commit for current and earlier release builds without a network request', () => {
  const { root, git, head } = fixture();
  expect(publicCoreRevision(root)).toBe(head);
  git('commit', '--allow-empty', '-qm', 'Local only');
  expect(publicCoreRevision(root)).toBeNull();
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const tip = git('rev-parse', 'HEAD');
  const shallow = join(root, '.git', 'shallow');
  writeFileSync(shallow, tip + '\n');
  expect(publicCoreRevision(root)).toBe(tip);
  git('checkout', '-q', '--detach', head);
  expect(publicCoreRevision(root)).toBeNull();
  rmSync(shallow);
  git('remote', 'set-url', 'origin', 'git@github.com:mschr703/branchloom.git');
  expect(publicCoreRevision(root)).toBe(head);
  git('update-ref', '-d', 'refs/remotes/origin/main');
  expect(publicCoreRevision(root)).toBeNull();
});

it('recognizes the worktree root independently of path spelling and rejects child directories', () => {
  const { root, renderer, head } = fixture();
  const spelling = process.platform === 'win32' ? root.toUpperCase() : root + '/src/..';
  expect(publicCoreRevision(spelling)).toBe(head);
  expect(publicCoreRevision(renderer)).toBeNull();
  expect(publicCoreRevision('.')).toBeNull();
});

it('refuses other remotes, ambiguous origins and URL rewrites', () => {
  const { root, git } = fixture();
  for (const url of ['https://github.com/other/branchloom', official + '/other', 'https://github.com.example.invalid/mschr703/branchloom']) {
    git('remote', 'set-url', 'origin', url);
    expect(publicCoreRevision(root)).toBeNull();
  }
  git('remote', 'set-url', 'origin', official);
  git('remote', 'set-url', '--add', 'origin', 'https://example.invalid/fixture');
  expect(publicCoreRevision(root)).toBeNull();
  git('config', '--replace-all', 'remote.origin.url', official);
  git('config', 'url.https://example.invalid/.insteadOf', 'https://github.com/');
  expect(publicCoreRevision(root)).toBeNull();
});

it('refuses untracked, changed, hidden and staged files even with status overrides', () => {
  const { root, renderer, git } = fixture();
  git('config', 'status.showUntrackedFiles', 'no');
  const extra = join(renderer, 'local.ts');
  writeFileSync(extra, 'local');
  expect(publicCoreRevision(root)).toBeNull();
  rmSync(extra);
  writeFileSync(join(renderer, 'index.html'), 'changed');
  expect(publicCoreRevision(root)).toBeNull();
  git('update-index', '--assume-unchanged', 'src/renderer/index.html');
  expect(publicCoreRevision(root)).toBeNull();
  git('update-index', '--no-assume-unchanged', 'src/renderer/index.html');
  git('add', '.');
  expect(publicCoreRevision(root)).toBeNull();
});

it('ignores injected revisions and Git directory overrides and never borrows a parent checkout', () => {
  const { root, renderer, head } = fixture();
  vi.stubEnv('GITHUB_SHA', 'a'.repeat(40));
  vi.stubEnv('VITE_GIT_SHA', 'b'.repeat(40));
  vi.stubEnv('GIT_WORK_TREE', renderer);
  vi.stubEnv('GIT_DIR', join(renderer, '.git'));
  expect(publicCoreRevision(renderer)).toBeNull();
  expect(publicCoreRevision(root)).toBe(head);
  vi.stubEnv('PATH', '');
  expect(publicCoreRevision(root)).toBeNull();
});
