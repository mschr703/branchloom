import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardDisclosureCheckService } from '../../src/main/card-disclosure-check';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { integrationEvidence } from '../../src/main/integration-evidence';
import { enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { StudioStore } from '../../src/main/store';

const temp = realpathSync.native(tmpdir());
const prefix = 'bl-disclosure-';
const roots: string[] = [];
const stores: StudioStore[] = [];
const sample = 'ghp_' + 'X'.repeat(25);

beforeEach(() => {
  for (const key of Object.keys(process.env)) if (/^GIT_/i.test(key)) vi.stubEnv(key, undefined);
  vi.stubEnv('GIT_CONFIG_GLOBAL', process.platform === 'win32' ? 'NUL' : '/dev/null');
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('GIT_TERMINAL_PROMPT', '0');
  vi.stubEnv('GIT_ALLOW_PROTOCOL', '');
  vi.stubEnv('GIT_OPTIONAL_LOCKS', '0');
});

afterEach(() => {
  vi.unstubAllEnvs();
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) {
    if (dirname(root) !== temp || !basename(root).startsWith(prefix)) throw new Error('Invalid test directory');
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, windowsHide: true, encoding: 'utf8', stdio: 'pipe' }).trim();
}

function commit(cwd: string, message = 'Synthetic change') {
  git(cwd, 'add', '-A');
  git(cwd, '-c', 'user.name=Sample', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qm', message);
  return git(cwd, 'rev-parse', 'HEAD');
}

function fixture() {
  const root = mkdtempSync(join(temp, prefix));
  roots.push(root);
  const repo = join(root, 'target');
  const data = join(root, 'profile');
  mkdirSync(repo); mkdirSync(data);
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'sample.txt'), 'Initial fixture');
  const targetHead = commit(repo);
  const store = new StudioStore(join(data, 'studio.sqlite'));
  stores.push(store);
  const project = store.createProject({ name: 'Synthetic', path: repo });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const { id: cardId } = store.createCard({ projectId: project.id, columnId, title: 'Synthetic check' });
  const tree = ensureCardWorktree(store, cardId).path;
  const session = store.createSession({ cardId, agentId: store.agents()[0]!.id, worktreePath: tree });
  const service = new CardDisclosureCheckService(store);
  function prepare() {
    writeFileSync(join(tree, 'sample.txt'), 'Synthetic result');
    const sourceHead = commit(tree);
    store.finishSession(session.id, 'exited', 0);
    enqueueIntegration(store, cardId);
    expect(prepareIntegration(store, cardId).state).toBe('ready');
    return sourceHead;
  }
  return { store, repo, cardId, tree, project, targetHead, service, prepare };
}

it('only checks prepared commits and never creates a test, sign-off or other persistent state', async () => {
  const f = fixture();
  expect(await f.service.check(f.cardId)).toEqual({ state: 'unavailable' });
  expect(await f.service.check(f.tree)).toEqual({ state: 'unavailable' });
  const sourceHead = f.prepare();
  const changes = () => f.store.db.prepare('SELECT total_changes() AS n').get();
  const before = changes();
  const result = await f.service.check(f.cardId);
  expect(result).toMatchObject({ state: 'clear', cardId: f.cardId, sourceHead, targetHead: f.targetHead,
    scannedBlobs: 1, findings: [] });
  if (!('fingerprint' in result)) throw new Error('Missing fixture check');
  expect(await f.service.current({ ...result, cardId: 'other' })).toBe(false);
  expect(await f.service.current({ ...result, fingerprint: 'other' })).toBe(false);
  expect(await Promise.all([f.service.current(result), f.service.current(result)])).toEqual([true, true]);
  expect(changes()).toEqual(before);
  expect(integrationEvidence(f.store, f.cardId)).toEqual({ configuredScript: null, test: null, review: null });
  expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(f.targetHead);
  expect(git(f.tree, 'status', '--porcelain')).toBe('');
  f.store.db.prepare('UPDATE cards SET content_revision = content_revision + 1 WHERE id = ?').run(f.cardId);
  expect(await f.service.current(result)).toBe(false);
});

it('reports only aggregate categories for intermediate sensitive content and commit metadata', async () => {
  const f = fixture();
  const file = join(f.tree, '.env.synthetic');
  writeFileSync(file, sample);
  commit(f.tree, sample);
  unlinkSync(file);
  f.prepare();
  const result = await f.service.check(f.cardId);
  expect(result).toMatchObject({ state: 'warning', scannedBlobs: 2, findings: expect.arrayContaining([
    { category: 'credential', count: 1 }, { category: 'sensitive-path', count: 1 }, { category: 'metadata', count: 1 },
  ]) });
  for (const text of [sample, '.env.synthetic', 'sample.txt', 'synthetic@example.invalid', prefix]) {
    expect(JSON.stringify(result)).not.toContain(text);
  }
});

it('keeps warnings when part of the range cannot be inspected', async () => {
  const f = fixture();
  writeFileSync(join(f.tree, 'synthetic.bin'), Buffer.from([1, 0, 3]));
  writeFileSync(join(f.tree, 'example.txt'), sample);
  f.prepare();
  expect(await f.service.check(f.cardId)).toMatchObject({ state: 'incomplete', findings: expect.arrayContaining([
    { category: 'credential', count: 1 }, { category: 'unreadable', count: 1 },
  ]) });
});

it('discards the entire response if the source moved while the worker was checking it', async () => {
  const f = fixture();
  f.prepare();
  const pending = f.service.check(f.cardId);
  writeFileSync(join(f.tree, 'sample.txt'), 'Newer commit');
  commit(f.tree);
  expect(await pending).toEqual({ state: 'stale' });
});

it.each(['source', 'target', 'branch'] as const)('expires a displayed check when the %s changes', async change => {
  const f = fixture();
  f.prepare();
  const result = await f.service.check(f.cardId);
  if (!('fingerprint' in result)) throw new Error('Missing fixture check');
  if (change === 'branch') git(f.repo, 'checkout', '-qb', 'another');
  else {
    const cwd = change === 'source' ? f.tree : f.repo;
    writeFileSync(join(cwd, 'sample.txt'), 'Newer fixture');
    commit(cwd);
  }
  expect(await f.service.current(result)).toBe(false);
});

it('bounds jobs, handles a deadline and frees its slot only after cancellation', async () => {
  const f = fixture();
  f.prepare();
  const pending = f.service.check(f.cardId);
  expect(await f.service.check(f.cardId)).toEqual({ state: 'busy' });
  f.service.cancelProject(f.project.id);
  expect(await pending).toEqual({ state: 'cancelled' });
  const timed = new CardDisclosureCheckService(f.store, 1);
  expect(await timed.check(f.cardId)).toEqual({ state: 'failed' });
  const retry = f.service.check(f.cardId);
  f.service.dispose();
  expect(await retry).toEqual({ state: 'cancelled' });
  expect(await f.service.check(f.cardId)).toEqual({ state: 'cancelled' });
});
