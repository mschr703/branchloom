import { afterEach, describe, expect, it, vi } from 'vitest';
import { setCardAgentChoice } from '../../src/main/card-agent-choice';
import { saveCardWorkspace } from '../../src/main/card-workspace';
import { DONE_MARKER } from '../../src/main/cli';
import { REVIEW_PASS_MARKER, reviewOfCommit } from '../../src/main/queue-agent-review';
import { queueOutlook } from '../../src/main/queue-outlook';
import { queueRetry } from '../../src/shared/queue-cards';
import { isQueueRoute, usualQueueColumns, type QueueRouteInput } from '../../src/shared/queue-route';
import { board, closeBoards, type Board } from './queue-side-by-side-fixture';

afterEach(() => { closeBoards(); vi.useRealTimers(); });

const TIME = 60_000;
const route = (f: Board, change: Partial<QueueRouteInput> = {}): QueueRouteInput => {
  const { work, done } = usualQueueColumns(f.columns);
  return { projectId: f.project.id, name: 'Automatik', workColumnId: work, doneColumnId: done, agentId: f.codex.id, model: null, effort: null, ...change };
};
const switchOn = (f: Board, change: Partial<QueueRouteInput> = {}) => {
  const saved = f.store.saveQueueRoute(route(f, change));
  f.start({ templateWorkflowId: saved.id });
  return saved;
};
const columnId = (f: Board, name: string) => f.columns.find(item => item.name === name)!.id;
const move = (f: Board, title: string, name: string) => {
  f.store.moveCard({ id: f.id(title), columnId: columnId(f, name) });
  f.queue.onBoardChanged(f.project.id);
};

describe('the switch of the queue', () => {
  it('works in Executing and leaves the finished card in Review unless somebody chooses otherwise', () => {
    const f = board({ cards: 0 });
    const { work, done } = usualQueueColumns(f.columns);
    expect([work, done]).toEqual([columnId(f, 'Executing'), columnId(f, 'Review')]);
    const own = f.columns.filter(item => !['Executing', 'Review'].includes(item.name));
    const other = usualQueueColumns(own);
    expect(other.work).not.toBe(other.done);
    expect([other.work, other.done]).not.toContain(columnId(f, 'To Do'));
  }, TIME);

  it('keeps one route without a card, and changes it instead of adding another one', () => {
    const f = board({ cards: 1 });
    const first = f.store.saveQueueRoute(route(f));
    expect(isQueueRoute(first)).toBe(true);
    expect(first).toMatchObject({ state: 'draft', cardIds: [], steps: [{ agentId: f.codex.id, cardAgentFirst: true, requireApproval: false }, { agentId: null }] });
    const second = f.store.saveQueueRoute(route(f, { agentId: f.claude.id, model: 'opus' }));
    expect(second).toMatchObject({ id: first.id, steps: [{ agentId: f.claude.id, model: 'opus' }, { agentId: null }] });
    expect(f.store.snapshot(f.project.id).workflows.filter(isQueueRoute)).toHaveLength(1);
  }, TIME);

  it('refuses To Do, one column for both and a missing agent', () => {
    const f = board({ cards: 1 });
    expect(() => f.store.saveQueueRoute(route(f, { workColumnId: columnId(f, 'To Do') }))).toThrow('Wähle zwei verschiedene Spalten hinter To Do.');
    expect(() => f.store.saveQueueRoute(route(f, { doneColumnId: columnId(f, 'Executing') }))).toThrow('Wähle zwei verschiedene Spalten hinter To Do.');
    expect(() => f.store.saveQueueRoute(route(f, { agentId: '' }))).toThrow('Wähle einen Agenten für die Warteschlange.');
    expect(f.store.snapshot(f.project.id).workflows.filter(isQueueRoute)).toEqual([]);
  }, TIME);

  it('does not change while the queue works with it, and never starts as a workflow of its own', () => {
    const f = board({ cards: 2, capacity: 2 });
    const saved = switchOn(f);
    expect(f.running()).toEqual(['Karte 1', 'Karte 2']);
    expect(() => f.store.saveQueueRoute(route(f, { agentId: f.claude.id }))).toThrow('Schalte die Warteschlange zuerst aus.');
    expect(() => f.workflows.setState({ id: saved.id, state: 'running' })).toThrow('Dieser Ablauf gehört zur Warteschlange. Schalte sie am Board ein.');
  }, TIME);

  it('goes with its column when the queue is off', () => {
    const f = board({ cards: 1 });
    const added = f.store.createColumn({ projectId: f.project.id, name: 'Abnahme' });
    f.store.saveQueueRoute(route(f, { doneColumnId: added.id }));
    f.store.deleteColumn(added.id);
    expect(f.store.snapshot(f.project.id).workflows.filter(isQueueRoute)).toEqual([]);
  }, TIME);

  it('lets the agent of a card go first', () => {
    const f = board({ cards: 2, capacity: 2 });
    setCardAgentChoice(f.store, { projectId: f.project.id, cardId: f.id('Karte 2'), choice: { agentId: f.claude.id, model: null, effort: null } });
    switchOn(f);
    expect(f.starts.map(start => [start.title, start.agentId])).toEqual([['Karte 1', f.codex.id], ['Karte 2', f.claude.id]]);
  }, TIME);

  it('keeps four cards in work until To Do is empty, and leaves the finished ones for a person', async () => {
    const f = board({ cards: 6, capacity: 4 });
    switchOn(f);
    expect(f.running()).toEqual(['Karte 1', 'Karte 2', 'Karte 3', 'Karte 4']);
    await f.succeed('Karte 2');
    expect(f.column('Karte 2')).toBe('Review');
    expect(f.running()).toEqual(['Karte 1', 'Karte 3', 'Karte 4', 'Karte 5']);
    await f.succeed('Karte 1'); await f.succeed('Karte 3');
    expect(f.running()).toEqual(['Karte 4', 'Karte 5', 'Karte 6']);
    expect(f.now().state).toBe('running');
    expect(f.flowOf('Karte 2')).toMatchObject({ state: 'paused', pauseReason: 'manual' });
  }, TIME);

  it('goes on without a person with one card at a time too, each in its own folder', async () => {
    const f = board({ cards: 3, capacity: 1 });
    switchOn(f);
    await f.succeed('Karte 1');
    expect(f.running()).toEqual(['Karte 2']);
    expect(new Set(f.starts.map(start => start.folder)).size).toBe(2);
    expect(f.starts.every(start => start.folder)).toBe(true);
    await f.succeed('Karte 2');
    expect(f.running()).toEqual(['Karte 3']);
    expect(['Karte 1', 'Karte 2'].map(f.column)).toEqual(['Review', 'Review']);
  }, TIME);

  it('stops after each card in a project without a commit, because they share one folder', async () => {
    const f = board({ cards: 2, capacity: 4, git: false });
    switchOn(f);
    expect(f.running()).toEqual(['Karte 1']);
    await f.succeed('Karte 1', false);
    expect(f.now()).toMatchObject({ state: 'paused', continueBlocked: false });
    expect(f.running()).toEqual([]);
  }, TIME);

  it('leaves the project folder to a card that asks for it', () => {
    const f = board({ cards: 1, capacity: 1 });
    saveCardWorkspace(f.store.db, f.id('Karte 1'), { folder: 'project', baseRef: null });
    switchOn(f);
    expect(f.starts.map(start => start.folder)).toEqual([null]);
  }, TIME);
});

