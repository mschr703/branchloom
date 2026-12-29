import { gitPathOptions } from './git-long-paths';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import type { CardMerge } from '../shared/diff-review';
import type { WorktreeReview } from '../shared/types';

/** A merge that Branchloom began in the folder of a card. It is noted before Git writes anything, so a crash is noticed. */
export interface CardMergeRow { card_id: string; source_head: string; target_branch: string; files_json: string; begun: number; created_at: string }

export function installCardMerges(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS card_merges (
    card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    source_head TEXT NOT NULL, target_branch TEXT NOT NULL,
    files_json TEXT NOT NULL, begun INTEGER NOT NULL, created_at TEXT NOT NULL
  )`);
}
export const cardMergeRow = (db: Database.Database, cardId: string) =>
  db.prepare('SELECT * FROM card_merges WHERE card_id = ?').get(cardId) as CardMergeRow | undefined;

function git(cwd: string, args: string[]): { output: string; status: number } {
  const result = spawnSync('git', [...gitPathOptions, '-c', 'core.fsmonitor=false', ...args], { cwd, encoding: 'utf8', timeout: 30_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } });
  if (result.error) throw new Error(`Git-Worktree: ${result.error.message}`);
  return { output: result.stdout, status: result.status! };
}

/** The lines that Git puts around both versions of a place. Only exactly seven equals signs are one, because titles are underlined with them too. */
const MARK = /^(?:(?:<{7,}|>{7,}|\|{7,})(?=\s|$)[^\r\n]*|={7}(?=\r?$))/gm;
const marksIn = (text: string): string[] => text.match(MARK) ?? [];

/** Whether marks are left in a file. Lines that one of both sides already had are part of its text. */
function marked(path: string, file: string, joined: string, own = 'HEAD'): boolean {
  let bytes: Buffer;
  try { bytes = readFileSync(join(path, file)); } catch { return false; }
  if (bytes.subarray(0, 8_000).includes(0)) return false;
  const left = marksIn(bytes.toString('utf8'));
  if (!left.length) return false;
  for (const side of [own, joined]) for (const known of marksIn(git(path, ['show', '--no-textconv', `${side}:${file}`]).output)) {
    const at = left.indexOf(known);
    if (at >= 0) left.splice(at, 1);
  }
  return left.length > 0;
}

/** Files that Git could not join, with the versions it still has of each: 2 is the one of the card, 3 the one of the project. */
function unmerged(path: string): Map<string, Set<string>> {
  const files = new Map<string, Set<string>>();
  for (const line of git(path, ['ls-files', '--unmerged', '-z']).output.split('\0').filter(Boolean)) {
    const [entry = '', file = ''] = line.split('\t');
    files.set(file, (files.get(file) ?? new Set()).add(entry.slice(-1)));
  }
  return files;
}

/** What Git left to a person right after a merge began. */
export function mergeConflicts(path: string, joined: string): CardMergeFile[] {
  return [...unmerged(path)].map(([file, stages]) => ({ path: file, marks: marked(path, file, joined), from: stages.has('2') ? 'card' : 'project' }));
}
export interface CardMergeFile { path: string; marks: boolean; from: 'card' | 'project' }

/** The part of it that a person has to know. */
export const shownMerge = ({ branch, open, whole, worked, committed }: OpenMerge): CardMerge => ({ branch, open, whole, worked, ...(committed && { committed }) });

/**
 * Agents that may use Git sometimes commit the merge themselves, also with places that are still open. Nothing is open for Git then,
 * but the marks would go into the project.
 */
export function committedConflicts(path: string, row: CardMergeRow): { head: string; open: string[] } | null {
  const files = (JSON.parse(row.files_json) as CardMergeFile[]).filter(file => file.marks);
  if (!files.length) return null;
  const made = git(path, ['rev-list', '--parents', '--min-parents=2', `${row.source_head}..HEAD`, '--']).output.split('\n').map(line => line.split(' '));
  const head = made.find(([, own]) => own === row.source_head)?.[2];
  const open = head ? files.map(file => file.path).filter(file => marked(path, file, head, row.source_head)).sort() : [];
  return open.length ? { head: head!, open } : null;
}

/** `solved` are the files that Git still lists although nothing in them is open any more. */
export interface OpenMerge extends CardMerge { head: string; solved: string[] }

/** The merge that is open in the folder of a card. Only one that brings in something new of the project can become part of the card. */
export function openMerge(db: Database.Database, review: WorktreeReview): OpenMerge | null {
  const { cardId, path, mergeHead, targetHead } = review, row = cardMergeRow(db, cardId);
  const committed = !mergeHead && row ? committedConflicts(path, row) : null, head = mergeHead ?? committed?.head;
  const within = (end: string) => git(path, ['merge-base', '--is-ancestor', head!, end]).status === 0;
  if (!head || !within(targetHead) || (!committed && within('HEAD'))) return null;
  const first = row ? JSON.parse(row.files_json) as CardMergeFile[] : [];
  const listed = [...unmerged(path).keys()];
  const open = committed?.open ?? [...new Set([...listed, ...first.filter(file => file.marks).map(file => file.path)])].filter(file => marked(path, file, head)).sort();
  const worked = !row || first.filter(file => file.marks).length > open.length
    || !!db.prepare('SELECT 1 FROM sessions WHERE card_id = ? AND started_at > ?').get(cardId, row.created_at);
  return { head, branch: row?.target_branch ?? review.targetBranch ?? '', open, worked, solved: listed.filter(file => !open.includes(file)),
    whole: first.filter(file => !file.marks).map(({ path: file, from }) => ({ path: file, from })), ...(committed && { committed: true as const }) };
}
