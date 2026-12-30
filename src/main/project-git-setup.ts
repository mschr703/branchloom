import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { gitOptions, localGitEnvironment, oid } from './worktree-inspection';
import { terminalOccupied } from './local-launch-observations';
import { occupiedSessions, pendingExits } from './local-session-occupancy';
import { openWorkflowRound } from './workflow-round-ledger';
import { lstatSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import type { ProjectGitLocation, ProjectGitSetupCall, ProjectGitSetupResult } from '../shared/project-git-setup';
import { readSetting, repositoryOf, writeSetting } from './git-defaults';
import { projectCodexWorkflowAccess } from './project-agent-rights';
import { directoryIdentity, emptyProjectBranch, gitProgram, localSnapshot, saveEmptyProject, SetupError } from './project-git-snapshot';
import type { StudioStore } from './store';

type Folder = ProjectGitLocation & { identity: string };
type Pending = { token: string; from: Folder } & ({ digest: string } | { to: Folder } | { emptyBranch: string });

function hasRepositoryMarker(path: string) {
  // A broken checkout, inaccessible parent or bare repository isn't a blank folder.
  for (let at = path; ; at = dirname(at)) {
    const exists = (name: string) => !!lstatSync(join(at, name), { throwIfNoEntry: false });
    if (exists('.git') || (exists('HEAD') && exists('objects'))) return true;
    if (dirname(at) === at) return false;
  }
}

/** A passive readiness check must not block navigation. One Git process reads
 * both the working tree and HEAD. It cannot grant a setup preview or apply it. */
async function inspectFolder(path: string): Promise<ProjectGitLocation> {
  const unknown = { path, root: null, status: 'unavailable' } as const;
  const git = gitProgram();
  if (!git) return { ...unknown, status: 'noGit' };
  const args = ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir', '--verify', '--quiet', 'HEAD^{commit}'];
  const { status, stdout } = await new Promise<{ status: number | null; stdout: string }>(resolve => {
    execFile(git, [...gitOptions, ...args], { cwd: path, env: localGitEnvironment(), windowsHide: true,
      encoding: 'utf8', timeout: 10_000, maxBuffer: 2 * 1024 * 1024 }, (error, stdout) => {
      resolve({ status: !error ? 0 : !error.killed && typeof error.code === 'number' ? error.code : null, stdout });
    });
  });
  if (status === 128 && !stdout && !hasRepositoryMarker(path)) return { ...unknown, status: 'plain' };
  if ((status !== 0 && status !== 1) || stdout.includes('\uFFFD')) return unknown;
  const fields = stdout.replace(/\r?\n$/, '').split(/\r?\n/);
  const [top, common, head] = fields;
  if (!top || !common || !isAbsolute(top) || !isAbsolute(common) ||
    (status === 1 ? fields.length !== 2 : fields.length !== 3 || !head || !oid.test(head))) return unknown;
  const root = realpathSync.native(top);
  if (!statSync(realpathSync.native(common)).isDirectory()) return unknown;
  if (status === 0) return { path, root, status: 'connected' };
  const emptyBranch = !relative(root, path) ? await emptyProjectBranch(path) : undefined;
  return { path, root, status: 'connected', missingCommit: true, ...(emptyBranch && { emptyBranch }) };
}

function folder(path: string): Folder {
  const unknown = { path, root: null, identity: '', status: 'unavailable' } as const;
  try {
    const identity = directoryIdentity(path);
    if (!identity) return unknown;
    if (!gitProgram()) return { ...unknown, identity, status: 'noGit' };
    try {
      const repository = repositoryOf(path);
      return { path, root: repository.root, identity: identity + ':' + repository.id, status: 'connected' };
    } catch {
      if (hasRepositoryMarker(path)) return unknown;
      return { path, root: null, identity, status: 'plain' };
    }
  } catch { return unknown; }
}

const team = (store: StudioStore, id: string) => !!store.db.prepare('SELECT 1 FROM team_projects WHERE project_id=?').get(id);

function checkIdle(store: StudioStore, id: string) {
  if (team(store, id)) throw new SetupError('team');
  const occupied = (table: string, filter: string) =>
    store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)
    && store.db.prepare('SELECT 1 FROM ' + table + ' WHERE project_id=? AND ' + filter).get(id);
  // A stopped process can still own the directory until the actual exit arrives.
  if (store.db.prepare(`SELECT 1 FROM ${occupiedSessions} WHERE project_id=@id LIMIT 1`).get({ id, ...pendingExits(store.db) })
    || terminalOccupied(store.db, id) || openWorkflowRound(store.db, id)
    || ['workflows', 'project_queues'].some(table => occupied(table, "state='running'"))
    || occupied('card_worktrees', '1') || occupied('dev_environment_runs', "state IN ('starting','ready')")
    || occupied('integration_items', "state!='integrated'")) throw new SetupError('busy');
}

