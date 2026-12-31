import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareCardFolder } from '../../src/main/card-folder-preparation';
import { cardWorkspaceView, setCardWorkspace } from '../../src/main/card-workspace-view';
import { SessionRunner, type CardStart } from '../../src/main/cli';
import { deviceRunOverview } from '../../src/main/device-run-overview';
import { cardSaveSnapshot } from '../../src/main/diff-review';
import { holdStart } from '../../src/main/device-runs';
import { branches, cardBase, gitDefaults, movedBranch, repositoryOf, saveGitDefaults, SlowGit, startsInOwnFolder, writeSetting } from '../../src/main/git-defaults';
import { fetchRemote, GitFetchSchedule } from '../../src/main/git-fetch';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { GitUploads } from '../../src/main/git-upload';
import { setIntegrationTestScript } from '../../src/main/integration-evidence';
import { addAction, openActions } from '../../src/main/manager-action-store';
import { ManagerHands } from '../../src/main/manager-hands';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { assertPredecessorCode, missingPredecessorCode } from '../../src/main/predecessor-code';
import { queueOutlook, queueTakesSeveral } from '../../src/main/queue-outlook';
import { queueKeepsAlone } from '../../src/main/queue-width';
import { StudioStore } from '../../src/main/store';
import { agentWorksIn } from '../../src/main/team-state-fetch';
import { sharedFolders, sparseProject } from '../../src/main/worktree-extras';
import type { GitUploadProblem } from '../../src/shared/git-upload';
import { WAITING_FOR_CARDS } from '../../src/shared/queue-cards';
import { board, closeBoards, finishByHand, runByHand, type Board } from './queue-side-by-side-fixture';

