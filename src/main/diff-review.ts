import { gitPathOptions, requireCompleteGitPaths } from './git-long-paths';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { FULL_CARD_DIFF, type CardDiffFile, type CardDiffPreview, type CardDiffView, type CreateReviewComment, type DiffFile, type DiffLine, type DiffPreview, type DiffScope,
  type ExpandCardDiff, type ExpandedCardDiff, type ReviewComment } from '../shared/diff-review';
import type { StudioStore } from './store';
import { installCardMerges, openMerge, shownMerge } from './card-merge';
import { cardBase, requireAnswer } from './git-defaults';
import { copyGitIndex } from './git-index-copy';
import { lookAtCard, type CardLook } from './git-worktree';
import { remembered } from './remembered';
import { beforeSaves } from './run-saves';
import { removeFolder } from './remove-folder';
import { readNumstat } from './run-git-lines';

const MAX_DIFF_BYTES = 256 * 1024;
const MAX_DIFF_LINES = 1_200;
const MAX_DIFF_FILES = 60;
/** Beyond what is shown at once, files are only named with their size. */
const MAX_NAMED_FILES = 1_000;
/** More new files than this are hardly work, but a folder that the ignore file forgot. */
export const MAX_NEW_FILES = 500;
/** Git tells the length of a change only by writing it. Large ones are read in parts, but not in endless ones. */
const MAX_PARTS = 24;
/** Windows takes about 32,000 characters for a command with everything behind it. */
const MAX_PATH_LETTERS = 20_000;
const MAX_COMMENTS = 200;
const MAX_UNTRACKED_NAMES = 50;
const MAX_EXPANDED_BYTES = 4 * 1024 * 1024;
const MAX_EXPANDED_FILE_LINES = 5_000;
const MAX_EXPANDED_LINES = 12_000;
const TOO_MANY_FILES = 'Diff enthält mehr als 60 Dateien. Bitte direkt in Git prüfen.';
const TOO_LARGE = 'Diff ist für die erste Review-Vorschau zu groß (maximal 256 KiB). Bitte direkt in Git prüfen.';
export const CHANGED = 'Der Diff hat sich seit der Vorschau geändert. Bitte neu laden.';

/** Runs Git in the folder of a comparison and throws `DiffTooLarge` once the answer exceeds `maxBuffer`. */
export type DiffGit = (args: string[], maxBuffer: number) => string;
export class DiffTooLarge extends Error {}

type CommentRow = { id: string; card_id: string; fingerprint: string; file_path: string; side: 'old' | 'new'; line: number; body: string; created_at: string };