describe('a second agent that reads every finished change', () => {
  const PASSED = `Nothing blocks this.\n${REVIEW_PASS_MARKER}\n${DONE_MARKER}`;

  it('belongs to the route until somebody takes it out again', () => {
    const f = board({ cards: 1 });
    const saved = f.store.saveQueueRoute(route(f, { reviewerId: f.claude.id }));
    expect(saved.steps).toMatchObject([{ agentId: f.codex.id, useWorktree: true, qualityReview: false, cardAgentFirst: true },
      { columnId: columnId(f, 'Review'), agentId: f.claude.id, useWorktree: true, qualityReview: true }]);
    expect(f.store.saveQueueRoute(route(f)).steps).toMatchObject([{ agentId: f.codex.id, useWorktree: false }, { agentId: null, qualityReview: false }]);
  }, TIME);

  it('is never the one who built it, and needs a commit to compare with', () => {
    const f = board({ cards: 1 });
    expect(() => f.store.saveQueueRoute(route(f, { reviewerId: f.codex.id }))).toThrow('Independent review must be the final');
    expect(queueOutlook(f.store, f.project.id).commit).toBe(true);
    const plain = board({ cards: 1, git: false });
    expect(queueOutlook(plain.store, plain.project.id).commit).toBe(false);
    expect(() => plain.store.saveQueueRoute(route(plain, { reviewerId: plain.claude.id }))).toThrow('Die unabhängige Prüfung braucht einen ersten gespeicherten Git-Stand.');
    expect(plain.store.snapshot(plain.project.id).workflows.filter(isQueueRoute)).toEqual([]);
  }, TIME);

  it('releases one card and sets another one aside while the queue goes on', async () => {
    const f = board({ cards: 3, capacity: 2 });
    switchOn(f, { reviewerId: f.claude.id });
    await f.succeed('Karte 1');
    expect(f.starts.at(-1)).toMatchObject({ title: 'Karte 1', agentId: f.claude.id, readOnly: true, review: { diff: expect.stringContaining('Karte 1.txt') } });
    // Something else went into the project meanwhile.
    f.commit(f.path, 'other.txt', 'Of another card');
    await f.end('Karte 1', 0, PASSED);
    expect([f.flowOf('Karte 1')!.state, f.column('Karte 1')]).toEqual(['done', 'Review']);
    expect(f.running()).toEqual(['Karte 2', 'Karte 3']);
    await f.succeed('Karte 2');
    await f.end('Karte 2', 0, 'Points are counted twice.');
    expect(f.flowOf('Karte 2')).toMatchObject({ state: 'paused', pauseReason: 'review', queueHold: {} });
    expect([f.now().state, f.running()]).toEqual(['running', ['Karte 3']]);
  }, TIME);

  it('stays another agent when the choice is turned round before a new try', async () => {
    const f = board({ cards: 1, capacity: 1 });
    switchOn(f, { reviewerId: f.claude.id });
    await f.succeed('Karte 1');
    await f.fail('Karte 1');
    f.queue.setState({ projectId: f.project.id, state: 'off' });
    f.store.saveQueueRoute(route(f, { agentId: f.claude.id, reviewerId: f.codex.id }));
    f.queue.retryCard(queueRetry(f.flowOf('Karte 1')!));
    expect(f.starts.at(-1)).toMatchObject({ agentId: f.claude.id, readOnly: true });
  }, TIME);

  it('is not the agent that only this card has for the work', async () => {
    const f = board({ cards: 1, capacity: 1 });
    const own = f.store.saveAgent({ name: 'Own', kind: 'claude', command: f.claude.command, args: [], model: null, enabled: true });
    setCardAgentChoice(f.store, { projectId: f.project.id, cardId: f.id('Karte 1'), choice: { agentId: own.id, model: null, effort: null } });
    switchOn(f, { reviewerId: f.claude.id });
    expect(f.starts.at(-1)).toMatchObject({ agentId: own.id });
    await f.succeed('Karte 1');
    await f.fail('Karte 1');
    f.queue.setState({ projectId: f.project.id, state: 'off' });
    f.store.saveQueueRoute(route(f, { reviewerId: own.id }));
    f.queue.retryCard(queueRetry(f.flowOf('Karte 1')!));
    expect(f.starts.at(-1)).toMatchObject({ agentId: f.claude.id, readOnly: true });
    await f.fail('Karte 1');
    // Whatever way it got there, its own word releases nothing.
    const flow = f.flowOf('Karte 1')!;
    f.store.db.prepare('UPDATE workflows SET steps_json = ? WHERE id = ?').run(JSON.stringify(flow.steps.map(step => step.qualityReview ? { ...step, agentId: own.id } : step)), flow.id);
    f.queue.retryCard(queueRetry(f.flowOf('Karte 1')!));
    expect(f.starts.at(-1)).toMatchObject({ agentId: own.id, readOnly: true });
    await f.end('Karte 1', 0, PASSED);
    expect(f.flowOf('Karte 1')).toMatchObject({ state: 'paused' });
    expect(reviewOfCommit(f.store.db, f.id('Karte 1'), f.starts.at(-1)!.review!.sourceHead)).toBeNull();
  }, TIME);
});

