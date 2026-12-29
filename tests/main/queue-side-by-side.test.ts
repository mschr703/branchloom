import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveCardWorkspace } from '../../src/main/card-workspace';
import { cardRunGate, reserveCardSession, setCardRunDependencies, setProjectRunCapacity } from '../../src/main/parallel-runs';
import { ensureCardWorktree, mergeCardWorktree, reviewCardWorktree } from '../../src/main/git-worktree';
import { SessionRunner } from '../../src/main/cli';
import { setIntegrationTestScript } from '../../src/main/integration-evidence';
import { setDeviceRunLimit } from '../../src/main/device-runs';
import { phaseRules, setPhaseRules } from '../../src/main/phase-rules';
import { queueWidth } from '../../src/main/queue-width';
import { confirmTaskRevision } from '../../src/main/task-revisions';
import { board, closeBoards, finishByHand } from './queue-side-by-side-fixture';

afterEach(closeBoards);
const names = (...numbers: number[]) => numbers.map(number => `Karte ${number}`);
const TIME = 60_000;

describe('a queue that keeps several cards running', () => {
  it('takes as many cards as the project allows, each in its own folder, and the next one as soon as one is finished', async () => {
    const f = board({ cards: 10, capacity: 4 });
    f.start();
    expect(f.running()).toEqual(names(1, 2, 3, 4));
    expect(f.active()).toEqual(names(1, 2, 3, 4));
    expect(new Set(f.starts.map(start => start.folder)).size).toBe(4);
    expect(f.starts.every(start => start.folder)).toBe(true);
    await f.succeed('Karte 2');
    expect(f.running()).toEqual(names(1, 3, 4, 5));
    let most = 0;
    while (f.running().length) { most = Math.max(most, f.running().length); await f.succeed(f.running()[0]!); }
    expect(most).toBe(4);
    expect(f.starts.map(start => start.title)).toEqual(names(1, 2, 3, 4, 5, 6, 7, 8, 9, 10));
    expect(f.now()).toMatchObject({ state: 'running', activeWorkflowId: null, activeWorkflowIds: [], completedCount: 10, pauseReason: null });
  }, TIME);

  it('takes four cards at a time when nobody has set a number', () => {
    const f = board({ cards: 5 });
    f.start();
    expect(f.running()).toEqual(names(1, 2, 3, 4));
  }, TIME);

  it('works on one card at a time and in the project folder when the project is set to one', async () => {
    const f = board({ cards: 2, capacity: 1 });
    f.start();
    expect(f.running()).toEqual(names(1));
    expect(f.starts[0]!.folder).toBeNull();
    const plain = board({ cards: 1, capacity: 1, git: false });
    expect(queueWidth(plain.store, plain.project.id)).toEqual({ cards: 1, set: 1, reason: null });
    await f.succeed('Karte 1');
    expect(f.running()).toEqual(names(2));
  }, TIME);

  it('stays with one card at a time in a project without a Git commit', () => {
    const f = board({ cards: 2, capacity: 4, git: false });
    expect(queueWidth(f.store, f.project.id)).toEqual({ cards: 1, set: 4, reason: 'no-git' });
    f.start();
    expect(f.running()).toEqual(names(1));
    expect(f.starts[0]!.folder).toBeNull();
  }, TIME);

  it('stays with one card at a time while finished cards are taken over without a review', () => {
    const f = board({ cards: 2, capacity: 4 });
    expect(queueWidth(f.store, f.project.id)).toEqual({ cards: 4, set: 4, reason: null });
    f.store.saveProjectQueue({ projectId: f.project.id, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
    f.store.db.prepare('UPDATE project_queues SET auto_integrate_unreviewed = 1 WHERE project_id = ?').run(f.project.id);
    expect(queueWidth(f.store, f.project.id)).toEqual({ cards: 1, set: 4, reason: 'integrates' });
  }, TIME);

  it('counts an agent that a person started, and leaves the rest of the places to the queue', async () => {
    const f = board({ cards: 6, capacity: 4 });
    const own = f.card('Von Hand');
    reserveCardSession(f.store, { cardId: own.id, agentId: f.codex.id, worktreePath: ensureCardWorktree(f.store, own.id).path });
    f.start();
    expect(f.running().filter(title => title !== 'Von Hand')).toEqual(names(1, 2, 3));
    const session = f.store.finishSession(f.sessionOf('Von Hand').id, 'stopped', null);
    f.workflows.onSessionFinished(session); f.queue.onSessionFinished(session);
    expect(f.running()).toEqual(names(1, 2, 3, 4));
  }, TIME);

  it('counts such an agent together with a card that still waits for its release', () => {
    const f = board({ cards: 3, capacity: 2, steps: [{ requireApproval: true }] });
    const own = f.card('Von Hand');
    reserveCardSession(f.store, { cardId: own.id, agentId: f.codex.id, worktreePath: ensureCardWorktree(f.store, own.id).path });
    f.start();
    expect(f.active()).toEqual(names(1));
  }, TIME);

  it('takes more or fewer cards when the number changes while it runs, and stops nothing', async () => {
    const f = board({ cards: 8, capacity: 2 });
    f.start();
    expect(f.running()).toEqual(names(1, 2));
    setProjectRunCapacity(f.store, { projectId: f.project.id, capacity: 4 });
    f.queue.onBoardChanged(f.project.id);
    expect(f.running()).toEqual(names(1, 2, 3, 4));
    setProjectRunCapacity(f.store, { projectId: f.project.id, capacity: 1 });
    f.queue.onBoardChanged(f.project.id);
    expect(f.running()).toEqual(names(1, 2, 3, 4));
    for (const title of names(1, 2, 3)) await f.succeed(title);
    expect(f.running()).toEqual(names(4));
    expect(f.now().state).toBe('running');
    await f.succeed('Karte 4');
    expect(f.running()).toEqual(names(5));
  }, TIME);

  it('waits in line when this device is full and goes on when a place is free', () => {
    const f = board({ cards: 4, capacity: 4 });
    setDeviceRunLimit(f.store.db, 2);
    f.start();
    expect(f.running()).toEqual(names(1, 2));
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: 'Wartet auf einen freien Platz auf diesem Gerät.' });
    setDeviceRunLimit(f.store.db, 3);
    f.queue.resumeWaiting();
    expect(f.running()).toEqual(names(1, 2, 3));
  }, TIME);

  it('follows the route of every card and keeps its place between two steps', async () => {
    const f = board({ cards: 4, capacity: 2, steps: [{}, {}] });
    f.start();
    await f.succeed('Karte 1');
    expect(f.running()).toEqual(names(1, 2));
    expect(f.flowOf('Karte 1')).toMatchObject({ state: 'running', currentStep: 1 });
    await f.succeed('Karte 1');
    expect(f.running()).toEqual(names(2, 3));
  }, TIME);
});

