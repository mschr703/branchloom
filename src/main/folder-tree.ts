import { gitPathOptions, requireCompleteGitPaths } from './git-long-paths';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { DiffTooLarge, type DiffGit } from './diff-review';
import { copyGitIndex } from './git-index-copy';
import { removeFolder } from './remove-folder';

function run(cwd: string, args: string[], maxBuffer: number, env: NodeJS.ProcessEnv = {}): string {
  const result = spawnSync('git', [...gitPathOptions, '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', '-c', 'diff.suppressBlankEmpty=false', ...args], {
    cwd, encoding: 'utf8', timeout: 30_000, maxBuffer, windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1', ...env },
  });
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOBUFS') throw new DiffTooLarge();
  if (result.error || result.status !== 0) throw new Error('Could not read the files of this folder.');
  requireCompleteGitPaths(args, result.stderr);
  return result.stdout;
}
const line = (cwd: string, args: string[]) => run(cwd, args, 64_000).trim();

/**
 * The tree that a commit of everything in this folder would have, with changed, new and deleted files. Ignored files stay out.
 * It is made with an index and an object folder of its own that only live as long as `work`, so looking writes nothing into the
 * repository. `git` knows the tree, for example for `readChanges(git, [base, tree], …)`.
 */
export function withFolderTree<T>(path: string, work: (tree: string, git: DiffGit) => T): T {
  const folder = mkdtempSync(join(tmpdir(), 'branchloom-folder-tree-'));
  try {
    const objects = join(folder, 'objects'), env = { GIT_INDEX_FILE: join(folder, 'index'), GIT_OBJECT_DIRECTORY: objects,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: [line(path, ['rev-parse', '--path-format=absolute', '--git-path', 'objects']), process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES].filter(Boolean).join(delimiter) };
    mkdirSync(objects);
    copyGitIndex(line(path, ['rev-parse', '--path-format=absolute', '--git-path', 'index']), env.GIT_INDEX_FILE);
    const git: DiffGit = (args, maxBuffer) => run(path, args, maxBuffer, env);
    git(['add', '--sparse', '--all', '--', ':/'], 1024 * 1024);
    return work(git(['write-tree'], 1_000).trim(), git);
  } finally { removeFolder(folder); }
}