describe('a finished card that a person moves on', () => {
  it('is done, and asks for nothing any more', async () => {
    const f = board({ cards: 2, capacity: 1 });
    switchOn(f);
    await f.succeed('Karte 1');
    expect(f.flowOf('Karte 1')).toMatchObject({ state: 'paused', pauseReason: 'manual', queueHold: {} });
    move(f, 'Karte 1', 'Done');
    expect(f.flowOf('Karte 1')).toMatchObject({ state: 'done' });
    expect(f.flowOf('Karte 1')!.queueHold).toBeUndefined();
    expect(f.column('Karte 1')).toBe('Done');
    expect(f.running()).toEqual(['Karte 2']);
  }, TIME);

  it('still waits when it goes back, or while its agent has not finished', async () => {
    const f = board({ cards: 2, capacity: 2 });
    switchOn(f);
    await f.succeed('Karte 1');
    move(f, 'Karte 1', 'Planning');
    expect(f.flowOf('Karte 1')).toMatchObject({ state: 'paused', pauseReason: 'manual' });
    await f.fail('Karte 2');
    move(f, 'Karte 2', 'Done');
    expect(f.flowOf('Karte 2')).toMatchObject({ state: 'paused', pauseReason: 'review' });
  }, TIME);

  it('leaves a manual step in the middle of a route alone', async () => {
    const f = board({ cards: 1, capacity: 1, steps: [{}, { agentId: null }, {}] });
    f.start();
    await f.succeed('Karte 1');
    expect(f.flowOf('Karte 1')).toMatchObject({ state: 'paused', pauseReason: 'manual', currentStep: 1 });
    move(f, 'Karte 1', 'Done');
    expect(f.flowOf('Karte 1')).toMatchObject({ state: 'paused', pauseReason: 'manual', currentStep: 1 });
  }, TIME);
});
