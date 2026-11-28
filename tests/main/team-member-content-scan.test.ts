import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { scanTeamMemberCommittedContent } from '../../src/main/team-member-content-scan';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-content-'));
  roots.push(root);
  const git = (...args: string[]): string => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error(String(result.stderr));
    return result.stdout.trim();
  };
  const commit = (message: string): string => {
    git('add', '-A');
    git('-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
      'commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q');
  writeFileSync(join(root, 'README.md'), 'Synthetic project.\n');
  const baseCommit = commit('base');
  const scan = (headCommit = git('rev-parse', 'HEAD')) =>
    scanTeamMemberCommittedContent({ worktreePath: root, baseCommit, headCommit });
  return { root, git, commit, baseCommit, scan };
}

it('allows a bounded text-only commit without modifying the repository', () => {
  const f = fixture();
  mkdirSync(join(f.root, 'src'));
  writeFileSync(join(f.root, 'src', 'app.ts'), 'export const answer = 42;\n');
  const headCommit = f.commit('safe change');
  const result = f.scan(headCommit);
  expect(result).toMatchObject({ allowed: true, blockers: [], scannedBlobs: 1 });
  expect(result.scannedBytes).toBeGreaterThan(0);
  expect(f.git('status', '--porcelain')).toBe('');
  expect(f.git('rev-parse', 'HEAD')).toBe(headCommit);
  expect(JSON.stringify(result)).not.toContain(f.root);
});

it('screens intermediate committed blobs even when the final diff is harmless', () => {
  const f = fixture();
  const sampleSecret = `ghp_${'X'.repeat(25)}`;
  writeFileSync(join(f.root, 'src.txt'), `token=${sampleSecret}\n`);
  f.commit('intermediate secret');
  writeFileSync(join(f.root, 'src.txt'), 'safe final content\n');
  f.commit('replace secret');
  const result = f.scan();
  expect(result.allowed).toBe(false);
  expect(result.blockers).toContainEqual({ path: 'src.txt', category: 'credential' });
  expect(JSON.stringify(result)).not.toContain(sampleSecret);
});

it('inspects original Git objects even when a local replace ref hides a credential', () => {
  const f = fixture();
  const originalBranch = f.git('symbolic-ref', '--short', 'HEAD');
  const sampleSecret = `ghp_${'X'.repeat(25)}`;
  writeFileSync(join(f.root, 'src.txt'), sampleSecret);
  const originalHead = f.commit('original result');
  f.git('checkout', '-q', '-b', 'alternative', f.baseCommit);
  writeFileSync(join(f.root, 'src.txt'), 'harmless replacement');
  const replacement = f.commit('replacement result');
  f.git('checkout', '-q', originalBranch);
  f.git('replace', originalHead, replacement);
  const result = f.scan(originalHead);
  expect(result.allowed).toBe(false);
  expect(result.blockers).toContainEqual({ path: 'src.txt', category: 'credential' });
  expect(JSON.stringify(result)).not.toContain(sampleSecret);
});

it('blocks sensitive paths, LFS pointers, binary and oversized blobs by exact path', () => {
  const f = fixture();
  writeFileSync(join(f.root, '.env.local'), 'SYNTHETIC=1\n');
  writeFileSync(join(f.root, 'large.txt'), 'a'.repeat(512 * 1024 + 1));
  writeFileSync(join(f.root, 'binary.dat'), Buffer.from([1, 2, 0, 3]));
  writeFileSync(join(f.root, 'asset.txt'),
    `version https://git-lfs.github.com/spec/v1\noid sha256:${'0'.repeat(64)}\nsize 4\n`);
  f.commit('unsafe payloads');
  const blockers = f.scan().blockers;
  expect(blockers).toContainEqual({ path: '.env.local', category: 'sensitive-path' });
  expect(blockers).toContainEqual({ path: 'large.txt', category: 'oversize' });
  expect(blockers).toContainEqual({ path: 'binary.dat', category: 'binary' });
  expect(blockers).toContainEqual({ path: 'asset.txt', category: 'lfs-pointer' });
});

it('blocks committed symlinks and gitlinks even if a later commit removes them', () => {
  const f = fixture();
  // Use the index directly so the fixture works on Windows without symlink privileges.
  const blob = f.git('hash-object', '-w', '--stdin');
  f.git('update-index', '--add', '--cacheinfo', `120000,${blob},linked-file`);
  f.git('update-index', '--add', '--cacheinfo', `160000,${f.baseCommit},vendor/module`);
  f.git('-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '-qm', 'temporary links');
  f.git('rm', '-q', '--cached', 'linked-file', 'vendor/module');
  f.git('-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '-qm', 'remove links');
  const blockers = f.scan().blockers;
  expect(blockers).toContainEqual({ path: 'linked-file', category: 'symlink' });
  expect(blockers).toContainEqual({ path: 'vendor/module', category: 'submodule' });
});

it('fails closed on unrelated history and excessive commit count', () => {
  const f = fixture();
  const unrelated = '0'.repeat(40);
  expect(f.scan(unrelated).allowed).toBe(false);
  writeFileSync(join(f.root, 'step.txt'), 'first');
  const staleHead = f.commit('first');
  writeFileSync(join(f.root, 'step.txt'), 'second');
  f.commit('second');
  expect(f.scan(staleHead).blockers).toContainEqual({ path: '[history]', category: 'invalid-history' });
  for (let index = 0; index < 31; index += 1) {
    writeFileSync(join(f.root, 'step.txt'), String(index));
    f.commit(`step ${index}`);
  }
  expect(f.scan().blockers).toContainEqual({ path: '[history]', category: 'inspection-limit' });
});