describe('cards that wait for others', () => {
  it('are left where they are and are taken once a person releases them', async () => {
    const f = board({ cards: 5, capacity: 3 });
    const before = f.card('Vorarbeit');
    f.store.moveCard({ id: before.id, columnId: f.columns[1]!.id });
    setCardRunDependencies(f.store, { cardId: f.id('Karte 2'), prerequisiteCardIds: [before.id] });
    f.start();
    expect(f.running()).toEqual(names(1, 3, 4));
    expect(f.column('Karte 2')).toBe('To Do');
    expect(f.flowOf('Karte 2')).toBeNull();
    await f.succeed('Karte 1'); await f.succeed('Karte 3'); await f.succeed('Karte 4'); await f.succeed('Karte 5');
    expect(f.running()).toEqual([]);
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: 'Die übrigen Karten warten auf andere Karten.' });
    finishByHand(f, 'Vorarbeit', 'Karte 2');
    f.queue.onBoardChanged(f.project.id);
    expect(f.running()).toEqual(names(2));
    expect(f.now().pauseReason).toBeNull();
  }, TIME);

  it('do not stop a queue that takes one card at a time either', async () => {
    const f = board({ cards: 3, capacity: 1 });
    setCardRunDependencies(f.store, { cardId: f.id('Karte 1'), prerequisiteCardIds: [f.id('Karte 3')] });
    f.start();
    expect(f.running()).toEqual(names(2));
    await f.succeed('Karte 2');
    expect(f.running()).toEqual(names(3));
    await f.succeed('Karte 3');
    expect(f.running()).toEqual(names(1));
  }, TIME);

  it('wait until the code of their predecessor is part of the project, then start with it', async () => {
    const f = board({ cards: 3, capacity: 2 });
    setCardRunDependencies(f.store, { cardId: f.id('Karte 2'), prerequisiteCardIds: [f.id('Karte 1')] });
    f.start();
    expect(f.running()).toEqual(names(1, 3));
    await f.succeed('Karte 1'); await f.succeed('Karte 3');
    expect(cardRunGate(f.store, f.id('Karte 2')).dependencies[0]!.status).toBe('workflow');
    expect(f.running()).toEqual([]);
    expect(f.now().state).toBe('running');
    const review = reviewCardWorktree(f.store, f.id('Karte 1'))!;
    mergeCardWorktree(f.store, { cardId: f.id('Karte 1'), previewToken: review.previewToken, confirm: true });
    f.queue.onBoardChanged(f.project.id);
    expect(f.running()).toEqual(names(2));
    expect(f.git(f.store.cardWorktree(f.id('Karte 2'))!.path, 'merge-base', 'HEAD', review.sourceHead)).toBe(review.sourceHead);
  }, TIME);
});

