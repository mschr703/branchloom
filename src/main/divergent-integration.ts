import { gitPathOptions, requireCompleteGitPaths } from './git-long-paths';
import { latestRunEnd } from './latest-run';
import { cardFingerprint, fingerprint } from './integration-fingerprint';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, statSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import type { DivergentIntegration, JoinedChange } from '../shared/divergent-integration';
import { requireAnswer, unlessSlow } from './git-defaults';
import { copyGitIndex } from './git-index-copy';
import { lookAtCard, repositoryKey, reviewCardWorktree, type CardLook } from './git-worktree';
import { dropLinks, linkedFolders } from './linked-folders';
import { changesBetween, moveForward, openFiles, overlap, overlapReason } from './open-project-files';
import { gitIn, namedBy, standingOf, type Standing } from './project-git';
import { addFullCopy, checkFullCopy, dropUnusedBranch, requireFullCopy } from './worktree-space';
import { disabledHooks } from './worktree-inspection';
import { deviceRunCount } from './device-runs';
import { assertProjectCanStart } from './project-pause';
import { remembered } from './remembered';
import { removeFolder, removeFolderLater } from './remove-folder';
import type { StudioStore } from './store';

interface AttemptRow {
  item_id: number; card_id: string; path: string; branch: string; original_source_head: string;
  target_head: string; target_branch: string; repository_key: string; card_fingerprint: string;
}

const commitHash = /^[a-f0-9]{40,64}$/u;

function git(cwd: string, args: string[], acceptConflict = false, raw = false, env: NodeJS.ProcessEnv = {}): { output: string; status: number } {
  const result = spawnSync('git', [...gitPathOptions, '-c', 'core.fsmonitor=false', '-c', 'rerere.enabled=false', ...args], {
    cwd, encoding: 'utf8', windowsHide: true, timeout: 120_000, maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env },
  });
  requireAnswer(result.error);
  if (result.error || (result.status !== 0 && !(acceptConflict && result.status === 1))) {
    requireCompleteGitPaths(args, result.stderr);
    throw new Error(`Integration worktree: ${String(result.stderr || result.error?.message || 'Git failed').trim().slice(0, 500)}`);
  }
  return { output: raw ? result.stdout : result.stdout.trim(), status: result.status ?? -1 };
}

function inside(parent: string, child: string): boolean {
  const part = relative(parent, child);
  return part === '' || (part !== '..' && !part.startsWith('..\\') && !part.startsWith('../') && !isAbsolute(part));
}

