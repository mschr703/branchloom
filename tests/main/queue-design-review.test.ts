import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReviewAnswer } from '../../src/shared/design-review';
import { addAction, closeAction, openActions } from '../../src/main/manager-action-store';
import { beginReport } from '../../src/main/manager-watch-store';
import { mergeCardWorktree, reviewCardWorktree } from '../../src/main/git-worktree';
import { advanceAutomaticIntegrations, integrationQueue, setIntegrationPolicy } from '../../src/main/integration-queue';
import { markWaitingWorkflows } from '../../src/main/device-run-overview';
import { setIntegrationTestScript } from '../../src/main/integration-evidence';
import { cardRunGate, setCardRunDependencies, setProjectRunCapacity } from '../../src/main/parallel-runs';
import { testCompletedQueueCard } from '../../src/main/queue';
import { board, closeBoards, runByHand, type Board, type BoardOptions } from './queue-side-by-side-fixture';

vi.mock('../../src/main/cli', async original => ({ ...await original<typeof import('../../src/main/cli')>(), resolveExecutable: (name: string) => '/trusted/bin/' + name }));
afterEach(closeBoards);
const TIME = 60_000;
const names = (...numbers: number[]) => numbers.map(number => `Karte ${number}`);
const fits: ReviewAnswer = { verdict: 'fits', reason: 'Everything matches.', points: [] };
const improve: ReviewAnswer = { verdict: 'improve', reason: 'Hard to read.', points: [{ place: null, text: 'Use the text color.' }] };

async function reviewing(options: BoardOptions = {}): Promise<Board> {
  const f = board({ cards: 5, capacity: 2, ...options });
  await f.reviewsDesign();
  return f;
}
const withTest = (f: Board) => {
  setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
  f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
};
const started = (f: Board, count: number) => vi.waitFor(() => expect(f.reviewed).toHaveLength(count));
const answer = async (f: Board, value: ReviewAnswer) => {
  f.reviewed.at(-1)!.answer(value);
  await vi.waitFor(() => expect(f.store.db.prepare("SELECT 1 FROM design_reviews WHERE state = 'running'").get()).toBeUndefined());
};
const reviewedSlots = (f: Board, id: string) => markWaitingWorkflows(f.store.db, [f.store.workflow(id)])[0]!;
const corrections = (f: Board) => f.starts.filter(start => start.rework).map(start => start.title);

