import { execFile } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { extname } from 'node:path';
import type { ProjectStaticPreview, ProjectStaticPreviewAvailability } from '../shared/project-static-preview';
import type { StudioStore } from './store';
import { localGitEnvironment } from './worktree-inspection';

const MAX_FILES = 250;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
  ['.svg', 'image/svg+xml'], ['.png', 'image/png'], ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'], ['.gif', 'image/gif'], ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'], ['.woff', 'font/woff'], ['.woff2', 'font/woff2'],
]);

interface SnapshotFile { path: string; bytes: Buffer; sha256: string; mime: string }
interface PreviewRow { id: string; project_id: string; head: string; created_at: string;
  stopped_at: string | null; stop_reason: 'stopped' | 'head-changed' | null; manifest_json: string; manifest_sha256: string }
interface ActivePreview { id: string; projectId: string; head: string; projectPath: string;
  token: string; port: number; server: Server; files: Map<string, SnapshotFile> }
interface SnapshotEntry { path: string; blob: string; size: number; mime: string }

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error(signal.reason === 'timeout'
    ? 'Die Vorschauvorbereitung hat das Zeitlimit erreicht.' : 'Vorschauvorbereitung abgebrochen.');
}

function git(root: string, args: string[], maxBuffer = 8 * 1024 * 1024, signal?: AbortSignal): Promise<Buffer> {
  assertNotAborted(signal);
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd: root, windowsHide: true, timeout: 15_000, maxBuffer,
      encoding: 'buffer', signal, env: localGitEnvironment() }, (error, stdout) => {
      if (signal?.aborted) reject(new Error(signal.reason === 'timeout'
        ? 'Die Vorschauvorbereitung hat das Zeitlimit erreicht.' : 'Vorschauvorbereitung abgebrochen.'));
      else if (error || !Buffer.isBuffer(stdout)) reject(new Error('Der Git-Stand der Projektvorschau konnte nicht geprüft werden.'));
      else resolve(stdout);
    });
  });
}

export async function repositoryHead(projectPath: string, signal?: AbortSignal): Promise<string> {
  await git(projectPath, ['rev-parse', '--show-toplevel'], undefined, signal);
  const prefix = (await git(projectPath, ['rev-parse', '--show-prefix'], undefined, signal)).toString('utf8').trim();
  if (prefix) throw new Error('Die statische Vorschau braucht das Git-Projektwurzelverzeichnis.');
  const head = (await git(projectPath, ['rev-parse', '--verify', 'HEAD'], undefined, signal)).toString('utf8').trim();
  if (!/^[a-f0-9]{40,64}$/u.test(head)) throw new Error('Kein prüfbarer Projekt-HEAD vorhanden.');
  return head;
}

