import { spawnSync } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { TeamAgentBase } from '../shared/team-agent-setup';
import type { StudioStore } from './store';
import { emptyTeamCommit } from './team-agent-seed';

const fullCommit = (value: unknown): value is string => typeof value === 'string' &&
  /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value) && !/^0+$/.test(value);

export function validTeamAgentBase(projectId: string, kind: unknown, commit: unknown): boolean {
  return fullCommit(commit) && (kind === 'commit' || (kind === 'empty' && commit === emptyTeamCommit(projectId)));
}

// Additional hosted directories have an independent UUID, not the project ID.
const additionalProject = /^project-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function hostedWithoutRepository(store: StudioStore, projectId: string, path: string): boolean {
  const data = store.appDataDirectory;
  const folder = basename(path);
  if (!isAbsolute(data) || resolve(data) !== data || store.db.name !== join(data, 'team.sqlite') ||
      (folder !== 'project' && !additionalProject.test(folder))) return false;
  try {
    // The store canonicalizes project paths, including Windows short names.
    if (!lstatSync(store.db.name).isFile() ||
        (path !== join(data, folder) && path !== join(realpathSync.native(data), folder))) return false;
    if (folder !== 'project' && !store.db.prepare(`SELECT 1 FROM team_projects linked
      JOIN team_members owner ON owner.workspace_id = linked.workspace_id
      JOIN hosted_accounts account ON account.id = owner.hosted_account_id
      WHERE linked.project_id = ? AND owner.role = 'owner' AND owner.revoked_at IS NULL
        AND account.disabled_at IS NULL`).get(projectId)) return false;
    // Never infer an empty project from a failed Git command. Check every
    // original path component for links, gitfiles, unborn and bare repositories.
    for (let directory = join(data, folder); ; directory = dirname(directory)) {
      const info = lstatSync(directory);
      if (!info.isDirectory() || info.isSymbolicLink() ||
        lstatSync(join(directory, '.git'), { throwIfNoEntry: false }) ||
        lstatSync(join(directory, 'HEAD'), { throwIfNoEntry: false })) return false;
      if (dirname(directory) === directory) return true;
    }
  } catch { return false; }
}

// Resolve the root and commit together so they always describe the same Git
// repository. A parent's checkout or inherited Git context must never supply HEAD.
export function hostCommit(path: string, commitish = 'HEAD'): string | null {
  try {
    if (!isAbsolute(path) || !lstatSync(path).isDirectory() ||
      lstatSync(join(path, '.git'), { throwIfNoEntry: false })?.isSymbolicLink()) return null;
    // Both sides must expand Windows 8.3 aliases, including an alias in TEMP.
    const root = realpathSync.native(path);
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
    const emptyConfig = process.platform === 'win32' ? 'NUL' : '/dev/null';
    const git = spawnSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=' + emptyConfig,
      'rev-parse', '--show-toplevel', '--verify', commitish + '^{commit}'], {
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

/** A server without a repository cannot check a commit. Every device compares it with its own checkout before a run. */
export function hostKnowsCommit(store: StudioStore, projectId: string, hosted: boolean, commit: string): boolean {
  const path = store.project(projectId).path;
  if (hosted && hostedWithoutRepository(store, projectId, path)) return true;
  return hostCommit(path, commit) === commit;
}

/** Call only after project authorization. Revision zero is reserved for host HEAD or no base. */
export function resolveTeamAgentBase(store: StudioStore, projectId: string, hosted: boolean, owner = false): TeamAgentBase {
  const path = store.project(projectId).path;
  const unset: TeamAgentBase = { kind: 'unset', commit: null, revision: 0, canManage: false };
  if (!hosted || !hostedWithoutRepository(store, projectId, path)) {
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