describe('a queue whose cards get a design review', () => {
  it('gives the free place to the review first and keeps the card until it has ended', async () => {
    const f = await reviewing();
    f.start();
    await f.succeed('Karte 1');
    expect(f.running()).toEqual(names(2));
    await started(f, 1);
    expect(f.reviewed[0]!.title).toBe('Karte 1');
    expect(f.running()).toEqual(names(2));
    expect(f.active()).toEqual(names(1, 2));
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: 'Wartet auf einen freien Platz in diesem Projekt.' });
    await answer(f, fits);
    expect(f.running()).toEqual(names(2, 3));
    expect(f.active()).toEqual(names(2, 3));
    expect(f.now()).toMatchObject({ completedCount: 1, pauseReason: null });
  }, TIME);

  it('lets the agent correct its card once before the next one starts', async () => {
    const f = await reviewing();
    f.start();
    await f.succeed('Karte 1'); await started(f, 1); await answer(f, improve);
    expect(f.running().sort()).toEqual(names(1, 2));
    expect(corrections(f)).toEqual(names(1));
    expect(f.active()).toEqual(names(1, 2));
    await f.succeed('Karte 1'); await started(f, 2);
    expect(f.reviewed[1]!.prompt).toContain('1. Use the text color.');
    expect(f.running()).toEqual(names(2));
    await answer(f, improve);
    expect(corrections(f)).toEqual(names(1));
    expect(f.running()).toEqual(names(2, 3));
  }, TIME);

  it('does not look at small things: a card without a visible change makes room at once', async () => {
    const f = await reviewing();
    f.start();
    await f.succeed('Karte 1', false);
    await vi.waitFor(() => expect(f.running()).toEqual(names(2, 3)));
    expect(f.reviewed).toEqual([]);
  }, TIME);

  it.each(['--assume-unchanged', '--skip-worktree'])('does not send an isolated change to automatic review after %s invalidates the closing scan', async flag => {
    const f = await reviewing({ cards: 3 });
    f.start();
    const session = f.sessionOf('Karte 1'), folder = session.worktreePath!;
    expect(f.store.db.prepare('SELECT git_scope, git_dirty FROM session_run_evidence WHERE session_id=?').get(session.id))
      .toEqual({ git_scope: 'card-worktree', git_dirty: 0 });
    f.git(folder, 'update-index', flag, 'package.json');
    writeFileSync(join(folder, 'package.json'), '{}');
    writeFileSync(join(folder, 'visible.txt'), 'Visible change');
    await f.succeed('Karte 1', false);
    expect(f.store.db.prepare('SELECT git_capture_state FROM session_finalizations WHERE session_id=?').pluck().get(session.id)).toBe('failed');
    await vi.waitFor(() => expect(f.running()).toEqual(names(2, 3)), { timeout: 10_000 });
    expect(f.reviewed).toEqual([]);
    expect(corrections(f)).toEqual([]);
  }, TIME);

  it('does not send an unverified correction to the automatic follow-up review', async () => {
    const f = await reviewing({ cards: 3 });
    f.start();
    await f.succeed('Karte 1'); await started(f, 1); await answer(f, improve);
    expect(corrections(f)).toEqual(names(1));
    const session = f.sessionOf('Karte 1'), folder = session.worktreePath!;
    f.git(folder, 'update-index', '--assume-unchanged', 'package.json');
    writeFileSync(join(folder, 'package.json'), '{}');
    writeFileSync(join(folder, 'correction.css'), 'body { color: currentColor; }');
    await f.succeed('Karte 1', false);
    expect(f.store.db.prepare('SELECT git_capture_state FROM session_finalizations WHERE session_id=?').pluck().get(session.id)).toBe('failed');
    await vi.waitFor(() => expect(f.running()).toEqual(names(2, 3)), { timeout: 10_000 });
    expect(f.reviewed).toHaveLength(1);
    expect(corrections(f)).toEqual(names(1));
  }, TIME);

  it('works the same with one card at a time', async () => {
    const f = await reviewing({ capacity: 1, cards: 2 });
    f.start();
    f.commit(f.path, 'one.txt', 'one');
    await f.succeed('Karte 1'); await started(f, 1);
    expect(f.running()).toEqual([]);
    await answer(f, improve);
    expect(corrections(f)).toEqual(names(1));
    f.commit(f.path, 'one.txt', 'better');
    await f.succeed('Karte 1'); await started(f, 2); await answer(f, fits);
    expect(f.running()).toEqual(names(2));
    expect(f.now()).toMatchObject({ state: 'running', completedCount: 1 });
  }, TIME);

  it('tests first, and once more after the corrections', async () => {
    const order: string[] = [];
    const f = await reviewing({ cards: 2, check: async (store, projectId, flow, cardId) => {
      order.push(`test ${store.card(cardId).title}`);
      await testCompletedQueueCard(store, projectId, flow, cardId);
    } });
    withTest(f); f.start();
    await f.succeed('Karte 1');
    expect(f.reviewed).toEqual([]);
    await started(f, 1);
    order.push('review');
    await answer(f, improve);
    expect(corrections(f)).toEqual(names(1));
    await f.succeed('Karte 1'); await started(f, 2);
    order.push('review');
    await answer(f, fits);
    await vi.waitFor(() => expect(f.active()).toEqual(names(2)));
    expect(order).toEqual(['test Karte 1', 'review', 'test Karte 1', 'review']);
    expect(f.flowOf('Karte 1')!.queueHold).toBeUndefined();
    expect(integrationQueue(f.store, f.project.id)).toMatchObject([{ cardId: f.id('Karte 1'), state: 'ready' }]);
  }, TIME);

  it('spends no review on a card whose test failed', async () => {
    const f = await reviewing({ check: async () => { throw new Error('Synthetic test failure'); } });
    withTest(f); f.start();
    await f.succeed('Karte 1');
    await vi.waitFor(() => expect(f.flowOf('Karte 1')!.queueHold).toBeDefined());
    expect(f.design.next(f.id('Karte 1'))).toBeNull();
    expect(f.reviewed).toEqual([]);
    expect(f.running()).toEqual(names(2, 3));
  }, TIME);

  it('sets the card aside when its corrections fail, and goes on', async () => {
    const f = await reviewing();
    f.start();
    await f.succeed('Karte 1'); await started(f, 1); await answer(f, improve);
    await f.fail('Karte 1');
    expect(f.flowOf('Karte 1')!.queueHold).toMatchObject({ reason: 'Das Nachbessern nach der Prüfung ist gescheitert. Die Punkte stehen an der Karte.' });
    expect(f.running()).toEqual(names(2, 3));
    expect(f.now().state).toBe('running');
  }, TIME);

  it('lets a waiting review of any card go before new cards', async () => {
    const f = await reviewing();
    f.store.createCard({ projectId: f.project.id, columnId: f.columns.at(-1)!.id, title: 'Von Hand' });
    await runByHand(f, 'Von Hand', { own: true, commit: 'hand.txt' });
    f.start();
    const session = f.sessionOf('Von Hand');
    f.design.ending(session); f.design.ended(session);
    expect(f.design.next(f.id('Von Hand'))).toBe('review');
    expect(f.running()).toEqual(names(1, 2));
    setProjectRunCapacity(f.store, { projectId: f.project.id, capacity: 3 });
    f.queue.onBoardChanged(f.project.id);
    expect(f.running()).toEqual(names(1, 2));
    await started(f, 1);
    await answer(f, fits);
    expect(f.running()).toEqual(names(1, 2, 3));
  }, TIME);

  it('takes the next free place when other cards began during the test', async () => {
    let tested = false;
    const f = await reviewing({ cards: 5, check: async (...input) => { await testCompletedQueueCard(...input); tested = true; } });
    withTest(f); f.start();
    await f.succeed('Karte 1');
    await vi.waitFor(() => expect(tested).toBe(true));
    expect(f.running()).toEqual(names(2, 3));
    expect(f.reviewed).toEqual([]);
    await f.fail('Karte 2');
    await started(f, 1);
    expect(f.reviewed[0]!.title).toBe('Karte 1');
    expect(f.running()).toEqual(names(3));
  }, TIME);

  it('stops a review and corrections with the queue. Only the review comes back by itself', async () => {
    const f = await reviewing({ cards: 1 });
    f.start();
    await f.succeed('Karte 1'); await started(f, 1);
    f.pause();
    await vi.waitFor(() => expect(f.store.db.prepare('SELECT state, problem FROM design_reviews').all()).toEqual([{ state: 'failed', problem: 'stopped' }]));
    f.start();
    await started(f, 2);
    await answer(f, improve);
    expect(f.running()).toEqual(names(1));
    f.pause();
    expect(f.running()).toEqual([]);
    f.start();
    expect(f.flowOf('Karte 1')!.queueHold).toMatchObject({ reason: expect.stringContaining('Nachbessern') });
    expect(corrections(f)).toEqual(names(1));
  }, TIME);

  it('looks at a card that was finished before the pause once the queue goes on', async () => {
    const f = await reviewing({ cards: 3 });
    f.start();
    f.store.db.prepare("UPDATE project_queues SET state = 'paused' WHERE project_id = ?").run(f.project.id);
    await f.succeed('Karte 1');
    expect(f.reviewed).toEqual([]);
    f.start();
    await started(f, 1);
  }, TIME);

  it.each([[true, names(1)], [false, []]] as const)('ends the corrections at the end time only when that was agreed: %s', async (agreed, stopped) => {
    const f = await reviewing();
    f.start({ runUntil: new Date(Date.now() + 30_000).toISOString(), ...(agreed && { requestStopAtDeadline: true as const }) });
    await f.succeed('Karte 1'); await started(f, 1); await answer(f, improve);
    vi.useFakeTimers({ now: Date.now() + 31_000, toFake: ['Date'] });
    try {
      f.queue.onBoardChanged(f.project.id);
      expect(f.state.stops.filter(title => title === 'Karte 1')).toEqual(stopped);
      expect(f.now().state).toBe('paused');
    } finally { vi.useRealTimers(); }
  }, TIME);

  it('ends a running review at the end time when that was agreed', async () => {
    const f = await reviewing();
    f.start({ runUntil: new Date(Date.now() + 30_000).toISOString(), requestStopAtDeadline: true });
    await f.succeed('Karte 1'); await started(f, 1);
    vi.useFakeTimers({ now: Date.now() + 31_000, toFake: ['Date'] });
    try { f.queue.onBoardChanged(f.project.id); } finally { vi.useRealTimers(); }
    await vi.waitFor(() => expect(f.store.db.prepare('SELECT state, problem FROM design_reviews').all()).toEqual([{ state: 'failed', problem: 'stopped' }]));
    expect(corrections(f)).toEqual([]);
  }, TIME);
});

