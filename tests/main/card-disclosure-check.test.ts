import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardDisclosureCheckService } from '../../src/main/card-disclosure-check';
import { claimPendingDisclosure, dismissDisclosureNotice, finishDisclosure, releaseDisclosure } from '../../src/main/disclosure-monitor';
import { globalInboxItems } from '../../src/main/global-inbox';
import { reviewInboxItems } from '../../src/main/review-inbox';
import { setProjectRunPause } from '../../src/main/project-pause';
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

it('leaves old preparations alone, scopes the opt-in locally and does not infer a grant', async () => {
  const { store, project, cardId, service, prepare } = fixture();
  const otherPath = join(dirname(project.path), 'other');
  mkdirSync(otherPath);
  const other = store.createProject({ name: 'Unrelated', path: otherPath });
  service.setMonitor({ projectId: other.id, enabled: true });
  expect(await service.monitor({ cardId })).toEqual({ enabled: false, pending: false });
  prepare();
  expect(() => service.setMonitor({ projectId: project.id, enabled: 1 as unknown as boolean })).toThrow();
  service.setMonitor({ projectId: project.id, enabled: true });
  prepareIntegration(store, cardId);
  await service.runNext();
  expect(await service.monitor({ cardId })).toEqual({ enabled: true, pending: false });
  expect(store.db.prepare('SELECT * FROM disclosure_reviews').all()).toEqual([]);
  expect(globalInboxItems(store).items).toEqual([]);
});

it('keeps only local counts, links a warning to the exact prepared range once and clears just the notice', async () => {
  const { store, project, cardId, service, tree, repo, targetHead, prepare } = fixture();
  const projectId = project.id;
  const local = () => reviewInboxItems(store, { projectId }).items;
  const global = () => globalInboxItems(store, { category: 'review' }).items;
  service.setMonitor({ projectId, enabled: true });
  const file = join(tree, '.env.synthetic');
  writeFileSync(file, sample);
  commit(tree, sample);
  unlinkSync(file);
  const sourceHead = prepare();
  expect(await service.monitor({ cardId })).toEqual({ enabled: true, pending: true });
  expect(global()).toEqual([]);
  const first = service.runNext();
  expect(await service.check(cardId)).toEqual({ state: 'busy' });
  await Promise.all([first, service.runNext()]);
  const stored = () => store.db.prepare('SELECT * FROM disclosure_reviews').all();
  expect(stored()).toMatchObject([{ state: 'warning', credentials: 1, metadata: 1, paths: 1, scanned: 2 }]);
  const reviewId = local()[0]!.id;
  const ref = { projectId, cardId, reviewId };
  expect(await service.monitor({ cardId, reviewId })).toMatchObject({ enabled: true, pending: false,
    result: { state: 'warning', cardId, sourceHead, targetHead, findings: expect.arrayContaining([
      { category: 'credential', count: 1 }, { category: 'metadata', count: 1 }, { category: 'sensitive-path', count: 1 },
    ]) } });
  expect(local()).toMatchObject([{ kind: 'disclosure', projectId, sourceId: cardId, location: 'Git-Stand ' + sourceHead.slice(0, 8) }]);
  expect(global()).toMatchObject([{ kind: 'disclosure', projectId, sourceId: cardId, id: 'disclosure:' + reviewId }]);
  for (const text of [sample, '.env.synthetic', 'sample.txt', 'synthetic@example.invalid', prefix]) {
    expect(JSON.stringify([stored(), local(), global(), await service.monitor({ cardId })])).not.toContain(text);
  }
  const original = stored();
  prepareIntegration(store, cardId);
  await service.runNext();
  expect(stored()).toEqual(original);
  expect(() => dismissDisclosureNotice(store, { ...ref, projectId: 'other' })).toThrow();
  expect(() => dismissDisclosureNotice(store, { ...ref, cardId: 'other' })).toThrow();
  expect(await service.monitor({ cardId, reviewId: 'b'.repeat(32) })).toMatchObject({ result: { state: 'stale' } });
  expect(integrationEvidence(store, cardId)).toEqual({ configuredScript: null, test: null, review: null });
  expect(git(repo, 'rev-parse', 'HEAD')).toBe(targetHead);
  dismissDisclosureNotice(store, ref);
  expect(() => dismissDisclosureNotice(store, ref)).toThrow();
  expect(local()).toEqual([]);
  expect(global()).toEqual([]);
  expect(await service.monitor({ cardId })).toMatchObject({ result: { state: 'warning' } });
  writeFileSync(join(tree, 'next.txt'), 'Next result');
  const changed = commit(tree);
  expect(await service.monitor({ cardId })).toMatchObject({ result: { state: 'stale' } });
  prepareIntegration(store, cardId);
  await service.runNext();
  expect(await service.monitor({ cardId })).toMatchObject({ result: { state: 'warning', sourceHead: changed } });
  expect(local()).toHaveLength(1);
  expect(local()[0]!.id).not.toBe(reviewId);
  expect(await service.monitor({ cardId, reviewId })).toMatchObject({ result: { state: 'stale' } });
  store.db.prepare('UPDATE cards SET content_revision = content_revision + 1 WHERE id = ?').run(cardId);
  expect(global()).toEqual([]);
  expect(local()).toEqual([]);
});