describe('a card that needs a person', () => {
  it('is set aside with its reason when its agent fails, and the others go on', async () => {
    const f = board({ cards: 6, capacity: 3 });
    f.start();
    await f.fail('Karte 2');
    expect(f.running()).toEqual(names(1, 3, 4));
    expect(f.active()).toEqual(names(1, 3, 4));
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: null });
    expect(f.flowOf('Karte 2')).toMatchObject({ state: 'paused', pauseReason: 'review', queueHold: { reason: expect.stringContaining('Agentenlauf prüfen') } });
    expect(f.flowOf('Karte 2')!.queueSkip).toBeUndefined();
  }, TIME);

  it('is no longer set aside once the person continued it, also while the queue is paused', async () => {
    const f = board({ cards: 3, capacity: 2 });
    f.start();
    await f.fail('Karte 1');
    f.pause();
    f.workflows.setState({ id: f.flowOf('Karte 1')!.id, state: 'running' });
    expect(f.flowOf('Karte 1')!.queueHold).toBeUndefined();
    await f.succeed('Karte 1');
    expect(f.flowOf('Karte 1')!.queueHold).toBeUndefined();
    expect(f.now()).toMatchObject({ state: 'paused', completedCount: 1 });
  }, TIME);

  it('is set aside when it cannot start at all, and the others go on', async () => {
    const f = board({ cards: 4, capacity: 2 });
    f.state.refuses = 'Karte 2';
    f.start();
    expect(f.running()).toEqual(names(1, 3));
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: null });
    expect(f.flowOf('Karte 2')).toMatchObject({ state: 'paused', queueHold: { reason: expect.stringContaining('Synthetic refusal') } });
  }, TIME);

  it('takes its place again when the person continues it', async () => {
    const f = board({ cards: 6, capacity: 3 });
    f.start();
    await f.fail('Karte 2');
    f.workflows.setState({ id: f.flowOf('Karte 2')!.id, state: 'running' });
    f.queue.onBoardChanged(f.project.id);
    expect(f.running()).toEqual(names(1, 3, 4));
    expect(f.active()).toEqual(names(1, 3, 4, 2));
    expect(f.flowOf('Karte 2')!.queueHold).toBeUndefined();
    await f.succeed('Karte 1');
    expect(f.running().sort()).toEqual(names(2, 3, 4));
    await f.succeed('Karte 2');
    expect(f.running().sort()).toEqual(names(3, 4, 5));
  }, TIME);

  it('frees its place while it waits for the review at the end of its route', async () => {
    const f = board({ cards: 5, capacity: 2, steps: [{}, { agentId: null }] });
    f.start();
    await f.succeed('Karte 1'); await f.succeed('Karte 2');
    expect(f.running()).toEqual(names(3, 4));
    expect(f.flowOf('Karte 1')).toMatchObject({ state: 'paused', pauseReason: 'manual', currentStep: 1 });
    f.workflows.setState({ id: f.flowOf('Karte 1')!.id, state: 'running' });
    f.queue.onBoardChanged(f.project.id);
    expect(f.flowOf('Karte 1')).toMatchObject({ state: 'done' });
    expect(f.flowOf('Karte 1')!.queueHold).toBeUndefined();
    expect(f.running()).toEqual(names(3, 4));
    expect(f.now().completedCount).toBe(1);
  }, TIME);

  it('is no failure while it waits for that review, however many cards do', async () => {
    const f = board({ cards: 6, capacity: 2, steps: [{}, { agentId: null }] });
    f.start();
    for (const title of names(1, 2, 3, 4)) await f.succeed(title);
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: null });
    expect(f.running()).toEqual(names(5, 6));
  }, TIME);

  it('lets its agent finish when the person changed the task meanwhile, and is set aside then', async () => {
    const f = board({ cards: 4, capacity: 2 });
    f.start();
    const revision = f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(f.id('Karte 1')) as number;
    confirmTaskRevision(f.store, { projectId: f.project.id, cardId: f.id('Karte 1'), title: 'Karte 1', description: 'Another task', reason: 'Changed plan', expectedContentRevision: revision });
    f.queue.onBoardChanged(f.project.id);
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: null });
    expect(f.running()).toEqual(names(1, 2));
    expect(f.state.stops).toEqual([]);
    await f.succeed('Karte 1');
    expect(f.flowOf('Karte 1')).toMatchObject({ state: 'paused', queueHold: { reason: expect.any(String) } });
    expect(f.running()).toEqual(names(2, 3));
  }, TIME);

  it('keeps its place before its first agent was released, so that not every card is taken at once', async () => {
    const f = board({ cards: 6, capacity: 2, steps: [{ requireApproval: true }] });
    f.start();
    expect(f.active()).toEqual(names(1, 2));
    expect(f.running()).toEqual([]);
    expect(f.flowOf('Karte 3')).toBeNull();
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: 'Die begonnenen Karten warten auf deine Freigabe.' });
    f.workflows.setState({ id: f.flowOf('Karte 2')!.id, state: 'running' });
    f.queue.onBoardChanged(f.project.id);
    expect(f.running()).toEqual(names(2));
    await f.succeed('Karte 2');
    expect(f.active()).toEqual(names(1, 3));
  }, TIME);

  it('is the only one to stop when a person pauses it', () => {
    const f = board({ cards: 4, capacity: 2 });
    f.start();
    f.queue.pauseCard(f.flowOf('Karte 1')!.id);
    expect(f.state.stops).toEqual(names(1));
    expect(f.running()).toEqual(names(2, 3));
    expect(f.now().state).toBe('running');
    expect(f.flowOf('Karte 1')).toMatchObject({ state: 'paused', queueHold: { reason: expect.any(String) } });
  }, TIME);

  it('pauses the queue after three failed cards in a row, whatever their errors were', async () => {
    const f = board({ cards: 9, capacity: 3 });
    f.start();
    await f.fail('Karte 1'); await f.fail('Karte 2');
    expect(f.now().state).toBe('running');
    await f.fail('Karte 3');
    expect(f.now()).toMatchObject({ state: 'paused', pauseReason: expect.stringContaining('Drei Karten nacheinander') });
    expect(f.running()).toEqual(names(4, 5));
    expect(f.flowOf('Karte 6')).toBeNull();
  }, TIME);

  it('names the error when three cards ended with the same one, although others were running meanwhile', async () => {
    const f = board({ cards: 9, capacity: 2 });
    f.start();
    for (const title of names(1, 2, 3)) await f.fail(title, 'Error: synthetic connection refused\n');
    expect(f.now()).toMatchObject({ state: 'paused', pauseReason: expect.stringContaining('demselben Fehler') });
    expect(f.now().pauseReason).toContain('Error: synthetic connection refused');
  }, TIME);

  it('starts to count again when the person starts the queue again', async () => {
    const f = board({ cards: 8, capacity: 2 });
    f.start();
    await f.fail('Karte 1'); await f.fail('Karte 2'); await f.fail('Karte 3');
    expect(f.now().state).toBe('paused');
    f.start();
    await f.fail('Karte 4');
    expect(f.now().state).toBe('running');
    expect(f.running()).toEqual(names(5, 6));
  }, TIME);

  it('starts to count again after a finished card', async () => {
    const f = board({ cards: 9, capacity: 3 });
    f.start();
    await f.fail('Karte 1'); await f.fail('Karte 2'); await f.succeed('Karte 3'); await f.fail('Karte 4'); await f.fail('Karte 5');
    expect(f.now().state).toBe('running');
    expect(f.running()).toEqual(names(6, 7, 8));
  }, TIME);

  it('can be put away for good while the queue goes on', async () => {
    const f = board({ cards: 4, capacity: 2 });
    f.start();
    await f.fail('Karte 1');
    f.store.skipQueuedCard({ projectId: f.project.id, workflowId: f.flowOf('Karte 1')!.id, reason: 'Nicht mehr nötig' });
    expect(f.flowOf('Karte 1')).toMatchObject({ queueSkip: { reason: 'Nicht mehr nötig' } });
    expect(f.flowOf('Karte 1')!.queueHold).toBeUndefined();
    expect(f.active()).toEqual(names(2, 3));
    expect(() => f.store.skipQueuedCard({ projectId: f.project.id, workflowId: f.flowOf('Karte 2')!.id, reason: 'Läuft noch' })).toThrow();
  }, TIME);
});

