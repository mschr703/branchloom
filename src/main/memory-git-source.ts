import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import type Database from 'better-sqlite3';
import type { MemoryGitCommit, MemoryGitFileReview, MemoryGitSource, MemoryGitSourceState } from '../shared/memory-git-source';
import type { GitMemoryReview } from '../shared/card-memory';
import { parseChangelogLog } from './changelog';
import { gitEnvironment, gitOptions, oid } from './worktree-inspection';
import type { StudioStore } from './store';

interface SourceRow { note_id: string; project_id: string; repository: string; commit_hash: string; subject: string; committed_at: string; attached_at: string }
const GIT_TIMEOUT_MS = 5_000;
const MAX_REVIEW_PATHS = 200;

export function installMemoryGitSources(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS memory_git_sources (
    note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    repository TEXT NOT NULL,
    commit_hash TEXT NOT NULL,
    subject TEXT NOT NULL,
    committed_at TEXT NOT NULL,
    attached_at TEXT NOT NULL
  );`);
}

function git(cwd: string, args: string[], raw = false, deadline = Date.now() + GIT_TIMEOUT_MS): Promise<{ output: string; exit: number }> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return Promise.reject(new Error('Zeitlimit für die Git-Quellenprüfung erreicht.'));
  return new Promise((resolve, reject) => {
    execFile('git', [...gitOptions, '-c', 'log.showSignature=false', ...args], {
      cwd, encoding: 'utf8', timeout: Math.min(GIT_TIMEOUT_MS, remaining), maxBuffer: 256_000, windowsHide: true,
      env: gitEnvironment(),
    }, (error, stdout) => {
      if (error?.killed || error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') { reject(new Error('Git-Quellenprüfung überschritt das Zeit- oder Größenlimit.')); return; }
      if (error?.code === 'ENOENT') { reject(new Error('Git ist nicht installiert oder nicht erreichbar.')); return; }
      if (stdout.includes('\uFFFD')) { reject(new Error('Git-Quelle enthält unlesbare Zeichen.')); return; }
      const exit = error ? (typeof error.code === 'number' ? error.code : -1) : 0;
      resolve({ output: raw ? stdout : stdout.trim(), exit });
    });
  });
}

function samePath(a: string, b: string): boolean {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

async function repositoryFor(store: StudioStore, projectId: string): Promise<string> {
  const project = store.project(projectId);
  const result = await git(project.path, ['rev-parse', '--show-toplevel']);
  if (result.exit !== 0 || !result.output) throw new Error('Der Projektordner gehört zu keinem lesbaren Git-Repository.');
  return realpath(result.output);
}

function checkedNote(store: StudioStore, projectId: string, noteId: string): void {
  if (!projectId || !noteId || store.note(noteId).projectId !== projectId) throw new Error('Memory-Notiz gehört nicht zu diesem Projekt.');
}

function validatedCommit(value: string): string {
  if (typeof value !== 'string' || !oid.test(value.toLowerCase())) throw new Error('Ungültiger vollständiger Git-Commit-Hash.');
  return value.toLowerCase();
}

/** Candidates are intentionally limited to the current project HEAD history. */
export async function memoryGitCandidates(store: StudioStore, projectId: string): Promise<MemoryGitCommit[]> {
  const repository = await repositoryFor(store, projectId);
  const result = await git(repository, ['log', '--no-show-signature', '--no-decorate', '--no-ext-diff', '-z', '--max-count=20', '--format=%H%x00%cI%x00%s%x00', 'HEAD']);
  if (result.exit !== 0) throw new Error('Die aktuelle Git-Historie konnte nicht gelesen werden.');
  // trim() removes whitespace, not NUL record delimiters.
  return parseChangelogLog(result.output).map(({ hash, subject, committedAt }) => ({ hash, subject: subject.slice(0, 300), committedAt }));
}

async function commitDetails(repository: string, hash: string): Promise<MemoryGitCommit> {
  const result = await git(repository, ['show', '-s', '--no-show-signature', '--format=%H%x00%cI%x00%s', hash]);
  if (result.exit !== 0) throw new Error('Der ausgewählte Git-Commit ist nicht mehr verfügbar.');
  const [actual, committedAt, subject] = result.output.split('\0');
  if (actual?.toLowerCase() !== hash || !committedAt || !Number.isFinite(Date.parse(committedAt)) || !subject?.trim()) {
    throw new Error('Der ausgewählte Git-Commit konnte nicht eindeutig gelesen werden.');
  }
  return { hash, committedAt, subject: subject.slice(0, 300) };
}

/** A changed path is a review hint, not a verdict about the note's content. */
async function reviewCitedCommitFiles(repository: string, hash: string, head = 'HEAD', deadline = Date.now() + GIT_TIMEOUT_MS): Promise<MemoryGitFileReview> {
  const parents = await git(repository, ['show', '-s', '--format=%P', hash], false, deadline);
  if (parents.exit !== 0 || parents.output.split(/\s+/).filter(Boolean).length > 1) return 'unavailable';
  const touched = await git(repository, ['diff-tree', '--root', '--no-commit-id', '--no-renames', '--name-only', '-r', '-z', hash], true, deadline);
  if (touched.exit !== 0) return 'unavailable';
  const paths = touched.output.split('\0').filter(Boolean);
  if (!paths.length || paths.length > MAX_REVIEW_PATHS) return 'unavailable';
  const literalPaths = paths.map((path) => `:(literal)${path}`);
  // Compare modes and object IDs from the trees. Never read a blob or invoke a diff driver.
  const entries = (ref: string) => git(repository, ['ls-tree', '-r', '-z', ref, '--', ...literalPaths], true, deadline);
  const pathsOf = (output: string) => new Set(output.split('\0').filter(Boolean).map(row => row.slice(row.indexOf('\t') + 1)));
  const cited = await entries(hash);
  if (cited.exit !== 0) return 'unavailable';
  const citedFiles = pathsOf(cited.output);
  const current = await entries(head);
  if (current.exit !== 0) return 'unavailable';
  const available = pathsOf(current.output);
  if (paths.some((path) => citedFiles.has(path) && !available.has(path))) return 'missing-files';
  return cited.output === current.output ? 'unchanged' : 'changed';
}

/** Reuse the same bounded comparison at a specific launch commit and in the note inspector. */
export async function inspectMemoryCommit(repository: string, commit: string, head: string, deadline: number):
  Promise<Exclude<GitMemoryReview['state'], 'repository-changed'>> {
  const hash = validatedCommit(commit);
  const current = validatedCommit(head);
  const type = await git(repository, ['cat-file', '-t', hash], false, deadline);
  if (type.exit !== 0 || type.output !== 'commit') return 'missing';
  const ancestor = await git(repository, ['merge-base', '--is-ancestor', hash, current], false, deadline);
  if (ancestor.exit !== 0) return ancestor.exit === 1 ? 'outside-history' : 'unavailable';
  const review = await reviewCitedCommitFiles(repository, hash, current, deadline);
  return review === 'unavailable' ? 'unchecked' : review;
}

export async function attachMemoryGitSource(store: StudioStore, input: { projectId: string; noteId: string; commit: string }): Promise<MemoryGitSource> {
  checkedNote(store, input.projectId, input.noteId);
  const hash = validatedCommit(input.commit);
  const repository = await repositoryFor(store, input.projectId);
  const ancestor = await git(repository, ['merge-base', '--is-ancestor', hash, 'HEAD']);
  if (ancestor.exit !== 0) throw new Error('Der Commit gehört nicht mehr zur aktuellen Projekt-Historie. Bitte Auswahl aktualisieren.');
  const details = await commitDetails(repository, hash);
  // Recheck after reading metadata so a moving HEAD cannot silently accept an old preview.
  const rechecked = await git(repository, ['merge-base', '--is-ancestor', hash, 'HEAD']);
  if (rechecked.exit !== 0) throw new Error('Die Projekt-Historie hat sich geändert. Bitte Auswahl aktualisieren.');
  checkedNote(store, input.projectId, input.noteId);
  const attachedAt = new Date().toISOString();
  store.db.prepare(`INSERT INTO memory_git_sources (note_id, project_id, repository, commit_hash, subject, committed_at, attached_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(note_id) DO UPDATE SET project_id=excluded.project_id, repository=excluded.repository,
      commit_hash=excluded.commit_hash, subject=excluded.subject, committed_at=excluded.committed_at, attached_at=excluded.attached_at`)
    .run(input.noteId, input.projectId, repository, hash, details.subject, details.committedAt, attachedAt);
  let fileReview: MemoryGitFileReview = 'unavailable';
  try { fileReview = await reviewCitedCommitFiles(repository, hash); }
  catch { /* Keep the citation even if the bounded file comparison cannot complete. */ }
  return { ...details, noteId: input.noteId, attachedAt, state: 'in-history', fileReview };
}

export async function memoryGitSource(store: StudioStore, input: { projectId: string; noteId: string }): Promise<MemoryGitSource | null> {
  checkedNote(store, input.projectId, input.noteId);
  const row = store.db.prepare('SELECT * FROM memory_git_sources WHERE note_id = ? AND project_id = ?').get(input.noteId, input.projectId) as SourceRow | undefined;
  if (!row) return null;
  let state: MemoryGitSourceState = 'unavailable';
  let fileReview: MemoryGitFileReview = 'unavailable';
  try {
    const repository = await repositoryFor(store, input.projectId);
    if (!samePath(repository, row.repository)) state = 'repository-changed';
    else {
      const current = await git(repository, ['rev-parse', '--verify', 'HEAD']);
      const review = await inspectMemoryCommit(repository, row.commit_hash, current.output, Date.now() + GIT_TIMEOUT_MS);
      if (review === 'missing' || review === 'outside-history' || review === 'unavailable') state = review;
      else { state = 'in-history'; fileReview = review === 'unchecked' ? 'unavailable' : review; }
    }
  } catch { /* Keep the stored citation visible when Git or the project is unavailable. */ }
  return { noteId: row.note_id, hash: row.commit_hash, subject: row.subject, committedAt: row.committed_at, attachedAt: row.attached_at, state, fileReview };
}

export function removeMemoryGitSource(store: StudioStore, input: { projectId: string; noteId: string }): void {
  checkedNote(store, input.projectId, input.noteId);
  store.db.prepare('DELETE FROM memory_git_sources WHERE note_id = ? AND project_id = ?').run(input.noteId, input.projectId);
}
