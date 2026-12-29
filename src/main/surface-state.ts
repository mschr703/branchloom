import { gitPathOptions } from './git-long-paths';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { surfaceKind, type SurfaceRules } from '../shared/design-surface';
import type { FinishedWork } from './finished-work';

function git(cwd: string, args: string[], input: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('git', [...gitPathOptions, '-c', 'core.fsmonitor=false', ...args], { cwd, encoding: 'utf8', timeout: 20_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } }, (error, stdout) => error ? reject(error) : resolve(stdout));
    child.stdin!.on('error', () => { /* The answer above tells the reason. */ });
    child.stdin!.end(input);
  });
}

/**
 * Another value means that a changed design file looks different now. Saving the same content as a commit
 * or work on other code leaves it alone. Null means that it could not be read.
 * Git sees a move only once it is saved, so the old place is a deleted file before and after that.
 */
export async function surfaceState(work: FinishedWork, rules: SurfaceRules): Promise<string | null> {
  const files = work.files.flatMap(file => {
    const { path, gitPath, previousGitPath: from } = file, folder = gitPath.slice(0, -path.length);
    return from ? [file, { path: from.startsWith(folder) ? from.slice(folder.length) : from, gitPath: from, status: 'deleted' as const }] : [file];
  }).filter(file => surfaceKind(file.path, rules) && !file.gitPath.includes('\n')).sort((a, b) => a.gitPath < b.gitPath ? -1 : 1);
  const known = new Map<string, string>();
  const asked: string[] = [];
  try {
    for (const { gitPath, status } of files) {
      if (status === 'deleted') known.set(gitPath, 'deleted');
      else if (work.open && !(await lstat(join(work.root, gitPath))).isFile()) known.set(gitPath, 'link');
      else asked.push(gitPath);
    }
    // Both name the same content the same way.
    const answer = !asked.length ? [] : (work.open ? await git(work.root, ['hash-object', '--stdin-paths'], asked.join('\n') + '\n')
      : await git(work.root, ['cat-file', '--batch-check=%(objectname)'], asked.map(path => `${work.head}:${path}\n`).join(''))).trim().split('\n');
    if (answer.length !== asked.length || answer.some(line => !/^[0-9a-f]{40,64}$/.test(line))) return null;
    asked.forEach((path, index) => known.set(path, answer[index]!));
    return createHash('sha256').update(JSON.stringify([...known].sort(([a], [b]) => a < b ? -1 : 1))).digest('hex');
  } catch { return null; }
}
