import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { CARD_MEMORY_STALE, formatCardMemory, type CardMemoryItem } from '../../src/shared/card-memory';
import { inspectSelectedCardMemory, previewCardMemoryForCheckout, resolveCardMemory } from '../../src/main/card-memory';
import { SessionRunner } from '../../src/main/cli';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { attachMemoryGitSource } from '../../src/main/memory-git-source';
import { sessionRunEvidence } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { confirmTaskRevision, taskRevisionHistory } from '../../src/main/task-revisions';
import { createWhiteboardNode } from '../../src/main/whiteboard';
import { gitEnvironment } from '../../src/main/worktree-inspection';

const cleanup: Array<() => void> = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dispose of cleanup.splice(0)) dispose();
});

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgSign=false',
    '-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8', windowsHide: true, env: gitEnvironment() }).trim();
}
function commit(cwd: string, content: string, filename = 'a[1].txt') {
  writeFileSync(join(cwd, filename), content);
  git(cwd, 'add', '--all');
  git(cwd, 'commit', '-qm', 'Private synthetic subject');
  return git(cwd, 'rev-parse', 'HEAD');
}
const selection = ({ id, fingerprint }: CardMemoryItem) => ({ query: '', sources: [{ id, fingerprint }] });

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-memory-review-'));
  const repo = join(root, 'repo');
  const cwd = join(repo, 'app');
  mkdirSync(cwd, { recursive: true });
  git(repo, 'init', '-q');
  const hash = commit(cwd, 'Unshared file bytes');
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const runner = new SessionRunner(store, () => undefined, () => finished());
  let finished = () => {};
  const ended = new Promise<void>(resolve => { finished = resolve; });
  cleanup.push(() => {
    runner.dispose();
    store.close();
    rmSync(root, { force: true, recursive: true, maxRetries: 6, retryDelay: 200 });
  });
  const project = store.createProject({ name: 'Test', path: cwd });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id,
    title: 'Review [[Decision]]' });
  const note = store.saveNote({ projectId: project.id, title: 'Decision', body: 'Keep version one.', tags: [], links: [] });
  const capture = join(root, 'collect.cjs');
  writeFileSync(capture, 'require("node:fs").writeFileSync(process.argv[3], process.argv[2])');
  const received = join(root, 'received.txt');
  const agent = store.saveAgent({ name: 'Synthetic', kind: 'custom', command: process.execPath,
    args: [capture, '{prompt}', received], model: null, enabled: true });
  const request = { agentId: agent.id, projectId: project.id, cardId: card.id };
  const start = { agentId: agent.id, cardId: card.id, directCardStart: true, mode: 'one-shot' as const };
  const preview = async (useWorktree = false) => (await previewCardMemoryForCheckout(store, { ...request, useWorktree }))
    .items.find(item => item.id === note.id)!;
  const inspect = (item: CardMemoryItem, useWorktree = false) => inspectSelectedCardMemory(store, card.id, useWorktree, selection(item));
  await attachMemoryGitSource(store, { projectId: project.id, noteId: note.id, commit: hash });
  return { root, repo, cwd, store, runner, ended, card, note, hash, received, request, start, preview, inspect };
}

it('rechecks after preview and again at the actual checkout before reserving a session', async () => {
  const { store, runner, cwd, hash, start, preview, inspect, request, received } = await fixture();
  const first = await preview();
  expect(first.git).toEqual({ commit: hash, head: hash, state: 'unchanged' });
  const memory = selection(first);
  expect(() => runner.start({ ...start, memory })).toThrow(CARD_MEMORY_STALE);
  const oldInspection = await inspect(first);
  const next = commit(cwd, 'Changed after review.');
  expect(() => runner.start({ ...start, memory, memoryGit: oldInspection })).toThrow(CARD_MEMORY_STALE);
  const memoryGit = await inspect(first);
  expect(() => runner.start({ ...start, memory, memoryGit })).toThrow(CARD_MEMORY_STALE);
  const changed = await preview();
  expect(changed.git).toEqual({ commit: hash, head: next, state: 'changed' });
  commit(cwd, 'Another change.');
  const changedAgain = await preview();
  expect(changedAgain.git?.state).toBe('changed');
  expect(changedAgain.fingerprint).not.toBe(changed.fingerprint);
  const newer = await inspect(changed);
  expect(() => runner.start({ ...start, memory: selection(changed), memoryGit: newer })).toThrow(CARD_MEMORY_STALE);
  expect(store.snapshot(request.projectId).sessions).toHaveLength(0);
  expect(existsSync(received)).toBe(false);
}, 20_000);

