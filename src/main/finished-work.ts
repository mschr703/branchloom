import { gitPathOptions, requireCompleteGitPaths } from './git-long-paths';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { lstat, readFile, readlink, realpath } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import type { MissingWork } from '../shared/design-check';
import type { ChangedPath } from '../shared/design-surface';
import { cardBase } from './git-defaults';
import { verifiedCardWorktreePath } from './git-worktree';
import { cardSessionOccupied } from './local-session-occupancy';
import { countNewLines, readNumstat } from './run-git-lines';
import { BEFORE_FOLDER_SAVE, beforeSaves, RUN_SAVE, savedContents } from './run-saves';
import { gitLineFeedDigest } from './run-save-proof';
import type { StudioStore } from './store';

const execFileAsync = promisify(execFile);
/** All questions to Git about one card together. On a busy computer each of them can take more than a second to start. */
const DEADLINE_MS = 30_000;
const MAX_OUTPUT = 8 * 1024 * 1024;
const MAX_HASHED_BYTES = 64 * 1024 * 1024;
const MAX_COUNTED_BYTES = 20 * 1024 * 1024;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

/** `path` starts at the project folder, `gitPath` at the repository. They differ when the project is one part of a repository. */
export interface FinishedFile extends ChangedPath { gitPath: string; previousGitPath?: string }
export interface FinishedWork {
  cardId: string;
  scope: 'card-worktree' | 'project';
  /** Top folder of the checkout that was read. */
  root: string;
  base: string;
  head: string;
  /** Also contains work that is not committed yet. */
  open: boolean;
  /** The visible changes cannot safely be attributed to this card alone. */
  mixed: boolean;
  /** Earlier runs of this card are left out, because others worked in between or their start is unknown. */
  earlier: boolean;
  files: FinishedFile[];
  /** Another value means another content. */
  fingerprint: string;
}

type RunRow = { id: string; card: string; worktree: string | null; launch: string | null; dirty: number | null;
  launchScope: string | null; resultScope: string | null; resultHead: string | null; preexisting: number | null;
  capture: string | null; head: string | null; rest: number | null; mixed: number | null;
  joinedSession: string | null; joinedParent: string | null };
interface Range { scope: FinishedWork['scope']; cwd: string; base: string | null; end: string | null; mixed: boolean; runs: number;
  /** Start of the first run in a folder of its own. */
  first?: string | null;
  /** Card merges whose project parents must be excluded from this diff. */
  mergedFrom?: string[] }

const runs = `SELECT s.id, s.card_id card, s.worktree_path worktree, e.git_head launch, e.git_dirty dirty, COALESCE(${RUN_SAVE}, g.git_head) head,
    e.git_scope launchScope, g.git_scope resultScope, g.git_head resultHead, g.preexisting_changes preexisting,
    f.git_capture_state capture, g.git_dirty AND ${RUN_SAVE} IS NULL rest, l.mixed,
    joined.session_id joinedSession, joined.parent joinedParent
  FROM sessions s LEFT JOIN session_run_evidence e ON e.session_id = s.id
  LEFT JOIN session_run_git_result g ON g.session_id = s.id LEFT JOIN session_run_git_lines l ON l.session_id = s.id
  LEFT JOIN session_finalizations f ON f.session_id = s.id
  LEFT JOIN session_run_saves joined ON s.worktree_path IS NOT NULL AND joined.head=e.git_head AND joined.follows_run=0`;

/** Git can still show a useful diff after a failed scan. That does not establish who made it.
 * Older launches can have both Git receipts without a separate finalization record. */
function uncertainRun(row: RunRow, scope: FinishedWork['scope']): boolean {
  return row.launchScope !== scope || row.resultScope !== scope ||
    !row.launch || !COMMIT.test(row.launch) || !row.resultHead || !COMMIT.test(row.resultHead) ||
    (row.dirty !== 0 && row.dirty !== 1) || row.preexisting !== row.dirty ||
    (row.capture !== null && row.capture !== 'captured') || row.mixed === 1;
}

/** Read consecutive runs oldest first. Only the next verified clean launch can
 * leave an uncertain stretch and its files behind. */