export function installReviewComments(db: Database.Database): void {
  installCardMerges(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS review_comments (
      id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      fingerprint TEXT NOT NULL,
      file_path TEXT NOT NULL,
      side TEXT NOT NULL CHECK(side IN ('old','new')),
      line INTEGER NOT NULL CHECK(line > 0),
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_review_comments_card ON review_comments(card_id, created_at);
  `);
}

function git(cwd: string, args: string[], maxBuffer = 32_000, input?: string, env: NodeJS.ProcessEnv = {}): string {
  // The parser expects a space in front of empty unchanged lines, which a user may have switched off.
  const result = spawnSync('git', [...gitPathOptions, '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', '-c', 'diff.suppressBlankEmpty=false', ...args], {
    cwd, encoding: 'utf8', timeout: 10_000, maxBuffer, windowsHide: true, shell: false, input,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', ...env },
  });
  if (result.error && (result.error as NodeJS.ErrnoException).code === 'ENOBUFS') throw new DiffTooLarge(TOO_LARGE);
  requireAnswer(result.error);
  if (result.error || result.status !== 0) throw new Error(`Git-Diff konnte nicht gelesen werden: ${String(result.stderr || result.error?.message || 'Git-Fehler').trim().slice(0, 300)}`);
  requireCompleteGitPaths(args, result.stderr);
  return result.stdout;
}

/** The same careful Git call for comparisons that do not belong to the folder of a card. */
export const repositoryDiff = (cwd: string): DiffGit => (args, maxBuffer) => git(cwd, args, maxBuffer);

function safePath(path: string): string {
  if (!path || path.length > 500 || path.startsWith('/') || path.includes('\\') || /[\x00-\x1f]/.test(path)
    || path.split('/').some((part) => !part || part === '.' || part === '..')) throw new Error('Diff enthält einen nicht unterstützten Dateipfad. Bitte direkt in Git prüfen.');
  return path;
}

/** Parses only standard unified Git diff records; no diff text is rendered as HTML. */
export function parseCardDiff(raw: string, maxLines = MAX_DIFF_LINES, maxFiles = MAX_DIFF_FILES): DiffFile[] {
  const files: DiffFile[] = [];
  let total = 0;
  let current: DiffFile | null = null;
  let oldPath: string | null = null;
  let newPath: string | null = null;
  let headerPath: string | null = null;
  let oldLine: number | null = null;
  let newLine: number | null = null;
  for (const line of raw.split('\n')) {
    if (line.startsWith('diff --git ')) {
      if (current) { current.path = safePath(newPath ?? oldPath ?? headerPath ?? ''); files.push(current); }
      if (files.length >= maxFiles) throw new DiffTooLarge(TOO_MANY_FILES);
      const separator = line.lastIndexOf(' b/');
      headerPath = line.startsWith('diff --git a/') && separator > 13 ? line.slice(separator + 3) : null;
      current = { path: '', lines: [] }; oldPath = null; newPath = null; oldLine = null; newLine = null;
      continue;
    }
    if (!current) continue;
    if (oldLine === null && newLine === null && line.startsWith('--- a/')) { oldPath = line.slice(6).split('\t', 1)[0] ?? null; continue; }
    if (oldLine === null && newLine === null && line.startsWith('+++ b/')) { newPath = line.slice(6).split('\t', 1)[0] ?? null; continue; }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    let record: DiffLine | null = null;
    if (hunk) {
      oldLine = Number(hunk[1]); newLine = Number(hunk[2]);
      record = { kind: 'hunk', text: line, oldLine: null, newLine: null };
    } else if (oldLine !== null && newLine !== null) {
      if (line.startsWith('+')) record = { kind: 'added', text: line.slice(1), oldLine: null, newLine: newLine++ };
      else if (line.startsWith('-')) record = { kind: 'removed', text: line.slice(1), oldLine: oldLine++, newLine: null };
      else if (line.startsWith(' ')) record = { kind: 'context', text: line.slice(1), oldLine: oldLine++, newLine: newLine++ };
      else if (line.startsWith('\\')) record = { kind: 'meta', text: line, oldLine: null, newLine: null };
    } else if (line.startsWith('Binary files ') || line.startsWith('new file mode ') || line.startsWith('deleted file mode ')) {
      record = { kind: 'meta', text: line, oldLine: null, newLine: null };
    }
    if (record) {
      current.lines.push(record);
      if (++total > maxLines) throw new DiffTooLarge('Diff enthält mehr als 1.200 Zeilen. Bitte direkt in Git prüfen.');
    }
  }
  if (current) { current.path = safePath(newPath ?? oldPath ?? headerPath ?? ''); files.push(current); }
  return files;
}

const changed = (lines: DiffLine[]) => lines.filter((line) => line.kind === 'added' || line.kind === 'removed');

export function checkedDiffView(view: CardDiffView, scopes: readonly DiffScope[] = ['base', 'working', 'commit']): CardDiffView {
  if (!view || !scopes.includes(view.scope) || typeof view.ignoreWhitespace !== 'boolean') throw new Error('Dieser Vergleich ist unbekannt.');
  return { scope: view.scope, ignoreWhitespace: view.ignoreWhitespace };
}

/** Prefixes are fixed because the user's Git settings may rename or remove them. */
const patch = (range: string[], ignoreWhitespace: boolean, context: number, paths: string[] = []) => ['--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv',
  '--no-color', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/', '--inter-hunk-context=0', `--unified=${context}`, ...(ignoreWhitespace ? ['--ignore-all-space'] : []), ...range, '--', ...paths];

const statusOf = { A: 'added', D: 'deleted', U: 'conflict' } as const;

interface ChangedPath { path: string; oldMode: string; newMode: string; oldId: string; newId: string; status: CardDiffFile['status'] | null }
/** Every changed path, also those without a single changed line, such as new permissions. */
function changedPaths(git: DiffGit, range: string[], most: number, message: string): ChangedPath[] {
  const records = git(['diff', '--no-ext-diff', '--no-renames', '--raw', '--no-abbrev', '-z', ...range, '--'], MAX_DIFF_BYTES * 4).split('\0');
  const paths = new Map<string, ChangedPath>();
  for (let index = 0; index + 1 < records.length; index += 2) {
    const [oldMode = '', newMode = '', oldId = '', newId = '', letter = ''] = records[index]!.slice(1).split(' ');
    const path = safePath(records[index + 1]!);
    // Git lists a file in conflict twice. The conflict is what the reader has to know.
    if (paths.get(path)?.status !== 'conflict') paths.set(path, { path, oldMode, newMode, oldId, newId, status: statusOf[letter[0] as keyof typeof statusOf] ?? null });
    if (paths.size > most) throw new DiffTooLarge(message);
  }
  return [...paths.values()];
}
const statusFor = ({ status, oldMode, newMode }: ChangedPath, lines: number) => status ?? (!lines && oldMode !== newMode ? 'mode' : 'modified');

function changedFiles(git: DiffGit, range: string[], raw: string, shown: string | null): CardDiffFile[] {
  const complete = new Map(parseCardDiff(raw).map((file) => [file.path, file.lines]));
  const visible = shown === null ? complete : new Map(parseCardDiff(shown).map((file) => [file.path, file.lines]));
  return changedPaths(git, range, MAX_DIFF_FILES, TOO_MANY_FILES).map((item) => {
    const { path } = item;
    const all = complete.get(path) ?? [];
    const lines = visible.get(path) ?? all.filter((line) => line.kind === 'meta' && !line.text.startsWith('\\'));
    const changes = changed(all);
    const added = changes.filter((line) => line.kind === 'added').length;
    return { path, lines, status: statusFor(item, changes.length), added, removed: changes.length - added,
      binary: all.some((line) => line.kind === 'meta' && line.text.startsWith('Binary files ')),
      hidden: Math.max(0, changes.length - changed(lines).length) };
  });
}

/** `raw` is the complete change, also when white space is left out of the files. */
export function readChanges(git: DiffGit, range: string[], ignoreWhitespace: boolean): { raw: string; files: CardDiffFile[]; complete: boolean } {
  const raw = git(patch(range, false, 3), MAX_DIFF_BYTES);
  const shown = ignoreWhitespace ? git(patch(range, true, 3), MAX_DIFF_BYTES) : null;
  return { raw, files: changedFiles(git, range, raw, shown), complete: shown === null || shown === raw };
}

/** The lines of as many files as there is room for. A part that is too long is halved until only the long file is missing. */
function fittingLines(git: DiffGit, range: string[], ignoreWhitespace: boolean, paths: string[]): Map<string, DiffLine[]> {
  const found = new Map<string, DiffLine[]>();
  let bytes = MAX_DIFF_BYTES, lines = MAX_DIFF_LINES, parts = MAX_PARTS;
  const read = (part: string[]): void => {
    const halves = () => { if (part.length > 1) { read(part.slice(0, part.length >> 1)); read(part.slice(part.length >> 1)); } };
    if (part.join(' ').length > MAX_PATH_LETTERS) return halves();
    if (!part.length || bytes < 1 || lines < 1 || parts-- < 1) return;
    let raw: string;
    try { raw = git(patch(range, ignoreWhitespace, 3, part), bytes); }
    catch (error) { if (!(error instanceof DiffTooLarge)) throw error; return halves(); }
    const files = parseCardDiff(raw, Infinity, Infinity), length = files.reduce((sum, file) => sum + file.lines.length, 0);
    if (length > lines) return halves();
    bytes -= Buffer.byteLength(raw); lines -= length;
    for (const file of files) found.set(file.path, file.lines);
  };
  read(paths);
  return found;
}

/** The same for work of any size. The small files are shown, the others are named with their length and opened on request.
 * `contents` names what a file in the folder holds, because Git says that only for a commit. */
export function readFittingChanges(git: DiffGit, range: string[], ignoreWhitespace: boolean,
  contents: (files: ChangedPath[]) => ChangedPath[] = (files) => files): { raw: string; files: CardDiffFile[] } {
  try { return readChanges(git, range, ignoreWhitespace); } catch (error) { if (!(error instanceof DiffTooLarge)) throw error; }
  const changes = changedPaths(git, range, MAX_NAMED_FILES, 'Diff enthält mehr als 1.000 Dateien. Bitte direkt in Git prüfen.');
  const count = (space: string[]) => new Map((readNumstat(git(['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--numstat', '-z', ...space, ...range, '--'], MAX_DIFF_BYTES * 4)) ?? [])
    .map((entry) => [entry.path, entry]));
  const all = count([]), some = ignoreWhitespace ? count(['--ignore-all-space']) : all;
  const length = (path: string) => { const { added = 0, removed = 0 } = some.get(path) ?? {}; return added + removed; };
  let room = MAX_DIFF_LINES;
  const wanted = changes.map((file) => file.path).filter((path) => length(path) > 0).sort((a, b) => length(a) - length(b)).filter((path) => (room -= length(path)) >= 0);
  const lines = fittingLines(git, range, ignoreWhitespace, wanted);
  return { raw: JSON.stringify(contents(changes)), files: changes.map((item) => {
    const { path } = item, { added = 0, removed = 0, counted = true } = all.get(path) ?? {};
    return { path, lines: lines.get(path) ?? [], status: statusFor(item, added + removed), added, removed, binary: !counted, hidden: Math.max(0, added + removed - length(path)),
      ...(length(path) > 0 && !lines.has(path) && { left: true as const }) };
  }) };
}

/** Left side of the last commit, which is an empty tree for the very first one. */
export function readCommit(git: DiffGit, commit: string): { head: DiffPreview['head']; parent: string | null } {
  const [at = '', subject = '', parents = ''] = git(['show', '--no-patch', '--no-show-signature', '--format=%cI%n%<(200,trunc)%s%n%P', commit], 32_000).split('\n');
  return { head: { commit, subject: subject.trim().slice(0, 200), at }, parent: parents.split(' ')[0] || null };
}

/** What a commit or tree holds at these paths. */
export function storedFiles(git: DiffGit, tree: string, paths: string[]): Map<string, { id: string; size: number }> {
  if (paths.length > 1 && paths.join(' ').length > MAX_PATH_LETTERS)
    return new Map([...storedFiles(git, tree, paths.slice(0, paths.length >> 1)), ...storedFiles(git, tree, paths.slice(paths.length >> 1))]);
  if (!paths.length) return new Map();
  return new Map(git(['--literal-pathspecs', 'ls-tree', '--full-tree', '-l', '-z', tree, '--', ...paths], MAX_DIFF_BYTES * 4).split('\0').flatMap((entry) => {
    const [, id, size, path] = /^100\d{3} blob ([0-9a-f]+) +(\d+)\t([^]+)$/.exec(entry) ?? [];
    return path ? [[path, { id: id!, size: Number(size) }]] : [];
  }));
}

/** Files without lines on screen say with their size what changed. */
export function withSizes(git: DiffGit, [from, to]: string[], files: CardDiffFile[]): CardDiffFile[] {
  const paths = files.filter((file) => file.binary || file.left).map((file) => file.path);
  const before = storedFiles(git, from!, paths), after = storedFiles(git, to!, paths);
  return files.map((file) => file.binary || file.left ? { ...file, size: { before: before.get(file.path)?.size ?? null, after: after.get(file.path)?.size ?? null } } : file);
}

/** Whoever asks for more about a file means the comparison on screen. */
export function checkAsked(preview: DiffPreview, input: Pick<ExpandCardDiff, 'fingerprint' | 'paths'>): void {
  if (input.paths.some((path) => !preview.files.some((file) => file.path === path))) throw new Error('Diese Datei ist nicht Teil des Vergleichs.');
  if (preview.fingerprint !== input.fingerprint) throw new Error(CHANGED);
}

/** The unchanged lines around the changes of an unaltered preview, read on request because files can be long. */
export function expandChanges(git: DiffGit, range: string[], preview: DiffPreview, input: Pick<ExpandCardDiff, 'fingerprint' | 'paths'>): ExpandedCardDiff {
  checkAsked(preview, input);
  const full = (paths: string[]): DiffFile[] => {
    if (paths.length > 1 && paths.join(' ').length > MAX_PATH_LETTERS) return [...full(paths.slice(0, paths.length >> 1)), ...full(paths.slice(paths.length >> 1))];
    return parseCardDiff(git(patch(range, preview.ignoreWhitespace, 1_000_000, paths), MAX_EXPANDED_BYTES), Infinity, Infinity);
  };
  const result: ExpandedCardDiff = { files: [], tooLarge: [] };
  const paths = [...new Set(input.paths)];
  let files: DiffFile[];
  try { files = full(paths); }
  catch (error) {
    if (!(error instanceof DiffTooLarge)) throw error;
    if (paths.length === 1) return { files: [], tooLarge: paths };
    files = paths.flatMap((path) => {
      try { return full([path]); }
      catch (reason) { if (reason instanceof DiffTooLarge) { result.tooLarge.push(path); return []; } throw reason; }
    });
  }
  let total = 0;
  for (const file of files) {
    if (file.lines.length > MAX_EXPANDED_FILE_LINES || total + file.lines.length > MAX_EXPANDED_LINES) result.tooLarge.push(file.path);
    else { total += file.lines.length; result.files.push(file); }
  }
  return result;
}

export function checkedDiffPaths(paths: string[]): void {
  if (!Array.isArray(paths) || !paths.length || paths.length > MAX_NAMED_FILES) throw new Error('Dieser Vergleich ist unbekannt.');
}

/**
 * New files belong to the work before anybody has committed them. They are noted in a copy of the index, which only lives
 * as long as this comparison is read, so looking changes nothing in the folder of the card. The same goes for solved conflicts.
 */
function withNewFiles<T>(path: string, files: string[], solved: string[], work: (env: NodeJS.ProcessEnv, noted: boolean) => T): T {
  if (files.length > MAX_NEW_FILES) files = [];
  if (!files.length && !solved.length) return work({}, false);
  const folder = mkdtempSync(join(tmpdir(), 'branchloom-diff-index-'));
  try {
    const env = { GIT_INDEX_FILE: join(folder, 'index') };
    let used = {}, noted = false;
    try {
      copyGitIndex(git(path, ['rev-parse', '--path-format=absolute', '--git-path', 'index']).trim(), env.GIT_INDEX_FILE);
      if (solved.length) git(path, ['--literal-pathspecs', 'add', '--sparse', '--all', '--pathspec-from-file=-', '--pathspec-file-nul'], undefined, solved.join('\0'), env);
      used = env;
      if (files.length) git(path, ['--literal-pathspecs', 'add', '--sparse', '--intent-to-add', '--pathspec-from-file=-', '--pathspec-file-nul'], undefined, files.join('\0'), env);
      noted = files.length > 0;
    } catch { /* Then they are only named. */ }
    return work(used, noted);
  } finally { removeFolder(folder); }
}
const showable = (path: string) => { try { return safePath(path) === path; } catch { return false; } };

/** Names the content of the files that are only in the folder, exactly as a commit would. */
const folderContents = (path: string) => (files: ChangedPath[]): ChangedPath[] => {
  const open = files.filter((file) => file.status !== 'deleted' && /^0+$/.test(file.newId));
  const regular = open.filter((file) => file.newMode.startsWith('100'));
  const ids = regular.length ? git(path, ['hash-object', '--stdin-paths'], MAX_DIFF_BYTES, regular.map((file) => file.path + '\n').join('')).trim().split('\n') : [];
  const known = new Map(regular.map((file, index) => [file.path, ids[index]!]));
  for (const file of open) if (file.newMode === '120000') known.set(file.path, git(path, ['hash-object', '--stdin'], undefined, readlinkSync(join(path, file.path))).trim());
  return files.map((file) => ({ ...file, newId: known.get(file.path) ?? file.newId }));
};

/** `raw` stands for the content alone. The fingerprint also names where the card and its base stand. */
interface ReadDiff { preview: CardDiffPreview; raw: string; run: DiffGit; range: string[] }
function readCardDiff<T>(store: StudioStore, cardId: string, input: CardDiffView, work: (read: ReadDiff, review: CardLook['review']) => T): T | null {
  const view = checkedDiffView(input);
  const look = lookAtCard(store, cardId);
  if (!look) return null;
  const { review } = look, { path, sourceHead, mergeHead } = review, merge = openMerge(store.db, review);
  const base = cardBase(store, store.card(cardId).projectId, cardId);
  const targetBranch = base?.name ?? review.targetBranch, targetHead = base?.commit ?? review.targetHead;
  // What a merge brings in from the project is not the work of the card, also before it is committed.
  const tips = [targetHead, sourceHead, ...(mergeHead ? [mergeHead] : [])];
  const baseHead = remembered(look.project.commonDir, 'base', tips, () => git(path, ['merge-base', ...tips]).trim());
  if (!/^[a-f0-9]{40,64}$/.test(baseHead)) throw new Error('Gemeinsamer Git-Ausgangspunkt nicht gefunden. Bitte direkt in Git prüfen.');
  // A commit cannot contain them. Everywhere else the reader could miss a new file.
  const untracked = view.scope === 'commit' ? [] : git(path, ['ls-files', '--others', '--exclude-standard', '-z'], MAX_DIFF_BYTES * 8).split('\0').filter(Boolean);
  const named = untracked.filter(showable);
  return withNewFiles(path, named, merge?.solved ?? [], (env, noted) => {
    const run: DiffGit = (args, maxBuffer) => git(path, args, maxBuffer, undefined, env);
    const { head, parent } = readCommit(run, sourceHead);
    const from = view.scope === 'base' ? baseHead : view.scope === 'working' ? sourceHead : parent;
    const start = from ?? git(path, ['hash-object', '-t', 'tree', '--stdin'], undefined, '').trim();
    const range = view.scope === 'commit' ? [start, sourceHead] : [start];

    const { raw, files: changes } = readFittingChanges(run, range, view.ignoreWhitespace, folderContents(path));
    // Git calls a file with both versions in it changed, like any other.
    const files = changes.map((file) => merge?.open.includes(file.path) ? { ...file, status: 'conflict' as const } : file);
    const missing = noted ? untracked.filter((file) => !named.includes(file)) : untracked;
    // White space only changes the display, so both displays share their comments. Saving the open work as a commit changes nothing either.
    // A chosen base branch moves with every fetch. Only the common base decides about the comparison then.
    const fingerprint = createHash('sha256').update(JSON.stringify([cardId, view.scope === 'base' ? beforeSaves(store.db, sourceHead) : sourceHead, base ? baseHead : targetHead, baseHead, raw,
      ...(view.scope === 'base' ? [] : [view.scope])])).digest('hex');
    return work({ raw, run, range, preview: { ...view, cardId, sourceHead, targetHead, targetBranch, baseHead, from, head,
      fingerprint, files, open: review.sourceStatus.length > 0 || !!merge,
      ...(merge && { merge: shownMerge(merge) }), untracked: { count: missing.length, paths: missing.slice(0, MAX_UNTRACKED_NAMES) } } }, review);
  });
}

/** Read-only comparison of the card checkout. By default everything since the common base, committed or not. */
export function previewCardDiff(store: StudioStore, cardId: string, view: CardDiffView = FULL_CARD_DIFF): CardDiffPreview | null {
  return readCardDiff(store, cardId, view, (read) => read.preview);
}
/** The complete comparison and a text that stays the same as long as the content does, whether it is committed or not. */
export function cardContent(store: StudioStore, cardId: string): { preview: CardDiffPreview; content: string } | null {
  return readCardDiff(store, cardId, FULL_CARD_DIFF, ({ preview, raw }) => ({ preview, content: raw }));
}

/** Only the saver needs the worktree checks from the very same comparison. */
export function cardSaveSnapshot(store: StudioStore, cardId: string) {
  return readCardDiff(store, cardId, FULL_CARD_DIFF, ({ preview, raw }, review) => ({ preview, content: raw, review }));
}

export function expandCardDiff(store: StudioStore, input: ExpandCardDiff): ExpandedCardDiff {
  if (!input || typeof input.cardId !== 'string') throw new Error('Dieser Vergleich ist unbekannt.');
  checkedDiffPaths(input.paths);
  const expanded = readCardDiff(store, input.cardId, input, (read) => expandChanges(read.run, read.range, read.preview, input));
  if (!expanded) throw new Error('Für diese Karte gibt es keinen Git-Worktree.');
  return expanded;
}

const comment = (row: CommentRow): ReviewComment => ({ id: row.id, cardId: row.card_id, fingerprint: row.fingerprint,
  filePath: row.file_path, side: row.side, line: row.line, body: row.body, createdAt: row.created_at });

export function listReviewComments(store: StudioStore, cardId: string): ReviewComment[] {
  store.card(cardId);
  const rows = store.db.prepare('SELECT * FROM review_comments WHERE card_id = ? ORDER BY created_at, id LIMIT ?').all(cardId, MAX_COMMENTS + 1) as CommentRow[];
  if (rows.length > MAX_COMMENTS) throw new Error('Zu viele Review-Kommentare für diese Karte.');
  return rows.map(comment);
}

export function createReviewComment(store: StudioStore, input: CreateReviewComment): ReviewComment {
  if (!input || typeof input.cardId !== 'string' || typeof input.fingerprint !== 'string'
    || !/^[a-f0-9]{64}$/.test(input.fingerprint) || typeof input.filePath !== 'string'
    || (input.side !== 'old' && input.side !== 'new') || !Number.isSafeInteger(input.line) || input.line < 1
    || typeof input.body !== 'string' || !input.body.trim() || input.body.length > 2_000 || input.body.includes('\0')) throw new Error('Review-Kommentar ist ungültig.');
  const view = input.view ?? FULL_CARD_DIFF;
  const preview = previewCardDiff(store, input.cardId, view);
  if (!preview) throw new Error('Für diese Karte gibt es keinen Git-Worktree.');
  if (preview.fingerprint !== input.fingerprint) throw new Error(CHANGED);
  const file = preview.files.find((item) => item.path === input.filePath);
  const present = (lines: DiffLine[] = []) => lines.some((line) => input.side === 'old' ? line.oldLine === input.line : line.newLine === input.line);
  // The line may have been unfolded and lie outside of the short preview.
  if (!file || (!present(file.lines) && !present(expandCardDiff(store, { ...view, cardId: input.cardId, fingerprint: input.fingerprint, paths: [file.path] }).files[0]?.lines))) {
    throw new Error('Diese Diff-Zeile ist nicht mehr vorhanden. Bitte neu laden.');
  }
  const count = store.db.prepare('SELECT COUNT(*) AS count FROM review_comments WHERE card_id = ?').get(input.cardId) as { count: number };
  if (count.count >= MAX_COMMENTS) throw new Error('Maximal 200 Review-Kommentare pro Karte.');
  const row: CommentRow = { id: randomUUID(), card_id: input.cardId, fingerprint: preview.fingerprint,
    file_path: input.filePath, side: input.side, line: input.line, body: input.body.trim(), created_at: new Date().toISOString() };
  store.db.prepare('INSERT INTO review_comments (id, card_id, fingerprint, file_path, side, line, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(row.id, row.card_id, row.fingerprint, row.file_path, row.side, row.line, row.body, row.created_at);
  return comment(row);
}