it('compares the registered card worktree, excludes drafts and files, and records the sources sent to a synthetic CLI', async () => {
  const { store, runner, ended, cwd, hash, start, preview, inspect, request, received, card, note } = await fixture();
  store.finishSession(store.createSession({ cardId: card.id, agentId: request.agentId }).id, 'exited', 0);
  confirmTaskRevision(store, { ...request, expectedContentRevision: taskRevisionHistory(store, request).contentRevision,
    title: card.title, description: 'Only use the release branch.', reason: 'Release freeze' });
  createWhiteboardNode(store, { projectId: request.projectId, title: 'Board', x: 0, y: 0,
    reference: { kind: 'card', cardId: card.id }, description: 'Accepted board content' });
  createWhiteboardNode(store, { projectId: request.projectId, title: 'Draft', x: 20, y: 20,
    reference: { kind: 'card', cardId: card.id }, description: 'Rejected draft', planState: 'draft' });
  const proposed = await preview(true);
  expect(proposed.git?.head).toBe(hash);
  expect(store.cardWorktree(card.id)).toBeNull();
  const tree = ensureCardWorktree(store, card.id);
  const changed = commit(tree.cwd, 'Private worktree bytes');
  const project = await preview();
  expect(project.git).toEqual({ commit: hash, head: hash, state: 'unchanged' });
  const item = await preview(true);
  expect(item.git).toEqual({ commit: hash, head: changed, state: 'changed' });
  expect(JSON.stringify(item)).not.toContain(cwd);
  const memoryGit = await inspect(item, true);
  for (const stale of [proposed, project]) {
    expect(() => runner.start({ ...start, useWorktree: true, memoryGit, memory: selection(stale) })).toThrow(CARD_MEMORY_STALE);
  }
  const session = runner.start({ ...start, useWorktree: true, memoryGit, memory: selection(item) });
  await ended;
  const text = readFileSync(received, 'utf8');
  expect(text.endsWith(formatCardMemory([item]))).toBe(true);
  for (const expected of [note.body, 'Release freeze', 'Accepted board content']) expect(text).toContain(expected);
  for (const omitted of ['Rejected draft', 'Private synthetic subject', 'Unshared file bytes', 'Private worktree bytes', 'a[1].txt', cwd])
    expect(text).not.toContain(omitted);
  const launch = sessionRunEvidence(store, { projectId: request.projectId, sessionId: session.id }).launch!;
  expect(launch.sources).toEqual(expect.arrayContaining(['card-text', 'task-revision', 'linked-whiteboard', 'card-memory']));
  expect(launch.git).toMatchObject({ scope: 'card-worktree', head: changed });
  expect(launch.memory?.[0]?.git).toEqual({ commit: hash, state: 'changed' });
  expect(JSON.stringify(launch)).not.toContain(note.body);
}, 25_000);

it('does not create a checkout during preview, then verifies an actually new worktree against its expected starting revision', async () => {
  const { store, runner, ended, hash, preview, inspect, start, card } = await fixture();
  const item = await preview(true);
  const memoryGit = await inspect(item, true);
  expect(store.cardWorktree(card.id)).toBeNull();
  const session = runner.start({ ...start, useWorktree: true, memory: selection(item), memoryGit });
  await ended;
  expect(session.worktreePath).toBeTruthy();
  expect(git(session.worktreePath!, 'rev-parse', 'HEAD')).toBe(hash);
}, 20_000);

it('labels missing files, divergent history and a missing source as historical, blocking an unverifiable or foreign checkout', async () => {
  const { store, root, cwd, repo, hash, note, preview, inspect, request } = await fixture();
  const unrelated = commit(cwd, 'Literal sibling', 'a1.txt');
  expect((await preview()).git).toEqual({ commit: hash, state: 'unchanged', head: unrelated });
  git(cwd, '--literal-pathspecs', 'rm', '-q', 'a[1].txt');
  git(cwd, 'commit', '-qm', 'Remove cited file');
  expect((await preview()).git?.state).toBe('missing-files');
  git(repo, 'checkout', '--orphan', 'standalone');
  commit(cwd, 'Unrelated history', 'another.txt');
  expect((await preview()).git?.state).toBe('outside-history');
  store.db.prepare('UPDATE memory_git_sources SET commit_hash=? WHERE note_id=?').run('9'.repeat(40), note.id);
  const missing = await preview();
  expect(missing.git?.state).toBe('missing');
  const inspection = await inspect(missing);
  expect(resolveCardMemory(store, request, selection(missing), inspection).receipt[0]?.git?.state).toBe('missing');
  store.db.prepare('UPDATE memory_git_sources SET repository=? WHERE note_id=?').run(root, note.id);
  const other = await preview();
  expect(other.git?.state).toBe('repository-changed');
  const otherInspection = await inspect(other);
  expect(() => resolveCardMemory(store, request, selection(other), otherInspection)).toThrow(CARD_MEMORY_STALE);
  rmSync(join(repo, '.git'), { recursive: true, force: true });
  const unavailable = await preview();
  expect(unavailable.git?.state).toBe('unavailable');
  expect(() => resolveCardMemory(store, request, selection(unavailable))).toThrow(CARD_MEMORY_STALE);
}, 20_000);

it('does not follow a redirected Git environment and never uses renderer-supplied review text', async () => {
  const { store, root, request, preview, inspect, hash } = await fixture();
  const other = join(root, 'unrelated');
  mkdirSync(other);
  git(other, 'init', '-q');
  commit(other, 'Foreign text');
  vi.stubEnv('GIT_DIR', join(other, '.git'));
  vi.stubEnv('GIT_WORK_TREE', other);
  const item = await preview();
  expect(item.git).toEqual({ commit: hash, state: 'unchanged', head: hash });
  const chosen = { query: '', sources: [{ ...item, excerpt: 'Forged', git: { state: 'missing' } }] };
  const inspection = await inspect(item);
  const result = resolveCardMemory(store, request, chosen, inspection);
  expect(result.text).toBe(formatCardMemory([item]));
  expect(result.text).not.toContain('Forged');
}, 20_000);