function runSegment(own: RunRow[], scope: FinishedWork['scope']) {
  let start = 0, mixed = false;
  const mergedFrom: string[] = [];
  for (const [i, row] of own.entries()) {
    const previous = own[i - 1];
    // A project merge saved on this very card by Branchloom is deliberately
    // not a run result. The ordinary merge base excludes the imported files.
    // After a cut, our fixed launch base cannot exclude them, so start afresh.
    const joined = scope === 'card-worktree' && !start && previous?.rest === 0 && row.dirty === 0 &&
      row.joinedSession === previous.id && row.joinedParent === previous.head;
    const gap = previous && previous.head !== row.launch && !joined;
    const foreign = row.dirty === 1 && (!previous || previous.rest === 0);
    if (uncertainRun(row, scope)) mixed = true;
    else if (mixed || gap || foreign) {
      mixed = row.dirty !== 0;
      if (!mixed) start = i;
    } else if (joined && row.launch) mergedFrom.push(row.launch);
  }
  return { segment: own.slice(start), start, mixed, mergedFrom: start ? [] : mergedFrom };
}

/** The shared folder holds the work of many cards. Only the last runs in a row belong to this card alone. */
function projectRange(store: StudioStore, cardId: string, projectId: string): Range | null {
  const all = store.db.prepare(`${runs} WHERE s.project_id = ? AND s.worktree_path IS NULL
    AND NOT EXISTS (SELECT 1 FROM local_unstarted_sessions u WHERE u.session_id = s.id) ORDER BY s.rowid DESC`).all(projectId) as RunRow[];
  const from = all.findIndex(row => row.card === cardId);
  if (from < 0) return null;
  const after = all.slice(from).findIndex(row => row.card !== cardId);
  const own = after < 0 ? all.slice(from) : all.slice(from, from + after);
  // A run without a receipt says nothing about its start, so the change begins after it.
  const gap = own.findIndex(row => !row.launch);
  const known = gap < 0 ? own : own.slice(0, gap);
  const { segment, mixed } = runSegment(known.reverse(), 'project');
  const first = segment[0], last = segment.at(-1);
  if (!first?.launch || !last) return null;
  const others = from > 0;
  if (others && !last.head) return null;
  return { scope: 'project', cwd: store.project(projectId).path, base: first.launch, end: others ? last.head : null,
    mixed: mixed || (others && last.rest === 1), runs: segment.length };
}

const folderRuns = (store: StudioStore, cardId: string, worktree: string | null) => worktree
  ? store.db.prepare(`${runs} WHERE s.card_id = ? AND s.worktree_path = ?
      AND NOT EXISTS (SELECT 1 FROM local_unstarted_sessions u WHERE u.session_id = s.id) ORDER BY s.rowid`).all(cardId, worktree) as RunRow[] : [];

/** A folder of its own counts from the point where its branch left the base branch. */
function folderRange(store: StudioStore, cardId: string, projectId: string, own: RunRow[]): Range | null {
  const { segment, start, mixed, mergedFrom } = runSegment(own, 'card-worktree');
  const first = segment.find(row => row.launch)?.launch ?? null;
  const path = verifiedCardWorktreePath(store, { projectId, cardId });
  if (path) return { scope: 'card-worktree', cwd: path, base: start ? first : null, end: null, mixed, runs: segment.length, first, mergedFrom };
  // The folder is gone after a clean take-over. Its commits are still in the repository.
  const last = [...segment].reverse().find(row => row.head);
  return first && last?.head && last.rest === 0
    ? { scope: 'card-worktree', cwd: store.project(projectId).path, base: first, end: last.head, mixed, runs: segment.length, first, mergedFrom } : null;
}

type Git = (cwd: string, ...args: string[]) => Promise<string>;
function gitReader(signal: AbortSignal): Git {
  return async (cwd, ...args) => {
    const { stdout, stderr } = await execFileAsync('git', [...gitPathOptions, '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args], {
      cwd, encoding: 'utf8', signal, maxBuffer: MAX_OUTPUT, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
    });
    requireCompleteGitPaths(args, stderr);
    return stdout;
  };
}
async function revision(read: Git, cwd: string, ...args: string[]): Promise<string> {
  const id = (await read(cwd, ...args)).trim();
  if (!COMMIT.test(id)) throw new Error('Unexpected Git answer');
  return id;
}

/** `end` is null while the checkout itself is the end, with everything that is not committed yet. */
interface Change { cardId: string; scope: FinishedWork['scope']; root: string; prefix: string; base: string; now: string; end: string | null; mixed: boolean; earlier: boolean;
  /** Commit before Branchloom saved the open work. The same files are still the same work after that. */
  unsaved?: string;
  /** What the files of the last save held in the folder. */
  known?: Map<string, string> }
