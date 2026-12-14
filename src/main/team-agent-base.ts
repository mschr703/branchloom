import { spawnSync } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { TeamAgentBase } from '../shared/team-agent-setup';
import type { StudioStore } from './store';
import { emptyTeamCommit } from './team-agent-seed';

const fullCommit = (value: unknown): value is string => typeof value === 'string' &&
  /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value) && !/^0+$/.test(value);

export function validTeamAgentBase(projectId: string, kind: unknown, commit: unknown): boolean {
  return fullCommit(commit) && (kind === 'commit' || (kind === 'empty' && commit === emptyTeamCommit(projectId)));
}

// Only the hosted bootstrap's project directory can be metadata-only. Never infer
// absence from a failed Git command: unborn, inaccessible or broken repos must
// still pass the real HEAD check. lstat also catches gitfiles and dangling links.
function hostedWithoutRepository(store: StudioStore, path: string): boolean {
  if (resolve(store.db.name) !== resolve(store.appDataDirectory, 'team.sqlite') ||
    resolve(path) !== resolve(store.appDataDirectory, 'project')) return false;
  try {
    if (!lstatSync(path).isDirectory()) return false;
    for (let directory = resolve(path); ; directory = dirname(directory)) {
      if (lstatSync(join(directory, '.git'), { throwIfNoEntry: false }) ||
        lstatSync(join(directory, 'HEAD'), { throwIfNoEntry: false })) return false;
      if (dirname(directory) === directory) return true;
    }
  } catch { return false; }
}

// Resolve the root and commit together so they always describe the same Git
// repository. A parent's checkout or inherited Git context must never supply HEAD.
function hostCommit(path: string): string | null {
  try {
    if (!isAbsolute(path) || !lstatSync(path).isDirectory() ||
      lstatSync(join(path, '.git'), { throwIfNoEntry: false })?.isSymbolicLink()) return null;
    // Both sides must expand Windows 8.3 aliases, including an alias in TEMP.
    const root = realpathSync.native(path);
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
    const emptyConfig = process.platform === 'win32' ? 'NUL' : '/dev/null';
    const git = spawnSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=' + emptyConfig,
      'rev-parse', '--show-toplevel', '--verify', 'HEAD^{commit}'], {
      cwd: root, encoding: 'utf8', timeout: 10_000, maxBuffer: 64 * 1024, windowsHide: true,
      env: { ...env, GIT_CONFIG_GLOBAL: emptyConfig, GIT_CONFIG_NOSYSTEM: '1', GIT_NO_REPLACE_OBJECTS: '1',
        GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1' },
    });
    if (git.status !== 0) return null;
    const [top, commit, extra] = git.stdout.replace(/\r?\n$/, '').split(/\r?\n/);
    if (!top || !isAbsolute(top) || relative(root, realpathSync.native(top)) || extra !== undefined) return null;
    return fullCommit(commit) ? commit : null;
  } catch { return null; }
}

/** Call only after project authorization. Revision zero is reserved for host HEAD or no base. */
export function resolveTeamAgentBase(store: StudioStore, projectId: string, hosted: boolean, owner = false): TeamAgentBase {
  const path = store.project(projectId).path;
  const unset: TeamAgentBase = { kind: 'unset', commit: null, revision: 0, canManage: false };
  if (!hosted || !hostedWithoutRepository(store, path)) {
    const commit = hostCommit(path);
    return commit ? { kind: 'host', commit, revision: 0, canManage: false } : unset;
  }
  const stored = store.db.prepare(`SELECT kind, base_commit AS commitId, revision FROM team_project_agent_bases
    WHERE project_id = ?`).get(projectId) as { kind: 'empty' | 'commit'; commitId: string; revision: number } | undefined;
  if (!stored) return { ...unset, canManage: owner };
  if (!validTeamAgentBase(projectId, stored.kind, stored.commitId) ||
    !Number.isSafeInteger(stored.revision) || stored.revision < 1) return unset;
  return { kind: stored.kind, commit: stored.commitId, revision: stored.revision, canManage: owner };
}