/** A busy computer. Git needs longer than ten seconds for these questions, and Node ends them then. Whoever waits longer gets an answer. */
const computer = vi.hoisted(() => ({ slow: (_question: string, _beside: boolean): boolean => false, /** Questions for which the whole app waits, and those of them without an answer. */ held: 0, lost: 0, /** Questions beside the app. */ beside: 0, /** Those of them that are through. */ answered: 0 }));
vi.mock('node:child_process', async original => {
  const real = await original<typeof import('node:child_process')>(), { promisify } = await import('node:util');
  const late = (file: string, args: readonly string[], limit?: number, beside = false) => file === 'git' && limit !== undefined && limit <= 10_000 && computer.slow(args.join(' '), beside);
  const lost = (...question: Parameters<typeof late>) => {
    if (question[0] === 'git') computer.held += 1;
    if (!late(...question)) return false;
    computer.lost += 1;
    return true;
  };
  const spawnSync = (file: string, args: string[], options: { timeout?: number }) => {
    return lost(file, args, options?.timeout) ? { pid: 0, output: [null, '', ''], stdout: '', stderr: '', status: null, signal: 'SIGTERM', error: Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' }) }
      : real.spawnSync(file, args, options as never);
  };
  const execFileSync = (file: string, args: string[], options: { timeout?: number }) => {
    if (lost(file, args, options?.timeout)) throw Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT', status: null, signal: 'SIGTERM' });
    return real.execFileSync(file, args, options as never);
  };
  const execFile = (...given: Parameters<typeof real.execFile>) => {
    const [file, args, options, answer] = given as unknown as [string, string[], { timeout?: number }, (error: Error | null, output: string, message: string) => void];
    if (file !== 'git') return real.execFile(...given);
    computer.beside += 1;
    const through: typeof answer = (...result) => { computer.answered += 1; answer(...result); };
    if (!late(file, args, options?.timeout, true)) return (real.execFile as unknown as (...input: unknown[]) => unknown)(file, args, options, through) as never;
    setImmediate(() => through(Object.assign(new Error('Command failed: git'), { code: null, killed: true, signal: 'SIGTERM' }), '', ''));
    return undefined as never;
  };
  const changed = { spawnSync, execFileSync, execFile: Object.assign(execFile, { [promisify.custom]: (real.execFile as never)[promisify.custom] }) };
  return { ...real, default: { ...real, ...changed }, ...changed };
});

const SLOW = 'Git hat zu lange gebraucht. Versuch es gleich noch einmal.';
const WAITING = 'Git antwortet gerade nicht. Neue Karten starten von selbst, sobald es wieder antwortet.';
const everything = () => true, nothing = () => false;
/** Git answers beside the app, and then it is too slow again for the app itself. */
const onlyBeside = (_question: string, beside: boolean) => !beside;
const names = (...numbers: number[]) => numbers.map(number => `Karte ${number}`);
const TIME = 60_000;

const roots: string[] = [], stores: StudioStore[] = [], uploading: GitUploads[] = [];
afterEach(() => {
  computer.slow = nothing;
  vi.useRealTimers();
  for (const uploads of uploading.splice(0)) uploads.stop();
  closeBoards();
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', ['-c', 'user.name=Studio Test', '-c', 'user.email=studio-test@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}
/** Its cards work in folders of their own, from the branch develop. */
function shop() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-slow-git-')), path = join(root, 'shop');
  roots.push(root);
  mkdirSync(path);
  git(path, 'init', '-q', '-b', 'main');
  writeFileSync(join(path, 'app.txt'), 'one\n');
  git(path, 'add', '-A'); git(path, 'commit', '-qm', 'One'); git(path, 'branch', 'develop');
  const store = new StudioStore(join(root, 'studio.sqlite'));
  stores.push(store);
  const project = store.createProject({ name: 'Shop', path }), view = gitDefaults(store, project.id);
  saveGitDefaults(store, { projectId: project.id, repositoryId: view.repositoryId, defaults: { ...view.defaults, ownFolder: true, baseRef: 'refs/heads/develop' } });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Karte' });
  return { root, path, store, projectId: project.id, cardId: card.id, repositoryId: view.repositoryId };
}

describe('the start of a card while Git does not answer', () => {
  it('neither takes the project folder nor another base, and says why', () => {
    const { store, projectId, cardId } = shop();
    expect([startsInOwnFolder(store, cardId), cardBase(store, projectId, cardId)?.name]).toEqual([true, 'develop']);
    computer.slow = everything;
    expect(() => startsInOwnFolder(store, cardId)).toThrow(SLOW);
    expect(() => cardBase(store, projectId, cardId)).toThrow(SLOW);
    expect(() => gitDefaults(store, projectId)).toThrow(SLOW);
    // Git knows the repository again, and only the branch takes too long.
    computer.slow = question => question.includes('symbolic-ref');
    expect(() => cardBase(store, projectId, cardId)).toThrow(SLOW);
    computer.slow = question => question.includes('refs/heads/develop');
    expect(() => cardBase(store, projectId, cardId)).toThrow(SLOW);
  });

  it('shows no project without Git before the start', () => {
    const { store, cardId } = shop();
    for (const question of ['--git-common-dir', 'for-each-ref', 'refs/heads/develop']) {
      computer.slow = asked => asked.includes(question);
      expect(() => cardWorkspaceView(store, cardId), question).toThrow(SLOW);
    }
    computer.slow = nothing;
    expect(cardWorkspaceView(store, cardId)).toMatchObject({ repository: true, own: true, base: { name: 'develop' }, baseMissing: null });
  });

  it('does not leave out the script that prepares its folder', async () => {
    const { store, cardId } = shop();
    computer.slow = everything;
    await expect(prepareCardFolder(store, cardId)).rejects.toThrow(SLOW);
  });

  it('forgets neither the chosen files nor the shared folders of the project', () => {
    const { store, path, cardId, repositoryId } = shop();
    mkdirSync(join(path, 'models'));
    writeSetting(store, `git_checkout:${repositoryId}`, ['app.txt']);
    writeSetting(store, `git_extras:${repositoryId}`, { copies: [], links: ['models'] });
    expect([sparseProject(store, path), sharedFolders(store, cardId, path)]).toEqual([true, ['models']]);
    computer.slow = everything;
    expect(() => sparseProject(store, path)).toThrow(SLOW);
    expect(() => sharedFolders(store, cardId, path)).toThrow(SLOW);
  });

  it('offers no other base only because the comparison takes too long', () => {
    const { path } = shop();
    writeFileSync(join(path, 'app.txt'), 'two\n'); git(path, 'commit', '-qam', 'Two');
    // The local branch is an older copy of what the team agreed on, and that is no news.
    const base = { branch: 'develop', commit: git(path, 'rev-parse', 'HEAD') };
    expect(movedBranch(path, base, branches(path))).toBeNull();
    computer.slow = question => question.includes('merge-base');
    expect(movedBranch(path, base, branches(path))).toBeNull();
  });

  it('still takes a folder without Git for what it is', () => {
    const { root, path, store, cardId } = shop();
    renameSync(join(path, '.git'), join(root, 'moved'));
    expect(startsInOwnFolder(store, cardId)).toBe(false);
    expect(cardWorkspaceView(store, cardId)).toMatchObject({ repository: false });
  });
});

/** Karte 2 builds on Karte 1. A person finished that one, and its commit is not in the project. */
async function builtOn(cards = 2) {
  const f = board({ cards, capacity: 2 });
  setCardRunDependencies(f.store, { cardId: f.id('Karte 2'), prerequisiteCardIds: [f.id('Karte 1')] });
  await runByHand(f, 'Karte 1', { own: true, commit: 'harvest.txt' });
  finishByHand(f, 'Karte 1', 'Karte 2');
  return f;
}

describe('the code of the card before while Git does not answer', () => {
  it('is not taken for there', async () => {
    const f = await builtOn(), id = f.id('Karte 2');
    expect(missingPredecessorCode(f.store, id, true)).toMatchObject([{ title: 'Karte 1', reason: 'apart' }]);
    computer.slow = question => question.includes('rev-parse --verify');
    expect(() => missingPredecessorCode(f.store, id, true)).toThrow(SLOW);
    expect(() => assertPredecessorCode(f.store, id, true)).toThrow(SLOW);
    // Git still knows the project, but not where a folder of this card would start.
    computer.slow = nothing;
    const { repositoryId, defaults } = gitDefaults(f.store, f.project.id);
    saveGitDefaults(f.store, { projectId: f.project.id, repositoryId, defaults: { ...defaults, baseRef: `refs/heads/jarvis/card-${f.id('Karte 1')}` } });
    expect(missingPredecessorCode(f.store, id, true)).toEqual([]);
    computer.slow = question => question.includes('symbolic-ref');
    expect(() => missingPredecessorCode(f.store, id, true)).toThrow(SLOW);
  }, TIME);

  it('is not said to have changed since the start was prepared', async () => {
    const f = await builtOn(), id = f.id('Karte 2');
    f.git(f.path, 'merge', '-q', '--no-ff', '-m', 'Take it over', `jarvis/card-${f.id('Karte 1')}`);
    expect(() => assertPredecessorCode(f.store, id, true)).not.toThrow();
    computer.slow = question => question.includes('for-each-ref') && !question.includes('--merged');
    expect(() => assertPredecessorCode(f.store, id, true)).toThrow(SLOW);
  }, TIME);

  it('holds up only the card that needs it, and the queue looks again after a while', async () => {
    const f = await builtOn(3);
    f.git(f.path, 'merge', '-q', '--no-ff', '-m', 'Take it over', `jarvis/card-${f.id('Karte 1')}`);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    // In a very large project such a comparison may always take that long.
    computer.slow = question => /merge-base|for-each-ref/.test(question);
    f.start();
    expect(f.running()).toEqual(names(3));
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: WAITING_FOR_CARDS });
    expect(queueOutlook(f.store, f.project.id).waiting.cards).toMatchObject([{ title: 'Karte 2', waitsFor: [{ title: 'Karte 1', state: 'unknown' }] }]);
    f.queue.checkWaiting();
    const looksAfter = (minutes: number) => {
      const { lost } = computer;
      vi.setSystemTime(Date.now() + minutes * 60_000);
      f.queue.checkWaiting();
      return computer.lost > lost;
    };
    expect([looksAfter(1), looksAfter(4), looksAfter(5), looksAfter(10)]).toEqual([false, true, false, true]);
    // Since then no branch has moved.
    computer.slow = nothing;
    looksAfter(60);
    expect(f.running()).toEqual(names(3, 2));
  }, TIME);

  it('no longer looks again once Git could compare', async () => {
    const f = await builtOn(), waits = (state: string) => expect(queueOutlook(f.store, f.project.id).waiting.cards).toMatchObject([{ title: 'Karte 2', waitsFor: [{ state }] }]);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    computer.slow = question => /merge-base|for-each-ref/.test(question);
    f.start();
    f.queue.checkWaiting();
    waits('unknown');
    computer.slow = nothing;
    vi.setSystemTime(Date.now() + 5 * 60_000);
    f.queue.checkWaiting();
    waits('result');
    const { held } = computer;
    vi.setSystemTime(Date.now() + 60 * 60_000);
    f.queue.checkWaiting();
    // Only whether a branch has moved.
    expect(computer.held).toBe(held + 1);
  }, TIME);
});