describe('pause, restart and end time with several cards', () => {
  it('stops every agent of the queue on a pause and takes the next cards after it, without repeating a run', async () => {
    const f = board({ cards: 6, capacity: 2 });
    f.start();
    f.pause();
    expect(f.state.stops).toEqual(names(1, 2));
    expect(f.now()).toMatchObject({ state: 'paused' });
    expect(f.active()).toEqual(names(1, 2));
    f.start();
    expect(f.running()).toEqual(names(3, 4));
    expect(f.starts).toHaveLength(4);
    expect(f.flowOf('Karte 1')).toMatchObject({ state: 'paused', queueHold: { reason: expect.any(String) } });
  }, TIME);

  it('releases no step on its own when the person starts it again', () => {
    const f = board({ cards: 3, capacity: 2, steps: [{ requireApproval: true }] });
    f.start();
    f.pause();
    f.start();
    expect(f.running()).toEqual([]);
    expect(f.active()).toEqual(names(1, 2));
    expect(f.flowOf('Karte 1')).toMatchObject({ state: 'paused', pauseReason: 'approval' });
  }, TIME);

  it('releases the steps of every card when that was agreed for this start, and not only those of the first', async () => {
    const f = board({ cards: 4, capacity: 2, steps: [{ requireApproval: true }] });
    f.store.setQueueAutoApproveRouteSteps({ projectId: f.project.id, enabled: true, confirm: true });
    f.start({ runUntil: new Date(Date.now() + 60_000).toISOString() });
    expect(f.running()).toEqual(names(1, 2));
    await f.succeed('Karte 2');
    expect(f.running()).toEqual(names(1, 3));
  }, TIME);

  it('counts a card that the person continued during the pause', () => {
    const f = board({ cards: 6, capacity: 2 });
    f.start();
    f.pause();
    f.workflows.setState({ id: f.flowOf('Karte 1')!.id, state: 'running' });
    f.start();
    expect(f.running().sort()).toEqual(names(1, 3));
  }, TIME);

  it('stays paused after the app was closed and remembers every card', () => {
    const f = board({ cards: 6, capacity: 3 });
    f.start();
    f.reopen();
    expect(f.now()).toMatchObject({ state: 'paused', pauseReason: 'Branchloom wurde neu gestartet. Sieh dir die begonnenen Karten an und schalte die Automatik dann wieder ein.' });
    expect(f.active()).toEqual(names(1, 2, 3));
    expect(f.running()).toEqual([]);
    f.start();
    expect(f.running()).toEqual(names(4, 5, 6));
    expect(names(1, 2, 3).every(title => f.flowOf(title)!.queueHold)).toBe(true);
  }, TIME);

  it('lets every card finish its step at the end time and starts nothing more', async () => {
    const f = board({ cards: 5, capacity: 2, steps: [{}, {}] });
    f.start({ runUntil: new Date(Date.now() + 60_000).toISOString() });
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ['Date'] });
    try {
      f.queue.onBoardChanged(f.project.id);
      expect(f.now()).toMatchObject({ state: 'paused', pauseReason: expect.stringContaining('Endzeit') });
      expect(f.running()).toEqual(names(1, 2));
      expect(f.state.stops).toEqual([]);
      await f.succeed('Karte 1');
      expect(f.running()).toEqual(names(2));
      expect(f.flowOf('Karte 1')).toMatchObject({ state: 'paused' });
      // A new start goes on with the next step of the one and with the agent of the other. It repeats nothing.
      f.start({ runUntil: null });
      expect(f.running().sort()).toEqual(names(1, 2));
      expect(f.starts.map(start => start.title)).toEqual(names(1, 2, 1));
      expect(f.flowOf('Karte 2')).toMatchObject({ state: 'running', currentStep: 0 });
      expect(f.flowOf('Karte 1')).toMatchObject({ state: 'running', currentStep: 1 });
    } finally { vi.useRealTimers(); }
  }, TIME);

  it('stops each of its own agents at the end time when that was agreed, and none that a person started', () => {
    const f = board({ cards: 5, capacity: 3 });
    const own = f.card('Von Hand');
    f.start({ runUntil: new Date(Date.now() + 60_000).toISOString(), requestStopAtDeadline: true });
    expect(f.running()).toEqual(names(1, 2, 3));
    setProjectRunCapacity(f.store, { projectId: f.project.id, capacity: 4 });
    reserveCardSession(f.store, { cardId: own.id, agentId: f.codex.id, worktreePath: ensureCardWorktree(f.store, own.id).path });
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ['Date'] });
    try {
      f.queue.onBoardChanged(f.project.id);
      expect(f.state.stops).toEqual(names(1, 2, 3));
      expect(f.running()).toEqual(['Von Hand']);
      expect(f.now().state).toBe('paused');
    } finally { vi.useRealTimers(); }
  }, TIME);

  it('agrees to such a stop again only when no card from before the pause goes on', () => {
    const agreed = () => ({ runUntil: new Date(Date.now() + 60_000).toISOString(), requestStopAtDeadline: true as const });
    const f = board({ cards: 6, capacity: 2 });
    f.start(agreed());
    f.pause();
    f.start(agreed());
    expect(f.running()).toEqual(names(3, 4));
    expect(f.now().requestStopAtDeadline).toBe(true);
    const waiting = board({ cards: 3, capacity: 2, steps: [{ requireApproval: true }] });
    waiting.start();
    waiting.pause();
    expect(() => waiting.start(agreed())).toThrow('A stop request requires a new time-limited local queue activation.');
    expect(waiting.now().state).toBe('paused');
  }, TIME);

  it('forgets a card at the end time that is no longer one of the queue', () => {
    const f = board({ cards: 3, capacity: 2 });
    f.start({ runUntil: new Date(Date.now() + 60_000).toISOString() });
    f.store.db.prepare('DELETE FROM queue_runs WHERE card_id = ?').run(f.id('Karte 1'));
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ['Date'] });
    try {
      f.queue.onBoardChanged(f.project.id);
      expect(f.now().state).toBe('paused');
      expect(f.active()).toEqual(names(2));
    } finally { vi.useRealTimers(); }
  }, TIME);

  it('keeps the other cards while the start of one is tried again', () => {
    vi.useFakeTimers();
    const f = board({ cards: 5, capacity: 2 });
    try {
      f.start();
      f.state.spawnFails = true;
      setProjectRunCapacity(f.store, { projectId: f.project.id, capacity: 4 });
      f.queue.onBoardChanged(f.project.id);
      expect(f.active()).toEqual(names(1, 2, 3));
      expect(f.running()).toEqual(names(1, 2));
      expect(f.now()).toMatchObject({ state: 'running', pauseReason: expect.stringContaining('CLI-Start vor Prozessbeginn fehlgeschlagen') });
      f.state.spawnFails = false;
      vi.advanceTimersByTime(5_000);
      expect(f.running()).toEqual(names(1, 2, 3, 4));
      expect(f.active()).toEqual(names(1, 2, 3, 4));
      expect(f.now()).toMatchObject({ state: 'running', pauseReason: null });
    } finally { vi.useRealTimers(); }
  }, TIME);
});