function checkTarget(store: StudioStore, id: string, path: string) {
  checkIdle(store, id);
  if (store.projects().some(project => project.id !== id && !relative(project.path, path))) throw new SetupError('inUse');
  // These permissions follow the board ID, even across a move to unrelated code.
  if (projectCodexWorkflowAccess(store, id).mode === 'full') throw new SetupError('fullAccess');
  if (store.db.prepare('SELECT 1 FROM columns WHERE project_id=? AND auto_start=1').get(id)) throw new SetupError('autoStart');
  const queue = store.projectQueue(id);
  if (queue.autoResumeAfterRestart || queue.autoResumeIdle) throw new SetupError('autoQueue');
  if (queue.autoIntegrateUnreviewed || store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='integration_policies'").get()
    && store.db.prepare("SELECT 1 FROM integration_policies WHERE project_id=? AND mode='automatic'").get(id)) throw new SetupError('autoIntegrate');
  // Matching script names and fingerprints can still run different source files in another folder.
  const checks = store.db.prepare("SELECT json_extract(settings_json,'$.tests') tests, json_extract(settings_json,'$.pages') pages FROM project_design_checks WHERE project_id=?")
    .get(id) as { tests: string | null; pages: string | null } | undefined;
  if (checks?.tests != null && checks.tests !== 'off') throw new SetupError('cardTests');
  if (checks?.pages != null) throw new SetupError('cardPreview');
  if (queue.autoQa) throw new SetupError('queuePreview');
  if (queue.autoTest || store.db.prepare('SELECT 1 FROM project_queues WHERE project_id=? AND auto_test_script_hash IS NOT NULL').get(id)) throw new SetupError('queueTests');
  if (queue.autoApproveRouteSteps) throw new SetupError('queueSteps');
}

function unchanged(original: Folder, current: Folder) {
  if (original.path !== current.path || original.status !== current.status || original.identity !== current.identity) throw new SetupError('changed');
}

/** A renderer receives a one-use preview token, never an API to write at an arbitrary path. */
export function projectGitSetup(store: StudioStore, choose: () => Promise<string | null>) {
  const pending = new Map<string, Pending>();
  const applying = new Set<string>();
  return async (input: ProjectGitSetupCall): Promise<ProjectGitSetupResult> => {
    const id = input?.projectId;
    if (!id || typeof id !== 'string') return { problem: 'changed' };
    if (applying.has(id)) return { problem: 'busy' };
    const plan = pending.get(id);
    // A background worktree check must not consume a reviewed, one-use setup preview.
    if (input.action !== 'inspect' || (plan && input.discardPreview === plan.token)) pending.delete(id);
    const previousKey = 'git_previous_folder:' + id;
    const current = () => folder(store.project(id).path);
    const previous = () => readSetting(store, previousKey) as Pick<Folder, 'path' | 'identity'> | null;
    const view = ({ path, root, status }: Folder): ProjectGitLocation => {
      const prior = previous();
      return { path, root, status, ...(prior && { previous: prior.path }) };
    };
    try {
      if (team(store, id)) return { path: '', root: null, status: 'team' };
      if (input.action === 'inspect') {
        const { path } = store.project(id);
        const identity = directoryIdentity(path);
        if (!identity) return { path, root: null, status: 'unavailable' };
        const status = await inspectFolder(path);
        if (applying.has(id)) return { problem: 'busy' };
        if (team(store, id)) return { path: '', root: null, status: 'team' };
        if (store.project(id).path !== path || directoryIdentity(path) !== identity) return { problem: 'changed' };
        return status;
      }
      const from = current();
      const emptyBranchForProject = () => from.status === 'connected' && from.root && !relative(from.root, from.path)
        ? emptyProjectBranch(from.path) : undefined;
      if (input.action === 'read') return view(from);
      checkIdle(store, id);
      const token = randomUUID();
      if (input.action === 'previewEmpty') {
        const emptyBranch = await emptyBranchForProject();
        if (!emptyBranch) throw new SetupError('changed');
        unchanged(from, current());
        checkIdle(store, id);
        pending.set(id, { from, token, emptyBranch });
        return { ...view(from), missingCommit: true, emptyBranch, preview: { kind: 'create', token, emptyBranch, included: [], excluded: [] } };
      }
      if (input.action === 'preview') {
        if (from.status !== 'plain') throw new SetupError('changed');
        const { digest, included, excluded } = await localSnapshot(from.path);
        pending.set(id, { from, token, digest });
        return { ...view(from), preview: { kind: 'create', token, included, excluded } };
      }
      if (input.action === 'choose' || input.action === 'restore') {
        const prior = input.action === 'restore' ? previous() : null;
        const chosen = input.action === 'restore' ? prior?.path : await choose();
        if (!chosen) return view(from);
        const to = folder(realpathSync.native(chosen));
        if (prior && prior.identity !== to.identity) throw new SetupError('changed');
        if (to.status === 'unavailable' || to.status === 'noGit') throw new SetupError('access');
        if (!prior && to.status !== 'connected') throw new SetupError('notRepo');
        if (!relative(from.path, to.path)) return view(to);
        checkTarget(store, id, to.path);
        pending.set(id, { from, token, to });
        return { ...view(from), preview: { kind: prior ? 'restore' : 'connect', token, path: to.path, root: to.root } };
      }
      if (input.action !== 'apply' || !plan || plan.token !== input.token) throw new SetupError('changed');
      unchanged(plan.from, from);
      applying.add(id);
      const check = () => {
        checkIdle(store, id);
        unchanged(from, current());
      };
      if ('emptyBranch' in plan) {
        await saveEmptyProject(from.path, plan.emptyBranch, check);
      } else if ('digest' in plan) {
        await localSnapshot(from.path, { digest: plan.digest, check });
      } else {
        const { to } = plan;
        unchanged(to, folder(to.path));
        store.db.transaction(() => {
          checkTarget(store, id, to.path);
          const changed = store.db.prepare('UPDATE projects SET path=? WHERE id=? AND path=?').run(to.path, id, from.path);
          if (!changed.changes) throw new SetupError('changed');
          writeSetting(store, previousKey, from.identity ? { path: from.path, identity: from.identity } : null);
        }).immediate();
      }
      return view(current());
    } catch (reason) {
      return { problem: reason instanceof SetupError ? reason.problem : 'access' };
    } finally { if (input.action === 'apply') applying.delete(id); }
  };
}