/** Looks after the queue again so many seconds later. False when it leaves Git alone. */
async function asksAfter(f: Board, seconds: number): Promise<boolean> {
  vi.setSystemTime(Date.now() + seconds * 1_000);
  const { beside } = computer;
  f.queue.checkWaiting();
  if (computer.beside === beside) return false;
  await vi.waitFor(() => expect(computer.answered).toBe(computer.beside), { timeout: 20_000 });
  // The queue goes on right after the answer.
  await new Promise(resolve => setImmediate(resolve));
  return true;
}

describe('the finished work of a card while Git does not answer', () => {
  it('is neither good nor bad, so its review waits for an answer', () => {
    const f = shop(), { path } = ensureCardWorktree(f.store, f.cardId);
    writeFileSync(join(path, 'app.txt'), 'two\n');
    git(path, 'add', '-A'); git(path, 'commit', '-qm', 'Two');
    const read = cardSaveSnapshot(f.store, f.cardId);
    computer.slow = question => question.includes(' diff ');
    expect(() => cardSaveSnapshot(f.store, f.cardId)).toThrow(SLOW);
    computer.slow = nothing;
    expect(cardSaveSnapshot(f.store, f.cardId)).toEqual(read);
  });
});

describe('a queue while Git does not answer', () => {
  it('starts nothing, and then goes on by itself with all its places', async () => {
    const f = board({ cards: 5, capacity: 4 });
    computer.slow = everything;
    f.start();
    expect(f.starts).toEqual([]);
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: WAITING });
    computer.slow = nothing;
    f.queue.checkWaiting();
    await vi.waitFor(() => expect(f.running()).toEqual(names(1, 2, 3, 4)), { timeout: 20_000 });
    expect(f.starts.every(start => start.folder)).toBe(true);
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: null });
  }, TIME);

  it('asks again beside the app, one question at a time', async () => {
    const f = board({ cards: 2, capacity: 4 });
    computer.slow = everything;
    f.start();
    const { held, beside } = computer;
    f.queue.checkWaiting(); f.queue.checkWaiting();
    // The person goes on working on the board, and the app does not stand still for the queue again.
    f.queue.onBoardChanged(f.project.id); f.queue.resumeWaiting();
    expect(computer.beside).toBe(beside + 1);
    await new Promise(resolve => setTimeout(resolve, 50));
    f.queue.checkWaiting();
    expect(computer.beside).toBe(beside + 2);
    expect(computer.held).toBe(held);
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: WAITING });
  }, TIME);

  it('needs a single question to notice it while its cards wait', async () => {
    const f = await builtOn();
    f.start();
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: WAITING_FOR_CARDS });
    computer.slow = everything;
    const { held } = computer;
    f.queue.checkWaiting();
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: WAITING });
    expect(computer.held).toBe(held + 1);
  }, TIME);

  it('does not stop for a card that waits for its release', async () => {
    const f = board({ cards: 1, capacity: 4, steps: [{ requireApproval: true }] });
    f.start();
    expect(f.active()).toEqual(names(1));
    computer.slow = everything;
    f.card('Karte 2');
    f.queue.onBoardChanged(f.project.id);
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: WAITING });
    computer.slow = nothing;
    f.queue.checkWaiting();
    await vi.waitFor(() => expect(f.active()).toEqual(names(1, 2)), { timeout: 20_000 });
  }, TIME);

  it('lets a person stop one card and stays on for the others', async () => {
    const f = board({ cards: 1, capacity: 4 });
    f.start();
    computer.slow = everything;
    f.queue.pauseCard(f.flowOf('Karte 1')!.id);
    expect(f.state.stops).toEqual(names(1));
    // Nothing else waits, so nobody needs Git.
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: null });
    f.card('Karte 2');
    f.queue.onBoardChanged(f.project.id);
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: WAITING });
    computer.slow = nothing;
    f.queue.checkWaiting();
    await vi.waitFor(() => expect(f.running()).toEqual(names(2)), { timeout: 20_000 });
  }, TIME);

  it('stops together with the only card of a project without a commit', () => {
    const f = board({ cards: 2, capacity: 4, git: false });
    f.start();
    computer.slow = everything;
    f.queue.pauseCard(f.flowOf('Karte 1')!.id);
    // The next card would go on in the same folder, on top of unfinished work.
    expect(f.now().state).toBe('paused');
    expect(f.active()).toEqual(names(1));
  }, TIME);

  it.each([[1, names(1)], [2, names(1, 2)]])('starts a card again for which Git did not answer, with %i at a time', async (capacity, running) => {
    const f = board({ cards: 3, capacity, steps: [{ useWorktree: true }] });
    // The queue still learns how many cards fit. The folder of the card comes later.
    computer.slow = question => question.includes('--git-common-dir');
    f.start();
    expect(f.starts).toEqual([]);
    expect(f.active()).toEqual(names(1));
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: WAITING });
    expect(f.flowOf('Karte 1')).toMatchObject({ startError: { message: SLOW } });
    computer.slow = nothing;
    f.queue.checkWaiting();
    await vi.waitFor(() => expect(f.running()).toEqual(running), { timeout: 20_000 });
    expect(f.starts.every(start => start.folder)).toBe(true);
    expect(f.flowOf('Karte 1')!.startError).toBeUndefined();
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: null });
  }, TIME);

  it('also goes on with the next step of a card, which begins without the queue', async () => {
    const f = board({ cards: 1, capacity: 2, steps: [{}, {}] });
    f.start();
    const start = vi.spyOn(f.runner, 'start').mockImplementation(() => { throw new SlowGit(); });
    await f.succeed('Karte 1');
    expect(f.running()).toEqual([]);
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: WAITING });
    start.mockRestore();
    f.queue.checkWaiting();
    await vi.waitFor(() => expect(f.running()).toEqual(names(1)), { timeout: 20_000 });
    expect(f.flowOf('Karte 1')).toMatchObject({ state: 'running', currentStep: 1 });
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: null });
  }, TIME);

  it('leaves a card alone that a person stopped meanwhile', async () => {
    const f = board({ cards: 2, capacity: 2 });
    computer.slow = question => question.includes('--git-common-dir');
    f.start();
    f.queue.pauseCard(f.flowOf('Karte 1')!.id);
    computer.slow = nothing;
    f.queue.checkWaiting();
    await vi.waitFor(() => expect(f.running()).toEqual(names(2)), { timeout: 20_000 });
    expect(f.active()).toEqual(names(2));
  }, TIME);

  it('asks ever more rarely when only a short question is answered, and then goes on without this card', async () => {
    const f = board({ cards: 2, capacity: 2 });
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    computer.slow = question => question.includes('--git-common-dir');
    f.start();
    const after = (seconds: number) => asksAfter(f, seconds);
    expect([await after(10), await after(10), await after(10), await after(10)]).toEqual([true, false, false, true]);
    expect([await after(50), await after(10), await after(110), await after(10)]).toEqual([false, true, false, true]);
    expect(f.active()).toEqual(names(1));
    expect(await after(240)).toBe(true);
    expect(f.active()).toEqual(names(2));
    expect(f.flowOf('Karte 1')!.queueHold).toMatchObject({ reason: `Workflow-Start fehlgeschlagen: ${SLOW}` });
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: WAITING });
    // Nobody has to wait for that who starts the queue again.
    computer.slow = nothing;
    f.pause(); f.start();
    expect(f.running()).toEqual(names(2));
  }, TIME);

  it('gives a card all its tries, however long the queue itself had to wait before', async () => {
    const f = board({ cards: 1, capacity: 2 });
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    computer.slow = onlyBeside;
    f.start();
    for (const seconds of [10, 30, 60, 120, 240, 240]) expect(await asksAfter(f, seconds)).toBe(true);
    // Now the queue learns how many cards fit, and only the folder of the card takes too long.
    computer.slow = question => question.includes('--git-common-dir');
    expect(await asksAfter(f, 240)).toBe(true);
    expect(f.active()).toEqual(names(1));
    // Whoever starts the queue again gives it all of them once more.
    for (let tries = 2; tries < 6; tries += 1) expect(await asksAfter(f, 240)).toBe(true);
    f.pause(); f.start();
    expect(f.active()).toEqual(names(1));
    computer.slow = nothing;
    expect(await asksAfter(f, 240)).toBe(true);
    expect(f.running()).toEqual(names(1));
  }, TIME);

  it('counts the tries of every step on its own', async () => {
    const f = board({ cards: 1, capacity: 2, steps: [{}, {}] }), start = vi.spyOn(f.runner, 'start');
    const silent = (times: number) => { for (let i = 0; i < times; i += 1) start.mockImplementationOnce(() => { throw new SlowGit(); }); };
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    silent(5);
    f.start();
    for (const seconds of [10, 30, 60, 120, 240]) expect(await asksAfter(f, seconds)).toBe(true);
    expect(f.running()).toEqual(names(1));
    // The step itself asks first, and the queue right after it.
    silent(3);
    await f.succeed('Karte 1');
    expect(await asksAfter(f, 10)).toBe(true);
    expect(f.active()).toEqual(names(1));
    expect(await asksAfter(f, 30)).toBe(true);
    expect(f.running()).toEqual(names(1));
  }, TIME);

  it('leaves the repeated start of another card alone', async () => {
    const f = board({ cards: 1, capacity: 2, steps: [{}, {}] });
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    f.start();
    f.state.spawnFails = true;
    f.card('Karte 2'); f.queue.onBoardChanged(f.project.id);
    const again = { workflowId: f.flowOf('Karte 2')!.id, attemptCount: 1 };
    expect(f.store.queueLaunchRetry(f.project.id)).toMatchObject(again);
    f.state.spawnFails = false;
    vi.spyOn(f.runner, 'start').mockImplementationOnce(() => { throw new SlowGit(); });
    await f.succeed('Karte 1');
    expect(await asksAfter(f, 1)).toBe(true);
    expect(f.store.queueLaunchRetry(f.project.id)).toMatchObject(again);
    expect([await asksAfter(f, 10), await asksAfter(f, 10)]).toEqual([true, true]);
    expect(f.running()).toEqual(names(1, 2));
  }, TIME);

  it('asks soon again when Git falls silent another time', async () => {
    const f = await builtOn();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    computer.slow = onlyBeside;
    f.start();
    expect([await asksAfter(f, 10), await asksAfter(f, 30)]).toEqual([true, true]);
    computer.slow = nothing;
    expect(await asksAfter(f, 60)).toBe(true);
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: WAITING_FOR_CARDS });
    computer.slow = onlyBeside;
    f.queue.checkWaiting();
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: WAITING });
    expect([await asksAfter(f, 10), await asksAfter(f, 30)]).toEqual([true, true]);
    f.pause(); f.start();
    expect(await asksAfter(f, 10)).toBe(true);
  }, TIME);

  it('still tests a card that was finished before the pause', async () => {
    const tests: Array<() => void> = [];
    const f = board({ cards: 1, capacity: 2, check: () => new Promise<void>(end => { tests.push(end); }) });
    // Nothing but the number of cards tells now whether the queue takes several.
    setCardWorkspace(f.store, { projectId: f.project.id, cardId: f.id('Karte 1'), choice: { folder: 'project', baseRef: null } });
    setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
    f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
    f.start();
    await f.succeed('Karte 1');
    f.pause();
    tests[0]!();
    await new Promise(resolve => setTimeout(resolve, 20));
    computer.slow = everything;
    f.start();
    computer.slow = nothing;
    f.queue.checkWaiting();
    await vi.waitFor(() => expect(tests.length + Number(f.flowOf('Karte 1')!.queueHold !== undefined)).toBe(2), { timeout: 20_000 });
    expect(f.flowOf('Karte 1')!.queueHold).toBeUndefined();
  }, TIME);

  it('keeps the cards it had before a pause, and loses only one question on them', async () => {
    const f = board({ cards: 2, capacity: 3, steps: [{}, {}] });
    f.start();
    // The first step of both cards is over, and the second one cannot begin.
    const start = vi.spyOn(f.runner, 'start').mockImplementation(() => { throw new SlowGit(); });
    for (const title of names(1, 2)) await f.succeed(title);
    f.pause();
    start.mockClear();
    f.start();
    expect(start).toHaveBeenCalledTimes(1);
    expect(f.active()).toEqual(names(1, 2));
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: WAITING });
    start.mockRestore();
    f.queue.checkWaiting();
    await vi.waitFor(() => expect(f.running()).toEqual(names(1, 2)), { timeout: 20_000 });
  }, TIME);

  it('still takes a project without a commit for what it is', async () => {
    const f = board({ cards: 2, capacity: 4, git: false });
    computer.slow = everything;
    f.start();
    expect(f.starts).toEqual([]);
    computer.slow = nothing;
    f.queue.checkWaiting();
    await vi.waitFor(() => expect(f.running()).toEqual(names(1)), { timeout: 20_000 });
    expect(f.starts[0]!.folder).toBeNull();
  }, TIME);

  it('gives a person the true reason', () => {
    const f = board({ cards: 1, capacity: 4 });
    const route = { projectId: f.project.id, name: 'Automatik', workColumnId: f.columns[2]!.id, doneColumnId: f.columns[3]!.id, agentId: f.codex.id, model: null, effort: null };
    const missing = f.store.saveAgent({ name: 'Not installed', kind: 'custom', command: '/synthetic/not-installed', args: [], model: null, enabled: true });
    computer.slow = everything;
    // Saved without an answer, the route would stop at the first finished card.
    expect(() => f.store.saveQueueRoute(route)).toThrow(SLOW);
    expect(() => queueOutlook(f.store, f.project.id)).toThrow(SLOW);
    computer.slow = nothing;
    f.store.saveQueueRoute(route);
    expect(f.now().continueBlocked).toBe(true);
    f.start();
    const other = f.card('Karte 2'), runner = new SessionRunner(f.store, () => undefined, () => undefined);
    const start = () => runner.start({ cardId: other.id, agentId: missing.id, prompt: 'Synthetic', mode: 'one-shot', cols: 80, rows: 24 });
    computer.slow = everything;
    // Git has said by now that the project has a commit, so it does not hide what else is missing.
    expect(start).toThrow('not-installed');
    // For another branch nobody knows that yet.
    f.git(f.path, 'switch', '-q', '-c', 'another');
    expect(start).toThrow(SLOW);
  }, TIME);

  it('does not ask whether it may take several cards while it works on several', () => {
    const f = board({ cards: 2, capacity: 4 });
    f.start();
    computer.slow = everything;
    const { held } = computer;
    expect(queueKeepsAlone(f.store, f.project.id)).toBe(false);
    expect(queueTakesSeveral(f.store, f.project.id)).toBe(true);
    expect(computer.held).toBe(held);
  }, TIME);
});