describe('cards that build on a reviewed one', () => {
  const linked = async (options: BoardOptions = {}) => {
    const f = await reviewing({ cards: 2, ...options });
    setCardRunDependencies(f.store, { cardId: f.id('Karte 2'), prerequisiteCardIds: [f.id('Karte 1')] });
    return { f, gate: () => cardRunGate(f.store, f.id('Karte 2')) };
  };

  it('wait for the review and the corrections and trust the corrected result', async () => {
    const { f, gate } = await linked();
    f.start();
    await f.succeed('Karte 1');
    expect(gate()).toMatchObject({ canStart: false, dependencies: [{ status: 'blocked' }], blockers: ['Vorgänger „Karte 1“ – Das Design wird noch geprüft.'] });
    await started(f, 1);
    expect(gate()).toMatchObject({ canStart: false, runningCount: 1 });
    await answer(f, improve);
    expect(gate().blockers).toEqual(['Vorgänger „Karte 1“ – Nach der Prüfung wird noch nachgebessert.']);
    await f.succeed('Karte 1'); await started(f, 2); await answer(f, fits);
    expect(gate()).toMatchObject({ canStart: true, dependencies: [{ status: 'workflow' }] });
    expect(f.running()).toEqual([]);
    const { previewToken } = reviewCardWorktree(f.store, f.id('Karte 1'))!;
    mergeCardWorktree(f.store, { cardId: f.id('Karte 1'), previewToken, confirm: true });
    f.queue.onBoardChanged(f.project.id);
    expect(f.running()).toEqual(names(2));
  }, TIME);

  it('let a route that a person started wait and go on by itself', async () => {
    const { f, gate } = await linked();
    const route = (title: string) => {
      const { id } = f.store.createWorkflow({ projectId: f.project.id, name: title, cardIds: [f.id(title)], steps: f.template.steps });
      return { id, on: () => f.workflows.setState({ id, state: 'running' }), now: () => reviewedSlots(f, id) };
    };
    const first = route('Karte 1'), second = route('Karte 2');
    f.commit(f.path, 'one.txt', 'one');
    first.on();
    f.commit(f.path, 'one.txt', 'two');
    await f.succeed('Karte 1'); await started(f, 1);
    expect(gate()).toMatchObject({ waitsForReview: true, waitsForSlot: false });
    second.on();
    expect(second.now()).toMatchObject({ state: 'running', slotWait: 'review' });
    expect(f.running()).toEqual([]);
    await answer(f, fits);
    expect(f.running()).toEqual(names(2));
    expect(second.now().slotWait).toBeUndefined();
  }, TIME);

  it('trust a correction that the manager asked for in the same way', async () => {
    const f = board({ cards: 2, capacity: 2 });
    setCardRunDependencies(f.store, { cardId: f.id('Karte 2'), prerequisiteCardIds: [f.id('Karte 1')] });
    const gate = () => cardRunGate(f.store, f.id('Karte 2')), missing = [{ about: 'manager' as const, command: null, reason: 'Der Filter fehlt.', points: [{ place: null, text: 'Es gibt einen Filter.' }] }];
    f.start(); await f.succeed('Karte 1');
    expect(gate()).toMatchObject({ canStart: true, dependencies: [{ status: 'workflow' }] });
    f.queue.setState({ projectId: f.project.id, state: 'off' });
    const reportId = beginReport(f.store.db, f.project.id, 'plan', Date.now()), run = (points: typeof missing | null) => {
      const earlier = f.store.latestSession(f.id('Karte 1'))!;
      addAction(f.store.db, f.project.id, reportId, { kind: 'rework', cardId: earlier.cardId, sessionId: earlier.id, points }, new Date().toISOString());
      const started = f.runner.start({ cardId: earlier.cardId, agentId: earlier.agentId, mode: 'one-shot', useWorktree: true, ...(points && { rework: points }) });
      closeAction(f.store.db, openActions(f.store.db, f.project.id)[0]!.id, new Date().toISOString(), { run: started.id });
    };
    run(missing);
    expect(gate()).toMatchObject({ canStart: false, runningCount: 1 });
    await f.succeed('Karte 1');
    expect(gate()).toMatchObject({ canStart: true, dependencies: [{ status: 'workflow' }] });
    // A run without points is work of its own.
    run(null); await f.succeed('Karte 1');
    expect(gate()).toMatchObject({ canStart: false });
  }, TIME);

  it('do not trust corrections that failed, or that a later run replaced', async () => {
    const { f, gate } = await linked();
    f.start();
    await f.succeed('Karte 1'); await started(f, 1); await answer(f, improve);
    await f.fail('Karte 1');
    expect(gate()).toMatchObject({ canStart: false, dependencies: [{ status: 'blocked' }] });
    expect(gate().blockers).toEqual(['Vorgänger „Karte 1“ ist noch nicht fertig. Er braucht ein belegtes Ergebnis oder eine QA-Freigabe.']);
  }, TIME);
});