function samePath(first: string, second: string): boolean {
  const left = statSync(first, { bigint: true });
  const right = statSync(second, { bigint: true });
  if (left.ino !== 0n && right.ino !== 0n) return left.dev === right.dev && left.ino === right.ino;
  const a = realpathSync.native(first);
  const b = realpathSync.native(second);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** Hooks of the project belong to the person's own commits, not to steps that Branchloom takes in a folder of its own. */
export function withoutHooks<T>(work: (options: string[]) => T): T {
  return work(['-c', disabledHooks]);
}

const contains = (path: string, commit: string, head = 'HEAD') => git(path, ['merge-base', '--is-ancestor', commit, head], true).status === 0;

/** Git moves a branch for one card at a time. A card that merely waits or cannot go on holds up nobody. */
export function assertTargetFree(store: StudioStore, item: { id: number; repository_key: string; target_branch: string }): void {
  if (store.db.prepare("SELECT 1 FROM integration_items WHERE repository_key = ? AND target_branch = ? AND id <> ? AND state = 'integrating'")
    .get(item.repository_key, item.target_branch, item.id)) throw new Error('Another card is going into this target branch right now.');
}

function rowForCard(store: StudioStore, cardId: string): AttemptRow | undefined {
  return store.db.prepare('SELECT * FROM divergent_integration_attempts WHERE card_id = ?').get(cardId) as AttemptRow | undefined;
}

const forgetAttempt = (store: StudioStore, cardId: string) => store.db.prepare('DELETE FROM divergent_integration_attempts WHERE card_id = ?').run(cardId);

export function installDivergentIntegration(store: StudioStore): void {
  store.db.exec(`CREATE TABLE IF NOT EXISTS divergent_integration_attempts (
    item_id INTEGER PRIMARY KEY REFERENCES integration_items(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL UNIQUE REFERENCES cards(id) ON DELETE CASCADE,
    path TEXT NOT NULL UNIQUE, branch TEXT NOT NULL,
    original_source_head TEXT NOT NULL, target_head TEXT NOT NULL, target_branch TEXT NOT NULL,
    repository_key TEXT NOT NULL, card_fingerprint TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`);
}

/**
 * An attempt belongs to a fixed original source and target snapshot. Never repurpose its path or branch.
 * Whoever has just looked at the card passes on what they `seen`. Without that Git is asked here.
 */
export function divergentIntegration(store: StudioStore, cardId: string, seen?: CardLook | null): DivergentIntegration | null {
  store.card(cardId);
  const row = rowForCard(store, cardId);
  if (!row) return null;
  const missing = (reason: string): DivergentIntegration => ({ cardId, path: row.path, branch: row.branch,
    originalSourceHead: row.original_source_head, targetHead: row.target_head, resultHead: null,
    conflicts: [], state: 'missing', reason });
  let base: string;
  try { base = realpathSync(store.worktreeBase); }
  catch { return missing('The app-owned worktree directory is missing. No Git action was retried.'); }
  const project = store.project(store.card(cardId).projectId);
  const expected = join(base, project.id, `integration-${row.item_id}-${cardId}`);
  let target: Standing, targetRoot: string;
  try { target = seen?.project ?? standingOf(project.path); targetRoot = realpathSync(target.root); }
  catch (error) { return unlessSlow(error, missing('The target repository cannot be verified.')); }
  if (row.path !== expected || !inside(base, row.path) || inside(targetRoot, row.path))
    return missing('The saved integration path is outside the app-owned worktree directory.');
  if (!existsSync(row.path)) return missing('The assigned integration worktree is missing. No Git action was retried.');
  if (lstatSync(row.path).isSymbolicLink()) return missing('The assigned integration path was replaced by a link.');
  try {
    if (!inside(base, realpathSync(row.path))) return missing('The assigned worktree resolves outside the app-owned directory.');
    const { root, commonDir, gitDir, branch, head } = standingOf(row.path);
    if (!samePath(root, row.path))
      return missing('The assigned worktree no longer matches its saved Git root.');
    if (repositoryKey(commonDir) !== row.repository_key)
      return missing('The assigned worktree no longer belongs to the saved repository.');
    if (branch !== row.branch)
      return missing('The assigned worktree no longer points to its saved branch.');
    const has = (commit: string, end = head) => remembered(target.commonDir, 'contains', [commit, end], () => contains(row.path, commit, end));
    /** Where the branch stands that the result belongs into, also while the project shows another one. */
    const targetNow = () => target.branch === row.target_branch ? target.head : git(project.path, ['rev-parse', '--verify', `refs/heads/${row.target_branch}`]).output;
    const savedItem = store.db.prepare('SELECT state, integrated_head FROM integration_items WHERE id = ?').get(row.item_id) as
      { state: string; integrated_head: string | null } | undefined;
    if (savedItem?.state === 'integrated' && savedItem.integrated_head === head) {
      const stillPresent = has(head, targetNow());
      return { cardId, path: row.path, branch: row.branch, originalSourceHead: row.original_source_head,
        targetHead: row.target_head, resultHead: head, conflicts: [], state: stillPresent ? 'integrated' : 'stale',
        reason: stillPresent ? null : 'The recorded result is no longer present in the current target branch.' };
    }
    if (existsSync(join(gitDir, 'MERGE_HEAD'))) {
      const conflicts = git(row.path, ['diff', '--name-only', '--diff-filter=U', '-z'], false, true).output.split('\0').filter(Boolean).slice(0, 100);
      return { cardId, path: row.path, branch: row.branch,
        originalSourceHead: row.original_source_head, targetHead: row.target_head, resultHead: null,
        conflicts, state: 'merging', reason: conflicts.length
          ? 'Resolve the listed conflicts, then stage and commit in this integration worktree.'
          : 'The merge is staged. Review and commit it in this integration worktree.' };
    }
    const look = seen === undefined ? lookAtCard(store, cardId) : seen, original = look?.review;
    if (look) target = look.project;
    if (!target.branch) return missing('The target repository cannot be verified.');
    const clean = !git(row.path, ['status', '--porcelain', '--untracked-files=all']).output;
    const sourceIncluded = has(row.original_source_head), targetIncluded = has(row.target_head);
    const inTheWay = look ? overlap(look.review.targetPath, look.open, remembered(target.commonDir, 'changes', [row.target_head, head], () => changesBetween(row.path, row.target_head, head))) : [];
    if (inTheWay.length) return { cardId, path: row.path, branch: row.branch, originalSourceHead: row.original_source_head,
      targetHead: row.target_head, resultHead: null, conflicts: [], state: 'stale', reason: overlapReason(inTheWay), overlap: inTheWay };
    const unchanged = original?.sourceHead === row.original_source_head && original?.targetBranch === row.target_branch
      && original.blockers.length === 1 && original.blockers[0]?.startsWith('Branches sind auseinander')
      && repositoryKey(target.commonDir) === row.repository_key && target.branch === row.target_branch && target.head === row.target_head;
    const ready = head !== row.target_head && commitHash.test(head) && clean && sourceIncluded && targetIncluded && unchanged;
    return { cardId, path: row.path, branch: row.branch, originalSourceHead: row.original_source_head,
      targetHead: row.target_head, resultHead: ready ? head : null, conflicts: [],
      state: ready ? 'ready' : 'stale', reason: ready ? null
        : !unchanged ? 'The card or the project moved on since both were joined.'
          : !clean ? 'Commit or remove changes in the integration worktree before review.'
            : 'The result must contain both the original source and target commits.' };
  } catch (error) { return unlessSlow(error, missing(error instanceof Error ? error.message : 'The assigned worktree could not be verified.')); }
}

interface QueuedCard {
  id: number; state: string; repository_key: string; target_branch: string; source_head: string; target_head: string; card_fingerprint: string;
}
const queuedCard = (store: StudioStore, cardId: string) =>
  store.db.prepare('SELECT * FROM integration_items WHERE card_id = ?').get(cardId) as QueuedCard | undefined;

/** The card, its last run and both commits, exactly as they were prepared. Only then may Git start to join them. */
function divergedCard(store: StudioStore, queued: QueuedCard, cardId: string): CardLook {
  const card = store.card(cardId);
  assertProjectCanStart(store, card.projectId);
  if (cardFingerprint(store, cardId) !== queued.card_fingerprint)
    throw new Error('Card changed since preparation. Prepare again.');
  assertTargetFree(store, queued);
  const look = lookAtCard(store, cardId), review = look?.review;
  if (!look || !review || review.behind < 1 || review.ahead < 1 || !review.targetBranch
    || review.blockers.length !== 1 || !review.blockers[0]?.startsWith('Branches sind auseinander')
    || review.targetBranch !== queued.target_branch || review.targetHead !== queued.target_head
    || review.sourceHead !== queued.source_head || repositoryKey(look.project.commonDir) !== queued.repository_key)
    throw new Error('Only a clean, unchanged divergent source and target can start an integration worktree.');
  const lastQa = store.db.prepare('SELECT status FROM card_qa_reports WHERE card_id = ? ORDER BY rowid DESC LIMIT 1')
    .get(cardId) as { status: string } | undefined;
  if (!latestRunEnd(store, cardId, review.path) || (lastQa && lastQa.status !== 'passed'))
    throw new Error('The latest card run or browser QA changed. Prepare again.');
  return look;
}

/** What was behind a link comes back as real files before Git writes there. The files of somebody else stay as they are. */
function withoutLinks(path: string, next: string, options: string[]): void {
  const coming = git(path, ['diff', '--no-renames', '--name-only', '-z', `HEAD...${next}`, '--'], false, true).output.split('\0').filter(Boolean);
  if (!linkedFolders(path, { coming }).size) return;
  if (git(path, ['status', '--porcelain', '--untracked-files=all']).output)
    throw new Error('The integration worktree has unstaged or untracked files. Review them manually.');
  dropLinks(path, { coming });
  git(path, [...options, 'reset', '--hard', '--quiet', 'HEAD']);
}

/** Starts a merge without a commit. Git asks for a committer even then, so it gets one that never appears in a commit. */
function startMerge(path: string, head: string, options: string[]): void {
  const merge = git(path, [...options, '-c', 'user.name=Branchloom Merge Preparation',
    '-c', 'user.email=merge-preparation@branchloom.invalid', 'merge', '--no-commit', '--no-ff', '--no-edit', head], true);
  if (merge.status === 1 && !existsSync(git(path, ['rev-parse', '--path-format=absolute', '--git-path', 'MERGE_HEAD']).output))
    throw new Error('Git merge failed without a resumable conflict state. The worktree was preserved.');
}

/** Create a bounded, dedicated checkout and start a non-committing merge. No source or target checkout is edited. */
function createAttempt(store: StudioStore, queued: QueuedCard, cardId: string, review: CardLook['review']): void {
  const project = store.project(store.card(cardId).projectId);
  const parent = join(store.worktreeBase, project.id);
  mkdirSync(parent, { recursive: true });
  const parentReal = realpathSync(parent);
  const targetReal = realpathSync(review.targetPath);
  if (lstatSync(store.worktreeBase).isSymbolicLink() || lstatSync(parent).isSymbolicLink() || inside(targetReal, parentReal))
    throw new Error('The integration directory points inside the target repository.');
  const path = join(parentReal, `integration-${queued.id}-${cardId}`);
  const branch = `branchloom/integration-${queued.id}-${cardId}`;
  if (existsSync(path)) throw new Error('The integration path already exists. No existing files were changed.');
  if (git(review.targetPath, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], true).status === 0)
    throw new Error('The assigned integration branch already exists. No existing Git ref was changed.');
  checkFullCopy(review.targetPath, queued.target_head, parent, deviceRunCount(store.db));
  store.db.prepare(`INSERT INTO divergent_integration_attempts
    (item_id, card_id, path, branch, original_source_head, target_head, target_branch, repository_key, card_fingerprint, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(queued.id, cardId, path, branch, queued.source_head,
    queued.target_head, queued.target_branch, queued.repository_key, queued.card_fingerprint, new Date().toISOString());
  // The row is durable before Git writes. A crash cannot silently create a second attempt.
  withoutHooks(options => {
    try { git(review.targetPath, [...options, ...addFullCopy, '-b', branch, '--', path, queued.target_head]); }
    catch (error) {
      // Without a folder there is nothing to go on with, so the next click begins anew.
      if (dropUnusedBranch(review.targetPath, path, branch, queued.target_head)) forgetAttempt(store, cardId);
      throw error;
    }
    requireFullCopy(path);
    startMerge(path, queued.source_head, options);
  });
}

/** The app was closed after the attempt was noted and before Git made anything of it, so there is nothing to lose. */
function neverMade(store: StudioStore, row: AttemptRow): boolean {
  const project = store.project(store.card(row.card_id).projectId).path;
  return !existsSync(row.path) && git(project, ['show-ref', '--verify', '--quiet', `refs/heads/${row.branch}`], true).status === 1;
}

/** Enough for everything a person can read. Whatever does not fit is named instead of cut off in the middle. */
const MAX_SHOWN = 1_000_000;
export function divergentIntegrationDiff(store: StudioStore, cardId: string): JoinedChange {
  const attempt = divergentIntegration(store, cardId);
  if (!attempt || attempt.state !== 'ready' || !attempt.resultHead) throw new Error('Commit the verified integration result before opening its final diff.');
  const range = [attempt.targetHead, attempt.resultHead], view = ['--no-ext-diff', '--no-textconv', '--no-color', '--find-renames'];
  // With renames Git names the old and the new path of one file.
  const sizes = git(attempt.path, ['diff', ...view, '--numstat', '-z', ...range], false, true).output.split('\0');
  const files: { paths: string[]; lines: number }[] = [];
  for (let index = 0; index < sizes.length; index++) {
    const [added, removed, path] = sizes[index]!.split('\t');
    if (removed === undefined) continue;
    files.push({ paths: path ? [path] : [sizes[++index]!, sizes[++index]!], lines: (Number(added) || 0) + (Number(removed) || 0) });
  }
  let left = MAX_SHOWN;
  const hidden: string[] = [];
  let diff = '';
  // The usual case needs one look. Only a very large change is read file by file, the small ones first.
  if (files.reduce((sum, file) => sum + file.lines, 0) < 10_000) diff = git(attempt.path, ['diff', ...view, ...range], false, true).output;
  if (diff ? diff.length > MAX_SHOWN : files.length > 0) {
    diff = '';
    for (const { paths, lines } of [...files].sort((a, b) => a.lines - b.lines)) {
      const part = lines * 4 > left || hidden.length > 200 ? null
        : git(attempt.path, ['diff', ...view, ...range, '--', ...paths.map(path => `:(top,literal)${path}`)], false, true).output;
      if (part === null || part.length > left) { hidden.push(paths.at(-1)!); continue; }
      diff += part; left -= part.length;
    }
  }
  return { files: files.length, diff, hidden };
}

/** What Git leaves alone in a folder, for example `node_modules` or `.env`. A whole folder is one name, and so is a link. */
export const ignoredFiles = (path: string): string[] =>
  git(path, ['status', '--porcelain=v1', '-z', '--no-renames', '--ignored=traditional', '--untracked-files=normal'], false, true).output
    .split('\0').filter(line => line.startsWith('!! ')).map(line => line.slice(3));

/** Whether a folder holds nothing but what Git alone makes of both commits, so that it can be made again at any time. */
function untouched(path: string, own: { target: string; source: string }, checkIndex = false): boolean {
  try { return !ignoredFiles(path).length && madeByGit(path, own, checkIndex); } catch (error) { return unlessSlow(error, false); }
}

/**
 * What the reviewers of a card approve is its own commit. Where the project moved on, `head` holds both, and the approval still counts
 * as long as Git alone joined them. After a conflict or a change by hand it is other work.
 */
export function reviewedCommit(db: StudioStore['db'], cardId: string, head: string): string {
  const row = db.prepare(`SELECT path, original_source_head AS source, target_head AS target FROM divergent_integration_attempts
    WHERE card_id = ? AND EXISTS (SELECT 1 FROM board_reviews WHERE card_id = divergent_integration_attempts.card_id AND required = 1)`)
    .get(cardId) as { path: string; source: string; target: string } | undefined;
  return row && existsSync(row.path) && head !== row.source && madeByGit(row.path, row) && git(row.path, ['rev-parse', 'HEAD']).output === head ? row.source : head;
}

/** The same for everything except the files that Git ignores. */
export function madeByGit(path: string, own: { target: string; source: string }, checkIndex = false): boolean {
  try {
    const merging = existsSync(git(path, ['rev-parse', '--path-format=absolute', '--git-path', 'MERGE_HEAD']).output);
    const head = git(path, ['rev-parse', 'HEAD']).output;
    const clean = !git(path, ['status', '--porcelain', '--untracked-files=all']).output;
    // Nothing was joined yet, or somebody gave the merge up.
    if (!merging && clean && contains(path, head, own.target)) return true;
    const [, first, second, ...more] = merging ? ['', head, git(path, ['rev-parse', '--verify', 'MERGE_HEAD']).output]
      : git(path, ['rev-list', '--parents', '-n', '1', 'HEAD']).output.split(' ');
    if (!first || !second || more.length || (!merging && !clean) || !contains(path, first, own.target) || !contains(path, second, own.source)) return false;
    let tree: string;
    if (!merging) tree = git(path, ['rev-parse', 'HEAD^{tree}']).output;
    else {
      // The files as they are now, with the marks of a conflict. The real index stays as it is.
      const folder = mkdtempSync(join(tmpdir(), 'branchloom-merge-index-')), env = { GIT_INDEX_FILE: join(folder, 'index') };
      try {
        copyGitIndex(git(path, ['rev-parse', '--path-format=absolute', '--git-path', 'index']).output, env.GIT_INDEX_FILE);
        git(path, ['-c', disabledHooks, 'add', '--all', '--', '.'], false, false, env);
        tree = git(path, ['write-tree'], false, false, env).output;
        // A person may have staged other contents and then restored the working file.
        // Compare with the real index without touching the age of its copy before add.
        if (checkIndex && git(path, ['diff', '--cached', '--quiet', '--no-ext-diff', '--no-textconv',
          '--ignore-submodules=none', tree, '--'], true).status !== 0) return false;
      } finally { removeFolder(folder); }
    }
    // The names decide what the marks of a conflict say, so they are the ones of the merge itself.
    const merge = git(path, ['merge-tree', '--write-tree', '--name-only', '--no-messages', merging ? 'HEAD' : first, second], true);
    if (checkIndex && merge.status !== 0) return false;
    const expected = merge.output.split('\n')[0];
    return !!expected && commitHash.test(expected) && expected === tree;
  } catch (error) { return unlessSlow(error, false); }
}

/** Saves a merge without open conflicts in its own folder. It does not touch the project and answers no question for a person. */
function saveMerge(path: string, row: AttemptRow, options: string[]): void {
  const joined = git(path, ['rev-parse', '--verify', 'MERGE_HEAD']).output;
  if (joined !== row.original_source_head && joined !== row.target_head)
    throw new Error('The staged merge no longer has the saved source and target parents.');
  if (git(path, ['diff', '--name-only', '-z'], false, true).output || git(path, ['ls-files', '--others', '--exclude-standard', '-z'], false, true).output)
    throw new Error('The integration worktree has unstaged or untracked files. Review them manually.');
  // Git also reports spaces at the end of a line here. Those are nobody's business.
  const check = gitIn(path, { LC_ALL: 'C' })(['diff', '--cached', '--check', '--no-color'], { answers: [0, 2], max: 16 * 1024 * 1024 });
  if (check.status !== 0 && !check.output.trim()) throw new Error('Git could not check the staged merge.');
  if (/leftover conflict marker/.test(check.output))
    throw new Error('Some files still contain the marks of a conflict. Resolve and stage them first.');
  const commit = (author: string[] = []) => git(path, [...options, ...author, 'commit', '--quiet', '-m', 'Merge card changes']);
  try { commit(); }
  catch (error) {
    unlessSlow(error, undefined);
    // Without a name in Git nobody could commit, but this commit is made by Branchloom anyway.
    const author = namedBy(gitIn(path));
    if (!author.length) throw error;
    commit(author);
  }
}

/**
 * Joins the card and the current project in the folder of the attempt and saves the result there. It stops only where both changed
 * the same places. The project is not touched: the result still needs its test and the answer of a person, both for this exact commit.
 * What a person resolved before is kept when the project or the card moved on. `null` means that the card itself contains everything now.
 */
export function joinDivergentIntegration(store: StudioStore, cardId: string): DivergentIntegration | null {
  const queued = queuedCard(store, cardId);
  if (!queued || queued.state !== 'blocked') throw new Error('Prepare the blocked queue card before creating an integration worktree.');
  let attempt = divergentIntegration(store, cardId);
  if (attempt?.state === 'missing' && neverMade(store, rowForCard(store, cardId)!)) { forgetAttempt(store, cardId); attempt = null; }
  if (attempt && !['merging', 'stale'].includes(attempt.state)) return attempt;
  if (attempt && reviewCardWorktree(store, cardId)?.canFastForward) { discardAttempt(store, cardId); forgetAttempt(store, cardId); return null; }
  // Nothing from here on changes the card or the project, only the folder of the attempt. So one look at them is enough.
  const look = divergedCard(store, queued, cardId), { review } = look;
  if (!attempt) createAttempt(store, queued, cardId, review);
  let row = rowForCard(store, cardId)!;
  const { path } = row;
  return withoutHooks(options => {
    if (attempt && (review.sourceHead !== row.original_source_head || review.targetHead !== row.target_head)) {
      const merging = attempt.state === 'merging', again = untouched(path, { target: row.target_head, source: row.original_source_head });
      if (!again) {
        // Somebody works in this folder. Their open conflicts come first.
        if (attempt.conflicts.length) return attempt;
        if (merging) saveMerge(path, row, options);
        // Commits that left the project or the card must not come back through the older result.
        if (git(path, ['status', '--porcelain', '--untracked-files=all']).output || !contains(path, row.target_head, review.targetHead)
          || !contains(path, row.original_source_head, review.sourceHead)) return divergentIntegration(store, cardId, look);
        // Before anything is noted, because a link that has to stay ends this here.
      } else dropLinks(path);
      store.db.prepare('UPDATE divergent_integration_attempts SET original_source_head = ?, target_head = ?, card_fingerprint = ? WHERE card_id = ?')
        .run(review.sourceHead, review.targetHead, queued.card_fingerprint, cardId);
      row = rowForCard(store, cardId)!;
      if (again) git(path, [...options, 'reset', '--hard', '--quiet', review.targetHead]);
    }
    const open = divergentIntegration(store, cardId, look)!;
    if (open.conflicts.length || open.state === 'missing') return open;
    if (open.state === 'merging') saveMerge(path, row, options);
    for (const head of [row.target_head, row.original_source_head]) {
      if (contains(path, head)) continue;
      withoutLinks(path, head, options);
      startMerge(path, head, options);
      const now = divergentIntegration(store, cardId, look)!;
      if (now.state !== 'merging' || now.conflicts.length) return now;
      saveMerge(path, row, options);
    }
    return divergentIntegration(store, cardId, look);
  });
}

const removing = /^\.removing-integration-\d+-[\w-]+$/;
/** The folder leaves its place in one step. If a program still uses it, Windows refuses that and nothing has changed. */
export function takeAway(store: StudioStore, row: Pick<AttemptRow, 'item_id' | 'card_id' | 'path' | 'branch'>): void {
  const project = store.project(store.card(row.card_id).projectId).path, head = git(row.path, ['rev-parse', 'HEAD']).output;
  const place = join(dirname(row.path), `.removing-integration-${row.item_id}-${row.card_id}`);
  if (existsSync(place)) throw new Error('An earlier integration folder is still being removed.');
  renameSync(row.path, place);
  // Git only forgets the entry here, because the folder is not there any more. A changed branch stays.
  git(project, ['worktree', 'remove', '--force', '--', row.path]);
  git(project, ['update-ref', '-d', `refs/heads/${row.branch}`, head]);
}

/** Before a card leaves the line: a folder nobody worked in goes with it. Everything else stays where it is. */
export function discardAttempt(store: StudioStore, cardId: string, mode?: 'turn'): boolean {
  const row = rowForCard(store, cardId), attempt = row && divergentIntegration(store, cardId);
  if (!row) return true;
  if (!attempt || attempt.state === 'missing' || (mode === 'turn' && attempt.conflicts.length)) return false;
  try {
    if (!untouched(row.path, { target: row.target_head, source: row.original_source_head }, mode === 'turn')) return false;
    takeAway(store, row);
    return true;
  } catch { return false; }
}

/** After an adoption the result is in the project, so its folder is not needed any more. It stays if it contains anything else. */
export async function finishAttempts(store: StudioStore, cardIds?: string[]): Promise<void> {
  const rows = store.db.prepare(`SELECT d.* FROM divergent_integration_attempts d
    JOIN integration_items i ON i.id = d.item_id WHERE i.state = 'integrated'`).all() as AttemptRow[];
  for (const row of rows) {
    if (cardIds && !cardIds.includes(row.card_id)) continue;
    try {
      const attempt = divergentIntegration(store, row.card_id);
      if (attempt?.state !== 'integrated' || git(row.path, ['status', '--porcelain', '--ignored', '--untracked-files=all']).output) continue;
      takeAway(store, row);
      store.db.prepare('DELETE FROM divergent_integration_attempts WHERE item_id = ?').run(row.item_id);
    } catch { /* The next start tries it again. */ }
    // Several folders must not hold up the window in one go.
    await new Promise(resolve => setImmediate(resolve));
  }
  await sweepAttempts(store);
}

/** Deletes the folders that left their place, without holding up the app and without following a link out of them. */
export async function sweepAttempts(store: StudioStore): Promise<void> {
  for (const project of await readdir(store.worktreeBase, { withFileTypes: true }).catch(() => [])) {
    if (!project.isDirectory()) continue;
    const parent = join(store.worktreeBase, project.name);
    for (const entry of await readdir(parent, { withFileTypes: true }).catch(() => []))
      if (entry.isDirectory() && removing.test(entry.name))
        await removeFolderLater(join(parent, entry.name)).catch(() => undefined);
  }
}

export function divergentPreviewToken(cardId: string, sourceHead: string, targetBranch: string, targetHead: string, stamp: string): string {
  return fingerprint([cardId, 'divergent-result', sourceHead, targetBranch, targetHead, stamp]);
}

/** Last write remains ff-only, with Git's own target-head guard and no forced update. */
export function mergeDivergentIntegration(store: StudioStore, cardId: string, sourceHead: string, targetHead: string, token: string): void {
  const look = lookAtCard(store, cardId);
  const attempt = divergentIntegration(store, cardId, look);
  if (!look?.review.targetBranch || divergentPreviewToken(cardId, sourceHead, look.review.targetBranch, targetHead, look.stamp) !== token
    || !attempt || attempt.state !== 'ready' || attempt.resultHead !== sourceHead || attempt.targetHead !== targetHead)
    throw new Error('Integration result changed before the Git write. Review and test again.');
  const target = look.review.targetPath;
  const saved = rowForCard(store, cardId), now = standingOf(target);
  if (now.head !== targetHead || now.branch !== saved?.target_branch)
    throw new Error('Target branch or checkout changed immediately before integration. Review and test again.');
  withoutHooks(options => moveForward(target, targetHead, sourceHead, args => git(target, [...options, ...args]), undefined,
    { branch: look.review.targetBranch!, stamp: look.stamp }));
  if (git(target, ['rev-parse', 'HEAD']).output !== sourceHead)
    throw new Error('Git did not report the expected integration result at target HEAD.');
}