describe('the runs of this computer while Git does not answer', () => {
  it('say that all places are taken without a question', () => {
    const f = board({ cards: 3, capacity: 2 });
    f.start();
    computer.slow = everything;
    const { lost } = computer;
    expect(deviceRunOverview(f.store)).toMatchObject({ running: [{ title: 'Karte 1' }, { title: 'Karte 2' }], waiting: [{ kind: 'queue', title: 'Karte 3', reason: 'project' }],
      projects: [{ effective: { value: 2, source: 'project' } }] });
    expect(computer.lost).toBe(lost);
  }, TIME);

  it('are still listed, and nobody asks again for the queue', async () => {
    const f = await builtOn(3);
    f.start();
    expect(f.running()).toEqual(names(3));
    computer.slow = everything;
    const queue = { kind: 'queue', title: 'Karte 2', reason: 'retry', detail: WAITING }, { lost } = computer;
    expect(deviceRunOverview(f.store)).toMatchObject({ running: [{ title: 'Karte 3' }], waiting: [queue], projects: [{ effective: { value: 2, source: 'project' } }] });
    expect(computer.lost).toBe(lost + 1);
    // Now the queue knows it too.
    f.queue.onBoardChanged(f.project.id);
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: WAITING });
    const { held } = computer;
    expect(deviceRunOverview(f.store).waiting).toMatchObject([queue]);
    expect(() => queueOutlook(f.store, f.project.id)).toThrow(SLOW);
    expect(computer.held).toBe(held);
  }, TIME);
});