it('suspends pending work on pause and drops an in-flight check on disable without replay', async () => {
  const { store, project, cardId, service, prepare } = fixture();
  const projectId = project.id;
  service.setMonitor({ projectId, enabled: true });
  prepare();
  const first = service.runNext();
  setProjectRunPause(store, { projectId, paused: true });
  service.cancelProject(projectId);
  await first;
  await service.runNext();
  expect(await service.monitor({ cardId })).toEqual({ enabled: true, pending: false });
  setProjectRunPause(store, { projectId, paused: false });
  expect(await service.monitor({ cardId })).toEqual({ enabled: true, pending: true });
  const second = service.runNext();
  service.setMonitor({ projectId, enabled: false });
  service.setMonitor({ projectId, enabled: true });
  await second;
  await service.runNext();
  expect(store.db.prepare('SELECT * FROM disclosure_reviews').all()).toEqual([]);
  expect(await service.monitor({ cardId })).toEqual({ enabled: true, pending: false });
});

it('picks up a pending local check on restart and keeps a clean result off the inbox', async () => {
  const { store, project, cardId, service, prepare } = fixture();
  service.setMonitor({ projectId: project.id, enabled: true });
  prepare();
  service.dispose();
  const file = store.db.name;
  store.close();
  stores.splice(stores.indexOf(store), 1);
  const reopened = new StudioStore(file);
  stores.push(reopened);
  const restored = new CardDisclosureCheckService(reopened);
  await restored.runNext();
  expect(await restored.monitor({ cardId })).toMatchObject({ enabled: true, pending: false, result: { state: 'clear' } });
  expect(globalInboxItems(reopened).items).toEqual([]);
  expect(reopened.db.prepare('SELECT count(*) AS n FROM visual_check_attempts').get()).toEqual({ n: 0 });
});

it('does not publish an automatic result if the recorded target moves before inspection', async () => {
  const { store, service, cardId, project, repo, prepare } = fixture();
  service.setMonitor({ projectId: project.id, enabled: true });
  prepare();
  writeFileSync(join(repo, 'moved.txt'), 'Moved target');
  commit(repo);
  await service.runNext();
  expect(await service.monitor({ cardId })).toMatchObject({ result: { state: 'stale' } });
  expect(globalInboxItems(store).items).toEqual([]);
  expect(store.db.prepare('SELECT scanned FROM disclosure_reviews').get()).toEqual({ scanned: 0 });
});

it('allows just one owner per range and recovers after an abandoned claim without accepting a late result', () => {
  const { store, service, cardId, project, prepare } = fixture();
  service.setMonitor({ projectId: project.id, enabled: true });
  prepare();
  const second = new StudioStore(store.db.name);
  stores.push(second);
  const firstClaim = claimPendingDisclosure(store)!;
  expect(firstClaim.card_id).toBe(cardId);
  expect(claimPendingDisclosure(second)).toBeUndefined();
  store.db.prepare('UPDATE disclosure_claims SET expires_at = 0').run();
  const replacement = claimPendingDisclosure(second)!;
  expect(replacement.owner).not.toBe(firstClaim.owner);
  finishDisclosure(store, firstClaim, 'failed');
  releaseDisclosure(store, firstClaim);
  expect(store.db.prepare('SELECT state FROM disclosure_reviews').get()).toEqual({ state: 'pending' });
  expect(claimPendingDisclosure(store)).toBeUndefined();
  releaseDisclosure(second, replacement);
  expect(claimPendingDisclosure(store)?.card_id).toBe(cardId);
});

it.each(['incomplete', 'failed'])('reports %s scans once without treating them as clearance', async state => {
  const { store, project, tree, cardId, prepare } = fixture();
  const projectId = project.id;
  const service = new CardDisclosureCheckService(store, state === 'failed' ? 1 : undefined);
  service.setMonitor({ projectId, enabled: true });
  writeFileSync(join(tree, 'unreadable-private.bin'), Buffer.from([1, 0, 3]));
  prepare();
  await service.runNext();
  const notice = globalInboxItems(store).items;
  expect(notice).toMatchObject([{ kind: 'disclosure', category: 'review', sourceId: cardId }]);
  expect(JSON.stringify(notice)).not.toContain('unreadable-private');
  expect(await service.monitor({ cardId })).toMatchObject({ result: { state } });
  expect(globalInboxItems(store, { category: 'approval' }).items).toEqual([]);
  setProjectRunPause(store, { projectId, paused: true });
  expect(globalInboxItems(store).items).toEqual([]);
  setProjectRunPause(store, { projectId, paused: false });
  await service.runNext();
  expect(globalInboxItems(store).items).toEqual(notice);
  service.setMonitor({ projectId, enabled: false });
  expect(globalInboxItems(store).items).toEqual([]);
  expect(store.db.prepare('SELECT * FROM disclosure_reviews').all()).toEqual([]);
});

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