describe('taking finished cards over by itself', () => {
  it('waits until the design review of the card has ended', async () => {
    const f = await reviewing({ cards: 2, check: testCompletedQueueCard });
    withTest(f);
    setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
    f.start();
    await f.succeed('Karte 1'); await started(f, 1);
    const reason = () => integrationQueue(f.store, f.project.id)[0]!.reason;
    expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
    expect(reason()).toBeNull();
    await answer(f, fits);
    // Only now does it look further, and here an approval is still missing.
    advanceAutomaticIntegrations(f.store);
    expect(reason()).toEqual(expect.any(String));
  }, TIME);
});

describe('a queue whose tests somebody reads', () => {
  const HELD = 'SELECT reason FROM queue_run_holds';
  /** The script of the project passes as soon as somebody has fixed the work. */
  const fails = "const fs = require('fs'); if (!fs.existsSync('fixed.txt')) { console.error('expected 3, got 4'); process.exit(1); }";
  const failing = async (options: BoardOptions = {}, change = {}, script = fails) => {
    const f = board({ cards: 2, capacity: 2, check: testCompletedQueueCard, ...options });
    f.commit(f.path, 'check.cjs', script);
    f.commit(f.path, 'package.json', JSON.stringify({ name: 'synthetic', version: '1.0.0', scripts: { verify: 'node check.cjs' } }));
    await f.reviewsDesign(change);
    withTest(f); f.start();
    return f;
  };
  const fix = (f: Board, title: string) => f.commit(f.store.cardWorktree(f.id(title))?.path ?? f.path, 'fixed.txt', 'fixed');

  it('has the failed test read and corrected before it gives up on the card', async () => {
    const f = await failing();
    await f.succeed('Karte 1'); await started(f, 1);
    expect(f.reviewed[0]!.prompt).toContain('npm run verify');
    expect(f.reviewed[0]!.prompt).toContain('expected 3, got 4');
    expect(f.active()).toEqual(names(1, 2));
    expect(f.running()).toEqual(names(2));
    await answer(f, improve);
    expect(corrections(f)).toEqual(names(1));
    fix(f, 'Karte 1');
    await f.succeed('Karte 1'); await started(f, 2);
    // Now the test has passed, and the design gets its first look.
    expect(f.reviewed[1]!.prompt).not.toContain('expected 3, got 4');
    await answer(f, fits);
    await vi.waitFor(() => expect(f.active()).toEqual(names(2)));
    expect(f.store.db.prepare(HELD).all()).toEqual([]);
    expect(f.now()).toMatchObject({ state: 'running', completedCount: 1 });
  }, TIME);

  it('sets the card aside when the test still fails after that, and reads it only once', async () => {
    const f = await failing();
    await f.succeed('Karte 1'); await started(f, 1); await answer(f, improve);
    await f.succeed('Karte 1');
    await vi.waitFor(() => expect(f.active()).toEqual(names(2)));
    expect(f.store.db.prepare(HELD).pluck().all()).toEqual(['Automatischer Kartentest nicht bestanden: „npm run verify“ ist fehlgeschlagen. Was er geschrieben hat, steht an der Karte.']);
    expect(f.reviewed).toHaveLength(1);
    expect(corrections(f)).toEqual(names(1));
  }, TIME);

  it('sets the card aside when the failure does not come from it', async () => {
    const f = await failing();
    await f.succeed('Karte 1'); await started(f, 1); await answer(f, fits);
    await vi.waitFor(() => expect(f.active()).toEqual(names(2)));
    expect(f.store.db.prepare(HELD).pluck().all()).toEqual([expect.stringContaining('Der automatische npm-Test')]);
    expect(corrections(f)).toEqual([]);
  }, TIME);

  it('works the same with one card at a time', async () => {
    const f = await failing({ capacity: 1, steps: [{ useWorktree: true }] });
    await f.succeed('Karte 1'); await started(f, 1);
    expect(f.now()).toMatchObject({ state: 'running' });
    await answer(f, improve);
    fix(f, 'Karte 1');
    await f.succeed('Karte 1'); await started(f, 2); await answer(f, fits);
    await vi.waitFor(() => expect(f.running()).toEqual(names(2)));
  }, TIME);

  it('sets the card aside at once when nobody is to read failed tests', async () => {
    const f = await failing({}, { testReview: 'off' });
    await f.succeed('Karte 1');
    await vi.waitFor(() => expect(f.active()).toEqual(names(2)));
    expect(f.reviewed).toEqual([]);
  }, TIME);

  it('gives up on a card that changes while its test runs, instead of testing it for ever', async () => {
    // The script writes into the folder of the card, which is the only one besides the project and its own.
    const f = await failing({ capacity: 1, steps: [{ useWorktree: true }] }, {}, `const fs = require('fs'), path = require('path');
      const folders = require('child_process').execFileSync('git', ['worktree', 'list', '--porcelain'], { encoding: 'utf8' }).split(/\\r?\\n/).filter(line => line.startsWith('worktree ')).map(line => line.slice(9));
      for (const folder of folders.slice(1)) if (fs.realpathSync(folder) !== fs.realpathSync('.')) fs.appendFileSync(path.join(folder, 'late.txt'), 'late'); process.exit(1);`);
    await f.succeed('Karte 1');
    // With one card at a time the queue waits for the person.
    await vi.waitFor(() => expect(f.now()).toMatchObject({ state: 'paused',
      pauseReason: 'Automatischer Kartentest angehalten: Das Ergebnis von „npm run verify“ gilt nicht. Während der Test lief, haben sich Dateien, die Karte oder das Projekt geändert. Test- und Git-Stand prüfen; Queue bewusst fortsetzen.' }));
    expect(readFileSync(join(f.store.cardWorktree(f.id('Karte 1'))!.path, 'late.txt'), 'utf8')).toBe('late');
    expect(f.reviewed).toEqual([]);
  }, TIME);

  it('does not take an older failed test for the one that could not even begin', async () => {
    const f = await failing();
    await f.succeed('Karte 1'); await started(f, 1); await answer(f, fits);
    await vi.waitFor(() => expect(f.active()).toEqual(names(2)));
    fix(f, 'Karte 1');
    expect(f.design.helps(f.id('Karte 1'))).toBe(false);
    expect(f.reviewed).toHaveLength(1);
  }, TIME);

  it('keeps the card while the look at it waits for a free place', async () => {
    const f = await failing({ cards: 4 });
    await f.succeed('Karte 1');
    await vi.waitFor(() => expect(f.design.repairs(f.id('Karte 1'))).toBe(true));
    // Another card began during the test.
    expect(f.running()).toEqual(names(2, 3));
    expect(f.active()).toEqual(names(1, 2, 3));
    expect(f.reviewed).toEqual([]);
    await f.fail('Karte 2'); await started(f, 1);
    expect(f.reviewed[0]!.title).toBe('Karte 1');
    expect(f.running()).toEqual(names(3));
  }, TIME);

  it('corrects nothing when the person stops the queue meanwhile', async () => {
    const f = await failing();
    await f.succeed('Karte 1'); await started(f, 1);
    f.pause();
    await vi.waitFor(() => expect(f.store.db.prepare("SELECT 1 FROM design_reviews WHERE state = 'running'").get()).toBeUndefined());
    expect(f.store.db.prepare("SELECT state, problem FROM design_reviews WHERE kind = 'test'").all()).toEqual([{ state: 'failed', problem: 'stopped' }]);
    expect(corrections(f)).toEqual([]);
    expect(f.now().state).toBe('paused');
  }, TIME);
});