describe('the manager while Git does not answer', () => {
  it('keeps new cards for later instead of leaving them to the person', async () => {
    const f = board({ cards: 1, capacity: 4 }), { db } = f.store, projectId = f.project.id, launched: CardStart[] = [];
    await runByHand(f, 'Karte 1', { own: true, commit: 'page.css' });
    let now = Date.now();
    const no = () => { throw new Error('Not here'); };
    const hands = new ManagerHands(f.store, { takesPoints: () => true, launch: input => { launched.push(input); return f.sessionOf('Karte 1'); }, complete: no, retry: no, stop: no, boardChanged: no }, () => now);
    const drafts = ['Impressum', 'Kontakt'].map(title => ({ because: f.id('Karte 1'), title, description: 'Es fehlt noch.', points: ['Es steht da.'] }));
    const { held } = computer;
    computer.slow = everything;
    for (const action of hands.plan(projectId, 'auto', [], [], drafts).actions) addAction(db, projectId, 1, action, new Date(now).toISOString());
    expect(hands.act(projectId, () => true)).toBe(false);
    expect(openActions(db, projectId)).toMatchObject([{ kind: 'card', cardId: f.id('Impressum') }, { kind: 'card', cardId: f.id('Kontakt') }]);
    // The manager looks twice a minute, and the app waits for each question.
    expect(computer.held).toBe(held + 1);
    now += 5 * 60_000;
    expect(hands.act(projectId, () => true)).toBe(false);
    expect(computer.held).toBe(held + 2);
    now += 60_000;
    hands.act(projectId, () => true);
    expect(computer.held).toBe(held + 2);
    computer.slow = nothing;
    now += 4 * 60_000;
    expect(hands.act(projectId, () => true)).toBe(true);
    expect(launched).toMatchObject([{ cardId: f.id('Impressum'), useWorktree: true }, { cardId: f.id('Kontakt'), useWorktree: true }]);
    expect(openActions(db, projectId)).toEqual([]);
  }, TIME);
});