describe('a card whose start is tried again', () => {
  it('no longer holds up the others once a person has paused it', () => {
    vi.useFakeTimers();
    const f = board({ cards: 5, capacity: 2 });
    try {
      f.start();
      f.state.spawnFails = true;
      setProjectRunCapacity(f.store, { projectId: f.project.id, capacity: 3 });
      f.queue.onBoardChanged(f.project.id);
      f.state.spawnFails = false;
      f.queue.pauseCard(f.flowOf('Karte 3')!.id);
      expect(f.running()).toEqual(names(1, 2, 4));
      vi.advanceTimersByTime(30_000);
      expect(f.running()).toEqual(names(1, 2, 4));
      expect(f.flowOf('Karte 3')!.queueHold).toBeDefined();
    } finally { vi.useRealTimers(); }
  }, TIME);
});

describe('a card that works in the project folder', () => {
  it('runs alone, and the others wait for it', async () => {
    const f = board({ cards: 5, capacity: 3 });
    saveCardWorkspace(f.store.db, f.id('Karte 3'), { folder: 'project', baseRef: null });
    f.start();
    expect(f.running()).toEqual(names(1, 2));
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: expect.stringContaining('Projektordner') });
    await f.succeed('Karte 1');
    expect(f.running()).toEqual(names(2));
    await f.succeed('Karte 2');
    expect(f.running()).toEqual(names(3));
    expect(f.starts.at(-1)!.folder).toBeNull();
    await f.succeed('Karte 3');
    expect(f.running()).toEqual(names(4, 5));
  }, TIME);

  it('keeps the others waiting before its first agent was released, too', () => {
    const f = board({ cards: 3, capacity: 3, steps: [{ requireApproval: true }] });
    saveCardWorkspace(f.store.db, f.id('Karte 1'), { folder: 'project', baseRef: null });
    f.start();
    expect(f.active()).toEqual(names(1));
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: 'Im Projektordner arbeitet eine Karte. Daneben startet keine weitere.' });
  }, TIME);

  it('runs beside the others when every step of the route has its own folder anyway', () => {
    const f = board({ cards: 3, capacity: 3, steps: [{ useWorktree: true }] });
    saveCardWorkspace(f.store.db, f.id('Karte 2'), { folder: 'project', baseRef: null });
    f.start();
    expect(f.running()).toEqual(names(1, 2, 3));
  }, TIME);

  it('is not disturbed when a person started it', () => {
    const f = board({ cards: 3, capacity: 3 });
    const own = f.card('Von Hand');
    reserveCardSession(f.store, { cardId: own.id, agentId: f.codex.id });
    f.start();
    expect(f.running()).toEqual(['Von Hand']);
    expect(f.now()).toMatchObject({ state: 'running', activeWorkflowIds: [], pauseReason: expect.stringContaining('Projektordner') });
    const session = f.store.finishSession(f.sessionOf('Von Hand').id, 'stopped', null);
    f.workflows.onSessionFinished(session); f.queue.onSessionFinished(session);
    expect(f.running()).toEqual(names(1, 2, 3));
  }, TIME);
});

