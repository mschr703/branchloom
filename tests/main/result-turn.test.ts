import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { divergentIntegration } from '../../src/main/divergent-integration';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { attestIntegrationReview, integrationEvidence } from '../../src/main/integration-evidence';
import { enqueueIntegration, integrationQueue, prepareIntegration } from '../../src/main/integration-queue';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { integrateResultBatch, previewResultBatch, resultBatchCandidates, testResultBatch } from '../../src/main/result-batch';
import { adoptInTurn } from '../../src/main/result-turn';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';

/** A computer that sleeps in between: Node ends the question to Git that was open then. */
const computer = vi.hoisted(() => ({ slept: (_question: string): boolean => false, failed: (_question: string): boolean => false }));
vi.mock('node:child_process', async original => {
  const real = await original<typeof import('node:child_process')>();
  const spawnSync = (file: string, args: string[], options: object) => {
    if (file === 'git' && computer.slept(args.join(' ')))
      return { pid: 0, output: [null, '', ''], stdout: '', stderr: '', status: null, signal: 'SIGTERM', error: Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' }) };
    if (file === 'git' && computer.failed(args.join(' ')))
      return { pid: 0, output: [null, '', ''], stdout: '', stderr: '', status: 128, signal: null };
    return real.spawnSync(file, args, options as never);
  };
  return { ...real, default: { ...real, spawnSync }, spawnSync };
});

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, windowsHide: true, encoding: 'utf8' }).trim();
const open: Array<{ root: string; store: StudioStore }> = [];
afterEach(() => {
  computer.slept = () => false;
  computer.failed = () => false;
  for (const { root, store } of open.splice(0)) { store.close(); rmSync(root, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 }); }
});
function commit(path: string, file: string, body: string) {
  writeFileSync(join(path, file), body);
  git(path, 'add', '--', file);
  git(path, '-c', 'user.name=Turn test', '-c', 'user.email=turn@example.invalid', 'commit', '-qm', 'Synthetic change');
  return git(path, 'rev-parse', 'HEAD');
}
function reopen(store: StudioStore) {
  const entry = open.find(item => item.store === store)!;
  store.close();
  entry.store = new StudioStore(join(entry.root, 'data.sqlite'));
  return entry.store;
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

it('can take the other cards together again after the computer slept in the middle of one', async () => {
  const { store, repo, projectId, finish, states, head } = project();
  const cards = [await finish('Sitze', 'sitze.luau', 'return 1\n'), await finish('Fenster', 'fenster.luau', 'return 2\n'), await finish('Titel', 'titel.luau', 'return 3\n')];
  const plan = previewResultBatch(store, { projectId, cardIds: cards.map(card => card.id) }), turn = { projectId, confirm: true, withoutTest: true } as const;
  const [first, second, third] = plan.cards;
  const { integratedHead } = adoptInTurn(store, { ...turn, ...first!, targetHead: plan.targetHead });
  // The project moved on, so Git joined both. Its very last look before the project changes gets no answer.
  const going = store.db.prepare("SELECT 1 FROM integration_items WHERE card_id = ? AND state = 'integrating'");
  computer.slept = question => question.includes('status --porcelain --untracked-files=all') && !!going.get(second!.cardId);
  expect(() => adoptInTurn(store, { ...turn, ...second!, targetHead: integratedHead })).toThrow('Git hat zu lange gebraucht');
  computer.slept = () => false;
  expect(head()).toBe(integratedHead);
  expect(states()).toEqual({ [first!.cardId]: 'integrated' });
  expect(resultBatchCandidates(store, projectId).map(row => [row.title, row.individualPending])).toEqual([['Fenster', undefined], ['Titel', undefined]]);
  const rest = previewResultBatch(store, { projectId, cardIds: [second!.cardId, third!.cardId] });
  let targetHead = rest.targetHead;
  for (const card of rest.cards) targetHead = adoptInTurn(store, { ...turn, ...card, targetHead }).integratedHead;
  expect(['sitze', 'fenster', 'titel'].map(file => readFileSync(join(repo, `${file}.luau`), 'utf8'))).toEqual(['return 1\n', 'return 2\n', 'return 3\n']);
  expect(Object.values(states())).toEqual(['integrated', 'integrated', 'integrated']);
}, 120_000);

it.each(['second', 'third'])('retries the remaining cards after a stop with the %s card already queued', async queued => {
  const { store, repo, projectId, finish, head } = project();
  const a = await finish('A', 'a.txt', 'A\n'), b = await finish('B', 'b.txt', 'B\n'), c = await finish('C', 'c.txt', 'C\n');
  enqueueIntegration(store, queued === 'second' ? b.id : c.id);
  if (queued === 'third') expect(prepareIntegration(store, c.id).state).toBe('ready');
  const plan = previewResultBatch(store, { projectId, cardIds: [a.id, b.id, c.id] });
  const turn = { projectId, confirm: true, withoutTest: true } as const;
  const { integratedHead } = adoptInTurn(store, { ...turn, ...plan.cards[0]!, targetHead: plan.targetHead });
  const going = store.db.prepare("SELECT 1 FROM integration_items WHERE card_id = ? AND state = 'integrating'");
  computer.slept = question => question.includes('status --porcelain --untracked-files=all') && !!going.get(b.id);
  expect(() => adoptInTurn(store, { ...turn, ...plan.cards[1]!, targetHead: integratedHead })).toThrow('Git hat zu lange gebraucht');
  computer.slept = () => false;
  const again = reopen(store);
  expect(head()).toBe(integratedHead);
  expect(resultBatchCandidates(again, projectId).map(row => [row.title, row.individualPending])).toEqual([['B', undefined], ['C', undefined]]);
  const rest = previewResultBatch(again, { projectId, cardIds: [b.id, c.id] });
  expect(rest.targetHead).toBe(integratedHead);
  expect(head()).toBe(integratedHead);
  let targetHead = rest.targetHead;
  for (const card of rest.cards) targetHead = adoptInTurn(again, { ...turn, ...card, targetHead }).integratedHead;
  expect(head()).toBe(targetHead);
  expect(['a', 'b', 'c'].map(file => readFileSync(join(repo, file + '.txt'), 'utf8'))).toEqual(['A\n', 'B\n', 'C\n']);
}, 120_000);

it('protects an individual review made after the common preview of a card already queued', async () => {
  const { store, projectId, finish, head } = project();
  const a = await finish('A', 'a.txt', 'A\n'), b = await finish('B', 'b.txt', 'B\n');
  enqueueIntegration(store, a.id);
  const plan = previewResultBatch(store, { projectId, cardIds: [a.id, b.id] });
  expect(prepareIntegration(store, a.id).state).toBe('ready');
  const { review } = attestIntegrationReview(store, { cardId: a.id, confirm: true });
  expect(review?.current).toBe(true);
  expect(() => adoptInTurn(store, { projectId, ...plan.cards[0]!, targetHead: plan.targetHead, confirm: true, withoutTest: true })).toThrow();
  const again = reopen(store);
  expect(head()).toBe(plan.targetHead);
  expect(integrationEvidence(again, a.id).review).toEqual(review);
  expect(resultBatchCandidates(again, projectId).filter(row => row.individualPending).map(row => row.cardId)).toEqual([a.id]);
}, 120_000);

it('preserves a concurrent individual review while preparing a card already queued', async () => {
  const { store, projectId, finish, head } = project();
  const a = await finish('A', 'a.txt', 'A\n'), b = await finish('B', 'b.txt', 'B\n');
  enqueueIntegration(store, a.id);
  const queued = prepareIntegration(store, a.id);
  const plan = previewResultBatch(store, { projectId, cardIds: [a.id, b.id] });
  let reviewed = false;
  computer.slept = question => {
    if (question.includes('status --porcelain=v1 --untracked-files=all')) {
      computer.slept = () => false;
      reviewed = !!attestIntegrationReview(store, { cardId: a.id, confirm: true }).review?.current;
    }
    return false;
  };
  expect(() => adoptInTurn(store, { projectId, ...plan.cards[0]!, targetHead: plan.targetHead, confirm: true, withoutTest: true })).toThrow();
  expect(reviewed).toBe(true);
  const again = reopen(store);
  expect(head()).toBe(plan.targetHead);
  expect(integrationQueue(again, projectId)).toEqual([queued]);
  expect(integrationEvidence(again, a.id).review?.current).toBe(true);
}, 120_000);

it.each(['open conflict', 'resolved conflict', 'edited index', 'index timeout', 'index error'])('keeps the merge for %s after a timeout checking a card already queued', async state => {
  const { store, repo, projectId, finish, head } = project();
  const firstFile = state.endsWith('conflict') ? 'zug.luau' : 'a.luau';
  const a = await finish('A', firstFile, 'return 1\n'), b = await finish('B', 'zug.luau', 'return 2\n');
  const turn = { projectId, confirm: true, withoutTest: true } as const;
  enqueueIntegration(store, b.id);
  const { integratedHead } = adoptInTurn(store, { ...turn, cardId: a.id, sourceHead: git(a.path, 'rev-parse', 'HEAD'), targetHead: head() });
  const sourceHead = git(b.path, 'rev-parse', 'HEAD');
  let path = '', body = '', interrupted = false;
  const failIndex = (question: string) => {
    if (!question.includes('diff --cached --quiet')) return false;
    interrupted = true;
    return true;
  };
  computer.slept = question => {
    if (!question.includes('diff --name-only --diff-filter=U')) return false;
    computer.slept = state === 'index timeout' ? failIndex : () => false;
    if (state === 'index error') computer.failed = failIndex;
    path = store.db.prepare('SELECT path FROM divergent_integration_attempts WHERE card_id=?').pluck().get(b.id) as string;
    if (state === 'resolved conflict' || state === 'edited index') {
      writeFileSync(join(path, 'zug.luau'), 'return 3\n');
      git(path, 'add', '--', 'zug.luau');
      if (state === 'edited index') writeFileSync(join(path, 'zug.luau'), 'return 2\n');
    }
    body = readFileSync(join(path, 'zug.luau'), 'utf8');
    return true;
  };
  expect(() => adoptInTurn(store, { ...turn, cardId: b.id, sourceHead, targetHead: integratedHead })).toThrow('Git hat zu lange gebraucht');
  computer.slept = computer.failed = () => false;
  expect(interrupted).toBe(state.startsWith('index '));
  expect(body).toContain(state === 'open conflict' ? '<<<<<<<' : state === 'resolved conflict' ? 'return 3' : 'return 2');
  const again = reopen(store);
  expect(divergentIntegration(again, b.id)).toMatchObject({ state: 'merging', path, conflicts: state === 'open conflict' ? ['zug.luau'] : [] });
  expect(git(path, 'rev-parse', 'MERGE_HEAD')).toBe(sourceHead);
  if (state !== 'open conflict') expect(git(path, 'show', ':zug.luau')).toBe(state.startsWith('index ') ? 'return 2' : 'return 3');
  expect(readFileSync(join(path, 'zug.luau'), 'utf8')).toBe(body);
  expect(head()).toBe(integratedHead);
  expect(readFileSync(join(repo, firstFile), 'utf8')).toBe('return 1\n');
}, 120_000);

it('keeps an uncertain write reserved for a card already queued', async () => {
  const { store, projectId, finish, head } = project();
  const a = await finish('A', 'a.txt', 'A\n'), b = await finish('B', 'b.txt', 'B\n');
  enqueueIntegration(store, a.id);
  const plan = previewResultBatch(store, { projectId, cardIds: [a.id, b.id] });
  let writing = false;
  computer.slept = question => {
    if (question.includes('merge --ff-only')) writing = true;
    return writing && (question.includes('merge --ff-only') || question.includes('rev-parse --verify refs/heads/main'));
  };
  expect(() => adoptInTurn(store, { projectId, ...plan.cards[0]!, targetHead: plan.targetHead, confirm: true, withoutTest: true })).toThrow();
  expect(writing).toBe(true);
  const again = reopen(store);
  expect(integrationQueue(again, projectId)).toMatchObject([{ cardId: a.id, state: 'integrating' }]);
  expect(resultBatchCandidates(again, projectId).map(row => row.cardId)).toEqual([b.id]);
  computer.slept = () => false;
  expect(head()).toBe(plan.targetHead);
  expect(integrationQueue(again, projectId)).toMatchObject([{ cardId: a.id, state: 'blocked' }]);
  expect(resultBatchCandidates(again, projectId).find(row => row.cardId === a.id)?.individualPending).toBe(true);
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
