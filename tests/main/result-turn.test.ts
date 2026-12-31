import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { integrationQueue } from '../../src/main/integration-queue';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { integrateResultBatch, previewResultBatch, resultBatchCandidates, testResultBatch } from '../../src/main/result-batch';
import { adoptInTurn } from '../../src/main/result-turn';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, windowsHide: true, encoding: 'utf8' }).trim();
const open: Array<{ root: string; store: StudioStore }> = [];
afterEach(() => {
  for (const { root, store } of open.splice(0)) { store.close(); rmSync(root, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 }); }
});
function commit(path: string, file: string, body: string) {
  writeFileSync(join(path, file), body);
  git(path, 'add', '--', file);
  git(path, '-c', 'user.name=Turn test', '-c', 'user.email=turn@example.invalid', 'commit', '-qm', 'Synthetic change');
  return git(path, 'rev-parse', 'HEAD');
}

/** A Luau project: nothing in it knows npm. */
function project(files: Record<string, string> = { 'zug.luau': 'return {}\n' }) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-turn-test-')), repo = join(root, 'project');
  mkdirSync(repo);
  git(repo, 'init', '-q', '--initial-branch=main');
  git(repo, 'config', 'core.autocrlf', 'false');
  for (const [file, body] of Object.entries(files)) commit(repo, file, body);
  const store = new StudioStore(join(root, 'data.sqlite'));
  open.push({ root, store });
  const projectId = store.createProject({ name: 'Train ride', path: repo }).id, agent = store.agents()[0]!;
  const start = (title: string) => {
    const card = store.createCard({ title, projectId, columnId: store.snapshot(projectId).columns[0]!.id }), { path } = ensureCardWorktree(store, card.id);
    const session = reserveCardSession(store, { cardId: card.id, agentId: agent.id, worktreePath: path });
    recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind, mode: 'one-shot', configuredModel: null, configuredEffort: null,
      profileArgumentCount: 0, sources: ['manual-prompt'], promptDelivery: 'argv', git: captureRunGit(path, 'card-worktree') });
    return { id: card.id, path, session };
  };
  const finish = async (title: string, file: string, body: string) => {
    const { id, path, session } = start(title);
    commit(path, file, body);
    store.finishSession(session.id, 'exited', 0);
    expect(await recordSessionGitResult(store, session.id, path)).toBe(true);
    return { id, path };
  };
  const states = () => Object.fromEntries(integrationQueue(store, projectId).map(row => [row.cardId, row.state]));
  return { store, repo, projectId, start, finish, states, head: () => git(repo, 'rev-parse', 'HEAD') };
}

it('takes finished cards into a project without a test one after another, also while an agent works on another card', async () => {
  const { store, repo, projectId, start, finish, states, head } = project();
  const cards = [await finish('Waggon', 'waggon.luau', 'return 1\n'), await finish('Landschaft', 'landschaft.luau', 'return 2\n'), await finish('Fahrt', 'fahrt.luau', 'return 3\n')];
  start('Mira');
  expect(resultBatchCandidates(store, projectId).map(row => row.title)).toEqual(['Waggon', 'Landschaft', 'Fahrt']);
  const selection = { projectId, cardIds: cards.map(card => card.id) }, before = head(), plan = previewResultBatch(store, selection);
  expect(plan.script).toBeNull();
  for (const file of ['waggon', 'landschaft', 'fahrt']) expect(plan.diff).toContain(`+++ b/${file}.luau`);
  // Looking changes nothing, and without a test there is nothing the common way could run.
  expect(head()).toBe(before);
  await expect(integrateResultBatch(store, { ...selection, previewToken: plan.previewToken, confirm: true })).rejects.toThrow();
  await expect(testResultBatch(store, { ...selection, previewToken: plan.previewToken, testOnly: true })).rejects.toThrow();
  expect(states()).toEqual({});

  let targetHead = plan.targetHead;
  for (const { cardId, sourceHead } of plan.cards) {
    const receipt = adoptInTurn(store, { projectId, cardId, sourceHead, targetHead, confirm: true, withoutTest: true });
    expect(receipt).toEqual({ projectId, cardId, integratedHead: head() });
    targetHead = receipt.integratedHead;
  }
  expect(states()).toEqual(Object.fromEntries(cards.map(card => [card.id, 'integrated'])));
  expect(['waggon', 'landschaft', 'fahrt'].map(file => readFileSync(join(repo, `${file}.luau`), 'utf8'))).toEqual(['return 1\n', 'return 2\n', 'return 3\n']);
  expect(git(repo, 'status', '--porcelain')).toBe('');
  expect(resultBatchCandidates(store, projectId)).toEqual([]);
}, 120_000);

