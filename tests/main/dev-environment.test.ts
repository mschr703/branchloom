import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DevEnvironmentRunner, checkedDevEnvironmentProfile, devEnvironmentProfile, saveDevEnvironmentProfile } from '../../src/main/dev-environment';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { previewListenerOwnershipAsync } from '../../src/main/preview-listener';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
const runners: DevEnvironmentRunner[] = [];
const stores: StudioStore[] = [];
afterEach(() => {
  for (const runner of runners.splice(0)) runner.dispose();
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  vi.restoreAllMocks();
});

function git(cwd: string, ...args: string[]): void { execFileSync('git', args, { cwd, windowsHide: true, stdio: 'pipe' }); }

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-card-env-'));
  roots.push(root);
  const repo = join(root, 'repo'); const data = join(root, 'data');
  mkdirSync(repo); mkdirSync(data);
  git(repo, 'init', '-q'); git(repo, 'config', 'user.name', 'Synthetic'); git(repo, 'config', 'user.email', 'synthetic@example.invalid');
  writeFileSync(join(repo, 'dev-server.js'), `const http = require('node:http'); const fs = require('node:fs');
    const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
    http.createServer((_req, res) => { res.writeHead(200, {'content-type':'text/plain'}); res.end('READY:' + fs.readFileSync('variant.txt','utf8')); }).listen(port, '127.0.0.1', () => console.log('synthetic server listening'));`);
  writeFileSync(join(repo, 'variant.txt'), 'base');
  writeFileSync(join(repo, 'grandchild-server.js'), `const http = require('node:http');
    const port = Number(process.argv[2]);
    http.createServer((_req, res) => res.end('READY:grandchild')).listen(port, '127.0.0.1');`);
  writeFileSync(join(repo, 'parent-server.js'), `const { spawn } = require('node:child_process');
    spawn(process.execPath, ['grandchild-server.js', process.argv[process.argv.indexOf('--port') + 1]], { stdio: 'ignore' });
    setInterval(() => {}, 1000);`);
  git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'synthetic app');
  const dbPath = join(data, 'studio.sqlite');
  const store = new StudioStore(dbPath); stores.push(store);
  const project = store.createProject({ name: 'Synthetic app', path: repo });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const first = store.createCard({ projectId: project.id, columnId, title: 'Variant A' });
  const second = store.createCard({ projectId: project.id, columnId, title: 'Variant B' });
  const profile = { projectId: project.id, executable: process.execPath, args: ['dev-server.js', '--host', '127.0.0.1', '--port', '{port}'], healthPath: '/', healthMarker: 'READY:' };
  return { root, repo, data, dbPath, store, project, first, second, profile };
}

async function ready(runner: DevEnvironmentRunner, cardId: string) {
  // The runner has its own bounded readiness/ownership deadline.
  // Leave time for that result instead of failing after 60 polls, which can
  // take less than its deadline on a busy Windows CI host.
  const deadline = Date.now() + 30_000;
  let run = runner.card(cardId);
  while (Date.now() < deadline) {
    if (run?.state === 'ready' || run?.state === 'failed') return run;
    await new Promise((resolve) => setTimeout(resolve, 100));
    run = runner.card(cardId);
  }
  throw new Error(`Development server did not finish starting: ${run?.state ?? 'missing'}. ${run?.output.slice(-300) ?? ''}`);
}

