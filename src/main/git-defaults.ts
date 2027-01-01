import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { FETCH_MINUTES, type GitBranch, type GitDefaults, type GitDefaultsView, type GitFetchState, type SaveGitDefaults } from '../shared/git-defaults';
import type { CardWorkspaceChoice } from '../shared/card-workspace';
import { teamBranchName, validBaseCommit, type TeamBaseSetting } from '../shared/team-card-base';
import { cardWorkspace } from './card-workspace';
import type { StudioStore } from './store';
import { gitEnvironment, gitOptions, oid } from './worktree-inspection';

const MAX_BRANCHES = 500, LIMIT_MS = 10_000;
const standard: GitDefaults = { baseRef: null, autoFetch: false, fetchMinutes: 15, ownFolder: false, autoCleanup: false, prRefresh: false, prException: false };
const never: GitFetchState = { remote: null, lastSuccessAt: null, lastAttemptAt: null, problem: null, nextAt: null };

/** On a busy computer Git can need longer than the app waits for it. That is neither a yes nor a no. */
export class SlowGit extends Error {
  static readonly text = 'Git hat zu lange gebraucht. Versuch es gleich noch einmal.';
  constructor() { super(SlowGit.text); }
}

/** Node ends a question that takes too long. Then Git has neither agreed nor refused. */
export function requireAnswer(error: Error | undefined): void {
  if ((error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') throw new SlowGit();
}

/** What a question comes to when Git refuses. Without any answer nothing follows from it. */
export function unlessSlow<Value>(error: unknown, refused: Value): Value {
  if (error instanceof SlowGit) throw error;
  return refused;
}

export function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', [...gitOptions, ...args], { cwd, env: gitEnvironment(), encoding: 'utf8', timeout: LIMIT_MS, maxBuffer: 2 * 1024 * 1024, windowsHide: true });
  requireAnswer(result.error);
  if (result.error || result.status !== 0) throw new Error('Git konnte dieses Repository nicht lesen.');
  return result.stdout.trimEnd();
}

/** Whether Git answers in time again. It is asked beside the app, which goes on meanwhile. */
export const gitAnswers = (path: string): Promise<boolean> => new Promise((resolve) => {
  execFile('git', [...gitOptions, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { cwd: path, env: gitEnvironment(), timeout: LIMIT_MS, windowsHide: true },
    error => resolve(!error?.killed));
});

export interface Repository { id: string; root: string; commonDir: string }

/** The same for every project folder and card folder of one repository, but not for a replacement at the same place. */
export function findRepository(path: string): Repository | null {
  let root: string, commonDir: string;
  try {
    [root, commonDir] = git(path, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir').split('\n').map(line => realpathSync.native(line.trim())) as [string, string];
  } catch (error) { return unlessSlow(error, null); }
  const key = process.platform === 'win32' ? commonDir.toLowerCase() : commonDir;
  const { ino, birthtimeNs } = statSync(commonDir, { bigint: true });
  return { root, commonDir, id: createHash('sha256').update(JSON.stringify([key, String(ino), String(birthtimeNs)])).digest('hex') };
}

export function repositoryOf(path: string): Repository {
  const repository = findRepository(path);
  if (!repository) throw new Error('Git-Vorgaben brauchen einen Projektordner in einem Git-Repository.');
  return repository;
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

/** Where all branches stood at one moment, and which of them a commit already contains. */
interface BranchLook { tips: ReadonlyMap<string, string>; inside: Map<string, ReadonlySet<string> | null> }
let looks: Map<string, BranchLook | null> | undefined;
const answered = new Map<string, unknown>();

/**
 * While `read` runs, Git says only once for each folder where its branches stand. A pass over many cards needs that again and again,
 * and every single question starts a process that holds the app up. Only for reading: what starts or adopts something asks anew.
 */
export function withBranchLook<Value>(read: () => Value): Value {
  if (looks) return read();
  looks = new Map();
  try { return read(); } finally { looks = undefined; answered.clear(); }
}

/** Several cards can wait for the same one. During a look its folder is only asked once. */
export function oncePerLook<Value>(question: string, ask: () => Value): Value {
  if (!looks) return ask();
  if (!answered.has(question)) answered.set(question, ask());
  return answered.get(question) as Value;
}

function branchLook(root: string): BranchLook | null {
  if (!looks) return null;
  const known = looks.get(root);
  if (known !== undefined) return known;
  let look: BranchLook | null = null;
  try {
    const tips = new Map<string, string>();
    for (const line of git(root, 'for-each-ref', '--format=%(objecttype) %(objectname) %(refname)', 'refs/heads').split('\n')) {
      const [type, commit, ref] = line.split(' ');
      if (type === 'commit' && commit && oid.test(commit) && ref) tips.set(ref, commit);
    }
    look = { tips, inside: new Map() };
  } catch { /* All branches at once can be too much for Git, and a question about a single one still has an answer. */ }
  looks.set(root, look);
  return look;
}

/** The branches whose whole work `commit` contains. Undefined outside of a look, null when Git cannot say it for all at once. */
export function branchesInside(root: string, commit: string): ReadonlySet<string> | null | undefined {
  if (!looks) return undefined;
  const look = branchLook(root);
  if (!look) return null;
  let inside = look.inside.get(commit);
  if (inside === undefined) {
    inside = null;
    try {
      // A branch that moved since the look counts for the next one.
      inside = new Set(git(root, 'for-each-ref', `--merged=${commit}`, '--format=%(objectname) %(refname)', 'refs/heads').split('\n')
        .flatMap(line => { const [tip, ref] = line.split(' '); return ref && look.tips.get(ref) === tip ? [ref] : []; }));
    } catch { /* Then each card is compared on its own. */ }
    look.inside.set(commit, inside);
  }
  return inside;
}

export function commitOf(root: string, ref: string): string | null {
  if (ref === 'HEAD') return oncePerLook('HEAD\0' + root, () => askCommit(root, ref));
  const look = ref.startsWith('refs/heads/') ? branchLook(root) : null;
  return look ? look.tips.get(ref) ?? null : askCommit(root, ref);
}

function askCommit(root: string, ref: string): string | null {
  try {
    const commit = git(root, 'rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`);
    return oid.test(commit) ? commit : null;
  } catch (error) { return unlessSlow(error, null); }
}

export function checkedOutRef(root: string): string | null {
  try { return git(root, 'symbolic-ref', '--quiet', 'HEAD'); } catch (error) { return unlessSlow(error, null); }
}

export const branchExists = (root: string, ref: string): boolean => commitOf(root, ref) !== null;

const madeHere = /^refs\/heads\/(?:jarvis\/card|branchloom\/(?:member|integration|review))-/;

/** A single read for the branch list and the visible local branch that HEAD points to. */
export function branchOverview(root: string): { branches: GitBranch[]; current: GitBranch | null } {
  const branches: GitBranch[] = [];
  let current: GitBranch | null = null;
  const format = '--format=%(refname)%09%(objectname)%09%(symref)%09%(HEAD)';
  for (const line of git(root, 'for-each-ref', `--count=${MAX_BRANCHES}`, '--sort=refname', format, 'refs/heads', 'refs/remotes').split('\n')) {
    const [ref = '', commit = '', pointer, head] = line.split('\t');
    // Branches made for cards or reviews cannot be chosen as bases.
    if (pointer || !isBranch(ref) || madeHere.test(ref)) continue;
    const branch = { ref, name: branchName(ref), remote: ref.startsWith('refs/remotes/'), commit };
    branches.push(branch);
    if (head === '*' && !branch.remote && oid.test(commit)) current = branch;
  }
  return { branches, current };
}

export function branches(root: string): GitBranch[] {
  return branchOverview(root).branches;
}

/** A long history can always take too long to compare. Then there is no news either. */
const contains = (root: string, commit: string, earlier: string): boolean => {
  try { git(root, 'merge-base', '--is-ancestor', earlier, commit); return true; } catch (error) { return error instanceof SlowGit; }
};

/** The branch of a fixed base, now on something that base does not contain. An older copy of the branch is no news. A remote says more about the team. */
export function movedBranch(root: string, base: TeamBaseSetting, all: readonly GitBranch[]): GitBranch | null {
  if (!validBaseCommit(base.commit) || commitOf(root, base.commit) !== base.commit) return null;
  const newer = all.filter(item => teamBranchName(item.ref) === base.branch && !contains(root, base.commit, item.commit));
  return newer.find(item => item.remote) ?? newer[0] ?? null;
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
  const workspace = cardId ? cardWorkspace(store.db, cardId) : null, team = workspace?.team, chosen = workspace?.baseRef;
  if (team) {
    // The team agreed on this commit, wherever its branch stands now.
    if (commitOf(repositoryOf(store.project(projectId).path).root, team.commit) !== team.commit)
      throw new Error(`Der feste Stand dieser Teamkarte (${team.commit.slice(0, 7)} von „${team.branch}“) fehlt in diesem Repository. Bitte den Branch holen oder an der Karte neu wählen.`);
    return { ref: team.commit, name: team.branch, commit: team.commit };
  }
  // Asked often, and most people never choose one. Then no Git process is needed.
  if (!chosen && !store.db.prepare("SELECT 1 FROM settings WHERE key GLOB 'git_defaults:*' AND value_json LIKE '%\"baseRef\":\"refs/%' LIMIT 1").get()) return null;
  let repository: Repository;
  try { repository = repositoryOf(store.project(projectId).path); } catch (error) { return unlessSlow(error, null); }
  const baseRef = chosen ?? defaultsOf(store, repository.id).baseRef;
  if (!baseRef || baseRef === checkedOutRef(repository.root)) return null;
  const commit = commitOf(repository.root, baseRef);
  if (!commit) throw new Error(`Den Basisbranch „${branchName(baseRef)}“ gibt es nicht mehr. Bitte ${chosen ? 'an der Karte' : 'in den Git-Vorgaben des Projekts'} neu wählen.`);
  return { ref: baseRef, name: branchName(baseRef), commit };
}

const hasOwnBase = (choice: CardWorkspaceChoice | null) => Boolean(choice?.baseRef || choice?.team);

/** For several cards of one project. Cards without an own base share one look at the repository. */
export function cardBases(store: StudioStore, projectId: string): (cardId: string) => CardBase | null {
  let shared: CardBase | null | undefined;
  return cardId => hasOwnBase(cardWorkspace(store.db, cardId)) ? cardBase(store, projectId, cardId) : shared === undefined ? shared = cardBase(store, projectId) : shared;
}

/** Work that is not in the project yet: a run in the folder of the card since its last adoption. */
const hasOpenWork = (store: StudioStore, cardId: string) => store.db.prepare(`SELECT 1 FROM sessions s JOIN card_worktrees w ON w.card_id = s.card_id AND w.path = s.worktree_path
  WHERE s.card_id = ? AND NOT EXISTS (SELECT 1 FROM integration_items i WHERE i.card_id = s.card_id AND i.state = 'integrated' AND i.updated_at >= s.started_at) LIMIT 1`).get(cardId) !== undefined;

/** The choice of the card comes first. Without one, it goes on where its open work is. Else it keeps the kind of folder it used last, and the default decides only for the first run. */
export function startsInOwnFolder(store: StudioStore, cardId: string, chosen = cardWorkspace(store.db, cardId)?.folder ?? null): boolean {
  if (chosen) return chosen === 'own';
  const card = store.card(cardId);
  let repository: Repository;
  try { repository = repositoryOf(store.project(card.projectId).path); } catch (error) { return unlessSlow(error, false); }
  return standardOwnFolder(store, cardId, defaultsOf(store, repository.id));
}

export function standardOwnFolder(store: StudioStore, cardId: string, defaults: GitDefaults): boolean {
  if (hasOpenWork(store, cardId)) return true;
  if (!defaults.ownFolder) return false;
  const last = store.latestSession(cardId);
  return !last || last.worktreePath !== null;
}
