import { execFileSync } from 'node:child_process';
import { statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Changes a file right after Git looked: the same length, in the same second. Then only the age of its index tells Git to read
 * the file again. That second is over by the time this returns, as it is for a person who looks at a result a moment later.
 */
export function changeUnnoticed(folder: string, file: string, text: string): void {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: folder, encoding: 'utf8', windowsHide: true }).trim();
  const path = join(folder, file), second = Math.floor(Date.now() / 1000) - 60;
  if (Buffer.byteLength(text) !== statSync(path).size) throw new Error('This change has another length.');
  git('config', 'core.trustctime', 'false');
  utimesSync(path, second, second); git('update-index', '-q', '--unmerged', '--refresh');
  writeFileSync(path, text); utimesSync(path, second, second);
  utimesSync(git('rev-parse', '--path-format=absolute', '--git-path', 'index'), second, second);
}