async function changeOf(read: Git, { cardId, scope, root, prefix, base, now, end, mixed, earlier, unsaved = end ?? now, known = new Map() }: Change, signal: AbortSignal): Promise<FinishedWork | { missing: MissingWork }> {
  const head = end ?? now, compared = end ? [base, head] : [base];
  const options = ['--no-ext-diff', '--no-textconv', '--find-renames', '-z'];
  const [numstat, names, touched, unknown, saved] = await Promise.all([
    read(root, 'diff', '--numstat', ...options, ...compared, '--'), read(root, 'diff', '--name-status', ...options, ...compared, '--'),
    // Git sees a move only once it is saved. Both places count before and after that.
    end ? '' : read(root, 'diff', '--name-only', '--no-renames', '--no-ext-diff', '-z', 'HEAD', '--'),
    end ? '' : read(root, 'ls-files', '--others', '--exclude-standard', '-z', '--'),
    unsaved === head ? '' : read(root, 'diff', '--name-only', '--no-renames', '--no-ext-diff', '-z', unsaved, ...(end ? [end] : []), '--'),
  ]);
  const counted = readNumstat(numstat);
  if (!counted) return { missing: 'unreadable' };
  const status = statusByPath(names);
  const inProject = (gitPath: string) => prefix && gitPath.startsWith(prefix) ? gitPath.slice(prefix.length) : gitPath;
  const files: FinishedFile[] = counted.map(({ path, added, removed }) => ({ path: inProject(path), gitPath: path, ...(status.get(path) ?? { status: 'modified' }), added, removed }));
  const untracked = unknown.split('\0').filter(Boolean);
  const budget = { bytes: MAX_COUNTED_BYTES };
  for (const path of untracked) {
    if (signal.aborted) return { missing: 'unreadable' };
    files.push({ path: inProject(path), gitPath: path, status: 'added', added: await countNewLines(join(root, path), budget) ?? 0, removed: 0 });
  }
  files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const openPaths = [...new Set([...touched.split('\0'), ...saved.split('\0'), ...untracked])].filter(Boolean).sort();
  for (const path of [...touched.split('\0'), ...untracked]) known.delete(path);
  const contents = await (end ? committedContents(root, end, openPaths, known, signal) : openContents(root, openPaths, known, signal));
  if (await revision(read, root, 'rev-parse', '--verify', 'HEAD') !== now) return { missing: 'unreadable' };
  return { cardId, scope, root, base, head, open: !!touched || untracked.length > 0, mixed, earlier, files,
    fingerprint: createHash('sha256').update(JSON.stringify([cardId, scope, base, unsaved, contents])).digest('hex') };
}

/** A claim from one run must start at that run's own clean launch, never the base of its card.
 * Read a clean end by commit. For open files the checkout must still belong to this run. */
export async function finishedRunWork(store: StudioStore, sessionId: string): Promise<FinishedWork | null> {
  const receipt = store.db.prepare(`SELECT s.project_id projectId, s.card_id cardId, s.worktree_path worktree,
      e.git_scope scope, e.git_head base, g.git_head head, g.git_dirty open, g.file_count files
    FROM sessions s JOIN session_run_evidence e ON e.session_id = s.id
    JOIN session_run_git_result g ON g.session_id = s.id JOIN session_run_git_lines l ON l.session_id = s.id
    WHERE s.id = ? AND s.state <> 'running' AND e.git_scope = g.git_scope
      AND e.git_dirty = 0 AND g.preexisting_changes = 0 AND l.mixed = 0 AND g.file_count > 0
      AND (g.git_dirty = 0 OR NOT EXISTS (SELECT 1 FROM sessions newer WHERE newer.project_id = s.project_id
        AND newer.worktree_path IS s.worktree_path AND newer.rowid > s.rowid))`).get(sessionId) as {
    projectId: string; cardId: string; worktree: string | null; scope: FinishedWork['scope'];
    base: string | null; head: string; open: number; files: number;
  } | undefined;
  if (!receipt?.base || !COMMIT.test(receipt.base) || !COMMIT.test(receipt.head)) return null;
  const { projectId, cardId, worktree, scope, base, head, open } = receipt;
  if (scope !== (worktree ? 'card-worktree' : 'project')) return null;
  const signal = AbortSignal.timeout(DEADLINE_MS), read = gitReader(signal);
  try {
    const project = store.project(projectId);
    const cwd = worktree ? verifiedCardWorktreePath(store, { projectId, cardId }) : project.path;
    if (!cwd || (worktree && relative(cwd, await realpath(worktree)))) return null;
    const root = (await read(cwd, 'rev-parse', '--show-toplevel')).trim();
    const prefix = (await read(project.path, 'rev-parse', '--show-prefix')).trim();
    const now = await revision(read, root, 'rev-parse', '--verify', 'HEAD');
    if (open && now !== head) return null;
    const work = await changeOf(read, { cardId, scope, root, prefix, base, now, end: open ? null : head, mixed: false, earlier: false }, signal);
    return 'missing' in work || work.files.length !== receipt.files || work.open !== !!open ? null : work;
  } catch { return null; }
}

