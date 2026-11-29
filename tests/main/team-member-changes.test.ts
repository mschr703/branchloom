import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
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
