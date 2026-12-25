import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, statSync, symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { CardMerge } from '../shared/diff-review';
import { cardMergeRow, committedConflicts, mergeConflicts, openMerge, shownMerge, type CardMergeRow } from './card-merge';
import { withoutHooks } from './divergent-integration';
import { reviewCardWorktree, verifiedCardWorktreePath } from './git-worktree';
import { withdrawIntegration } from './integration-queue';
import { cardSessionOccupied } from './local-session-occupancy';
import { assertProjectCanStart } from './project-pause';
import type { StudioStore } from './store';
import { appliedExtras } from './worktree-extras';

const RUNNING = 'Auf dieser Karte oder im Ziel-Checkout läuft noch ein Agent.';
const NO_NAME = ['-c', 'user.name=Branchloom', '-c', 'user.email=integration@branchloom.invalid'];
/** Git gets two minutes for a merge. An older lock of it belongs to nobody any more. */
const DEADLINE_MS = 120_000, STALE_LOCK_MS = 2 * DEADLINE_MS;

function git(cwd: string, args: string[], answers: readonly number[] = [0]): { output: string; status: number } {
  const result = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, encoding: 'utf8', windowsHide: true, timeout: DEADLINE_MS,
    maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' } });
  if (result.error || !answers.includes(result.status ?? -1))
    throw new Error(`Git-Worktree: ${String(result.stderr || result.error?.message || 'Git-Aufruf fehlgeschlagen').trim().slice(0, 500)}`);
  return { output: result.stdout.trim(), status: result.status! };
}
const gitFile = (path: string, name: string) => git(path, ['rev-parse', '--path-format=absolute', '--git-path', name]).output;
const isClean = (path: string) => !git(path, ['status', '--porcelain=v1', '--untracked-files=all']).output;
const forget = (store: StudioStore, cardId: string) => store.db.prepare('DELETE FROM card_merges WHERE card_id = ?').run(cardId);

/** Git may have stopped before it wrote its lists, so this is noted again as soon as the merge is there. */
function noteConflicts(store: StudioStore, cardId: string, path: string): void {
  const joined = git(path, ['rev-parse', '--verify', 'MERGE_HEAD']).output;
  store.db.prepare('UPDATE card_merges SET begun = 1, files_json = ? WHERE card_id = ?').run(JSON.stringify(mergeConflicts(path, joined)), cardId);
}

/**
 * Git for Windows takes a linked folder for a normal one. A merge or a reset would then write and delete files that belong to somebody
 * else. So the link goes first, and nothing but the link. `reset` puts files of the card that were behind it into a real folder.
 */
function dropLinks(path: string): string[] {
  if (process.platform !== 'win32') return [];
  const links = new Set<string>(), folders = new Set<string>();
  // The letter in front of each file keeps a space at the beginning of its name.
  for (const entry of git(path, ['ls-files', '-t', '--cached', '--others', '--exclude-standard', '-z']).output.split('\0')) {
    const parts = entry.slice(2).split('/');
    for (let depth = 1; depth < parts.length; depth++) {
      const folder = parts.slice(0, depth).join('/');
      if (folders.has(folder)) continue;
      if (links.has(folder)) break;
      if (lstatSync(join(path, folder), { throwIfNoEntry: false })?.isSymbolicLink()) { links.add(folder); break; }
      folders.add(folder);
    }
  }
  for (const link of links) unlinkSync(join(path, link));
  return [...links];
}

/**
 * Brings the folder of a card back to its last commit. What somebody already did in the merge stays in the repository
 * under `refs/branchloom/stopped-merges/<card>`, because resolved places are work too.
 */
function putBack(store: StudioStore, cardId: string, path: string): void {
  const given = appliedExtras(store, cardId), extras = [...given.copies, ...given.links].map(item => `:(exclude,top,literal)${item.path}`);
  withoutHooks(options => {
    const dropped = dropLinks(path);
    // Git adds everything else and answers 1 where it ignores one of the extras anyway.
    git(path, [...options, 'add', '--all', '--', ':/', ...extras], [0, 1]);
    const tree = git(path, ['write-tree']).output;
    // Git keeps what it wrote itself, with all marks in it.
    const made = git(path, ['rev-parse', '--quiet', '--verify', 'AUTO_MERGE^{tree}'], [0, 1, 128]);
    if (made.status || made.output !== tree) {
      const joined = git(path, ['rev-parse', '--quiet', '--verify', 'MERGE_HEAD'], [0, 1, 128]);
      const kept = git(path, [...NO_NAME, 'commit-tree', tree, '-p', 'HEAD', ...(joined.status ? [] : ['-p', joined.output]), '-m', 'Stopped merge']).output;
      git(path, ['update-ref', `refs/branchloom/stopped-merges/${cardId}`, kept]);
    }
    git(path, [...options, 'reset', '--quiet', '--hard', 'HEAD']);
    for (const { path: place, target } of given.links) if (dropped.includes(place) && !existsSync(join(path, place))) symlinkSync(target, join(path, place), 'junction');
  });
}

