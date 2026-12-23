import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { FETCH_MINUTES, type GitBranch, type GitDefaults, type GitDefaultsView, type GitFetchState, type SaveGitDefaults } from '../shared/git-defaults';
import { cardWorkspace } from './card-workspace';
import type { StudioStore } from './store';
import { gitEnvironment, gitOptions, oid } from './worktree-inspection';

const MAX_BRANCHES = 500;
const standard: GitDefaults = { baseRef: null, autoFetch: false, fetchMinutes: 15, ownFolder: false, autoCleanup: false, prRefresh: false, prException: false };
const never: GitFetchState = { remote: null, lastSuccessAt: null, lastAttemptAt: null, problem: null, nextAt: null };

export function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', [...gitOptions, ...args], { cwd, env: gitEnvironment(), encoding: 'utf8', timeout: 10_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true });
  if (result.error || result.status !== 0) throw new Error('Git konnte dieses Repository nicht lesen.');
  return result.stdout.trimEnd();
}

export interface Repository { id: string; root: string; commonDir: string }

/** The same for every project folder and card folder of one repository, but not for a replacement at the same place. */
export function repositoryOf(path: string): Repository {
  let root: string, commonDir: string;
  try {
    [root, commonDir] = git(path, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir').split('\n').map(line => realpathSync.native(line.trim())) as [string, string];
  } catch { throw new Error('Git-Vorgaben brauchen einen Projektordner in einem Git-Repository.'); }
  const key = process.platform === 'win32' ? commonDir.toLowerCase() : commonDir;
  const { ino, birthtimeNs } = statSync(commonDir, { bigint: true });
  return { root, commonDir, id: createHash('sha256').update(JSON.stringify([key, String(ino), String(birthtimeNs)])).digest('hex') };
}

export function readSetting(store: StudioStore, key: string): unknown {
  const row = store.db.prepare('SELECT value_json FROM settings WHERE key=?').get(key) as { value_json: string } | undefined;
  try { return row ? JSON.parse(row.value_json) : null; } catch { return null; }
}
export function writeSetting(store: StudioStore, key: string, value: unknown): void {
  store.db.prepare('INSERT INTO settings(key,value_json) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json').run(key, JSON.stringify(value));
}

export const isBranch = (value: unknown): value is string => typeof value === 'string' && value.length <= 300
  && /^refs\/(?:heads|remotes\/[^/]+)\/[^\s~^:?*[\\\u0000-\u001f\u007f]+$/.test(value) && !/\.\.|@\{|\/\/|\/$|\.lock(?:\/|$)|\/\./.test(value);
export const branchName = (ref: string) => ref.replace(/^refs\/(?:heads|remotes)\//, '');

function checked(value: unknown): GitDefaults | null {
  const input = value as GitDefaults | null;
  return input && (input.baseRef === null || isBranch(input.baseRef)) && typeof input.autoFetch === 'boolean' && FETCH_MINUTES.includes(input.fetchMinutes)
    && typeof input.ownFolder === 'boolean' && typeof input.autoCleanup === 'boolean' && typeof input.prRefresh === 'boolean' && typeof input.prException === 'boolean'
    ? { baseRef: input.baseRef, autoFetch: input.autoFetch, fetchMinutes: input.fetchMinutes, ownFolder: input.ownFolder, autoCleanup: input.autoCleanup, prRefresh: input.prRefresh, prException: input.prException } : null;
}

export const defaultsOf = (store: StudioStore, repositoryId: string): GitDefaults => checked({ ...standard, ...readSetting(store, `git_defaults:${repositoryId}`) as Partial<GitDefaults> | null }) ?? standard;
export const fetchStateOf = (store: StudioStore, repositoryId: string): GitFetchState =>
  ({ ...never, ...readSetting(store, `git_fetch:${repositoryId}`) as Partial<GitFetchState> | null });

export function saveFetchState(store: StudioStore, repositoryId: string, state: GitFetchState): void {
  // The app may have been closed while Git was still waiting for the network.
  if (store.db.open) writeSetting(store, `git_fetch:${repositoryId}`, state);
}
export function enabledFetches(store: StudioStore): string[] {
  const rows = store.db.prepare("SELECT key FROM settings WHERE key GLOB 'git_defaults:*' ORDER BY key").all() as { key: string }[];
  return rows.map(row => row.key.slice('git_defaults:'.length)).filter(id => defaultsOf(store, id).autoFetch);
}

function commitOf(root: string, ref: string): string | null {
  try {
    const commit = git(root, 'rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`);
    return oid.test(commit) ? commit : null;
  } catch { return null; }
}

export function checkedOutRef(root: string): string | null {
  try { return git(root, 'symbolic-ref', '--quiet', 'HEAD'); } catch { return null; }
}

export const branchExists = (root: string, ref: string): boolean => commitOf(root, ref) !== null;

function branches(root: string): GitBranch[] {
  return git(root, 'for-each-ref', `--count=${MAX_BRANCHES}`, '--sort=refname', '--format=%(refname)%09%(symref)', 'refs/heads', 'refs/remotes').split('\n').flatMap(line => {
    const [ref = '', pointer] = line.split('\t');
    // Card branches start from a base. They are not one themselves.
    return pointer || !isBranch(ref) || ref.startsWith('refs/heads/jarvis/card-') ? [] : [{ ref, name: branchName(ref), remote: ref.startsWith('refs/remotes/') }];
  });
}

export function gitDefaults(store: StudioStore, projectId: string): GitDefaultsView {
  const repository = repositoryOf(store.project(projectId).path), defaults = defaultsOf(store, repository.id);
  const current = checkedOutRef(repository.root);
  return { projectId, repositoryId: repository.id, repositoryPath: repository.root, defaults, checkedOut: current && branchName(current),
    branches: branches(repository.root), baseMissing: defaults.baseRef !== null && commitOf(repository.root, defaults.baseRef) === null,
    fetch: fetchStateOf(store, repository.id) };
}

export function saveGitDefaults(store: StudioStore, input: SaveGitDefaults): GitDefaultsView {
  const defaults = checked(input?.defaults);
  if (!defaults) throw new Error('Diese Git-Vorgaben sind ungültig.');
  const repository = repositoryOf(store.project(input.projectId).path);
  if (repository.id !== input.repositoryId) throw new Error('Im Projektordner liegt jetzt ein anderes Repository. Bitte neu laden.');
  // A missing branch may stay saved while something else changes, but it cannot be chosen.
  const before = defaultsOf(store, repository.id);
  if (defaults.baseRef && defaults.baseRef !== before.baseRef && !commitOf(repository.root, defaults.baseRef)) throw new Error('Diesen Branch gibt es nicht.');
  writeSetting(store, `git_defaults:${repository.id}`, defaults);
  if (defaults.autoFetch !== before.autoFetch || defaults.fetchMinutes !== before.fetchMinutes) saveFetchState(store, repository.id, { ...fetchStateOf(store, repository.id), nextAt: null });
  return gitDefaults(store, input.projectId);
}

export interface CardBase { ref: string; name: string; commit: string }

/** The base branch of this card or of the repository, or null if it is the branch of the project folder. */
export function cardBase(store: StudioStore, projectId: string, cardId?: string): CardBase | null {
  const chosen = cardId ? cardWorkspace(store.db, cardId)?.baseRef : null;
  // Asked often, and most people never choose one. Then no Git process is needed.
  if (!chosen && !store.db.prepare("SELECT 1 FROM settings WHERE key GLOB 'git_defaults:*' AND value_json LIKE '%\"baseRef\":\"refs/%' LIMIT 1").get()) return null;
  let repository: Repository;
  try { repository = repositoryOf(store.project(projectId).path); } catch { return null; }
  const baseRef = chosen ?? defaultsOf(store, repository.id).baseRef;
  if (!baseRef || baseRef === checkedOutRef(repository.root)) return null;
  const commit = commitOf(repository.root, baseRef);
  if (!commit) throw new Error(`Den Basisbranch „${branchName(baseRef)}“ gibt es nicht mehr. Bitte ${chosen ? 'an der Karte' : 'in den Git-Vorgaben des Projekts'} neu wählen.`);
  return { ref: baseRef, name: branchName(baseRef), commit };
}

/** For several cards of one project. Cards without an own base share one look at the repository. */
export function cardBases(store: StudioStore, projectId: string): (cardId: string) => CardBase | null {
  let shared: CardBase | null | undefined;
  return cardId => cardWorkspace(store.db, cardId)?.baseRef ? cardBase(store, projectId, cardId) : shared === undefined ? shared = cardBase(store, projectId) : shared;
}

/** The choice of the card comes first. Without one, a card that already ran keeps the kind of folder it used last, and the default decides only for the first run. */
export function startsInOwnFolder(store: StudioStore, cardId: string, chosen = cardWorkspace(store.db, cardId)?.folder ?? null): boolean {
  if (chosen) return chosen === 'own';
  const card = store.card(cardId);
  let repository: Repository;
  try { repository = repositoryOf(store.project(card.projectId).path); } catch { return false; }
  if (!defaultsOf(store, repository.id).ownFolder) return false;
  const last = store.latestSession(cardId);
  return !last || last.worktreePath !== null;
}