function safeGitPath(path: string): boolean {
  return path.length > 0 && path.length <= 240 && !path.includes('\\') && !path.includes('\uFFFD')
    && !path.includes('\0') && !/[?#%]/u.test(path) && !path.startsWith('/')
    && !path.split('/').some((part) => !part || part === '.' || part === '..');
}

export async function staticSnapshot(projectPath: string, head: string, signal?: AbortSignal): Promise<{ files: Map<string, SnapshotFile>; manifestSha256: string }> {
  const listing = await git(projectPath, ['ls-tree', '-r', '-z', '-l', head], undefined, signal);
  const files = new Map<string, SnapshotFile>();
  const entries: SnapshotEntry[] = [];
  let total = 0;
  for (const raw of listing.toString('utf8').split('\0')) {
    if (!raw) continue;
    const match = /^(\d{6}) blob ([a-f0-9]{40,64}) +([0-9]+)\t(.+)$/u.exec(raw);
    if (!match) continue;
    const [, mode, blob, sizeText, path] = match;
    if (!path) continue;
    const mime = MIME.get(extname(path).toLowerCase());
    if (!mime) continue;
    if (!safeGitPath(path)) throw new Error('Unsicherer statischer Dateipfad im Git-Stand.');
    if (mode !== '100644' && mode !== '100755') throw new Error('Statische Vorschau erlaubt nur reguläre Dateien.');
    const size = Number(sizeText);
    if (!Number.isSafeInteger(size) || size > MAX_FILE_BYTES || entries.length >= MAX_FILES || total + size > MAX_TOTAL_BYTES)
      throw new Error('Die statische Vorschau überschreitet ihr Datei-Limit.');
    entries.push({ path, blob: blob!, size, mime });
    total += size;
  }
  for (let offset = 0; offset < entries.length; offset += 8) {
    const batch = await Promise.all(entries.slice(offset, offset + 8).map(async (entry) => {
      const bytes = await git(projectPath, ['cat-file', 'blob', entry.blob], MAX_FILE_BYTES + 1024, signal);
      if (bytes.length !== entry.size) throw new Error('Git-Datei und Größenangabe stimmen nicht überein.');
      return { path: entry.path, bytes, mime: entry.mime, sha256: createHash('sha256').update(bytes).digest('hex') };
    }));
    for (const file of batch) files.set(file.path, file);
  }
  if (!files.has('index.html')) throw new Error('Keine unterstützte statische Vorschau: index.html im Projekt-HEAD fehlt.');
  const manifest = [...files.values()].map(({ path, bytes, sha256 }) => ({ path, bytes: bytes.length, sha256 }))
    .sort((a, b) => a.path.localeCompare(b.path, 'en'));
  const manifestSha256 = createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
  return { files, manifestSha256 };
}

function requestPath(raw: string | undefined, token: string): string | null {
  const path = (raw ?? '').split(/[?#]/u, 1)[0] ?? '';
  const prefix = `/${token}/`;
  if (!path.startsWith(prefix)) return null;
  let decoded: string;
  try { decoded = decodeURIComponent(path.slice(prefix.length)); } catch { return null; }
  if (!decoded || decoded === '/') return 'index.html';
  if (!safeGitPath(decoded) || decoded.includes('%') || decoded.includes('?') || decoded.includes('#')) return null;
  return decoded;
}

function view(row: PreviewRow, active: boolean): ProjectStaticPreview {
  const manifest = JSON.parse(row.manifest_json) as unknown[];
  return { id: row.id, projectId: row.project_id, head: row.head, createdAt: row.created_at,
    stoppedAt: row.stopped_at, state: active ? 'live' : row.stop_reason ?? 'app-restarted',
    fileCount: manifest.length, manifestSha256: row.manifest_sha256, kind: 'static-no-script' };
}

/** Serves immutable bytes read from one Git commit; no working-tree file reaches the listener. */
export class ProjectStaticPreviewManager {
  private readonly active = new Map<string, ActivePreview>();
  private readonly pendingStarts = new Map<string, Promise<ProjectStaticPreview>>();
  private readonly startControllers = new Map<string, AbortController>();

  constructor(private readonly store: StudioStore, private readonly startDeadlineMs = 45_000,
    private readonly readCurrentHead: (projectPath: string, signal?: AbortSignal) => Promise<string> = repositoryHead) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS project_static_previews (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      head TEXT NOT NULL, created_at TEXT NOT NULL, stopped_at TEXT,
      stop_reason TEXT CHECK (stop_reason IN ('stopped', 'head-changed')),
      manifest_json TEXT NOT NULL, manifest_sha256 TEXT NOT NULL
    ); CREATE INDEX IF NOT EXISTS idx_project_static_previews_project
      ON project_static_previews(project_id, created_at DESC);`);
  }

  async availability(projectId: string): Promise<ProjectStaticPreviewAvailability> {
    let head: string;
    const projectPath = this.store.project(projectId).path;
    try { head = await this.readCurrentHead(projectPath); }
    catch { return { head: null, available: false, reason: 'Kein prüfbarer Git-Projektstand vorhanden.' }; }
    try {
      const listing = (await git(projectPath, ['ls-tree', '-l', head, '--', 'index.html'])).toString('utf8').trim();
      const available = /^100(?:644|755) blob [a-f0-9]{40,64} +[0-9]+\tindex\.html$/u.test(listing);
      return { head, available, reason: available ? null : 'Keine index.html im Projektstamm des aktuellen Git-Stands.' };
    } catch { return { head, available: false, reason: 'Der statische Einstieg konnte nicht geprüft werden.' }; }
  }

  async start(projectId: string): Promise<ProjectStaticPreview> {
    if (this.pendingStarts.has(projectId)) throw new Error('Die Projektvorschau wird bereits gestartet.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort('timeout'), this.startDeadlineMs);
    this.startControllers.set(projectId, controller);
    const operation = this.startInternal(projectId, controller.signal);
    this.pendingStarts.set(projectId, operation);
    try { return await operation; }
    finally {
      clearTimeout(timer);
      if (this.pendingStarts.get(projectId) === operation) {
        this.pendingStarts.delete(projectId);
        this.startControllers.delete(projectId);
      }
    }
  }

  private async startInternal(projectId: string, signal: AbortSignal): Promise<ProjectStaticPreview> {
    const projectPath = this.store.project(projectId).path;
    await this.stopActive(projectId, 'stopped');
    const head = await this.readCurrentHead(projectPath, signal);
    const snapshot = await staticSnapshot(projectPath, head, signal);
    if (await this.readCurrentHead(projectPath, signal) !== head) throw new Error('Projekt-HEAD änderte sich während der Vorschauvorbereitung.');
    const id = randomUUID();
    const token = randomBytes(24).toString('hex');
    const files = snapshot.files;
    let port = 0;
    let headCheck: Promise<boolean> | null = null;
    const server = createServer((request, response) => {
      const path = requestPath(request.url, token);
      const file = path ? files.get(path) : undefined;
      if (request.headers.host !== `127.0.0.1:${port}` || !file || !['GET', 'HEAD'].includes(request.method ?? '')) {
        response.writeHead(404, { 'Cache-Control': 'no-store' }).end(); return;
      }
      headCheck ??= this.readCurrentHead(projectPath).then((current) => current === head).catch(() => false)
        .finally(() => { headCheck = null; });
      void headCheck.then((current) => {
        if (!current || this.active.get(projectId)?.id !== id) {
          response.writeHead(410, { 'Cache-Control': 'no-store' }).end('Vorschau veraltet');
          if (!current) void this.stopActive(projectId, 'head-changed', id).catch(() => undefined);
          return;
        }
        response.writeHead(200, { 'Content-Type': file.mime, 'Content-Length': file.bytes.length,
          'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
          'Referrer-Policy': 'no-referrer' });
        response.end(request.method === 'HEAD' ? undefined : file.bytes);
      });
    });
    try {
      await new Promise<void>((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Vorschau-Port nicht verfügbar.');
      port = address.port;
      const active: ActivePreview = { id, projectId, head, projectPath, token, port, server, files };
      if (await this.readCurrentHead(projectPath, signal) !== head) throw new Error('Projekt-HEAD änderte sich vor dem Vorschau-Start.');
      assertNotAborted(signal);
      const manifest = [...files.values()].map(({ path, bytes, sha256 }) => ({ path, bytes: bytes.length, sha256 }))
        .sort((a, b) => a.path.localeCompare(b.path, 'en'));
      const createdAt = new Date().toISOString();
      this.store.db.prepare(`INSERT INTO project_static_previews
        (id, project_id, head, created_at, stopped_at, stop_reason, manifest_json, manifest_sha256)
        VALUES (?, ?, ?, ?, NULL, NULL, ?, ?)`).run(id, projectId, head, createdAt, JSON.stringify(manifest), snapshot.manifestSha256);
      this.active.set(projectId, active);
      return view({ id, project_id: projectId, head, created_at: createdAt, stopped_at: null,
        stop_reason: null, manifest_json: JSON.stringify(manifest), manifest_sha256: snapshot.manifestSha256 }, true);
    } catch (error) { server.close(); server.closeAllConnections(); throw error; }
  }

  async status(projectId: string): Promise<ProjectStaticPreview | null> {
    const row = this.store.db.prepare(`SELECT * FROM project_static_previews WHERE project_id = ?
      ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(projectId) as PreviewRow | undefined;
    if (!row) return null;
    const active = this.active.get(projectId);
    if (active?.id === row.id) {
      let head: string | null = null;
      try { head = await this.readCurrentHead(active.projectPath); } catch { /* Stale. */ }
      // Another start or stop may have replaced this listener while Git was read.
      if (this.active.get(projectId)?.id !== active.id) return this.status(projectId);
      if (head !== active.head) { await this.stopActive(projectId, 'head-changed', active.id); return this.status(projectId); }
    }
    return view(row, this.active.get(projectId)?.id === row.id);
  }

  async stop(projectId: string, reason: 'stopped' | 'head-changed' = 'stopped'): Promise<ProjectStaticPreview | null> {
    this.startControllers.get(projectId)?.abort('cancelled');
    try { await this.pendingStarts.get(projectId); } catch { /* A failed start has no active server. */ }
    await this.stopActive(projectId, reason);
    return this.status(projectId);
  }

  private async stopActive(projectId: string, reason: 'stopped' | 'head-changed', expectedId?: string): Promise<void> {
    const active = this.active.get(projectId);
    if (active && (!expectedId || active.id === expectedId)) {
      this.store.db.prepare(`UPDATE project_static_previews SET stopped_at = ?, stop_reason = ? WHERE id = ?`)
        .run(new Date().toISOString(), reason, active.id);
      this.active.delete(projectId);
      await new Promise<void>((done) => {
        active.server.close(() => done());
        setImmediate(() => active.server.closeAllConnections());
      });
    }
  }

  /** Main-process only. Never return the bearer URL through renderer IPC. */
  url(projectId: string, expectedId?: string): string | null {
    const active = this.active.get(projectId);
    return active && (!expectedId || active.id === expectedId)
      ? `http://127.0.0.1:${active.port}/${active.token}/` : null;
  }

  dispose(): void {
    for (const controller of this.startControllers.values()) controller.abort('cancelled');
    for (const item of this.active.values()) {
      item.server.close();
      item.server.closeAllConnections();
      this.store.db.prepare(`UPDATE project_static_previews SET stopped_at = ?, stop_reason = 'stopped' WHERE id = ?`)
        .run(new Date().toISOString(), item.id);
    }
    this.active.clear();
  }
}
