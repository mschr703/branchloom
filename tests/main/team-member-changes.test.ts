import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { collectTeamMemberChangedPaths, shareableTeamMemberPath } from '../../src/main/team-member-changes';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-changes-')); roots.push(root);
  const git = (args: string[]) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error(String(result.stderr));
    return result.stdout.trim();
  };
  git(['init', '-q']);
  writeFileSync(join(root, 'old.txt'), 'first');
  git(['add', 'old.txt']);
  git(['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qm', 'base']);
  return { root, git, base: git(['rev-parse', 'HEAD']) };
}

it('reports committed renames, staged and unstaged edits, and untracked paths relative to the reserved base', () => {
  const f = fixture();
  f.git(['mv', 'old.txt', 'renamed.txt']);
  f.git(['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qm', 'rename']);
  writeFileSync(join(f.root, 'renamed.txt'), 'edited');
  mkdirSync(join(f.root, 'src'));
  writeFileSync(join(f.root, 'src', 'staged.ts'), 'staged');
  f.git(['add', 'src/staged.ts']);
  writeFileSync(join(f.root, 'src', 'new.ts'), 'new');
  expect(collectTeamMemberChangedPaths(f.root, f.base).sort())
    .toEqual(['old.txt', 'renamed.txt', 'src/new.ts', 'src/staged.ts']);
});

it('reports and checks paths only in the selected worktree despite inherited Git paths', () => {
  const f = fixture(), other = mkdtempSync(join(tmpdir(), 'branchloom-other-worktree-'));
  roots.push(other);
  f.git(['worktree', 'add', '-q', '--detach', other, f.base]);
  const gitDir = f.git(['-C', other, 'rev-parse', '--absolute-git-dir']);
  f.git(['-C', other, 'rm', '-q', 'old.txt']);
  writeFileSync(join(other, 'other-only.txt'), 'other');
  writeFileSync(join(f.root, 'selected.txt'), 'selected');
  const inspect = vi.fn((_paths: string[]) => true);
  vi.stubEnv('GIT_DIR', gitDir);
  vi.stubEnv('GIT_WORK_TREE', other);
  vi.stubEnv('GIT_INDEX_FILE', join(gitDir, 'index'));
  try {
    expect(collectTeamMemberChangedPaths(f.root, f.base, inspect)).toEqual(['selected.txt']);
    expect(inspect).toHaveBeenCalledExactlyOnceWith(['selected.txt']);
  } finally { vi.unstubAllEnvs(); }
});

it('excludes sensitive path names and rejects an unavailable base', () => {
  const f = fixture();
  writeFileSync(join(f.root, '.env.local'), 'synthetic');
  writeFileSync(join(f.root, 'credentials.json'), 'synthetic');
  writeFileSync(join(f.root, 'visible.txt'), 'synthetic');
  expect(collectTeamMemberChangedPaths(f.root, f.base)).toEqual(['visible.txt']);
  expect(() => collectTeamMemberChangedPaths(f.root, '0'.repeat(40))).toThrow('unavailable');
});

it('does not share a path name containing control characters', () => {
  expect(shareableTeamMemberPath('src/line\nbreak.ts')).toBeNull();
  expect(shareableTeamMemberPath('src/tab\tname.ts')).toBeNull();
});