it('leaves a card alone that changes the same place, together with the project', async () => {
  const { store, repo, projectId, finish, states, head } = project(), base = head();
  const first = await finish('Sitze', 'zug.luau', 'return { sitze = 16 }\n'), second = await finish('Fenster', 'zug.luau', 'return { fenster = 8 }\n');
  expect(() => previewResultBatch(store, { projectId, cardIds: [first.id, second.id] })).toThrow('Konflikt');
  const turn = (card: typeof first, targetHead: string) => adoptInTurn(store, { projectId, cardId: card.id, sourceHead: git(card.path, 'rev-parse', 'HEAD'), targetHead, confirm: true, withoutTest: true });
  const { integratedHead } = turn(first, base);
  expect(() => turn(second, integratedHead)).toThrow('dieselben Stellen');
  expect(head()).toBe(integratedHead);
  expect(readFileSync(join(repo, 'zug.luau'), 'utf8')).toBe('return { sitze = 16 }\n');
  // The prepared merge stays at the card, where a person decides.
  expect(states()).toEqual({ [first.id]: 'integrated', [second.id]: 'blocked' });
}, 120_000);

it('takes in nothing that was not on screen', async () => {
  const { store, repo, projectId, finish, states, head } = project();
  const card = await finish('Waggon', 'waggon.luau', 'return 1\n'), sourceHead = git(card.path, 'rev-parse', 'HEAD'), seen = head();
  const turn = (more: object = {}) => adoptInTurn(store, { projectId, cardId: card.id, sourceHead, targetHead: seen, confirm: true, withoutTest: true, ...more });
  expect(() => turn({ confirm: false })).toThrow();
  expect(() => turn({ withoutTest: undefined })).toThrow();
  expect(() => turn({ projectId: store.createProject({ name: 'Other', path: repo + '-other' }).id })).toThrow();
  commit(repo, 'neu.luau', 'return 0\n');
  const moved = head();
  expect(() => turn()).toThrow('Der Stand hat sich geändert');
  expect(() => turn({ targetHead: moved, sourceHead: seen })).toThrow('Der Stand hat sich geändert');
  expect(head()).toBe(moved);
  expect(existsSync(join(repo, 'waggon.luau'))).toBe(false);
  expect(turn({ targetHead: moved }).integratedHead).toBe(head());
  expect(states()).toEqual({ [card.id]: 'integrated' });
}, 120_000);

it('keeps the common test where the project has one', async () => {
  const { store, projectId, start, finish, head } = project({ 'package.json': JSON.stringify({ private: true, scripts: { test: 'node -e ""' } }) });
  const cards = [await finish('A', 'a.txt', 'a\n'), await finish('B', 'b.txt', 'b\n')], selection = { projectId, cardIds: cards.map(card => card.id) };
  const plan = previewResultBatch(store, selection);
  expect(plan.script?.name).toBe('test');
  const [first, second] = plan.cards, turn = { projectId, confirm: true, withoutTest: true } as const;
  const { integratedHead } = adoptInTurn(store, { ...turn, cardId: first!.cardId, sourceHead: first!.sourceHead, targetHead: plan.targetHead });
  expect(() => adoptInTurn(store, { ...turn, cardId: second!.cardId, sourceHead: second!.sourceHead, targetHead: integratedHead })).toThrow('Ab hier hat das Projekt einen Test');
  expect(head()).toBe(integratedHead);
  await finish('C', 'c.txt', 'c\n');
  start('D');
  expect(resultBatchCandidates(store, projectId)).toEqual([]);
}, 120_000);
