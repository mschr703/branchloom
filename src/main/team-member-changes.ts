import { gitPathOptions, requireCompleteGitPaths } from './git-long-paths';
import { memberGitEnvironment } from './team-member-content-scan';
import { disabledHooks, localGitEnvironment } from './worktree-inspection';
import { spawnSync } from 'node:child_process';

const HASH = /^[0-9a-f]{40,64}$/i;

function git(cwd: string, args: string[]): string {
  const result = spawnSync('git', [...gitPathOptions, '-c', 'core.fsmonitor=false', '-c', disabledHooks, ...args], { cwd, encoding: 'utf8', timeout: 30_000,
    maxBuffer: 256 * 1024, windowsHide: true, env: args[0] === 'rev-parse' ? memberGitEnvironment() : localGitEnvironment() });
  requireCompleteGitPaths(args, result.stderr);
  if (result.error || result.status !== 0) throw new Error('Could not inspect local member changes.');
  return result.stdout;
}

/** Keep the worker and coordinator on the same public-path policy. */
export function shareableTeamMemberPath(raw: string): string | null {
  const path = raw.replaceAll('\\', '/');
  if (!path || path.length > 300 || path.startsWith('/') || /^[a-z]:/i.test(path) ||
    /[\x00-\x1f\x7f]/.test(path) ||
    path.split('/').some((part) => !part || part === '.' || part === '..') ||
    path.split('/').some((part) => /^(?:\.env(?:\..*)?|.*\.(?:pem|key|p12|pfx)|credentials(?:\..*)?)$/i.test(part))) return null;
  return path;
}

/**
 * Report bounded path names from committed, staged, unstaged and untracked work.
 * File contents and absolute checkout paths never leave this device.
 */
export function collectTeamMemberChangedPaths(worktreePath: string, baseCommit: string,
  beforeSharing?: (paths: string[]) => boolean): string[] {
  if (!HASH.test(baseCommit)) throw new Error('Invalid member run Git base.');
  let initial: string;
  try { initial = git(worktreePath, ['rev-parse', '--verify', `${baseCommit}^{commit}`]).trim(); }
  catch { throw new Error('Member run Git base is unavailable locally.'); }
  if (initial !== baseCommit) throw new Error('Member run Git base is unavailable locally.');
  // Match createCheckout's line endings and ignore rules, even when Git
  // has to read every file because its modification time is recent.
  // --no-renames reports both sides of a rename, which matters for overlap warnings.
  const tracked = git(worktreePath, ['diff', '--no-ext-diff', '--no-textconv',
    '--no-renames', '--name-only', '-z', baseCommit, '--']);
  const untracked = git(worktreePath, ['ls-files', '--others', '--exclude-standard', '-z']);
  const paths = new Set<string>();
  const changed = [...tracked.split('\0'), ...untracked.split('\0')].filter(Boolean);
  if (beforeSharing && !beforeSharing(changed)) throw Error('Protected repository changes require review.');
  for (const raw of changed) {
    const path = shareableTeamMemberPath(raw);
    if (path) paths.add(path);
    if (paths.size >= 100) break;
  }
  return [...paths];
}