/** The project uploads by itself what was adopted. Nothing leaves this folder. */
async function adopting() {
  const { root, path, store } = shop(), there = join(root, 'there.git'), sent: string[] = [], problems: GitUploadProblem[] = [];
  mkdirSync(there); git(there, 'init', '-q', '--bare', '-b', 'main');
  git(path, 'remote', 'add', 'origin', there); git(path, 'push', '-q', '-u', 'origin', 'main');
  // With such a setting only Git itself can say where an upload goes.
  git(path, 'config', `url.${there}.insteadOf`, there);
  const uploads = new GitUploads(store, () => undefined, { push: async (_repository, _target, commit) => { const problem = problems.shift(); if (problem) return problem; sent.push(commit); return null; } });
  uploading.push(uploads);
  await uploads.set(path, true, (await uploads.view(path)).target!.place);
  const save = (text: string) => { writeFileSync(join(path, 'app.txt'), text); git(path, 'commit', '-qam', 'Next'); return git(path, 'rev-parse', 'HEAD'); };
  const adopt = () => {
    const before = git(path, 'rev-parse', 'HEAD'), after = save('two\n');
    uploads.note(path, before, after);
    return after;
  };
  return { path, uploads, sent, problems, save, adopt };
}

describe('uploading what was adopted while Git does not answer', () => {
  it.each(['symbolic-ref', 'config --list', 'remote get-url', 'rev-parse --verify', 'hooks/pre-push'])('tries again after a minute (%s)', async (question) => {
    const { path, uploads, sent, adopt } = await adopting();
    computer.slow = asked => asked.includes(question);
    const adopted = adopt();
    await uploads.settled(path);
    computer.slow = nothing;
    expect(sent).toEqual([]);
    expect(await uploads.view(path)).toMatchObject({ problem: 'failed', waiting: true, nextAt: expect.any(String) });
    await uploads.tick(new Date(Date.now() + 61_000));
    await uploads.settled(path);
    expect(sent).toEqual([adopted]);
    expect(await uploads.view(path)).toMatchObject({ problem: null, waiting: false });
  }, TIME);

  it('does not take what is there already for work of the person', async () => {
    const { path, uploads, problems, save, adopt } = await adopting();
    problems.push('offline');
    adopt();
    await uploads.settled(path);
    // Somebody uploads it another way and goes on.
    git(path, 'push', '-q', 'origin', 'main');
    save('three\n');
    computer.slow = question => question.includes('merge-base');
    await expect(uploads.view(path)).rejects.toThrow(SLOW);
    computer.slow = nothing;
    expect(await uploads.view(path)).toMatchObject({ problem: null, waiting: false });
  }, TIME);

  it('leaves Git alone for a minute', async () => {
    const { uploads } = await adopting(), now = Date.now();
    computer.slow = everything;
    await uploads.tick(new Date(now));
    const { held } = computer;
    await uploads.tick(new Date(now + 5_000));
    expect(computer.held).toBe(held);
    await uploads.tick(new Date(now + 61_000));
    expect(computer.held).toBe(held + 1);
  }, TIME);
});

