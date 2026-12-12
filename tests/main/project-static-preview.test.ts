import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { ProjectStaticPreviewManager } from '../../src/main/project-static-preview';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });

function git(cwd: string, args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}
function commit(cwd: string, file: string, text: string): string {
  writeFileSync(join(cwd, file), text);
  git(cwd, ['add', '--', file]);
  git(cwd, ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qm', `Synthetic ${file}`]);
  return git(cwd, ['rev-parse', 'HEAD']);
}
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-static-preview-')); roots.push(root);
  const repo = join(root, 'repo'); const data = join(root, 'data');
  mkdirSync(repo); mkdirSync(data); git(repo, ['init', '-q']);
  commit(repo, 'index.html', '<!doctype html><link rel="stylesheet" href="login.css"><link rel="stylesheet" href="navigation.css"><main>Shared result</main>');
  const store = new StudioStore(join(data, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic result', path: repo });
  return { root, repo, store, project };
}

function rawGet(url: string, path: string, host?: string): Promise<number> {
  const parsed = new URL(url);
  return new Promise((resolve, reject) => {
    const request = httpRequest({ hostname: '127.0.0.1', port: parsed.port, path,
      headers: host ? { Host: host } : undefined }, (response) => { response.resume(); response.on('end', () => resolve(response.statusCode ?? 0)); });
    request.on('error', reject); request.end();
  });
}

it('serves two committed card results together, never a worktree-only or dirty file, and becomes stale on HEAD change', async () => {
  const f = fixture();
  let manager: ProjectStaticPreviewManager | null = null;
  try {
    const first = join(f.root, 'card-one'); const second = join(f.root, 'card-two'); const third = join(f.root, 'card-three');
    git(f.repo, ['worktree', 'add', '-q', '-b', 'card-one', first]);
    git(f.repo, ['worktree', 'add', '-q', '-b', 'card-two', second]);
    git(f.repo, ['worktree', 'add', '-q', '-b', 'card-three', third]);
    const firstHead = commit(first, 'login.css', 'body { color: red }');
    const secondHead = commit(second, 'navigation.css', 'nav { display: flex }');
    commit(third, 'worktree-only.css', 'body { background: secret }');
    git(f.repo, ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'cherry-pick', firstHead]);
    git(f.repo, ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'cherry-pick', secondHead]);
    manager = new ProjectStaticPreviewManager(f.store);
    const started = await manager.start(f.project.id);
    const url = manager.url(f.project.id)!;
    expect(started).toMatchObject({ state: 'live', head: git(f.repo, ['rev-parse', 'HEAD']), kind: 'static-no-script' });
    expect(started.fileCount).toBe(3);
    writeFileSync(join(f.repo, 'index.html'), 'UNCOMMITTED CONTENT');
    const page = await fetch(url);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('Shared result');
    for (const [, asset] of html.matchAll(/href="([^"]+)"/gu)) {
      expect((await fetch(new URL(asset!, url))).status).toBe(200);
    }
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect((await fetch(new URL('login.css', url))).status).toBe(200);
    expect((await fetch(new URL('navigation.css', url))).status).toBe(200);
    expect((await fetch(new URL('worktree-only.css', url))).status).toBe(404);
    expect(await rawGet(url, new URL(url).pathname + '%2e%2e/worktree-only.css')).toBe(404);
    expect(await rawGet(url, new URL(url).pathname, 'foreign.example')).toBe(404);
    expect(await manager.status(f.project.id)).toMatchObject({ state: 'live', manifestSha256: started.manifestSha256 });
    git(f.repo, ['checkout', '--', 'index.html']);
    commit(f.repo, 'new.css', 'body { color: green }');
    expect((await fetch(url)).status).toBe(410);
    expect(await manager.status(f.project.id)).toMatchObject({ state: 'head-changed', head: started.head });
    expect(manager.url(f.project.id)).toBeNull();
  } finally { manager?.dispose(); f.store.close(); }
});

