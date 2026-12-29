import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionRunner } from '../../src/main/cli';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch, sessionRunEvidence } from '../../src/main/session-evidence';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { projectRunCapacity, reserveCardSession, setProjectRunCapacity } from '../../src/main/parallel-runs';
import { removeFolder } from '../../src/main/remove-folder';
import { copyPackages } from '../../src/main/state-copy';
import * as space from '../../src/main/worktree-space';
import { StudioStore } from '../../src/main/store';
import { folderExtras, saveFolderExtras } from '../../src/main/worktree-extras';
import { checkoutPaths, checkoutSize, createCheckout, requireSpace, resources, storageNeed } from '../../src/main/worktree-space';
import { withWorkCopy } from '../../src/main/card-test-copy';
import { WorkflowEngine } from '../../src/main/workflows';
import { checkoutHelpers } from './checkout-helpers';

const roots: string[] = [], stores: StudioStore[] = [];
const start = (db: string) => { const store = new StudioStore(db); stores.push(store); return store; };
afterEach(() => {
  for (const store of stores.splice(0)) if (store.db.open) store.close();
  for (const root of roots.splice(0)) removeFolder(root);
});

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Studio Test', '-c', 'user.email=test@example.invalid',
  '-c', 'core.hooksPath=/dev/null', ...args], { cwd, windowsHide: true, encoding: 'utf8' }).trim();

function world() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-space-')), path = join(root, 'project'), db = join(root, 'studio.sqlite');
  roots.push(root);
  mkdirSync(path);
  git(path, 'init', '-q', '-b', 'main');
  git(path, 'config', 'core.autocrlf', 'false');
  for (const folder of ['src', 'shared', 'art']) mkdirSync(join(path, folder));
  writeFileSync(join(path, 'menu.rbxl'), Buffer.alloc(8 * 1024 * 1024, 3));
  writeFileSync(join(path, 'art', 'opaque.bin'), Buffer.alloc(1024 * 1024, 1));
  writeFileSync(join(path, 'src', 'menu.ts'), 'export const menu = "Start";\n');
  writeFileSync(join(path, 'shared', 'rules.ts'), 'export const cost = 1;\n');
  writeFileSync(join(path, 'AGENTS.md'), 'Use the shared rules.\n');
  writeFileSync(join(path, 'package.json'), '{}\n');
  writeFileSync(join(path, '.gitignore'), 'packages\n');
  git(path, 'add', '--all'); git(path, 'commit', '-qm', 'Initial');
  const head = git(path, 'rev-parse', 'HEAD'), store = start(db);
  const project = store.createProject({ name: 'Synthetic', path }), projectId = project.id;
  const card = (title: string) => store.createCard({ title, projectId, columnId: store.snapshot(projectId).columns[0]!.id });
  const repositoryId = folderExtras(store, projectId).repositoryId;
  const save = (selected: string[], links: string[] = []) => saveFolderExtras(store, { projectId, repositoryId, selected, extras: { links, copies: [] } });
  return { path, db, head, projectId, store, card, save, root };
}

const selected = ['src', 'shared/rules.ts', 'package.json'];