describe('the test after each card', () => {
  const withTest = (check: NonNullable<Parameters<typeof board>[0]>['check'], cards = 6) => {
    const f = board({ cards, capacity: 2, check });
    setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
    f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
    return f;
  };

  it('runs for one finished card after the other while agents go on with the next cards', async () => {
    const { testCompletedQueueCard } = await import('../../src/main/queue');
    const order: string[] = [];
    // Hold the first real check until the next agents are active. On a fast
    // worker it may otherwise finish before the second agent exits.
    let release!: () => void;
    const firstCheck = new Promise<void>(resolve => { release = resolve; });
    let busy = 0;
    const f = withTest(async (store, projectId, workflowId, cardId) => {
      expect(busy).toBe(0); busy += 1;
      order.push(store.card(cardId).title);
      try {
        if (order.length === 1) await firstCheck;
        await testCompletedQueueCard(store, projectId, workflowId, cardId);
      } finally { busy -= 1; }
    });
    f.start();
    try {
      await f.succeed('Karte 1'); await f.succeed('Karte 2');
      await vi.waitFor(() => expect(order).toEqual(names(1)));
      expect(f.running()).toEqual(names(3, 4));
      expect(f.active()).toEqual(names(1, 2, 3, 4));
    } finally { release(); }
    await vi.waitFor(() => expect(f.active()).toEqual(names(3, 4)), { timeout: 40_000, interval: 50 });
    expect(order).toEqual(names(1, 2));
    expect(f.now()).toMatchObject({ state: 'running', completedCount: 2 });
  }, TIME);

  it('sets only the card aside whose test failed', async () => {
    const f = withTest(async (_store, _project, _flow, cardId) => { if (f.store.card(cardId).title === 'Karte 1') throw new Error('Synthetic test failure'); });
    f.start();
    await f.succeed('Karte 1');
    await vi.waitFor(() => expect(f.flowOf('Karte 1')!.queueHold).toMatchObject({ reason: expect.stringContaining('Synthetic test failure') }));
    expect(f.now().state).toBe('running');
    expect(f.running()).toEqual(names(2, 3));
  }, TIME);

  it('runs after the next start when the queue was paused before, and an answer from before it does not count', async () => {
    const answers: Array<{ title: string; fail: () => void; pass: () => void }> = [];
    const f = withTest((store, _project, _flow, cardId) => new Promise((pass, fail) => {
      answers.push({ title: store.card(cardId).title, pass, fail: () => fail(new Error('Synthetic test failure')) });
    }));
    const settled = () => new Promise(done => { setTimeout(done, 20); });
    f.start();
    await f.succeed('Karte 1'); await f.succeed('Karte 2');
    f.pause();
    f.start();
    expect(answers.map(item => item.title)).toEqual(names(1));
    answers[0]!.fail();
    await settled();
    expect(f.flowOf('Karte 1')!.queueHold).toBeUndefined();
    expect(answers.map(item => item.title)).toEqual(names(1, 1));
    answers[1]!.fail();
    await settled();
    expect(f.flowOf('Karte 1')!.queueHold).toMatchObject({ reason: expect.stringContaining('Synthetic test failure') });
    expect(answers.map(item => item.title)).toEqual(names(1, 1, 2));
  }, TIME);

  it('pauses the queue when it failed for three cards in a row', async () => {
    const f = withTest(async () => { throw new Error('Synthetic test failure'); });
    f.start();
    for (const [done, title] of names(1, 2, 3).entries()) {
      expect(f.now().state).toBe('running');
      await f.succeed(title);
      await vi.waitFor(() => expect(f.flowOf(title)!.queueHold).toBeDefined());
      expect(f.now().completedCount, `after ${done + 1}`).toBe(0);
    }
    expect(f.now()).toMatchObject({ state: 'paused', pauseReason: expect.stringContaining('Drei Karten nacheinander') });
    expect(f.running()).toEqual(names(4, 5));
    expect(f.flowOf('Karte 6')).toBeNull();
  }, TIME);

  it('also runs when a person confirmed the last step of the card', async () => {
    const tested: string[] = [];
    const f = board({ cards: 3, capacity: 2, steps: [{}, { agentId: null }], check: async (store, _project, _flow, cardId) => { tested.push(store.card(cardId).title); } });
    setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
    f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
    f.start();
    await f.succeed('Karte 1');
    expect(tested).toEqual([]);
    f.workflows.setState({ id: f.flowOf('Karte 1')!.id, state: 'running' });
    f.queue.onBoardChanged(f.project.id);
    expect(tested).toEqual(names(1));
  }, TIME);
});