describe('new commits from the remote while Git does not answer', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 2, 1, 10, minute));

  it('are fetched some minutes later and not after an hour', async () => {
    const { root, store, projectId, repositoryId } = shop(), fetched: string[] = [];
    saveGitDefaults(store, { projectId, repositoryId, defaults: { ...gitDefaults(store, projectId).defaults, autoFetch: true } });
    for (const name of ['two', 'three']) { mkdirSync(join(root, name)); store.createProject({ name, path: join(root, name) }); }
    const schedule = new GitFetchSchedule(store, async (_store, id) => { fetched.push(id); return gitDefaults(store, id).fetch; });
    computer.slow = everything;
    const { held } = computer;
    await schedule.tick(at(0));
    // One folder may be slow by itself. After a second one the app does not wait for every other project as well.
    expect(computer.held).toBe(held + 2);
    await schedule.tick(at(1));
    expect(computer.held).toBe(held + 2);
    computer.slow = nothing;
    await schedule.tick(at(5));
    expect(fetched).toEqual([projectId]);
  }, TIME);

  it('are not said to have no remote', async () => {
    const { store, projectId } = shop();
    computer.slow = question => question.includes('config --list');
    await expect(fetchRemote(store, projectId)).rejects.toThrow(SLOW);
    computer.slow = nothing;
    expect(gitDefaults(store, projectId).fetch.problem).toBeNull();
  }, TIME);

  it('do not move a folder in which an agent may work', () => {
    const { store, path, projectId } = shop(), { id } = repositoryOf(path);
    const release = holdStart(store.db, { projectId, cardId: 'synthetic' });
    computer.slow = everything;
    expect(agentWorksIn(store, 'team', id)).toBe(true);
    release();
    expect(agentWorksIn(store, 'team', id)).toBe(false);
  });
});