describe('a queue whose cards get a test of their own', () => {
  const tested = async (options: BoardOptions = {}) => {
    const f = board({ cards: 3, capacity: 2, ...options });
    setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
    await f.testsCards();
    return f;
  };
  const testing = (f: Board, count: number) => vi.waitFor(() => expect(f.tested).toHaveLength(count));

  it('keeps the card until its test has passed', async () => {
    const f = await tested();
    f.start();
    await f.succeed('Karte 1'); await testing(f, 1);
    expect(f.active()).toEqual(names(1, 2));
    expect(f.running()).toEqual(names(2));
    f.tested[0]!.end(0);
    await vi.waitFor(() => expect(f.running()).toEqual(names(2, 3)));
    expect(f.now().completedCount).toBe(1);
  }, TIME);

  it('sets a card aside whose test failed, and goes on with the others', async () => {
    const f = await tested();
    f.start();
    await f.succeed('Karte 1'); await testing(f, 1);
    f.tested[0]!.end(1);
    await vi.waitFor(() => expect(f.running()).toEqual(names(2, 3)));
    expect(f.now()).toMatchObject({ state: 'running', completedCount: 0 });
    expect(f.store.db.prepare('SELECT reason FROM queue_run_holds').pluck().all()).toEqual(['Der Test dieser Karte ist fehlgeschlagen. Was er geschrieben hat, steht an der Karte.']);
  }, TIME);

  it('stops with one card at a time, and goes on with the next card', async () => {
    const f = await tested({ capacity: 1, cards: 2 });
    f.start();
    f.commit(f.path, 'one.js', 'one');
    await f.succeed('Karte 1'); await testing(f, 1);
    f.tested[0]!.end(1);
    await vi.waitFor(() => expect(f.now()).toMatchObject({ state: 'paused', pauseReason: expect.stringContaining('Der Test dieser Karte ist fehlgeschlagen.') }));
    f.start();
    await vi.waitFor(() => expect(f.running()).toEqual(names(2)));
    expect(f.tested).toHaveLength(1);
  }, TIME);

  it('leaves the test to the queue where that one tests its cards itself', async () => {
    const f = await tested();
    f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
    f.start();
    await f.succeed('Karte 1');
    // Its place is free during the test of the queue already. The card leaves the queue only after everything.
    await vi.waitFor(() => expect(f.active()).toEqual(names(2, 3)));
    expect(f.tested).toEqual([]);
  }, TIME);

  it('ends the test when the person stops the queue', async () => {
    const f = await tested();
    f.start();
    await f.succeed('Karte 1'); await testing(f, 1);
    f.pause();
    await vi.waitFor(() => expect(f.store.db.prepare('SELECT state, problem FROM card_test_runs').all()).toEqual([{ state: 'none', problem: 'stopped' }]));
    f.start();
    await testing(f, 2);
  }, TIME);
});