describe('what may not change while several cards run', () => {
  it('protects the agent, the columns and the drafts of every card and not only of the first', () => {
    const f = board({ cards: 3, capacity: 2, steps: [{}, {}] });
    f.start();
    const second = f.flowOf('Karte 2')!;
    // The second card has a route of its own here, so that only its membership can protect the column.
    const free = f.columns.at(-1)!;
    f.store.db.prepare('UPDATE workflows SET steps_json = ? WHERE id = ?').run(JSON.stringify([...second.steps, { ...second.steps[0]!, id: 'extra', columnId: free.id, agentId: f.claude.id }]), second.id);
    expect(() => f.store.updateColumn({ id: free.id, agentId: f.claude.id })).toThrow('Pause the project queue');
    expect(() => f.store.saveAgent({ ...f.claude, enabled: false })).toThrow('Pause the project queue');
    const before = phaseRules(f.store, free.id);
    expect(() => setPhaseRules(f.store, { projectId: f.project.id, columnId: free.id, expected: before, rules: { ...before, access: 'read-only' } })).toThrow('Pausiere zuerst die Warteschlange');
  }, TIME);

  it('refuses an agent of your own only while the queue takes one card at a time', () => {
    const byHand = (options: Parameters<typeof board>[0]) => {
      const f = board({ cards: 4, capacity: 3, ...options });
      const missing = f.store.saveAgent({ name: 'Not installed', kind: 'custom', command: '/synthetic/not-installed', args: [], model: null, enabled: true });
      f.start();
      const runner = new SessionRunner(f.store, () => undefined, () => undefined);
      return () => runner.start({ cardId: f.id('Karte 4'), agentId: missing.id, prompt: 'Synthetic', mode: 'one-shot', cols: 80, rows: 24 });
    };
    expect(byHand({ git: false })).toThrow('Es arbeitet schon ein Agent, und die Automatik lässt immer nur einen laufen. Warte, bis er fertig ist, oder pausiere die Automatik.');
    // The next check already looks for the program.
    expect(byHand({})).toThrow('Agent executable or supported Node shim not found');
  }, TIME);

  it('forgets a card whose route no longer exists', () => {
    const f = board({ cards: 3, capacity: 2 });
    f.start();
    f.store.db.pragma('foreign_keys = OFF');
    f.store.db.prepare('DELETE FROM workflows WHERE id = ?').run(f.flowOf('Karte 2')!.id);
    expect(f.now().activeWorkflowIds).toEqual([f.flowOf('Karte 1')!.id]);
  }, TIME);

  it('takes no card that waits for another one, whoever asks for it', () => {
    const f = board({ cards: 4, capacity: 2 });
    setCardRunDependencies(f.store, { cardId: f.id('Karte 4'), prerequisiteCardIds: [f.id('Karte 3')] });
    f.start();
    expect(() => f.store.claimQueueCard(f.project.id, f.id('Karte 4'), f.template.id, { together: true, ownFolder: true })).toThrow('Die Karte wartet noch auf eine andere Karte.');
    expect(f.active()).toEqual(names(1, 2));
  }, TIME);

  it('keeps all active cards when an older call only names the first one', () => {
    const f = board({ cards: 3, capacity: 3 });
    f.start();
    const queue = f.now();
    f.store.saveProjectQueue({ projectId: f.project.id, state: 'paused', templateWorkflowId: queue.templateWorkflowId, activeWorkflowId: queue.activeWorkflowId, pauseReason: 'Synthetic' });
    expect(f.active()).toEqual(names(1, 2, 3));
    f.store.saveProjectQueue({ projectId: f.project.id, state: 'paused', templateWorkflowId: queue.templateWorkflowId, activeWorkflowId: null, pauseReason: 'Synthetic' });
    expect(f.active()).toEqual([]);
  }, TIME);
});
