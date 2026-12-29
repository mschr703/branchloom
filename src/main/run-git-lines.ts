import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type Database from 'better-sqlite3';

const MAX_NEW_FILES = 500;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const MAX_KEYS = 400;

type Read = (args: string[]) => Promise<string | null>;
interface Entry { path: string; added: number; removed: number; counted: boolean }

export function installRunGitLines(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS session_run_git_lines (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    added INTEGER NOT NULL, removed INTEGER NOT NULL, uncounted INTEGER NOT NULL, mixed INTEGER NOT NULL, keys_json TEXT NOT NULL
  )`);
}

/** Output of git diff --numstat -z. A rename names its old and its new path in two extra fields. */
export function readNumstat(raw: string): Entry[] | null {
  const parts = raw.split('\0');
  if (parts.pop() !== '') return null;
  const entries: Entry[] = [];
  for (let index = 0; index < parts.length; index++) {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(parts[index]!);
    if (!match) return null;
    let path = match[3]!;
    if (!path) { path = parts[index + 2] ?? ''; index += 2; }
    if (!path) return null;
    const counted = match[1] !== '-';
    entries.push({ path, counted, added: counted ? Number(match[1]) : 0, removed: counted ? Number(match[2]) : 0 });
  }
  return entries;
}

/** Lines of a file that Git does not track yet. The text is counted and dropped. Links are never followed. */
export async function countNewLines(path: string, budget: { bytes: number }): Promise<number | null> {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink()) return 1;
    if (!info.isFile() || info.size > MAX_FILE_BYTES || info.size > budget.bytes) return null;
    budget.bytes -= info.size;
    const data = await readFile(path);
    if (data.subarray(0, 8000).includes(0)) return null;
    let lines = data.length && data[data.length - 1] !== 10 ? 1 : 0;
    for (const byte of data) if (byte === 10) lines++;
    return lines;
  } catch { return null; }
}

/** Says which file a run touched without naming it, so that runs can be added up without counting a file twice. */
const fileKey = (path: string) => createHash('sha256').update(path).digest().subarray(0, 6).toString('base64url');

interface RunGitLines { entries: Entry[]; merged: boolean }

/** Counts lines before the Git receipt is saved, while no other run can start here. Null when that fails or time runs out. */
export async function readRunGitLines(input: {
  cwd: string; base: string; head: string; untracked: string[]; signal: AbortSignal; run: Read;
}): Promise<RunGitLines | null> {
  const { cwd, base, head, untracked, signal, run } = input;
  const [numstat, prefix, merges] = await Promise.all([
    run(['diff', '--numstat', '-z', '--no-ext-diff', '--no-textconv', base, '--']),
    untracked.length ? run(['rev-parse', '--show-prefix']) : '',
    head === base ? '0' : run(['rev-list', '--count', '--min-parents=2', `${base}..${head}`, '--']),
  ]);
  const entries = numstat === null ? null : readNumstat(numstat);
  if (!entries || prefix === null || merges === null) return null;
  const budget = { bytes: MAX_TOTAL_BYTES };
  for (const [index, path] of untracked.entries()) {
    if (signal.aborted) return null;
    const added = index < MAX_NEW_FILES ? await countNewLines(join(cwd, path), budget) : null;
    entries.push({ path: prefix.trimEnd() + path, counted: added !== null, added: added ?? 0, removed: 0 });
  }
  if ((await run(['rev-parse', '--verify', 'HEAD']))?.trim() !== head || signal.aborted) return null;
  return { entries, merged: merges.trim() !== '0' };
}

/** Belongs to the receipt of the same run and is saved right after it. */
export function saveRunGitLines(db: Database.Database, sessionId: string, { entries, merged }: RunGitLines): void {
  const sum = (key: 'added' | 'removed') => entries.reduce((total, entry) => total + entry[key], 0);
  // Another run in the same folder or a merge brings in work that is not from this run.
  const neighbour = db.prepare(`SELECT 1 FROM sessions s JOIN sessions o ON o.project_id = s.project_id AND o.id <> s.id
    AND o.worktree_path IS s.worktree_path AND (o.state = 'running' OR o.started_at >= s.started_at OR o.ended_at >= s.started_at)
    WHERE s.id = ? LIMIT 1`).get(sessionId);
  db.prepare(`INSERT OR IGNORE INTO session_run_git_lines (session_id, added, removed, uncounted, mixed, keys_json) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(sessionId, sum('added'), sum('removed'), entries.filter(entry => !entry.counted).length, Number(Boolean(neighbour) || merged),
      JSON.stringify(entries.slice(0, MAX_KEYS).map(entry => fileKey(entry.path))));
}