/** Reads what this card changed, from Git and never from what an agent says about it. Nothing is written and no link is followed. */
export async function finishedWork(store: StudioStore, cardId: string, deadlineMs = DEADLINE_MS): Promise<FinishedWork | { missing: MissingWork }> {
  const card = store.card(cardId);
  if (cardSessionOccupied(store.db, cardId)) return { missing: 'running' };
  const latest = store.db.prepare(`SELECT worktree_path worktreePath, COUNT(*) OVER () total FROM sessions s
    WHERE s.card_id = ? AND NOT EXISTS (SELECT 1 FROM local_unstarted_sessions u WHERE u.session_id = s.id)
    ORDER BY s.rowid DESC LIMIT 1`).get(cardId) as { worktreePath: string | null; total: number } | undefined;
  if (!latest && !store.cardWorktree(cardId)) return { missing: 'no-run' };
  const own = latest?.worktreePath === null ? null : folderRuns(store, cardId, latest?.worktreePath ?? null);
  const shared = own ? null : projectRange(store, cardId, card.projectId);
  const total = latest?.total ?? 0;
  const signal = AbortSignal.timeout(deadlineMs), read = gitReader(signal);
  try {
    const project = store.project(card.projectId);
    const range = own ? folderRange(store, cardId, project.id, own) : shared;
    if (!range) return { missing: 'unreadable' };
    const root = (await read(range.cwd, 'rev-parse', '--show-toplevel')).trim();
    const prefix = (await read(project.path, 'rev-parse', '--show-prefix')).trim();
    const now = await revision(read, root, 'rev-parse', '--verify', 'HEAD');
    const head = range.end ?? now;
    let { base, mixed } = range, joined = '';
    if (!base) {
      const target = cardBase(store, project.id, cardId)?.commit ?? await revision(read, project.path, 'rev-parse', '--verify', 'HEAD');
      // What an open merge brings in from the project is not the work of the card.
      joined = range.end ? '' : (await read(root, 'rev-parse', '--quiet', '--verify', 'MERGE_HEAD').catch(() => '')).trim();
      base = await revision(read, root, 'merge-base', target, head, ...(joined ? [joined] : []));
      // After a take-over both branches meet at the end. The start of the first run still tells the change.
      if (base === head && range.first) base = range.first;
    }
    if (!mixed && range.mergedFrom?.length) {
      // Moving the project back to another branch may reintroduce a project-only
      // file into this comparison. Never assign those changes to this card.
      const parents = range.mergedFrom.map(id => id + '^2');
      mixed = parents.length > 64 || (await read(root, 'rev-list', '--max-count=1', ...parents,
        '--not', base, '--').catch(() => 'unknown')).trim() !== '';
    }
    if (base !== head) {
      if (!joined) await read(root, 'merge-base', '--is-ancestor', base, head);
      // A merge brings in work of others.
      if (own && base === range.first) mixed ||= (await read(root, 'rev-list', '--count', '--min-parents=2', `${base}..${head}`, '--')).trim() !== '0';
    }
    return await changeOf(read, { cardId, scope: range.scope, root, prefix, base, now, end: range.end, mixed, earlier: range.runs < total,
      ...(own && { unsaved: beforeSaves(store.db, head, range.base ?? undefined), known: savedContents(store.db, head) }) }, signal);
  } catch { return { missing: 'unreadable' }; }
}

