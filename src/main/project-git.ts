import { gitPathOptions } from './git-long-paths';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DiffTooLarge } from './diff-review';
import { requireAnswer, unlessSlow } from './git-defaults';

export const NOT_GIT = 'The project folder could not be read by Git.';
const nothing = process.platform === 'win32' ? 'NUL' : '/dev/null';

export type Git = (args: string[], options?: { answers?: readonly number[]; max?: number; input?: string; encoding?: BufferEncoding }) => { output: string; status: number };
/** Git with the normal settings of the person, because it works in their folder. Nothing in there is started by it. */
export function gitIn(cwd: string, env: NodeJS.ProcessEnv = {}): Git {
  const plain = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key) || key === 'GIT_CONFIG_GLOBAL'));
  return (args, { answers = [0], max = 64 * 1024 * 1024, input, encoding = 'utf8' } = {}) => {
    const result = spawnSync('git', [...gitPathOptions, '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', '-c', 'diff.suppressBlankEmpty=false', '-c', `core.hooksPath=${nothing}`, ...args], {
      cwd, input, encoding, timeout: 120_000, maxBuffer: max, windowsHide: true,
      env: { ...plain, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1', ...env },
    });
    if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOBUFS') throw new DiffTooLarge();
    requireAnswer(result.error);
    if (result.error || !answers.includes(result.status ?? -1)) throw new Error(NOT_GIT);
    return { output: result.stdout, status: result.status! };
  };
}
export const line = (git: Git, ...args: string[]) => git(args).output.trim();
export const names = (output: string) => output.split('\0').filter(Boolean);
export const contains = (git: Git, commit: string, head: string) => git(['merge-base', '--is-ancestor', commit, head], { answers: [0, 1, 128] }).status === 0;
export const treeOf = (git: Git, commit: string) => line(git, 'rev-parse', '--verify', `${commit}^{tree}`);
/**
 * How two commits stand to each other: `head` is in the history of `target`, it goes on from there, or both went their own way.
 * That never changes, so one question is enough for as long as somebody works with these two.
 */
export type Ancestry = 'inside' | 'ahead' | 'apart';
export function ancestryOf(git: Git, target: string, head: string): Ancestry {
  const base = git(['merge-base', target, head], { answers: [0, 1, 128] }).output.trim();
  return base === head ? 'inside' : base === target ? 'ahead' : 'apart';
}
const BRANCHLOOM = ['-c', 'user.name=Branchloom', '-c', 'user.email=integration@branchloom.invalid'];
/** Whoever has no name in Git gets one from Branchloom. */
export function namedBy(git: Git): string[] {
  try { git(['var', 'GIT_AUTHOR_IDENT']); git(['var', 'GIT_COMMITTER_IDENT']); return []; }
  catch (error) { return unlessSlow(error, BRANCHLOOM); }
}
/** The same without asking first. Git makes no commit for somebody without a name. */
export function commitTree(git: Git, ...args: string[]): string {
  try { return line(git, 'commit-tree', ...args); } catch { return line(git, ...BRANCHLOOM, 'commit-tree', ...args); }
}

/** Where a folder belongs and what it stands on, in one question. The places stay the same. The branch and its commit only count for this moment. */
export interface Standing { root: string; gitDir: string; commonDir: string; objects: string; index: string; head: string; branch: string | null }
export function standingOf(path: string): Standing {
  const [root, gitDir, commonDir, objects, index, head, ref] = gitIn(path)(['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir',
    '--git-path', 'objects', '--git-path', 'index', 'HEAD^{commit}', '--symbolic-full-name', 'HEAD']).output.split(/\r?\n/) as [string, string, string, string, string, string, string];
  if (!/^[0-9a-f]{40,64}$/.test(head)) throw new Error(NOT_GIT);
  return { root, gitDir, commonDir, objects, index, head, branch: ref.startsWith('refs/heads/') ? ref.slice(11) : null };
}

/** Normal files right at the top of some states, all in one question. `null` where there is none, or a link or folder instead. */
export function topFiles(git: Git, states: readonly string[], files: readonly string[]): (state: string, file: string) => string | null {
  const wanted = [...new Set(states)].flatMap(state => [`${state}^{tree}`, ...files.map(file => `${state}:${file}`)]);
  // One letter for every byte, because Git counts bytes.
  const { output } = git(['cat-file', '--batch'], { input: wanted.join('\n') + '\n', encoding: 'latin1' }), found = new Map<string, string>();
  let at = 0, normal = new Set<string>();
  for (const name of wanted) {
    const end = output.indexOf('\n', at), [id = '', type, size = ''] = output.slice(at, end).split(' ');
    if (end < 0) throw new Error(NOT_GIT);
    at = end + 1;
    if (!/^\d+$/.test(size)) continue;
    const content = output.slice(at, at += Number(size));
    at += 1;
    if (name.endsWith('^{tree}')) normal = normalFiles(content, id.length / 2);
    else if (type === 'blob' && normal.has(name.slice(name.indexOf(':') + 1))) found.set(name, Buffer.from(content, 'latin1').toString('utf8'));
  }
  return (state, file) => found.get(`${state}:${file}`) ?? null;
}
/** A folder as Git keeps it: the kind of each entry, its name and the bytes of its object. */
function normalFiles(tree: string, objectBytes: number): Set<string> {
  const files = new Set<string>();
  for (let at = 0; at < tree.length;) {
    const space = tree.indexOf(' ', at), end = tree.indexOf('\0', space);
    if (space < 0 || end < 0) throw new Error(NOT_GIT);
    if (/^100(?:644|755)$/.test(tree.slice(at, space))) files.add(tree.slice(space + 1, end));
    at = end + 1 + objectBytes;
  }
  return files;
}
export function gitBusy(git: Git, directory = line(git, 'rev-parse', '--path-format=absolute', '--git-dir')): boolean {
  return ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'index.lock'].some(marker => existsSync(join(directory, marker)));
}
export const objectsOf = (path: string) => line(gitIn(path), 'rev-parse', '--path-format=absolute', '--git-path', 'objects');