/** Finishes what a closed app left behind. A merge that is complete simply goes on. */
export function recoverCardMerge(store: StudioStore, cardId: string): void {
  const row = cardMergeRow(store.db, cardId);
  if (!row) return;
  const path = verifiedCardWorktreePath(store, { projectId: store.card(cardId).projectId, cardId });
  if (!path) { forget(store, cardId); return; }
  const lock = gitFile(path, 'index.lock');
  if (existsSync(lock)) {
    // Git may still be at work. Only the lock of its own merge that was cut off is taken away.
    const at = statSync(lock).mtimeMs, begun = Date.parse(row.created_at);
    if (row.begun || Date.now() - at < STALE_LOCK_MS || at < begun - 2_000 || at > begun + STALE_LOCK_MS) return;
    unlinkSync(lock);
  }
  if (existsSync(gitFile(path, 'MERGE_HEAD'))) { if (!row.begun) noteConflicts(store, cardId, path); return; }
  if (committedConflicts(path, row)) return;
  // Only a merge that never became one leaves half of its files. Everything later belongs to the person.
  if (!row.begun && git(path, ['rev-parse', 'HEAD']).output === row.source_head && !isClean(path)) putBack(store, cardId, path);
  forget(store, cardId);
}

/** Runs once at the start of the app. One folder that cannot be read does not hold up the others. */
export function recoverCardMerges(store: StudioStore): void {
  for (const { card_id } of store.db.prepare('SELECT card_id FROM card_merges').all() as Pick<CardMergeRow, 'card_id'>[]) {
    try { recoverCardMerge(store, card_id); } catch { /* The next step of this card tries it again and says why. */ }
  }
}

/**
 * Begins to merge the project into the card, in the folder of the card, and stops before the commit. An agent or a person then only
 * has to edit files. `saveCardWork` makes the commit, so nobody needs the right to use Git. Nothing is open where the card is up to date.
 */
export function startCardMerge(store: StudioStore, { cardId }: { cardId: string }): CardMerge | null {
  const card = store.card(cardId);
  if (card.archivedAt) throw new Error('Archived cards cannot be queued for integration.');
  assertProjectCanStart(store, card.projectId);
  recoverCardMerge(store, cardId);
  const review = reviewCardWorktree(store, cardId);
  if (!review?.targetBranch) throw new Error('A saved worktree with new commits and an active target branch is required.');
  const open = openMerge(store.db, review);
  if (open) return shownMerge(open);
  const { path, sourceHead, targetBranch, blockers } = review;
  const busy = blockers.find(reason => reason === RUNNING || reason.startsWith('Im Worktree läuft'));
  if (busy || cardSessionOccupied(store.db, cardId)) throw new Error(busy ?? RUNNING);
  if (review.sourceStatus.length) throw new Error('Worktree hat nicht committete Änderungen.');
  withdrawIntegration(store, cardId);
  if (!review.behind) return null;

  store.db.prepare(`INSERT INTO card_merges (card_id, source_head, target_branch, files_json, begun, created_at) VALUES (?, ?, ?, '[]', 0, ?)`)
    .run(cardId, sourceHead, targetBranch, new Date().toISOString());
  let problem: unknown;
  try {
    // The marks also show the state before both changes. A remembered answer from another time would hide a place from the person.
    withoutHooks(options => {
      if (dropLinks(path).length) git(path, [...options, 'reset', '--quiet', '--hard', 'HEAD']);
      git(path, [...options, ...NO_NAME, '-c', 'merge.conflictStyle=diff3', '-c', 'rerere.enabled=false',
        'merge', '--no-commit', '--no-ff', '--no-edit', '--quiet', `refs/heads/${targetBranch}`], [0, 1]);
    });
  } catch (reason) { problem = reason; }
  recoverCardMerge(store, cardId);
  if (!cardMergeRow(store.db, cardId)) throw problem ?? new Error('Git-Worktree: Git-Aufruf fehlgeschlagen');
  const begun = openMerge(store.db, reviewCardWorktree(store, cardId)!);
  return begun && shownMerge(begun);
}

/** Gives the merge up. The card is then as it was before, and the project never noticed. */
export function stopCardMerge(store: StudioStore, { cardId }: { cardId: string }): void {
  const review = reviewCardWorktree(store, cardId);
  const merge = review && openMerge(store.db, review);
  // A commit of an agent or a person stays. There is nothing left to stop.
  if (!merge || merge.committed) return;
  if (review.blockers.includes(RUNNING) || cardSessionOccupied(store.db, cardId)) throw new Error(RUNNING);
  if (existsSync(gitFile(review.path, 'index.lock'))) throw new Error('Im Worktree läuft bereits ein Git-Vorgang.');
  putBack(store, cardId, review.path);
  forget(store, cardId);
}