describe('manual card development environments', () => {
  it('checks an unattended start permission again immediately before spawning', async () => {
    const { store, first, profile } = fixture();
    saveDevEnvironmentProfile(store, profile);
    const runner = new DevEnvironmentRunner(store); runners.push(runner);
    let checks = 0;
    await expect(runner.start(first.id, () => {
      checks += 1;
      if (checks === 2) throw new Error('Queue was paused during port allocation');
    })).rejects.toThrow('Queue was paused');
    expect(checks).toBe(2);
    expect(runner.card(first.id)?.state).toBe('failed');
    expect(runner.card(first.id)?.pid).toBeNull();
  });

  it('validates and persists a direct executable profile without starting a process', () => {
    const { store, project, profile, dbPath } = fixture();
    expect(devEnvironmentProfile(store, project.id)).toBeNull();
    expect(() => checkedDevEnvironmentProfile({ ...profile, args: ['--port', '{port}'] })).toThrow('127.0.0.1');
    expect(() => checkedDevEnvironmentProfile({ ...profile, healthPath: '//elsewhere' })).toThrow();
    expect(() => checkedDevEnvironmentProfile({ ...profile, args: ['--host', '127.0.0.1'] })).toThrow('{port}');
    const saved = saveDevEnvironmentProfile(store, profile);
    expect(saved.executable).toBe(process.execPath);
    store.close(); stores.splice(stores.indexOf(store), 1);
    const reopened = new StudioStore(dbPath); stores.push(reopened);
    expect(devEnvironmentProfile(reopened, project.id)).toEqual(saved);
  });

  it('runs two distinct worktree variants on separate ports and stops only the selected one', async () => {
    const { store, first, second, profile } = fixture();
    saveDevEnvironmentProfile(store, profile);
    const firstWorktree = ensureCardWorktree(store, first.id);
    const secondWorktree = ensureCardWorktree(store, second.id);
    writeFileSync(join(firstWorktree.cwd, 'variant.txt'), 'A');
    writeFileSync(join(secondWorktree.cwd, 'variant.txt'), 'B');
    const runner = new DevEnvironmentRunner(store); runners.push(runner);
    const [launchedA, launchedB] = await Promise.all([runner.start(first.id), runner.start(second.id)]);
    expect(launchedA.port).not.toBe(launchedB.port);
    const [a, b] = await Promise.all([ready(runner, first.id), ready(runner, second.id)]);
    expect(a?.state).toBe('ready'); expect(b?.state).toBe('ready');
    expect(runner.card(first.id)?.output).toContain('synthetic server listening');
    expect(await runner.verifyCurrentPreviewAsync(first.id, a!.id)).toMatchObject({ id: a!.id, state: 'ready' });
    await expect(runner.verifyCurrentPreviewAsync(first.id, b!.id)).rejects.toThrow('no longer managed');
    expect(runner.readyPreview(first.id, a!.id)).toMatchObject({ id: a!.id, state: 'ready' });
    expect(() => runner.readyPreview(first.id, b!.id)).toThrow('no longer managed');
    expect(await (await fetch(a!.url)).text()).toBe('READY:A');
    expect(await (await fetch(b!.url)).text()).toBe('READY:B');
    await expect(runner.start(first.id)).rejects.toThrow('already has');
    expect(runner.stop(a!.id).state).toBe('stopped');
    await expect(runner.verifyCurrentPreviewAsync(first.id, a!.id)).rejects.toThrow('no longer managed');
    expect(() => runner.readyPreview(first.id, a!.id)).toThrow('no longer managed');
    expect(await (await fetch(b!.url)).text()).toBe('READY:B');
    expect(runner.stop(b!.id).state).toBe('stopped');
  });

  it('stops a preview served by a grandchild process before reporting stopped', async () => {
    const { store, first, profile } = fixture();
    saveDevEnvironmentProfile(store, { ...profile, args: ['parent-server.js', '--host', '127.0.0.1', '--port', '{port}'], healthMarker: 'READY:grandchild' });
    const runner = new DevEnvironmentRunner(store); runners.push(runner);
    const started = await runner.start(first.id);
    expect((await ready(runner, first.id))?.state).toBe('ready');
    expect((await runner.verifyCurrentPreviewAsync(first.id, started.id)).state).toBe('ready');
    expect(await (await fetch(started.url)).text()).toBe('READY:grandchild');
    expect(runner.stop(started.id).state).toBe('stopped');
    let portReleased = false;
    for (let attempt = 0; attempt < 30 && !portReleased; attempt++) {
      const probe = createServer();
      portReleased = await new Promise<boolean>((resolve) => {
        probe.once('error', () => resolve(false));
        probe.listen(started.port, '127.0.0.1', () => probe.close(() => resolve(true)));
      });
      if (!portReleased) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(portReleased).toBe(true);
  });

  it('fails an owned process that never opens a development listener within the runner deadline', async () => {
    const { store, first, profile } = fixture();
    const worktree = ensureCardWorktree(store, first.id);
    writeFileSync(join(worktree.cwd, 'idle-server.js'), 'setInterval(() => {}, 1000);');
    saveDevEnvironmentProfile(store, { ...profile, args: ['idle-server.js', '--host', '127.0.0.1', '--port', '{port}'] });
    const runner = new DevEnvironmentRunner(store); runners.push(runner);
    const started = await runner.start(first.id), now = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => now() + 60_000);
    const settled = await ready(runner, first.id);
    expect(settled?.state).toBe('failed');
    expect(settled?.output).toContain('Readiness marker was not found within 60 seconds.');
    await expect(runner.verifyCurrentPreviewAsync(first.id, started.id)).rejects.toThrow('no longer managed');
  });

  it('rejects occupied ports and archived cards without claiming a ready preview', async () => {
    const { store, project, first, profile } = fixture();
    saveDevEnvironmentProfile(store, profile);
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No port');
    const runner = new DevEnvironmentRunner(store, async () => address.port); runners.push(runner);
    try {
      await expect(runner.start(first.id)).rejects.toThrow('No free local development port');
      expect(runner.card(first.id)).toBeNull();
      store.setCardArchived({ id: first.id, archived: true });
      await expect(runner.start(first.id)).rejects.toThrow('Restore the card');
      expect(devEnvironmentProfile(store, project.id)).not.toBeNull();
    } finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
  });

  it('rejects a foreign server that races into the chosen port with the expected marker', async () => {
    const { store, first, profile } = fixture();
    const worktree = ensureCardWorktree(store, first.id);
    writeFileSync(join(worktree.cwd, 'idle-server.js'), 'setInterval(() => {}, 1000);');
    saveDevEnvironmentProfile(store, { ...profile, args: ['idle-server.js', '--host', '127.0.0.1', '--port', '{port}'] });
    const runner = new DevEnvironmentRunner(store); runners.push(runner);
    const launched = await runner.start(first.id);
    const foreign = createHttpServer((_request, response) => response.end('READY:foreign'));
    try {
      await new Promise<void>((resolve) => foreign.listen(launched.port, '127.0.0.1', resolve));
      if (process.platform === 'win32') {
        const result = await ready(runner, first.id);
        // Diagnose only an unexpected acceptance. Never log response bodies or project paths.
        let raceEvidence = '';
        if (result?.state === 'ready') {
          const ownership = await previewListenerOwnershipAsync(launched.port, launched.pid ?? -1);
          let listeners = 'unavailable';
          try {
            listeners = execFileSync('netstat.exe', ['-ano', '-p', 'tcp'], {
              encoding: 'utf8', windowsHide: true, timeout: 2500, maxBuffer: 2_000_000,
            }).split(/\r?\n/u).map((line) => line.trim().split(/\s+/u))
              .filter((columns) => columns.length === 5 && columns[0] === 'TCP'
                && columns[1] === `127.0.0.1:${launched.port}` && columns[2] === '0.0.0.0:0')
              .map((columns) => `${columns[3]}:${columns[4]}`).join(',') || 'none';
          } catch { /* The ownership result still provides a bounded diagnosis. */ }
          raceEvidence = ` childPid=${launched.pid} foreignPid=${process.pid} owner=${ownership} listeners=${listeners}`;
        }
        expect(result?.state, `Foreign listener was accepted as ready.${raceEvidence}`).toBe('failed');
        expect(result?.output).toContain('Another process owns');
        expect(await (await fetch(launched.url)).text()).toBe('READY:foreign');
      }
    } finally { await new Promise<void>((resolve) => foreign.close(() => resolve())); }
  });

  if (process.platform === 'win32') it('rejects opening a ready run after its child listener is replaced by a foreign server', async () => {
    const { store, first, profile } = fixture();
    const worktree = ensureCardWorktree(store, first.id);
    writeFileSync(join(worktree.cwd, 'parent-with-pid.js'), `const { spawn } = require('node:child_process');
      const fs = require('node:fs');
      const child = spawn(process.execPath, ['grandchild-server.js', process.argv[process.argv.indexOf('--port') + 1]], { stdio: 'ignore' });
      fs.writeFileSync('child.pid', String(child.pid));
      setInterval(() => {}, 1000);`);
    saveDevEnvironmentProfile(store, { ...profile, args: ['parent-with-pid.js', '--host', '127.0.0.1', '--port', '{port}'], healthMarker: 'READY:grandchild' });
    const runner = new DevEnvironmentRunner(store); runners.push(runner);
    const launched = await runner.start(first.id);
    expect((await ready(runner, first.id))?.state).toBe('ready');
    const childPid = Number(readFileSync(join(worktree.cwd, 'child.pid'), 'utf8'));
    expect(Number.isSafeInteger(childPid)).toBe(true);
    process.kill(childPid, 'SIGTERM');
    const foreign = createHttpServer((_request, response) => response.end('READY:foreign'));
    try {
      let bound = false;
      for (let attempt = 0; attempt < 30 && !bound; attempt++) {
        bound = await new Promise<boolean>((resolve) => {
          foreign.once('error', () => resolve(false));
          foreign.listen(launched.port, '127.0.0.1', () => resolve(true));
        });
        if (!bound) await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(bound).toBe(true);
      expect(runner.card(first.id)?.state).toBe('ready');
      // Windows can report the recently rebound socket one netstat snapshot
      // after listen() resolves. Once the OS exposes it, the preview must fail
      // closed whether it sees one foreign listener or two competing owners.
      await vi.waitFor(() => expect(runner.verifyCurrentPreviewAsync(first.id, launched.id))
        .rejects.toThrow(/Another process owns|port owner could not be verified/),
      { timeout: 12_000, interval: 150 });
      expect(await (await fetch(launched.url)).text()).toBe('READY:foreign');
      runner.stop(launched.id);
      expect(await (await fetch(launched.url)).text()).toBe('READY:foreign');
    } finally { if (foreign.listening) await new Promise<void>((resolve) => foreign.close(() => resolve())); }
  });

  it('retains a failed start, never replays it and keeps the profile after restart', async () => {
    const { store, first, profile, dbPath } = fixture();
    saveDevEnvironmentProfile(store, { ...profile, executable: 'missing-branchloom-executable-xyz' });
    const runner = new DevEnvironmentRunner(store); runners.push(runner);
    await expect(runner.start(first.id)).rejects.toThrow();
    expect(runner.card(first.id)?.state).toBe('failed');
    runners.splice(runners.indexOf(runner), 1); runner.dispose();
    store.close(); stores.splice(stores.indexOf(store), 1);
    const reopened = new StudioStore(dbPath); stores.push(reopened);
    const after = new DevEnvironmentRunner(reopened); runners.push(after);
    expect(after.card(first.id)?.state).toBe('failed');
    expect(devEnvironmentProfile(reopened, profile.projectId)?.executable).toBe('missing-branchloom-executable-xyz');
  });

  it('reuses a verified project profile for both cards after a clean app restart without replaying either server', async () => {
    const { store, first, second, profile, dbPath } = fixture();
    const saved = saveDevEnvironmentProfile(store, profile);
    const firstTree = ensureCardWorktree(store, first.id);
    const secondTree = ensureCardWorktree(store, second.id);
    writeFileSync(join(firstTree.cwd, 'variant.txt'), 'A');
    writeFileSync(join(secondTree.cwd, 'variant.txt'), 'B');
    const original = new DevEnvironmentRunner(store); runners.push(original);
    await Promise.all([original.start(first.id), original.start(second.id)]);
    expect((await ready(original, first.id))?.state).toBe('ready');
    expect((await ready(original, second.id))?.state).toBe('ready');
    const firstRun = original.card(first.id)!;
    const secondRun = original.card(second.id)!;
    expect(await (await fetch(firstRun.url)).text()).toBe('READY:A');
    expect(await (await fetch(secondRun.url)).text()).toBe('READY:B');

    original.dispose(); runners.splice(runners.indexOf(original), 1);
    store.close(); stores.splice(stores.indexOf(store), 1);
    const reopened = new StudioStore(dbPath); stores.push(reopened);
    const next = new DevEnvironmentRunner(reopened); runners.push(next);
    expect(devEnvironmentProfile(reopened, profile.projectId)?.fingerprint).toBe(saved.fingerprint);
    expect(next.card(first.id)).toMatchObject({ id: firstRun.id, state: 'stopped', managed: false });
    expect(next.card(second.id)).toMatchObject({ id: secondRun.id, state: 'stopped', managed: false });
    expect(reopened.db.prepare('SELECT COUNT(*) AS count FROM dev_environment_runs').get()).toMatchObject({ count: 2 });
    await expect(fetch(firstRun.url)).rejects.toThrow();
    await expect(fetch(secondRun.url)).rejects.toThrow();

    const [restartedA, restartedB] = await Promise.all([next.start(first.id), next.start(second.id)]);
    expect(restartedA.id).not.toBe(firstRun.id);
    expect(restartedB.id).not.toBe(secondRun.id);
    expect(restartedA.port).not.toBe(restartedB.port);
    expect((await ready(next, first.id))?.state).toBe('ready');
    expect((await ready(next, second.id))?.state).toBe('ready');
    expect(await (await fetch(next.card(first.id)!.url)).text()).toBe('READY:A');
    expect(await (await fetch(next.card(second.id)!.url)).text()).toBe('READY:B');
  });

  it('marks a stale active run interrupted after restart without launching it again', () => {
    const { store, first, profile, dbPath } = fixture();
    saveDevEnvironmentProfile(store, profile);
    const worktree = ensureCardWorktree(store, first.id);
    store.db.prepare(`INSERT INTO dev_environment_runs
      (id, project_id, card_id, worktree_path, branch, port, pid, state, started_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'ready', ?)`).run(
      'stale-run', profile.projectId, first.id, worktree.path, worktree.branch, 45678, 99999999, new Date().toISOString(),
    );
    store.close(); stores.splice(stores.indexOf(store), 1);
    const reopened = new StudioStore(dbPath); stores.push(reopened);
    const runner = new DevEnvironmentRunner(reopened); runners.push(runner);
    expect(runner.card(first.id)).toMatchObject({ id: 'stale-run', state: 'interrupted', managed: false });
    expect(reopened.db.prepare('SELECT COUNT(*) AS count FROM dev_environment_runs WHERE card_id = ?').get(first.id)).toMatchObject({ count: 1 });
  });
});