describe('bounded isolated worktrees', () => {
  it('records selected changes without counting excluded assets as deletions or ignoring a restored asset', async () => {
    const { path, head, projectId, store, card, root } = world();
    const folder = join(root, 'menu-only');
    createCheckout({ root: path, path: folder, branch: 'selected', commit: head, selected: ['src'], running: 0 });
    expect(existsSync(join(folder, 'menu.rbxl'))).toBe(false);
    expect(git(folder, 'ls-files', '-v', '--', 'menu.rbxl')).toBe('S menu.rbxl');
    const before = captureRunGit(folder, 'card-worktree');
    expect(before).toMatchObject({ head, dirty: false });
    const agent = store.agents()[0]!;
    const session = store.createSession({ cardId: card('Build menu').id, agentId: agent.id, worktreePath: folder });
    recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind,
      mode: 'one-shot', configuredModel: null, configuredEffort: null, profileArgumentCount: 0,
      sources: ['card-text'], promptDelivery: 'argv', git: before });
    writeFileSync(join(folder, 'src', 'menu.ts'), 'export const menu = "Play";\n');
    expect(await recordSessionGitResult(store, session.id, folder)).toBe(true);
    expect(sessionRunEvidence(store, { projectId, sessionId: session.id }).gitResult)
      .toMatchObject({ files: ['src/menu.ts'], fileCount: 1, preexistingChanges: false, git: { dirty: true, head } });
    git(folder, 'restore', '--', 'src/menu.ts');
    writeFileSync(join(folder, 'menu.rbxl'), 'a local edit\n');
    expect(captureRunGit(folder, 'card-worktree').dirty).not.toBe(false);
    expect(readFileSync(join(folder, 'menu.rbxl'), 'utf8')).toBe('a local edit\n');
  }, 90_000);

  it('runs five real isolated processes, keeps the full snapshot for tests and preserves unfinished work across a restart', async () => {
    const { path, db, head, projectId, store, card, save } = world();
    const view = save(selected);
    expect(view.checkout?.bytes).toBeLessThan(512);
    expect(view.checkout?.fullBytes).toBeGreaterThan(9 * 1024 * 1024);
    expect(view.checkout?.needed).toBeGreaterThan(view.checkout!.bytes);
    expect(setProjectRunCapacity(store, { projectId, capacity: 5 })).toBe(5);
    const agents = Array.from({ length: 5 }, (_, i) => card('Menu ' + i));
    const fixture = store.saveAgent({ name: 'Synthetic', kind: 'custom', command: process.execPath, args: ['-e',
      'require("fs").writeFileSync("draft.txt", process.cwd()); setInterval(() => {}, 1000)'], model: null, enabled: true });
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    const engine = new WorkflowEngine(store, runner);
    const route = store.createWorkflow({ projectId, name: 'Menu tasks', cardIds: agents.map(agent => agent.id),
      steps: [{ id: 'build', columnId: store.snapshot(projectId).columns[2]!.id, agentId: fixture.id, useWorktree: true,
        parallel: true, requireApproval: false }] });
    const before = resources(path);
    let first = '';
    try {
      engine.setState({ id: route.id, state: 'running' });
      await vi.waitFor(() => {
        const states = agents.map(agent => {
          const run = store.latestSession(agent.id);
          if (!run?.worktreePath) return store.workflow(route.id).pauseReason ?? 'not started';
          if (run.state !== 'running') return [run.state, run.exitCode];
          return existsSync(join(run.worktreePath, 'draft.txt')) ? 'started' : 'waiting for file';
        });
        expect(states).toEqual(agents.map(() => 'started'));
      }, { timeout: 90_000 });
      const runs = agents.map(agent => store.latestSession(agent.id)!);
      first = runs[0]!.worktreePath!;
      expect(new Set(runs.map(run => run.worktreePath)).size).toBe(5);
      expect(runs.filter(run => runner.hasLiveProcess(run.id))).toHaveLength(5);
      for (const run of runs) {
        const folder = run.worktreePath!;
        expect(git(folder, 'rev-parse', 'HEAD')).toBe(head);
        expect(git(folder, 'status', '--porcelain')).toBe('?? draft.txt');
        expect(git(folder, 'ls-files', '-t', '--', 'menu.rbxl')).toBe('S menu.rbxl');
        for (const file of ['menu.rbxl', 'art/opaque.bin']) expect(existsSync(join(folder, file))).toBe(false);
        for (const file of ['AGENTS.md', 'src/menu.ts', 'shared/rules.ts', 'package.json']) expect(existsSync(join(folder, file)), file).toBe(true);
        expect(readFileSync(join(folder, 'draft.txt'), 'utf8').toLowerCase()).toBe(folder.toLowerCase());
      }
      const reports = folderExtras(store, projectId).checkout!;
      expect(reports.copies).toHaveLength(5);
      expect(reports.copies.reduce((sum, item) => sum + item.bytes, 0)).toBe(5 * reports.bytes);
      const during = resources(path);
      console.info('Five checkouts, logical Git bytes, free device bytes and RAM before and during the runs', {
        perCopy: reports.bytes, full: reports.fullBytes, before, during });
      engine.setState({ id: route.id, state: 'paused' });
      await vi.waitFor(() => expect(runs.every(run => !runner.hasLiveProcess(run.id))).toBe(true), { timeout: 15_000 });
      expect(git(path, 'status', '--porcelain')).toBe('');
      expect(git(path, 'ls-files', '-t', '--', 'menu.rbxl')).toBe('H menu.rbxl');
      expect(existsSync(join(path, 'draft.txt'))).toBe(false);
      await withWorkCopy(store, { cardId: agents[0]!.id, root: first, head, open: true, base: head,
        scope: 'card-worktree', mixed: false, earlier: false, files: [], fingerprint: 'synthetic' }, async copy => {
        expect(statSync(join(copy, 'menu.rbxl')).size).toBe(8 * 1024 * 1024);
        expect(existsSync(join(copy, 'draft.txt'))).toBe(true);
        expect(git(copy, 'diff', '--name-only', 'HEAD')).not.toContain('menu.rbxl');
      });
    } finally { runner.dispose(); }
    const original = readFileSync(join(first, 'draft.txt'), 'utf8');
    store.close();
    const reopened = start(db);
    expect(projectRunCapacity(reopened, projectId)).toBe(5);
    expect(ensureCardWorktree(reopened, agents[0]!.id).path).toBe(first);
    expect(readFileSync(join(first, 'draft.txt'), 'utf8')).toBe(original);
    expect(existsSync(join(first, 'menu.rbxl'))).toBe(false);
    expect(folderExtras(reopened, projectId).checkout?.selected).toEqual(selected);
  }, 240_000);

  it('budgets memory and free space separately, including output of pending agents, and rejects unsafe selections', () => {
    const { path, head, save, card, store, root } = world();
    const small = checkoutSize(path, head, selected), full = checkoutSize(path, head);
    const one = storageNeed(small, 0), five = storageNeed(small, 4);
    const available = { freeBytes: one, freeMemory: 512 * 1024 * 1024 };
    expect(() => requireSpace(available, one)).not.toThrow();
    expect(() => requireSpace(available, five)).toThrow(/Speicher/);
    expect(() => requireSpace(available, storageNeed(full, 0))).toThrow(/Speicher/);
    expect(() => requireSpace({ ...available, freeMemory: 1 }, one)).toThrow(/Arbeitsspeicher/);
    for (const item of ['.', '../other', '/outside', 'C:\\file', '.git/config', '**', 'src/?', 'src\n!shared']) expect(() => checkoutPaths([item])).toThrow();
    expect(() => createCheckout({ root: path, path: join(root, 'bad'), branch: 'bad', commit: head, selected: ['gone'], running: 0 })).toThrow(/fehlt/);
    expect(existsSync(join(root, 'bad'))).toBe(false);
    expect(git(path, 'branch', '--list', 'bad')).toBe('');
    mkdirSync(join(path, 'packages'));
    expect(() => save(selected, ['packages'])).toThrow(/Verknüpfungen/);
    save(selected);
    const blocked = card('Blocked');
    expect(() => reserveCardSession(store, { cardId: blocked.id, agentId: store.agents()[0]!.id })).toThrow(/eigene Arbeitskopie/);
    expect(store.latestSession(blocked.id)).toBeNull();
    expect(git(path, 'status', '--porcelain')).toBe('');
  }, 90_000);

  it('lets Git write four files at a time into every new folder, because the app waits for it', async () => {
    const { path, store, card, save, root } = world();
    mkdirSync(join(path, 'many'));
    for (let i = 0; i < 120; i++) writeFileSync(join(path, 'many', i + '.txt'), i + '\n');
    git(path, 'add', '--all'); git(path, 'commit', '-qm', 'Many files');
    const helpers = checkoutHelpers(root), whole = card('Whole project');
    const folder = ensureCardWorktree(store, whole.id).path;
    expect(helpers()).toBe(4);
    save(['many']);
    const part = ensureCardWorktree(store, card('Chosen files').id).path;
    expect(helpers()).toBe(4);
    const head = git(path, 'rev-parse', 'HEAD');
    await withWorkCopy(store, { cardId: whole.id, root: folder, head, open: false, base: head,
      scope: 'card-worktree', mixed: false, earlier: false, files: [], fingerprint: 'synthetic' }, async copy => {
      expect(helpers()).toBe(4);
      for (const place of [folder, part, copy]) {
        expect(git(place, 'status', '--porcelain')).toBe('');
        expect(readFileSync(join(place, 'many', '119.txt'), 'utf8')).toBe('119\n');
      }
    });
  }, 90_000);

  it('is the only place that tells Git how to create a folder from a commit', () => {
    const others = readdirSync('src/main').filter(name => /^(?!smoke-|worktree-space).*\.ts$/.test(name))
      .filter(name => readFileSync('src/main/' + name, 'utf8').includes("'worktree', 'add'"));
    expect(others).toEqual([]);
  });

  it('reserves the entire package tree before even the first copy-on-write attempt', async () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-package-budget-'));
    roots.push(root);
    const checkout = join(root, 'test'), modules = join(root, 'node_modules');
    mkdirSync(checkout);
    mkdirSync(join(modules, 'nested'), { recursive: true });
    writeFileSync(join(modules, 'first'), 'one');
    writeFileSync(join(modules, 'nested', 'second'), 'two');
    const reserve = vi.spyOn(space, 'reserveCopy').mockImplementationOnce((_path, size) => {
      requireSpace({ freeBytes: 0, freeMemory: 1e9 }, storageNeed(size, 0));
      throw new Error('Expected the storage check to refuse');
    });
    try {
      await expect(copyPackages(root, checkout)).rejects.toThrow(/Speicher/);
      expect(reserve).toHaveBeenCalledWith(checkout, { bytes: 6, files: 4 });
      expect(existsSync(join(checkout, 'node_modules'))).toBe(false);
    } finally { reserve.mockRestore(); }
  });

  it('preserves existing four-slot settings when upgrading the SQLite check constraint', () => {
    const { db, projectId, store } = world();
    store.db.exec('DROP TABLE project_run_capacity; CREATE TABLE project_run_capacity (project_id TEXT PRIMARY KEY, max_running INTEGER CHECK (max_running BETWEEN 1 AND 4))');
    store.db.prepare('INSERT INTO project_run_capacity VALUES (?, 4)').run(projectId);
    store.close();
    const reopened = start(db);
    expect(projectRunCapacity(reopened, projectId)).toBe(4);
    expect(setProjectRunCapacity(reopened, { projectId, capacity: 5 })).toBe(5);
    expect(() => setProjectRunCapacity(reopened, { projectId, capacity: 6 })).toThrow();
  }, 60_000);
});
