import { lstatSync, readFileSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { BasisBlock } from '../shared/worktree-basis';
import type { CardWorktree, StudioStore } from './store';
import { occupiedSessions, pendingExits } from './local-session-occupancy';
import { LINK_LOCK, withoutLinks, type StandingExtras } from './worktree-extras';
import { checkDrivers, git, names, samePath } from './worktree-inspection';

/** Include the latest IDs so a short start/exit between two clean observations
 * also invalidates a preview. The project checkout and the card must both be idle. */
export function activity(store: StudioStore, record: CardWorktree) {
  const { cardId, projectId, path } = record;
  const db = store.db;
  const params = { cardId, projectId, path };
  const relevant = 'project_id=@projectId AND (card_id=@cardId OR worktree_path IS NULL) OR worktree_path=@path';
  const busy = db.prepare('SELECT 1 FROM ' + occupiedSessions + ' WHERE ' + relevant + ' LIMIT 1')
    .get({ ...params, ...pendingExits(db) }) || db.prepare(
      "SELECT 1 FROM command_terminals WHERE state='running' AND (" + relevant + ") " +
      "UNION ALL SELECT 1 FROM dev_environment_runs WHERE (card_id=@cardId OR worktree_path=@path) AND state IN ('starting','ready') " +
      "UNION ALL SELECT 1 FROM integration_test_runs WHERE card_id=@cardId AND state='running' " +
      "UNION ALL SELECT 1 FROM integration_items WHERE project_id=@projectId AND (state='integrating' OR (card_id=@cardId AND state IN ('queued','ready'))) " +
      "UNION ALL SELECT 1 FROM divergent_integration_attempts WHERE card_id=@cardId " +
      "UNION ALL SELECT 1 FROM workflow_rounds WHERE project_id=@projectId AND ended_at IS NULL " +
      "UNION ALL SELECT 1 FROM workflows WHERE project_id=@projectId AND state='running' " +
      // A paused route still needs its approved worktree steps. Advancing now
      // would invalidate the very proof required to restart that route.
      "UNION ALL SELECT 1 FROM workflows w JOIN workflow_progress p ON p.workflow_id=w.id " +
      "JOIN sessions s ON p.session_id=s.id WHERE w.state='paused' AND p.state='complete' " +
      "AND s.project_id=@projectId AND s.card_id=@cardId AND s.worktree_path=@path " +
      "UNION ALL SELECT 1 FROM project_queues WHERE project_id=@projectId AND state='running' LIMIT 1").get(params);
  const uncertain = db.prepare(
    "SELECT 1 FROM sessions LEFT JOIN session_finalizations ON sessions.id=session_id WHERE (" + relevant + ") " +
    "AND (process_exited_at IS NULL OR git_capture_finished_at IS NULL OR git_capture_state='pending') " +
    "AND NOT (state='failed' AND exit_code IS NULL AND EXISTS (SELECT 1 FROM local_unstarted_sessions u WHERE u.session_id=sessions.id)) " +
    "UNION ALL SELECT 1 FROM command_terminals WHERE (" + relevant + ") AND (state='stopped' OR exit_code IS NULL) " +
    "AND NOT EXISTS (SELECT 1 FROM local_terminal_observations o WHERE o.terminal_id=command_terminals.id " +
    "AND ((o.kind='unstarted' AND state='failed') OR (o.kind='exited' AND state='stopped'))) " +
    "UNION ALL SELECT 1 FROM dev_environment_runs WHERE (card_id=@cardId OR worktree_path=@path) AND state='interrupted' LIMIT 1").get(params);
  const last = db.prepare('SELECT (SELECT id FROM sessions WHERE ' + relevant + ' ORDER BY rowid DESC LIMIT 1) AS run, ' +
    '(SELECT id FROM command_terminals WHERE ' + relevant + ' ORDER BY rowid DESC LIMIT 1) AS terminal, ' +
    '(SELECT id FROM dev_environment_runs WHERE card_id=@cardId OR worktree_path=@path ORDER BY rowid DESC LIMIT 1) AS dev, ' +
    '(SELECT max(id) FROM integration_test_runs WHERE card_id=@cardId) AS test, ' +
    '(SELECT id FROM workflow_rounds WHERE project_id=@projectId ORDER BY rowid DESC LIMIT 1) AS round, ' +
    '(SELECT id FROM queue_activations WHERE project_id=@projectId ORDER BY rowid DESC LIMIT 1) AS queue').get(params);
  const blockedBy: BasisBlock | null = busy ? 'busy' : uncertain ? 'uncertain' : null;
  return { blockedBy, stamp: JSON.stringify([record, store.card(cardId).updatedAt, store.project(projectId).path, last]) };
}

async function present(path: string): Promise<boolean> {
  try { await lstat(path); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}

const operations = ['MERGE_HEAD', 'MERGE_AUTOSTASH', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'REBASE_HEAD',
  'rebase-apply', 'rebase-merge', 'sequencer', 'BISECT_LOG', 'index.lock', 'HEAD.lock', 'config.worktree'];
/** Branchloom locks a card folder with links itself, so that no one deletes through them. Any other lock is a person's. */
export function holdsLinkLock(admin: string): boolean {
  try { return readFileSync(join(admin, 'locked'), 'utf8').trim() === LINK_LOCK; } catch { return false; }
}
/** An unfinished Git step or a lock that someone else set. */
export async function openOperation(admin: string): Promise<boolean> {
  return (await Promise.all(operations.map(file => present(join(admin, file))))).some(Boolean) || (await present(join(admin, 'locked')) && !holdsLinkLock(admin));
}

// Only the card checkout can receive files. Ordinary untracked files still
// block both sides. Ignored build output in the read-only project may stay.
export function cleanStatus(side: 'card' | 'project', extras?: StandingExtras) {
  return ['status', '--porcelain=v1', '-z', ...(side === 'card' ? ['--ignored'] : []),
    '--untracked-files=all', '--no-renames', '--ignore-submodules=all', ...withoutLinks(extras?.links ?? [])];
}
/** An untouched copy that Branchloom put there itself is not work of the card. */
export const isClean = (status: string, extras?: StandingExtras) =>
  names(status).every(line => line.startsWith('!! ') && extras?.copies.has(line.slice(3)));

/** Recheck filesystem identity, including the Git pointer, without starting Git
 * in a potentially swapped directory. Never follow a final link or junction. */
export function checkoutStamp(record: CardWorktree, root: string): string {
  const projectGit = join(root, '.git');
  const directories = [root, projectGit, join(projectGit, 'worktrees'), dirname(dirname(record.path)), dirname(record.path), record.path];
  const files = [join(projectGit, 'config'), join(record.path, '.git')];
  return [...directories, ...files].map((path, index) => {
    const info = lstatSync(path, { bigint: true });
    const directory = index < directories.length;
    if (!info.ino || !(directory ? info.isDirectory() : info.isFile())) throw new Error('Arbeitsordner nicht eindeutig.');
    return [info.dev, info.ino, directory ? '' : info.ctimeNs].join('/');
  }).join('|');
}

async function checkout(path: string, deadline: number, side: 'card' | 'project', extras?: StandingExtras): Promise<BasisBlock | null> {
  const keys = await checkDrivers(path, deadline);
  // The read-only command overrides hooks and FSMonitor. Do not silently skip a
  // configured hook or a signature policy when updating the checkout.
  if (keys.filter(key => key === 'core.hookspath').length > 1 || keys.filter(key => key === 'core.fsmonitor').length > 1
    || keys.some(key => /^(?:branch\..+\.mergeoptions|merge\.verifysignatures|core\.(?:sparsecheckout|ignorestat|attributesfile)|extensions\.(?:worktreeconfig|partialclone)|submodule\.(?!recurse$)|remote\..+\.promisor)/.test(key))) return 'manual';
  const local = names(await git(path, ['config', '--local', '--list', '--name-only', '-z'], deadline));
  if (local.some(key => /^(?:filter\.|core\.(?:hookspath|fsmonitor)|include|submodule\.)/.test(key))) return 'manual';
  const admin = (await git(path, ['rev-parse', '--absolute-git-dir'], deadline)).trim();
  if (await openOperation(admin)) return 'manual';
  const index = names(await git(path, ['ls-files', '-v', '--stage', '-z', '--sparse'], deadline));
  // Skip-worktree, assume-unchanged, files in conflict, symlinks, gitlinks and
  // attributes require a human checkout. Don't run external filters or helpers.
  if (index.some(line => !/^H 100(?:644|755) [a-f0-9]+ 0\t/.test(line)
    || /(?:\t|\/)\.(?:gitattributes|gitmodules)$/i.test(line))) return 'manual';
  return isClean(await git(path, cleanStatus(side, extras), deadline), extras) ? null : 'dirty';
}

/** Narrow fast-forward only. A nonstandard repository stays readable. */
export async function checkoutBlock(record: CardWorktree, targetRoot: string, common: string, deadline: number, extras: StandingExtras): Promise<BasisBlock | null> {
  const projectGit = join(targetRoot, '.git');
  if (!(await lstat(projectGit)).isDirectory() || !await samePath(projectGit, common)
    || await present(join(common, 'info', 'attributes')) || await present(join(common, 'info', 'grafts'))
    || await present(join(common, 'shallow')) || await present(join(common, 'objects', 'info', 'alternates'))) return 'manual';
  const hooks = join(common, 'hooks');
  if (await present(hooks) && (!(await lstat(hooks)).isDirectory() || (await readdir(hooks)).some(name => !name.endsWith('.sample')))) return 'manual';
  const linked = await git(targetRoot, ['worktree', 'list', '--porcelain', '-z'], deadline);
  if (linked.split('\0').filter(line => line === 'branch refs/heads/' + record.branch).length !== 1) return 'manual';
  const [source, target] = await Promise.all([checkout(record.path, deadline, 'card', extras), checkout(targetRoot, deadline, 'project')]);
  return source ?? target;
}