it('keeps a durable receipt but never resurrects a live link after restart or explicit stop', async () => {
  const f = fixture();
  const first = new ProjectStaticPreviewManager(f.store);
  try {
    const started = await first.start(f.project.id);
    const reopened = new ProjectStaticPreviewManager(f.store);
    expect(await reopened.status(f.project.id)).toMatchObject({ id: started.id, state: 'app-restarted' });
    expect(reopened.url(f.project.id)).toBeNull();
    expect(await first.stop(f.project.id)).toMatchObject({ id: started.id, state: 'stopped' });
    expect(await reopened.status(f.project.id)).toMatchObject({ id: started.id, state: 'stopped' });
  } finally { first.dispose(); f.store.close(); }
});

it('refuses a project without committed root index.html', async () => {
  const f = fixture();
  const manager = new ProjectStaticPreviewManager(f.store);
  try {
    commit(f.repo, 'index.html', 'temporary');
    git(f.repo, ['rm', '-q', 'index.html']);
    git(f.repo, ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qm', 'Remove static entry']);
    expect(await manager.availability(f.project.id)).toMatchObject({ available: false, reason: 'Keine index.html im Projektstamm des aktuellen Git-Stands.' });
    await expect(manager.start(f.project.id)).rejects.toThrow('index.html');
    expect(await manager.status(f.project.id)).toBeNull();
  } finally { manager.dispose(); f.store.close(); }
});

it('rejects a project path inside a Git repository instead of its root', async () => {
  const f = fixture();
  const nested = join(f.repo, 'nested'); mkdirSync(nested);
  const project = f.store.createProject({ name: 'Nested synthetic project', path: nested });
  const manager = new ProjectStaticPreviewManager(f.store);
  try {
    await expect(manager.start(project.id)).rejects.toThrow('Git-Projektwurzelverzeichnis');
    expect(await manager.availability(project.id)).toMatchObject({ available: false });
    expect(manager.url(project.id)).toBeNull();
  } finally { manager.dispose(); f.store.close(); }
});

it('aborts a timed-out preparation without leaving a listener or a receipt', async () => {
  const f = fixture();
  const manager = new ProjectStaticPreviewManager(f.store, 0);
  try {
    await expect(manager.start(f.project.id)).rejects.toThrow('Zeitlimit');
    expect(manager.url(f.project.id)).toBeNull();
    expect(await manager.status(f.project.id)).toBeNull();
  } finally { manager.dispose(); f.store.close(); }
});

it('does not report a closed listener as live when stop finishes during a HEAD read', async () => {
  const f = fixture();
  let blockNext = false;
  let entered!: () => void;
  let release!: () => void;
  const enteredRead = new Promise<void>((done) => { entered = done; });
  const heldRead = new Promise<void>((done) => { release = done; });
  const manager = new ProjectStaticPreviewManager(f.store, 45_000, async (path) => {
    if (blockNext) { blockNext = false; entered(); await heldRead; }
    return git(path, ['rev-parse', 'HEAD']);
  });
  try {
    await manager.start(f.project.id);
    blockNext = true;
    const pendingStatus = manager.status(f.project.id);
    await enteredRead;
    expect(await manager.stop(f.project.id)).toMatchObject({ state: 'stopped' });
    release();
    expect(await pendingStatus).toMatchObject({ state: 'stopped' });
    expect(manager.url(f.project.id)).toBeNull();
  } finally { release(); manager.dispose(); f.store.close(); }
});

it('does not let an old HEAD read mark a newer preview stale or stop it', async () => {
  const f = fixture();
  let blockNext = false;
  let entered!: () => void;
  let release!: () => void;
  const enteredRead = new Promise<void>((done) => { entered = done; });
  const heldRead = new Promise<void>((done) => { release = done; });
  const manager = new ProjectStaticPreviewManager(f.store, 45_000, async (path) => {
    if (blockNext) { blockNext = false; entered(); await heldRead; }
    return git(path, ['rev-parse', 'HEAD']);
  });
  try {
    const older = await manager.start(f.project.id);
    commit(f.repo, 'new.css', 'body { color: green }');
    blockNext = true;
    const pendingStatus = manager.status(f.project.id);
    await enteredRead;
    const newer = await manager.start(f.project.id);
    expect(newer.id).not.toBe(older.id);
    release();
    expect(await pendingStatus).toMatchObject({ id: newer.id, state: 'live', head: newer.head });
    expect(manager.url(f.project.id)).not.toBeNull();
    expect((await fetch(manager.url(f.project.id)!)).status).toBe(200);
  } finally { release(); manager.dispose(); f.store.close(); }
});

it('scopes a late automatic stale stop to its original preview ID', async () => {
  const f = fixture();
  const manager = new ProjectStaticPreviewManager(f.store);
  try {
    const older = await manager.start(f.project.id);
    commit(f.repo, 'new.css', 'body { color: green }');
    const newer = await manager.start(f.project.id);
    expect(manager.url(f.project.id, older.id)).toBeNull();
    expect(manager.url(f.project.id, newer.id)).not.toBeNull();
    const stopActive = manager as unknown as { stopActive: (projectId: string, reason: 'head-changed', expectedId: string) => Promise<void> };
    await stopActive.stopActive(f.project.id, 'head-changed', older.id);
    expect(await manager.status(f.project.id)).toMatchObject({ id: newer.id, state: 'live' });
    expect((await fetch(manager.url(f.project.id)!)).status).toBe(200);
  } finally { manager.dispose(); f.store.close(); }
});

it('does not let a delayed asset check from an old preview cancel its replacement', async () => {
  const f = fixture();
  let holdNext = false;
  let entered!: () => void;
  let release!: () => void;
  const enteredRead = new Promise<void>((done) => { entered = done; });
  const heldRead = new Promise<void>((done) => { release = done; });
  const manager = new ProjectStaticPreviewManager(f.store, 45_000, async (path) => {
    if (holdNext) { holdNext = false; entered(); await heldRead; }
    return git(path, ['rev-parse', 'HEAD']);
  });
  try {
    await manager.start(f.project.id);
    const oldUrl = manager.url(f.project.id)!;
    commit(f.repo, 'new.css', 'body { color: green }');
    holdNext = true;
    const oldRequest = fetch(oldUrl).then((response) => response.status).catch(() => 0);
    await enteredRead;
    const newer = await manager.start(f.project.id);
    release();
    expect([0, 410]).toContain(await oldRequest);
    expect(await manager.status(f.project.id)).toMatchObject({ id: newer.id, state: 'live' });
    expect((await fetch(manager.url(f.project.id)!)).status).toBe(200);
  } finally { release(); manager.dispose(); f.store.close(); }
});

it('rejects concurrent starts, stops an in-flight start, and serves many assets without blocking the event loop', async () => {
  const f = fixture();
  const manager = new ProjectStaticPreviewManager(f.store);
  try {
    for (let index = 0; index < 32; index++) writeFileSync(join(f.repo, `asset-${index}.css`), `body { --asset: ${index} }`);
    git(f.repo, ['add', '.']);
    git(f.repo, ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qm', 'Many static assets']);
    const first = manager.start(f.project.id);
    await expect(manager.start(f.project.id)).rejects.toThrow('bereits gestartet');
    const started = await first;
    expect(started.fileCount).toBe(33);
    const url = manager.url(f.project.id)!;
    let turns = 0;
    const interval = setInterval(() => { turns++; }, 1);
    try {
      const responses = await Promise.all(Array.from({ length: 32 }, (_, index) => fetch(new URL(`asset-${index}.css`, url))));
      expect(responses.map((response) => response.status)).toEqual(Array(32).fill(200));
      expect(turns).toBeGreaterThan(0);
    } finally { clearInterval(interval); }
    expect(await manager.stop(f.project.id)).toMatchObject({ state: 'stopped' });
    expect(manager.url(f.project.id)).toBeNull();
    const next = manager.start(f.project.id);
    const stopped = manager.stop(f.project.id);
    await expect(next).rejects.toThrow('abgebrochen');
    expect(await stopped).toMatchObject({ state: 'stopped' });
    expect(manager.url(f.project.id)).toBeNull();
  } finally { manager.dispose(); f.store.close(); }
});
