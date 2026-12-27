import { execFileSync } from 'node:child_process';
import { gitEnvironment, gitOptions, oid } from './worktree-inspection';

/** So many paths fit into one command line of Windows. */
const AT_ONCE = 50;

/** Which of these files and folders a commit holds, seen from this folder. A folder ends with a slash. What lies in the folder right now does not count.
 * Null when Git cannot tell. */
export function pathsInCommit(folder: string, commit: string, paths: readonly string[]): string[] | null {
  if (commit !== 'HEAD' && !oid.test(commit)) return null;
  const known = new Set<string>(), asked = [...new Set(paths.map((path) => path.replace(/\/$/, '')))]
    .filter(path => !/[:\\\x00-\x1f\x7f\ufffd]/.test(path) && !path.split('/').some(part => !part || part === '..' || part === '.'));
  try {
    for (let at = 0; at < asked.length; at += AT_ONCE) {
      const found = execFileSync('git', [...gitOptions, '--literal-pathspecs', 'ls-tree', '-t', '-z', commit, '--', ...asked.slice(at, at + AT_ONCE)],
        { cwd: folder, encoding: 'utf8', timeout: 5_000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], env: gitEnvironment() });
      // <mode> <type> <object>\t<path>
      for (const line of found.split('\0')) if (/^(?:100(?:644|755) blob|040000 tree) /.test(line))
        known.add(line.slice(line.indexOf('\t') + 1) + (line.startsWith('040000') ? '/' : ''));
    }
  } catch { return null; }
  return paths.filter((path) => known.has(path));
}
