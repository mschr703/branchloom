import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DiffTooLarge } from './diff-review';

export const NOT_GIT = 'The project folder could not be read by Git.';
const nothing = process.platform === 'win32' ? 'NUL' : '/dev/null';

export type Git = (args: string[], options?: { answers?: readonly number[]; max?: number }) => { output: string; status: number };
/** Git with the normal settings of the person, because it works in their folder. Nothing in there is started by it. */
export function gitIn(cwd: string, env: NodeJS.ProcessEnv = {}): Git {
  const plain = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key) || key === 'GIT_CONFIG_GLOBAL'));
  return (args, { answers = [0], max = 64 * 1024 * 1024 } = {}) => {
    const result = spawnSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', '-c', 'diff.suppressBlankEmpty=false', '-c', `core.hooksPath=${nothing}`, ...args], {
      cwd, encoding: 'utf8', timeout: 120_000, maxBuffer: max, windowsHide: true,
      env: { ...plain, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1', ...env },
    });
    if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOBUFS') throw new DiffTooLarge();
    if (result.error || !answers.includes(result.status ?? -1)) throw new Error(NOT_GIT);
    return { output: result.stdout, status: result.status! };
  };
}
export const line = (git: Git, ...args: string[]) => git(args).output.trim();
export const names = (output: string) => output.split('\0').filter(Boolean);
export const contains = (git: Git, commit: string, head: string) => git(['merge-base', '--is-ancestor', commit, head], { answers: [0, 1, 128] }).status === 0;
export const treeOf = (git: Git, commit: string) => line(git, 'rev-parse', '--verify', `${commit}^{tree}`);
/** Whoever has no name in Git gets one from Branchloom. */
export function namedBy(git: Git): string[] {
  try { git(['var', 'GIT_AUTHOR_IDENT']); git(['var', 'GIT_COMMITTER_IDENT']); return []; }
  catch { return ['-c', 'user.name=Branchloom', '-c', 'user.email=integration@branchloom.invalid']; }
}
export function gitBusy(git: Git): boolean {
  const directory = line(git, 'rev-parse', '--path-format=absolute', '--git-dir');
  return ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'index.lock'].some(marker => existsSync(join(directory, marker)));
}
export const objectsOf = (path: string) => line(gitIn(path), 'rev-parse', '--path-format=absolute', '--git-path', 'objects');
