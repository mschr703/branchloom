import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { realpathSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { gitEnvironment, gitOptions } from './worktree-inspection';
import type Database from 'better-sqlite3';
import type { ProjectMemoryHit, ProjectMemoryIndexStatus, ProjectMemoryMapSources, ProjectMemorySearch, ProjectMemorySearchInput, ProjectMemorySourceDetail, ProjectMemorySourceInput, ProjectMemorySourceKind } from '../shared/project-memory-index';
import { runOutcome } from './run-handoff';
import { memorySessionFilter, searchSessionTranscripts } from './session-search';
import { semanticTextBlocked } from './local-semantic-search';
import type { StudioStore } from './store';

const runFile = promisify(execFile);
const SOURCE_FILE_LIMIT = 180;
const SOURCE_CHAR_LIMIT = 1_500_000;
const FILE_BYTE_LIMIT = 64_000;
const PASSAGES_PER_FILE = 4;
const SOURCE_EXTENSIONS = /\.(?:c|cc|cpp|cs|css|go|html|java|js|jsx|json|md|mjs|py|rs|scss|sql|svelte|ts|tsx|vue|yaml|yml)$/i;
const EXCLUDED_PATH = /(^|\/)(?:\.git|\.next|\.venv|__snapshots__|build|coverage|dist|fixtures?|node_modules|out|test|tests|vendor)(\/|$)|(?:^|\/)(?:\.env(?:\.|$)|package-lock\.json$|pnpm-lock\.yaml$|yarn\.lock$)/i;
const inProgress = new WeakMap<StudioStore, Map<string, Promise<ProjectMemoryIndexStatus>>>();

interface SourceRow {
  kind: Exclude<ProjectMemorySourceKind, 'conversation'>;
  source_id: string;
  title: string;
  snippet: string;
  updated_at: string;
  git_ref: string | null;
  source_path: string | null;
}
interface StateRow {
  scope_verified?: number;
  git_ref: string | null;
  repository: string | null;
  project_prefix: string | null;
  indexed_at: string;
  state: ProjectMemoryIndexStatus['state'];
  code_files_seen: number;
  code_files_indexed: number;
  warning: string | null;
}
interface TreeFile { path: string; hash: string; size: number }
interface IndexedSource { kind: 'commit' | 'code'; sourceId: string; title: string; body: string; updatedAt: string; path: string | null }

export function installProjectMemoryIndex(db: Database.Database): void {
  db.function('memory_task_body', { deterministic: true }, (description: string, priority: string, labels: string) =>
    indexedTaskText({ description, priority, labels_json: labels }));
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_memory_sources (
      id INTEGER PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('task', 'commit', 'code')),
      source_id TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      git_ref TEXT,
      source_path TEXT,
      fingerprint TEXT NOT NULL,
      UNIQUE(project_id, kind, source_id)
    );
    CREATE INDEX IF NOT EXISTS idx_memory_sources_project ON project_memory_sources(project_id, kind, updated_at DESC);
    CREATE TABLE IF NOT EXISTS project_memory_index_state (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      git_ref TEXT,
      repository TEXT,
      project_prefix TEXT,
      indexed_at TEXT NOT NULL,
      state TEXT NOT NULL,
      code_files_seen INTEGER NOT NULL,
      code_files_indexed INTEGER NOT NULL,
      warning TEXT
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS project_memory_source_fts USING fts5(
      title, body, content='project_memory_sources', content_rowid='id', tokenize='unicode61 remove_diacritics 2'
    );
    CREATE TRIGGER IF NOT EXISTS project_memory_fts_insert AFTER INSERT ON project_memory_sources BEGIN
      INSERT INTO project_memory_source_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
    END;
    CREATE TRIGGER IF NOT EXISTS project_memory_fts_update AFTER UPDATE ON project_memory_sources BEGIN
      INSERT INTO project_memory_source_fts(project_memory_source_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
      INSERT INTO project_memory_source_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
    END;
    CREATE TRIGGER IF NOT EXISTS project_memory_fts_delete AFTER DELETE ON project_memory_sources BEGIN
      INSERT INTO project_memory_source_fts(project_memory_source_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
    END;
  `);
  const columns = db.prepare('PRAGMA table_info(project_memory_index_state)').all() as Array<{ name: string }>;
  if (!columns.some(column => column.name === 'scope_verified')) {
    // Older indexes can contain commits matched by a non-literal directory name.
    db.exec('ALTER TABLE project_memory_index_state ADD COLUMN scope_verified INTEGER NOT NULL DEFAULT 0');
  }
  if (!columns.some((column) => column.name === 'project_prefix')) {
    db.exec('ALTER TABLE project_memory_index_state ADD COLUMN project_prefix TEXT');
  }
}

function fingerprint(value: string): string { return createHash('sha256').update(value).digest('hex'); }

function putSource(db: Database.Database, projectId: string, item: IndexedSource | { kind: 'task'; sourceId: string; title: string; body: string; updatedAt: string; path: null }, gitRef: string | null): void {
  const digest = fingerprint([item.kind, item.sourceId, item.title, item.body, gitRef ?? '', item.path ?? ''].join('\0'));
  db.prepare(`INSERT INTO project_memory_sources (project_id, kind, source_id, title, body, updated_at, git_ref, source_path, fingerprint)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(project_id, kind, source_id) DO UPDATE SET title=excluded.title, body=excluded.body,
      updated_at=excluded.updated_at, git_ref=excluded.git_ref, source_path=excluded.source_path, fingerprint=excluded.fingerprint
    WHERE project_memory_sources.fingerprint != excluded.fingerprint
      OR (excluded.kind = 'task' AND project_memory_sources.updated_at != excluded.updated_at)`).run(projectId, item.kind, item.sourceId, item.title, item.body, item.updatedAt, gitRef, item.path, digest);
}

export function taskSearchBody(description: string, priority: string, labels: string[]): string {
  return [description.trim(), priority !== 'none' ? `Priorität: ${priority}` : '', labels.length ? `Labels: ${labels.join(', ')}` : ''].filter(Boolean).join('\n');
}

type CardText = { description: string; priority: string; labels_json: string };

function indexedTaskText(row: CardText) {
  let labels: string[] = [];
  try {
    const parsed: unknown = JSON.parse(row.labels_json);
    if (Array.isArray(parsed)) labels = parsed.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()));
  } catch { /* Ignore malformed legacy label metadata in the search excerpt. */ }
  return taskSearchBody(row.description, row.priority, labels);
}

export function syncTasks(store: StudioStore, projectId: string, restoreCardId?: string): void {
  store.db.transaction(() => {
    if (!restoreCardId) store.db.prepare(`DELETE FROM project_memory_sources WHERE project_id = ? AND kind = 'task' AND source_id NOT IN (
      SELECT id FROM cards WHERE project_id = ? AND id NOT IN (SELECT card_id FROM local_card_trash))`).run(projectId, projectId);
    const rows = store.db.prepare(`SELECT id, title, description, priority, labels_json, updated_at FROM cards WHERE project_id = @projectId
      AND (@id IS NULL OR id=@id) AND id NOT IN (SELECT card_id FROM local_card_trash)`).all({ projectId, id: restoreCardId ?? null }) as Array<{ id: string; title: string; description: string; priority: string; labels_json: string; updated_at: string }>;
    for (const row of rows) {
      const body = indexedTaskText(row);
      putSource(store.db, projectId, { kind: 'task', sourceId: row.id, title: row.title, body, updatedAt: row.updated_at, path: null }, null);
    }
  })();
}

async function git(cwd: string, args: string[], maxBuffer = 3_000_000): Promise<string> {
  const result = await runFile('git', [...gitOptions, '-c', 'log.showSignature=false', '-c', 'core.quotePath=false', ...args], {
    cwd, encoding: 'utf8', timeout: 8_000, maxBuffer, windowsHide: true,
    env: gitEnvironment(),
  });
  return result.stdout;
}

async function baseCommit(cwd: string): Promise<string> {
  for (const candidate of ['refs/heads/main', 'refs/heads/master', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main', 'refs/remotes/origin/master', 'HEAD']) {
    try { return (await git(cwd, ['rev-parse', '--verify', `${candidate}^{commit}`])).trim(); }
    catch { /* Try the next available local reference. */ }
  }
  throw new Error('No readable Git commit');
}

function treeFiles(output: string, prefix: string): TreeFile[] {
  const files: TreeFile[] = [];
  for (const record of output.split('\0')) {
    const match = record.match(/^[0-7]{6} blob ([a-f0-9]{40,64})\s+(\d+)\t(.+)$/s);
    if (!match) continue;
    const path = match[3]!;
    if (prefix && !path.startsWith(prefix)) continue;
    if (!SOURCE_EXTENSIONS.test(path) || EXCLUDED_PATH.test(path) || path.includes('\\') || path.includes('\0') || path.startsWith('/') || path.split('/').includes('..')) continue;
    const size = Number(match[2]);
    if (size > FILE_BYTE_LIMIT || size < 1) continue;
    files.push({ hash: match[1]!, size, path });
  }
  return files.sort((a, b) => {
    const priority = (path: string) => /(^|\/)src\//.test(path) ? 0 : /(^|\/)docs?\//.test(path) ? 1 : 2;
    return priority(a.path) - priority(b.path) || a.path.localeCompare(b.path);
  });
}

function passages(path: string, text: string, updatedAt: string): { rows: IndexedSource[]; truncated: boolean } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const rows: IndexedSource[] = [];
  let line = 0;
  while (line < lines.length && rows.length < PASSAGES_PER_FILE) {
    const start = line;
    let content = '';
    while (line < lines.length && line - start < 100 && content.length + lines[line]!.length < 5_000) content += `${lines[line++]}\n`;
    if (line === start) { content = lines[line++]!.slice(0, 5_000); }
    if (content.trim()) rows.push({ kind: 'code', sourceId: `${path}#${start + 1}`, title: `${path}:${start + 1}-${line}`, body: content, updatedAt, path });
  }
  return { rows, truncated: line < lines.length };
}

interface GitScope { cwd: string; repository: string; prefix: string; gitRef: string }

async function gitScope(path: string): Promise<GitScope> {
  const cwd = await realpath(path);
  // Probe the root and prefix together. A non-repository must not leave
  // fallback ref probes running after the caller has closed the project.
  const parts = (await git(cwd, ['rev-parse', '--show-toplevel', '--show-prefix'])).split(/\r?\n/);
  if (parts.length !== 3 || !parts[0] || parts[2] !== '') throw Error('Ambiguous project path.');
  const repository = await realpath(parts[0]);
  const prefix = parts[1]!;
  const gitRef = await baseCommit(repository);
  // A directory can have a literal '[' or '*' in its name. Never treat its
  // Git prefix as a wildcard, a second argument or a path outside the repo.
  const inside = relative(repository, cwd).split(sep).join('/');
  if (isAbsolute(inside) || inside.split('/').includes('..') || /[\u0000-\u001f\ufffd]/.test(prefix + repository)
    || prefix !== (inside ? inside + '/' : '') || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(gitRef))
    throw Error('Project Git source is ambiguous.');
  return { cwd, repository, prefix, gitRef };
}

function scopeMatches(path: string, row: StateRow | undefined): row is StateRow {
  if (!row?.git_ref || row.scope_verified !== 1 || !row.repository || row.project_prefix === null) return false;
  try {
    return realpathSync.native(path) === resolve(row.repository, row.project_prefix);
  } catch { return false; }
}

function currentIndex(store: StudioStore, projectId: string): StateRow | undefined {
  const project = store.project(projectId);
  const row = store.db.prepare('SELECT * FROM project_memory_index_state WHERE project_id=?').get(projectId) as StateRow | undefined;
  return scopeMatches(project.path, row) ? row : undefined;
}

async function scanGit(scope: GitScope): Promise<{ repository: string; projectPrefix: string; gitRef: string; sources: IndexedSource[]; codeFilesSeen: number; codeFilesIndexed: number; partial: boolean }> {
  const { cwd, repository, prefix, gitRef } = scope;
  const updatedAt = (await git(cwd, ['show', '-s', '--format=%cI', gitRef])).trim();
  const logArgs = ['log', '--no-notes', '--no-show-signature', '--max-count=120', '-z', '--format=%H%x00%cI%x00%s%x00%b', gitRef];
  if (prefix) logArgs.push('--', `:(top,literal)${prefix}`);
  const output = await git(cwd, logArgs, 400_000);
  const sources: IndexedSource[] = [];
  const records = output.split('\0');
  for (let offset = 0; offset + 3 < records.length; offset += 4) {
    const [hash, date, subject, body] = records.slice(offset, offset + 4);
    if (!hash || !/^[a-f0-9]{40,64}$/i.test(hash) || !date || !subject) continue;
    sources.push({ kind: 'commit', sourceId: hash, title: subject.slice(0, 300), body: `${subject}\n${body ?? ''}`.slice(0, 4_000), updatedAt: date, path: null });
  }
  const tree = treeFiles(await git(cwd, ['ls-tree', '--full-name', '-r', '-l', '-z', gitRef, '--', '.']), prefix);
  let codeFilesIndexed = 0;
  let usedChars = 0;
  let partial = tree.length > SOURCE_FILE_LIMIT;
  const selected = tree.slice(0, SOURCE_FILE_LIMIT);
  for (let offset = 0; offset < selected.length && usedChars < SOURCE_CHAR_LIMIT; offset += 8) {
    const batch = selected.slice(offset, offset + 8);
    const results = await Promise.all(batch.map(async (file) => {
      try { return await git(cwd, ['cat-file', 'blob', file.hash], FILE_BYTE_LIMIT + 8_000); }
      catch { return null; }
    }));
    for (let index = 0; index < batch.length; index += 1) {
      const text = results[index];
      if (text == null || text.includes('\0') || text.includes('\uFFFD')) { partial = true; continue; }
      const chunk = passages(batch[index]!.path, text, updatedAt);
      if (chunk.truncated) partial = true;
      for (const row of chunk.rows) {
        if (usedChars + row.body.length > SOURCE_CHAR_LIMIT) { partial = true; break; }
        sources.push(row);
        usedChars += row.body.length;
      }
      codeFilesIndexed += 1;
    }
  }
  if (codeFilesIndexed < selected.length) partial = true;
  return { repository, projectPrefix: prefix, gitRef, sources, codeFilesSeen: tree.length, codeFilesIndexed, partial };
}

function saveState(store: StudioStore, projectId: string, input: Omit<StateRow, 'indexed_at'>): void {
  store.db.prepare(`INSERT INTO project_memory_index_state (project_id, git_ref, repository, project_prefix, indexed_at, state, code_files_seen, code_files_indexed, warning, scope_verified)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    ON CONFLICT(project_id) DO UPDATE SET git_ref=excluded.git_ref, repository=excluded.repository, project_prefix=excluded.project_prefix,
      indexed_at=excluded.indexed_at, state=excluded.state, code_files_seen=excluded.code_files_seen,
      code_files_indexed=excluded.code_files_indexed, warning=excluded.warning, scope_verified=1`)
    .run(projectId, input.git_ref, input.repository, input.project_prefix, new Date().toISOString(), input.state, input.code_files_seen, input.code_files_indexed, input.warning);
}

// Resolve the current card before ranking or limiting matches. Two edits can share a timestamp.
// A recent item exposes just the first 220 characters. A match, detail or model input needs the entire text.
const currentBody = 'memory_task_body(c.description, c.priority, c.labels_json)';
// A move can change a task's date without changing its indexed text. Use the live date before LIMIT.
const sourceCard = `LEFT JOIN cards c ON s.kind = 'task' AND c.id = s.source_id AND c.project_id = s.project_id`;
// If only the prefix still matches, the preview belongs to the old revision until it is reindexed.
const sourceTime = `CASE WHEN c.id IS NULL OR c.updated_at = s.updated_at THEN s.updated_at
  WHEN s.body = ${currentBody} THEN c.updated_at ELSE s.updated_at END`;
function visibleIndexRow(preview: boolean) {
  const match = preview ? `substr(s.body, 1, 220) = substr(${currentBody}, 1, 220)` : `s.body = ${currentBody}`;
  // SQLite can evaluate both sides of AND. Never pass a missing left-join row to memory_task_body.
  return `CASE WHEN s.kind != 'task' THEN 1 WHEN c.id IS NULL THEN 0
    ELSE c.title = s.title AND NOT EXISTS (SELECT 1 FROM local_card_trash WHERE card_id = c.id) AND ${match} END`;
}

type Counts = ProjectMemoryIndexStatus['counts'];
// Cache only counts for the last project. Every hit and its access checks still come from a fresh query.
const lastCounts = new WeakMap<Database.Database, { projectId: string; version: string; counts: Counts }>();
function visibleCounts(db: Database.Database, projectId: string): Counts {
  // Track writes here and in other processes. Never retain the result of a transaction that may roll back.
  const version = db.inTransaction ? null :
    `${db.prepare('SELECT total_changes()').pluck().get()}:${db.pragma('data_version', { simple: true })}`;
  const cached = lastCounts.get(db);
  if (cached?.projectId === projectId && cached.version === version) return { ...cached.counts };
  const counts: Counts = { task: 0, conversation: 0, commit: 0, code: 0 };
  for (const item of db.prepare(`SELECT s.kind, COUNT(*) AS count FROM project_memory_sources s ${sourceCard}
    WHERE s.project_id = ? AND ${visibleIndexRow(true)} GROUP BY s.kind`).all(projectId) as Array<{ kind: 'task' | 'commit' | 'code'; count: number }>) counts[item.kind] = item.count;
  counts.conversation = (db.prepare(`SELECT COUNT(*) AS count FROM sessions s JOIN cards c ON c.id = s.card_id
    WHERE s.project_id = ? AND s.state != 'running' AND s.output != '' AND ${memorySessionFilter}`).get(projectId) as { count: number }).count;
  if (version) lastCounts.set(db, { projectId, version, counts: { ...counts } });
  return counts;
}

export function projectMemoryIndexStatus(store: StudioStore, projectId: string): ProjectMemoryIndexStatus {
  const project = store.project(projectId);
  const localTaskComparison = !store.db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(projectId);
  const row = store.db.prepare('SELECT * FROM project_memory_index_state WHERE project_id = ?').get(projectId) as StateRow | undefined;
  const counts = visibleCounts(store.db, projectId);
  if (row?.git_ref && !scopeMatches(project.path, row)) {
    counts.code = counts.commit = 0;
    return { projectId, localTaskComparison, state: 'idle', indexedAt: null, gitRef: null, counts, codeFilesSeen: 0, codeFilesIndexed: 0,
      warning: 'Der gespeicherte Git-Stand muss für diesen Projektordner neu eingelesen werden.' };
  }
  return { projectId, localTaskComparison, state: row?.state ?? 'idle', indexedAt: row?.indexed_at ?? null, gitRef: row?.git_ref ?? null, counts, codeFilesSeen: row?.code_files_seen ?? 0, codeFilesIndexed: row?.code_files_indexed ?? 0, warning: row?.warning ?? null };
}

async function doRefresh(store: StudioStore, projectId: string, force: boolean): Promise<ProjectMemoryIndexStatus> {
  const project = store.project(projectId);
  syncTasks(store, projectId);
  try {
    const scope = await gitScope(project.path);
    const old = currentIndex(store, projectId);
    if (!force && old?.git_ref === scope.gitRef && old.repository === scope.repository && old.project_prefix === scope.prefix
      && old.state === 'ready') return projectMemoryIndexStatus(store, projectId);
    const scan = await scanGit(scope);
    const rechecked = await gitScope(store.project(projectId).path);
    if (rechecked.cwd !== scope.cwd || rechecked.repository !== scope.repository || rechecked.prefix !== scope.prefix
      || rechecked.gitRef !== scope.gitRef || realpathSync.native(store.project(projectId).path) !== scope.cwd)
      throw Error('Project source changed while indexing.');
    store.db.transaction(() => {
      store.db.prepare("DELETE FROM project_memory_sources WHERE project_id = ? AND kind IN ('commit', 'code')").run(projectId);
      for (const item of scan.sources) putSource(store.db, projectId, item, scan.gitRef);
      saveState(store, projectId, { git_ref: scan.gitRef, repository: scan.repository, project_prefix: scan.projectPrefix, state: scan.partial ? 'partial' : 'ready', code_files_seen: scan.codeFilesSeen, code_files_indexed: scan.codeFilesIndexed, warning: scan.partial ? 'Nicht alle getrackten Quelldateien wurden indexiert; Suche und Treffer zeigen nur den erfassten Teil.' : null });
    })();
  } catch {
    store.db.transaction(() => {
      store.db.prepare("DELETE FROM project_memory_sources WHERE project_id = ? AND kind IN ('commit', 'code')").run(projectId);
      saveState(store, projectId, { git_ref: null, repository: null, project_prefix: null, state: 'git-unavailable', code_files_seen: 0, code_files_indexed: 0, warning: 'Git-Historie oder Quellstand ist für dieses Projekt derzeit nicht lesbar.' });
    })();
  }
  return projectMemoryIndexStatus(store, projectId);
}

export function refreshProjectMemoryIndex(store: StudioStore, projectId: string, force = false): Promise<ProjectMemoryIndexStatus> {
  store.project(projectId);
  const active = inProgress.get(store) ?? new Map<string, Promise<ProjectMemoryIndexStatus>>();
  inProgress.set(store, active);
  const current = active.get(projectId);
  if (current) return force ? current.then(() => refreshProjectMemoryIndex(store, projectId, true)) : current;
  const run = doRefresh(store, projectId, force).finally(() => { active.delete(projectId); });
  active.set(projectId, run);
  return run;
}

function matchExpression(query: string): string | null {
  if (typeof query !== 'string' || query.length > 160) throw new Error('Suchbegriff muss höchstens 160 Zeichen lang sein.');
  const terms = query.normalize('NFKD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu)?.map((term) => term.toLocaleLowerCase('de-DE')).filter((term) => term.length >= 2).slice(0, 6) ?? [];
  return terms.length ? terms.map((term) => `"${term}"*`).join(' AND ') : null;
}

/** One readable line without terminal codes, control characters or hidden direction changes. */
export function visibleText(value: string): string {
  return value.replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
}
const cleanSnippet = (value: string) => visibleText(value).slice(0, 240);

function sourceHit(row: SourceRow): ProjectMemoryHit {
  return {
    kind: row.kind, sourceId: row.source_id, title: row.title, snippet: cleanSnippet(row.snippet),
    updatedAt: row.updated_at, gitRef: row.git_ref, path: row.source_path,
    cardId: row.kind === 'task' ? row.source_id : null, sessionId: null,
  };
}

function activeTaskSearch(store: StudioStore, projectId: string): ProjectMemorySearch {
  // Read the team link and the current card state in the same snapshot.
  return store.db.transaction(() => {
    const status = projectMemoryIndexStatus(store, projectId);
    if (!status.localTaskComparison) return { status, hits: [] };
    const rows = store.db.prepare(`SELECT s.kind, s.source_id, s.title, s.updated_at, s.git_ref, s.source_path,
        substr(s.body, 1, 220) AS snippet
      FROM project_memory_sources s JOIN cards c ON c.project_id = s.project_id AND c.id = s.source_id
      WHERE s.project_id = ? AND s.kind = 'task' AND c.archived_at IS NULL
        AND s.title = c.title AND s.updated_at = c.updated_at AND s.body = ${currentBody}
        AND NOT EXISTS (SELECT 1 FROM local_card_trash WHERE card_id = c.id)
      ORDER BY s.updated_at DESC, s.source_id ASC LIMIT 24`).all(projectId) as SourceRow[];
    const hits = rows.map(sourceHit);
    for (const hit of hits) {
      if (semanticTextBlocked(hit.title) || semanticTextBlocked(hit.snippet)) hit.comparisonBlocked = true;
    }
    return { status, hits };
  })();
}

export function searchProjectMemoryIndex(store: StudioStore, input: ProjectMemorySearchInput): ProjectMemorySearch {
  if (input.activeTasksOnly !== undefined) {
    if (input.activeTasksOnly !== true || input.kind !== 'task' || input.query !== '')
      throw new Error('Wähle für den Kartenvergleich die Quelle „Aufgabe“ und lasse das Suchfeld leer.');
    return activeTaskSearch(store, input.projectId);
  }
  const expression = matchExpression(input.query);
  store.project(input.projectId);
  const kind = input.kind ?? 'all';
  if (!['all', 'task', 'conversation', 'commit', 'code'].includes(kind)) throw new Error('Ungültige Quelle.');
  const sourceRef = currentIndex(store, input.projectId)?.git_ref ?? null;
  const rows = expression
    ? store.db.prepare(`SELECT s.kind, s.source_id, s.title, ${sourceTime} AS updated_at, s.git_ref, s.source_path,
        snippet(project_memory_source_fts, 1, '', '', ' … ', 22) AS snippet
        FROM project_memory_source_fts JOIN project_memory_sources s ON s.id = project_memory_source_fts.rowid ${sourceCard}
        WHERE project_memory_source_fts MATCH ? AND s.project_id = ? AND (? = 'all' OR s.kind = ?) AND (s.kind='task' OR s.git_ref=?)
          AND ${visibleIndexRow(false)}
        ORDER BY bm25(project_memory_source_fts), ${sourceTime} DESC LIMIT 24`).all(expression, input.projectId, kind, kind, sourceRef) as SourceRow[]
    : store.db.prepare(`SELECT s.kind, s.source_id, s.title, ${sourceTime} AS updated_at, s.git_ref, s.source_path,
        substr(s.body, 1, 220) AS snippet
        FROM project_memory_sources s ${sourceCard}
        WHERE s.project_id = ? AND (? = 'all' OR s.kind = ?) AND (s.kind='task' OR s.git_ref=?)
          AND ${visibleIndexRow(true)}
        ORDER BY ${sourceTime} DESC LIMIT 24`).all(input.projectId, kind, kind, sourceRef) as SourceRow[];
  const hits = rows.map(sourceHit);
  if (kind === 'all' || kind === 'conversation') {
    const sessions = expression ? searchSessionTranscripts(store.db, input.projectId, input.query, 'memory').map((hit) => ({ sessionId: hit.sessionId, cardId: hit.cardId, title: hit.cardTitle, snippet: hit.snippet, updatedAt: hit.startedAt }))
      : (store.db.prepare(`SELECT s.id AS sessionId, s.card_id AS cardId, c.title AS title, substr(s.output, 1, 4000) AS output,
        h.notes_json AS notes, r.message AS report, COALESCE(s.ended_at, s.started_at) AS updatedAt FROM sessions s JOIN cards c ON c.id = s.card_id
        LEFT JOIN run_handoffs h ON h.session_id = s.id LEFT JOIN session_local_reports r ON r.session_id = s.id
        WHERE s.project_id = ? AND s.state != 'running' AND s.output != '' AND ${memorySessionFilter}
        ORDER BY s.started_at DESC LIMIT 12`).all(input.projectId) as Array<{ sessionId: string; cardId: string; title: string; output: string; notes: string | null; report: string | null; updatedAt: string }>)
        .map((run) => ({ ...run, snippet: runOutcome(run) }));
    for (const item of sessions) hits.push({ kind: 'conversation', sourceId: item.sessionId, title: item.title, snippet: cleanSnippet(item.snippet), updatedAt: item.updatedAt, gitRef: null, path: null, cardId: item.cardId, sessionId: item.sessionId });
  }
  const activeCard = store.db.prepare('SELECT archived_at FROM cards WHERE project_id=? AND id=?');
  for (const hit of hits) {
    if (!hit.cardId) continue;
    const card = activeCard.get(input.projectId, hit.cardId) as { archived_at: string | null } | undefined;
    if (card?.archived_at) hit.archived = true;
  }
  if (!expression) hits.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { status: projectMemoryIndexStatus(store, input.projectId), hits: hits.slice(0, 30) };
}

/** The map only exposes files actually indexed at the persisted Git ref. */
export function projectMemoryMapSources(store: StudioStore, projectId: string): ProjectMemoryMapSources {
  store.project(projectId);
  const state = currentIndex(store, projectId);
  const gitRef = state?.git_ref ?? null;
  if (!gitRef) return { gitRef: null, headCommit: null, codeFiles: [], totalCodeFiles: 0 };
  const commit = store.db.prepare(`SELECT source_id AS sourceId, title, updated_at AS updatedAt FROM project_memory_sources
    WHERE project_id = ? AND kind = 'commit' AND source_id = ?`).get(projectId, gitRef) as ProjectMemoryMapSources['headCommit'];
  const totalCodeFiles = (store.db.prepare(`SELECT COUNT(DISTINCT source_path) AS count FROM project_memory_sources
    WHERE project_id = ? AND kind = 'code' AND git_ref = ? AND source_path IS NOT NULL`).get(projectId, gitRef) as { count: number }).count;
  const codeFiles = store.db.prepare(`SELECT source_path AS path, MIN(source_id) AS sourceId, MAX(updated_at) AS updatedAt
    FROM project_memory_sources WHERE project_id = ? AND kind = 'code' AND git_ref = ? AND source_path IS NOT NULL
    GROUP BY source_path ORDER BY source_path COLLATE NOCASE LIMIT 180`).all(projectId, gitRef) as ProjectMemoryMapSources['codeFiles'];
  const prefix = state?.project_prefix ?? '';
  return { gitRef, headCommit: commit ?? null, codeFiles: prefix
    ? codeFiles.map((file) => ({ ...file, path: file.path.toLocaleLowerCase().startsWith(prefix.toLocaleLowerCase()) ? file.path.slice(prefix.length) : file.path }))
    : codeFiles, totalCodeFiles };
}

export function readProjectMemorySource(store: StudioStore, input: ProjectMemorySourceInput): ProjectMemorySourceDetail | null {
  store.project(input.projectId);
  if (!['task', 'commit', 'code'].includes(input.kind) || typeof input.sourceId !== 'string' || input.sourceId.length > 600) throw new Error('Ungültige Quelle.');
  const row = store.db.prepare(`SELECT s.kind, s.source_id AS sourceId, s.title, s.body, ${sourceTime} AS updatedAt,
    s.git_ref AS gitRef, s.source_path AS path FROM project_memory_sources s ${sourceCard}
    WHERE s.project_id = ? AND s.kind = ? AND s.source_id = ? AND ${visibleIndexRow(false)}`).get(input.projectId, input.kind, input.sourceId) as ProjectMemorySourceDetail | undefined;
  if (row && row.kind !== 'task' && (!row.gitRef || row.gitRef !== currentIndex(store, input.projectId)?.git_ref)) return null;
  return row ?? null;
}