/** The same for the folder that the run of a member has for itself. It holds nothing else, so the reserved commit is the beginning. */
export async function folderWork(cardId: string, folder: string, base: string, deadlineMs = DEADLINE_MS): Promise<FinishedWork | { missing: MissingWork }> {
  const signal = AbortSignal.timeout(deadlineMs), read = gitReader(signal);
  try {
    const root = (await read(folder, 'rev-parse', '--show-toplevel')).trim(), now = await revision(read, root, 'rev-parse', '--verify', 'HEAD');
    if (relative(await realpath(folder), await realpath(root))) return { missing: 'unreadable' };
    await read(root, 'merge-base', '--is-ancestor', base, now);
    const mixed = (await read(root, 'rev-list', '--count', '--min-parents=2', `${base}..${now}`, '--')).trim() !== '0';
    // Saving the open files for the way to the team does not make other work of them.
    const before = (await read(root, 'rev-parse', '--quiet', '--verify', BEFORE_FOLDER_SAVE).catch(() => '')).trim();
    const saved = !!before && await read(root, 'merge-base', '--is-ancestor', before, now).then(() => true, () => false);
    return await changeOf(read, { cardId, scope: 'card-worktree', root, prefix: '', base, now, end: null, mixed, earlier: false, ...(saved && { unsaved: before }) }, signal);
  } catch { return { missing: 'unreadable' }; }
}

function statusByPath(raw: string) {
  const parts = raw.split('\0');
  const result = new Map<string, Pick<FinishedFile, 'status' | 'previousGitPath'>>();
  for (let index = 0; index + 1 < parts.length; index += 2) {
    const letter = parts[index]![0];
    // A rename or copy names its old path first.
    if (letter === 'R' || letter === 'C') {
      result.set(parts[index + 2]!, { status: 'modified', previousGitPath: parts[index + 1]! });
      index++;
    } else result.set(parts[index + 1]!, { status: letter === 'A' ? 'added' : letter === 'D' ? 'deleted' : 'modified' });
  }
  return result;
}

/** Commits name their content themselves. Open files are read here, large ones only by size and time. */
async function openContents(root: string, paths: string[], known: Map<string, string>, signal: AbortSignal): Promise<[path: string, content: string][]> {
  let bytes = MAX_HASHED_BYTES;
  const result: [string, string][] = [];
  for (const path of paths) {
    signal.throwIfAborted();
    if (known.has(path)) { result.push([path, known.get(path)!]); continue; }
    const file = join(root, path);
    const info = await lstat(file).catch(() => null);
    let content = 'gone';
    if (info?.isSymbolicLink()) content = 'link ' + await readlink(file);
    else if (info?.isFile() && info.size <= bytes) {
      bytes -= info.size;
      content = createHash('sha256').update(await readFile(file)).digest('hex');
    } else if (info) content = `${info.size} ${info.mtimeMs}`;
    result.push([path, content]);
  }
  return result;
}

/** The same words for the same files right when they are saved, because nothing may change in between. */
export function filesInFolder(root: string, paths: string[], known: Map<string, string>,
  lineFeeds?: Map<string, string>): Record<string, string> {
  let bytes = MAX_HASHED_BYTES;
  return Object.fromEntries(paths.sort().map(path => {
    if (known.has(path)) return [path, known.get(path)!];
    const file = join(root, path), info = lstatSync(file, { throwIfNoEntry: false });
    if (info?.isSymbolicLink()) return [path, 'link ' + readlinkSync(file)];
    if (!info?.isFile() || info.size > bytes) return [path, info ? `${info.size} ${info.mtimeMs}` : 'gone'];
    bytes -= info.size;
    const raw = readFileSync(file);
    // Compare the working file with its exit receipt byte for byte. The optional
    // counterpart is only for Git's normalized blob, never for a later checkout.
    const lf = lineFeeds && gitLineFeedDigest(raw);
    if (lf && lineFeeds) lineFeeds.set(path, lf);
    return [path, createHash('sha256').update(raw).digest('hex')];
  }));
}

/** The same files after their folder was removed, as Git would write them into one. */
async function committedContents(root: string, commit: string, paths: string[], known: Map<string, string>, signal: AbortSignal): Promise<[path: string, content: string][]> {
  const result: [string, string][] = [];
  for (const path of paths) {
    signal.throwIfAborted();
    const content = known.get(path) ?? await execFileAsync('git', ['cat-file', '--filters', `${commit}:${path}`], { cwd: root, encoding: 'buffer', signal,
      maxBuffer: MAX_HASHED_BYTES, windowsHide: true }).then(({ stdout }) => createHash('sha256').update(stdout).digest('hex'), () => 'gone');
    result.push([path, content]);
  }
  return result;
}
