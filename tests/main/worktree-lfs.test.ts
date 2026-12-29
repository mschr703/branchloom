import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { withoutHooks } from '../../src/main/divergent-integration';
import { removeFolder } from '../../src/main/remove-folder';
import * as inspection from '../../src/main/worktree-inspection';
import { createCheckout } from '../../src/main/worktree-space';

const sink = process.platform === 'win32' ? 'NUL' : '/dev/null';

it('sends checkout inspections and card saves to the platform null device', () => {
  const option = 'core.hooksPath=' + sink;
  expect(inspection.gitOptions.filter(arg => arg.startsWith('core.hooksPath='))).toEqual([option]);
  expect(withoutHooks(args => args)).toEqual(['-c', option]);
});

it('materializes a local LFS object in full and sparse cards without adding hooks or losing real files', ctx => {
  const top = mkdtempSync(join(tmpdir(), 'branchloom-lfs-'));
  const root = join(top, 'project'), hooks = join(top, 'project-hooks'), templates = join(top, 'templates');
  const env = { ...inspection.localGitEnvironment(), HOME: top, USERPROFILE: top, XDG_CONFIG_HOME: top,
    GIT_CONFIG_GLOBAL: sink, GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1', GIT_TEMPLATE_DIR: templates,
    GIT_CEILING_DIRECTORIES: top };
  const clean = vi.spyOn(inspection, 'localGitEnvironment').mockReturnValue(env);
  try {
    for (const dir of [root, hooks, templates]) mkdirSync(dir);
    const options = { env, windowsHide: true, timeout: 20_000, encoding: 'utf8' as const };
    const installed = spawnSync('git-lfs', ['version'], { ...options, cwd: root });
    if ((installed.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return ctx.skip('Requires local Git LFS');
    expect(installed.status).toBe(0);
    const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=' + sink,
      '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { ...options, cwd }).trim();
    git(root, 'init', '-q', '-b', 'main');
    // No lfs install, remote, user configuration or hook scripts in this fixture.
    git(root, 'config', '--local', 'core.hooksPath', hooks);
    git(root, 'config', '--local', 'core.autocrlf', 'false');
    git(root, 'config', '--local', 'filter.lfs.process', 'git-lfs filter-process');
    git(root, 'config', '--local', 'filter.lfs.required', 'true');
    const bytes = Buffer.from([0, 3, 10, 20, 255]);
    writeFileSync(join(root, '.gitattributes'), '*.bin filter=lfs -text\n');
    writeFileSync(join(root, 'art.bin'), bytes);
    mkdirSync(join(root, 'dev', 'null'), { recursive: true });
    writeFileSync(join(root, 'dev', 'null', 'real.txt'), 'tracked\n');
    writeFileSync(join(root, 'extra.txt'), 'full only\n');
    git(root, 'add', '--all');
    git(root, 'commit', '-qm', 'LFS object');
    const commit = git(root, 'rev-parse', 'HEAD');
    expect(git(root, 'show', 'HEAD:art.bin')).toMatch(/^version https:\/\/git-lfs.github.com\/spec\/v1\r?\n/);
    for (const branch of ['full', 'sparse']) {
      const path = join(top, branch), selected = branch === 'full' ? [] : ['art.bin', 'dev'];
      createCheckout({ root, path, branch, selected, running: 0, commit });
      expect(readFileSync(join(path, 'art.bin'))).toEqual(bytes);
      expect(readdirSync(path).includes('extra.txt')).toBe(branch === 'full');
      expect(readdirSync(join(path, 'dev', 'null'))).toEqual(['real.txt']);
      expect(readFileSync(join(path, 'dev', 'null', 'real.txt'), 'utf8')).toBe('tracked\n');
      expect(git(path, 'status', '--porcelain', '--untracked-files=all', '--ignored')).toBe('');
    }
    expect(clean).toHaveBeenCalled();
    expect(readdirSync(hooks)).toEqual([]);
    expect(readdirSync(join(root, 'dev', 'null'))).toEqual(['real.txt']);
    expect(execFileSync('git', ['config', '--local', '--get', 'core.hooksPath'], { ...options, cwd: root }).trim()).toBe(hooks);
  } finally {
    clean.mockRestore();
    removeFolder(top);
  }
}, 90_000);
