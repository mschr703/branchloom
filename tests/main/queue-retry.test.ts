import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setCardAgentChoice } from '../../src/main/card-agent-choice';
import { globalInboxItems } from '../../src/main/global-inbox';
import { setIntegrationTestScript } from '../../src/main/integration-evidence';
import { localCardStates } from '../../src/main/local-card-states';
import { queueOutlook } from '../../src/main/queue-outlook';
import { queueStartPreview } from '../../src/main/queue-start-review';
import { markLimitedWorkflows } from '../../src/main/usage-limit-route';
import { triesAgain, waitsForALook } from '../../src/shared/queue-cards';
import { usualQueueColumns, type QueueRouteInput } from '../../src/shared/queue-route';
import { board, closeBoards, type Board } from './queue-side-by-side-fixture';

afterEach(closeBoards);
const TIME = 60_000;

const saveRoute = (f: Board, change: Partial<QueueRouteInput> = {}) => {
  const { work, done } = usualQueueColumns(f.columns);
  return f.store.saveQueueRoute({ projectId: f.project.id, name: 'Automatik', workColumnId: work, doneColumnId: done, agentId: f.codex.id, model: null, effort: null, ...change });
};
const switchOn = (f: Board, change: Partial<QueueRouteInput> = {}) => f.start({ templateWorkflowId: saveRoute(f, change).id });
const switchOff = (f: Board) => f.queue.setState({ projectId: f.project.id, state: 'off' });
const retry = (f: Board, title: string, shown = f.flowOf(title)!) => f.queue.retryCard({ projectId: f.project.id, workflowId: shown.id,
  expected: { state: shown.state, currentStep: shown.currentStep, pauseReason: shown.pauseReason, updatedAt: shown.updatedAt } });
const move = (f: Board, title: string, name: string) => {
  f.store.moveCard({ id: f.id(title), columnId: f.columns.find(item => item.name === name)!.id });
  f.queue.onBoardChanged(f.project.id);
};
const next = (f: Board) => queueOutlook(f.store, f.project.id).next.map(card => card.title);
const startsOf = (f: Board, title: string) => f.starts.filter(start => start.title === title);
const begun = (f: Board) => queueStartPreview(f.store, { projectId: f.project.id, templateWorkflowId: f.now().templateWorkflowId!, durationHours: 8 }).begun.map(card => card.title);

const toldManager = (f: Board, title: string) => {
  const { run, needs = [] } = localCardStates(f.store, f.store.snapshot(f.project.id)).get(f.id(title)) ?? {};
  return { run, needs };
};

describe('a card whose agent did not get through', () => {
  it('starts again while the queue goes on, and the queue looks after it as before', async () => {
    const f = board({ cards: 3, capacity: 3 });
    switchOn(f);
    await f.fail('Karte 1');
    expect(triesAgain(f.flowOf('Karte 1')!)).toBe(true);
    retry(f, 'Karte 1');
    expect(f.running()).toContain('Karte 1');
    expect(f.flowOf('Karte 1')!.queueHold).toBeUndefined();
    expect(f.active()).toContain('Karte 1');
    await f.succeed('Karte 1');
    expect(f.column('Karte 1')).toBe('Review');
    expect(waitsForALook(f.flowOf('Karte 1')!)).toBe(true);
    expect(f.now().state).toBe('running');
  }, TIME);

  it('starts alone while the queue is paused', () => {
    const f = board({ cards: 3, capacity: 2 });
    switchOn(f);
    f.pause();
    expect(f.running()).toEqual([]);
    // What to look at stands on the cards.
    expect(f.now().pauseReason).toBe('Vom Nutzer pausiert.');
    retry(f, 'Karte 2');
    expect(f.running()).toEqual(['Karte 2']);
    expect(f.now().state).toBe('paused');
    expect(startsOf(f, 'Karte 3')).toEqual([]);
  }, TIME);

  it('starts alone while the queue is off, and a later start does not repeat what it finished', async () => {
    const f = board({ cards: 3, capacity: 1 });
    switchOn(f);
    await f.fail('Karte 1');
    // Karte 2 took its place and is interrupted.
    switchOff(f);
    retry(f, 'Karte 1');
    expect(f.running()).toEqual(['Karte 1']);
    expect(f.flowOf('Karte 1')!.queueHold).toBeUndefined();
    await f.succeed('Karte 1');
    expect(waitsForALook(f.flowOf('Karte 1')!)).toBe(true);
    expect([f.column('Karte 1'), f.now().state, f.running()]).toEqual(['Review', 'off', []]);
    switchOn(f);
    expect(startsOf(f, 'Karte 1')).toHaveLength(2);
    expect(f.running()).toEqual(['Karte 3']);
    expect(waitsForALook(f.flowOf('Karte 1')!)).toBe(true);
    expect(f.flowOf('Karte 2')).toMatchObject({ state: 'paused', queueHold: {} });
  }, TIME);

  it('takes the agent that the switch names now, unless the card has its own', async () => {
    const f = board({ cards: 2, capacity: 2 });
    setCardAgentChoice(f.store, { projectId: f.project.id, cardId: f.id('Karte 2'), choice: { agentId: f.codex.id, model: null, effort: null } });
    switchOn(f);
    await f.fail('Karte 1'); await f.fail('Karte 2');
    switchOff(f);
    saveRoute(f, { agentId: f.claude.id, model: 'opus' });
    retry(f, 'Karte 1'); retry(f, 'Karte 2');
    expect(startsOf(f, 'Karte 1')[1]).toMatchObject({ agentId: f.claude.id, overrides: { model: 'opus' } });
    expect(startsOf(f, 'Karte 2')[1]).toMatchObject({ agentId: f.codex.id });
  }, TIME);

  it('keeps the agent of a route of the project', async () => {
    const f = board({ cards: 1, capacity: 2, steps: [{}, { agentId: null }] });
    f.start();
    await f.fail('Karte 1');
    switchOff(f);
    saveRoute(f, { agentId: f.claude.id });
    retry(f, 'Karte 1');
    expect(startsOf(f, 'Karte 1').map(start => start.agentId)).toEqual([f.codex.id, f.codex.id]);
  }, TIME);

  it('starts again after the app was closed during its run', () => {
    const f = board({ cards: 1, capacity: 2 });
    switchOn(f);
    f.reopen();
    expect(f.now().state).toBe('paused');
    expect(triesAgain(f.flowOf('Karte 1')!)).toBe(true);
    retry(f, 'Karte 1');
    expect(f.running()).toEqual(['Karte 1']);
  }, TIME);

  it('says why it did not start, and can be tried once more', async () => {
    const f = board({ cards: 1, capacity: 2 });
    switchOn(f);
    await f.fail('Karte 1');
    f.state.refuses = 'Karte 1';
    expect(() => retry(f, 'Karte 1')).toThrow('Synthetic refusal');
    const stuck = f.flowOf('Karte 1')!;
    expect(stuck).toMatchObject({ state: 'paused', startError: { message: 'Synthetic refusal' }, queueHold: {} });
    expect(triesAgain(stuck)).toBe(true);
    f.state.refuses = '';
    retry(f, 'Karte 1');
    expect(f.running()).toEqual(['Karte 1']);
  }, TIME);

  it('starts once for two clicks, and only where a run did not get through', async () => {
    const f = board({ cards: 4, capacity: 4 });
    switchOn(f);
    await f.fail('Karte 1');
    const shown = f.flowOf('Karte 1')!;
    retry(f, 'Karte 1', shown);
    expect(() => retry(f, 'Karte 1', shown)).toThrow();
    expect(startsOf(f, 'Karte 1')).toHaveLength(2);
    // An agent works on it, it is finished, or a person has put it away.
    expect(() => retry(f, 'Karte 2')).toThrow();
    await f.succeed('Karte 2');
    expect(() => retry(f, 'Karte 2')).toThrow();
    expect(f.column('Karte 2')).toBe('Review');
    await f.fail('Karte 3');
    f.store.skipQueuedCard({ projectId: f.project.id, workflowId: f.flowOf('Karte 3')!.id, reason: 'Nicht mehr nötig' });
    expect(() => retry(f, 'Karte 3')).toThrow();
    await f.reachLimit('Karte 4');
    expect(triesAgain(markLimitedWorkflows(f.store.db, [f.flowOf('Karte 4')!])[0]!)).toBe(false);
    expect(() => retry(f, 'Karte 4')).toThrow();
    expect(() => f.queue.retryCard({ projectId: 'another', workflowId: shown.id, expected: shown })).toThrow();
    expect(f.starts).toHaveLength(5);
  }, TIME);
});

describe('a queue that a person paused in an earlier version', () => {
  it('no longer asks to check a workflow after the next start of the app', () => {
    const f = board({ cards: 2, capacity: 2 });
    switchOn(f);
    f.pause();
    const queue = f.now();
    f.store.saveProjectQueue({ ...queue, pauseReason: 'Vom Nutzer pausiert; aktiven Workflow vor Fortsetzung prüfen.' });
    f.reopen();
    expect(f.now()).toMatchObject({ state: 'paused', pauseReason: 'Vom Nutzer pausiert.' });
  }, TIME);
});

describe('a card that a person puts back into To Do', () => {
  it('waits for nobody any more, and the manager still knows how its last run ended', async () => {
    const f = board({ cards: 2, capacity: 2 });
    switchOn(f);
    await f.fail('Karte 1');
    await f.fail('Karte 2');
    switchOff(f);
    expect(toldManager(f, 'Karte 1')).toEqual({ run: 'failed', needs: ['a look at its last run'] });
    move(f, 'Karte 1', 'To Do');
    // The card on the board says the same.
    expect(toldManager(f, 'Karte 1')).toEqual({ run: 'failed', needs: [] });
    expect(toldManager(f, 'Karte 2')).toEqual({ run: 'failed', needs: ['a look at its last run'] });
  }, TIME);

  it('begins again at once while the queue runs, with a route of its own', async () => {
    const f = board({ cards: 2, capacity: 2 });
    switchOn(f);
    await f.fail('Karte 1');
    const first = f.flowOf('Karte 1')!;
    move(f, 'Karte 1', 'To Do');
    expect(f.running()).toContain('Karte 1');
    expect(f.column('Karte 1')).toBe('Executing');
    expect(f.flowOf('Karte 1')!.id).not.toBe(first.id);
    expect(f.store.workflow(first.id)).toMatchObject({ state: 'cancelled' });
    expect(f.store.workflow(first.id).queueHold).toBeUndefined();
    await f.succeed('Karte 1');
    expect(f.column('Karte 1')).toBe('Review');
  }, TIME);

  it('is next again when the queue is off, also after a restart of the app', async () => {
    const f = board({ cards: 3, capacity: 2 });
    switchOn(f);
    await f.fail('Karte 1');
    switchOff(f);
    // Karte 2 and 3 were interrupted. Nobody has touched Karte 3.
    move(f, 'Karte 1', 'To Do'); move(f, 'Karte 2', 'To Do');
    expect(next(f)).toEqual(['Karte 1', 'Karte 2']);
    for (const title of ['Karte 1', 'Karte 2']) expect(f.flowOf(title)).toMatchObject({ queueReturned: true });
    expect(() => retry(f, 'Karte 1')).toThrow();
    expect(f.flowOf('Karte 1')!.queueHold).toBeUndefined();
    expect(globalInboxItems(f.store).items.filter(item => item.kind === 'workflow').map(item => item.sourceId)).toEqual([f.flowOf('Karte 3')!.id]);
    f.reopen();
    expect(next(f)).toEqual(['Karte 1', 'Karte 2']);
    const route = saveRoute(f, { agentId: f.claude.id });
    expect(queueStartPreview(f.store, { projectId: f.project.id, templateWorkflowId: route.id, durationHours: 8 }).begun.map(card => card.title)).toEqual(['Karte 3']);
    f.start({ templateWorkflowId: route.id });
    expect(f.running()).toEqual(['Karte 1', 'Karte 2']);
    expect(f.starts.slice(-2).map(start => start.agentId)).toEqual([f.claude.id, f.claude.id]);
    expect(f.active()).toEqual(['Karte 1', 'Karte 2']);
  }, TIME);

  it('does not stop a queue that works on one card at a time', async () => {
    const f = board({ cards: 1, capacity: 1, git: false });
    switchOn(f);
    await f.fail('Karte 1');
    expect(f.now().state).toBe('paused');
    move(f, 'Karte 1', 'To Do');
    expect(begun(f)).toEqual([]);
    f.start({ templateWorkflowId: f.now().templateWorkflowId! });
    expect(f.running()).toEqual(['Karte 1']);
    expect(f.now().state).toBe('running');
  }, TIME);

  it('begins again although it was finished before', async () => {
    const f = board({ cards: 2, capacity: 2 });
    switchOn(f);
    await f.succeed('Karte 1'); await f.succeed('Karte 2');
    move(f, 'Karte 2', 'Done');
    expect(f.flowOf('Karte 2')).toMatchObject({ state: 'done' });
    const [first, second] = [f.flowOf('Karte 1')!.id, f.flowOf('Karte 2')!.id];
    move(f, 'Karte 1', 'To Do'); move(f, 'Karte 2', 'To Do');
    expect(f.running()).toEqual(['Karte 1', 'Karte 2']);
    // What was finished stays finished. Only an open route ends.
    expect([f.store.workflow(first).state, f.store.workflow(second).state]).toEqual(['cancelled', 'done']);
    await f.succeed('Karte 2');
    move(f, 'Karte 2', 'To Do');
    expect(f.running()).toContain('Karte 2');
    expect(startsOf(f, 'Karte 2')).toHaveLength(3);
  }, TIME);

  it('gets a new automatic test for its new work', async () => {
    const f = board({ cards: 1, capacity: 2 });
    f.commit(f.path, 'package.json', JSON.stringify({ name: 'synthetic', version: '1.0.0', scripts: { verify: `node -e "process.exit(require('fs').existsSync('kaputt.txt') ? 1 : 0)"` } }));
    setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
    f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
    f.start();
    const folder = f.store.cardWorktree(f.id('Karte 1'))!.path;
    f.commit(folder, 'kaputt.txt', 'Synthetic mistake');
    await f.succeed('Karte 1');
    await vi.waitFor(() => expect(f.flowOf('Karte 1')).toMatchObject({ state: 'done', queueHold: { reason: expect.stringContaining('Automatischer Kartentest nicht bestanden') } }));
    move(f, 'Karte 1', 'To Do');
    expect(f.running()).toEqual(['Karte 1']);
    f.git(folder, 'rm', '-q', 'kaputt.txt');
    await f.succeed('Karte 1');
    await vi.waitFor(() => expect(f.active()).toEqual([]));
    expect(f.flowOf('Karte 1')!.state).toBe('done');
    expect(f.flowOf('Karte 1')!.queueHold).toBeUndefined();
  }, TIME);

  it('gets its automatic test as well after a colleague has brought the card into the project', async () => {
    const f = board({ cards: 1, capacity: 2 });
    setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
    f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
    f.start();
    f.commit(f.store.cardWorktree(f.id('Karte 1'))!.path, 'first.txt', 'Synthetic change');
    await f.succeed('Karte 1');
    await vi.waitFor(() => expect(f.active()).toEqual([]));
    f.store.db.prepare("UPDATE integration_items SET source_kind = 'member-transfer', state = 'integrated' WHERE card_id = ?").run(f.id('Karte 1'));
    move(f, 'Karte 1', 'To Do'); expect(f.running()).toEqual(['Karte 1']);
    // This time the agent leaves its work without a commit.
    writeFileSync(join(f.store.cardWorktree(f.id('Karte 1'))!.path, 'second.txt'), 'Synthetic change\n');
    await f.succeed('Karte 1');
    await vi.waitFor(() => expect(f.active()).toEqual([]));
    expect(f.flowOf('Karte 1')).toMatchObject({ state: 'done' }); expect(f.flowOf('Karte 1')!.queueHold).toBeUndefined();
    expect(f.store.db.prepare('SELECT source_kind, state FROM integration_items WHERE card_id = ?').get(f.id('Karte 1'))).toEqual({ source_kind: 'local-run', state: 'ready' });
  }, TIME);

  it('is taken over and over by nobody when it never left To Do', () => {
    const f = board({ cards: 2, capacity: 2 });
    f.store.db.prepare('UPDATE cards SET wireframe_required = 1 WHERE id = ?').run(f.id('Karte 1'));
    switchOn(f);
    const held = f.flowOf('Karte 1')!;
    expect(f.column('Karte 1')).toBe('To Do');
    f.queue.onBoardChanged(f.project.id);
    expect(f.flowOf('Karte 1')).toMatchObject({ id: held.id, state: 'paused' });
    expect(f.flowOf('Karte 1')!.queueReturned).toBeUndefined();
    expect(f.running()).toEqual(['Karte 2']);
  }, TIME);

  it('waits until the agent that somebody started on it has ended', async () => {
    const f = board({ cards: 1, capacity: 2 });
    switchOn(f);
    await f.fail('Karte 1');
    f.runner.start({ cardId: f.id('Karte 1'), agentId: f.codex.id, useWorktree: true });
    move(f, 'Karte 1', 'To Do');
    expect(f.flowOf('Karte 1')!.queueReturned).toBeUndefined();
    expect(f.starts).toHaveLength(2);
    await f.succeed('Karte 1');
    expect(f.starts).toHaveLength(3);
    expect(f.running()).toEqual(['Karte 1']);
  }, TIME);

  it('still waits in any other column, while it waits for a limit, and after it was skipped for good', async () => {
    const f = board({ cards: 3, capacity: 3 });
    switchOn(f);
    await f.fail('Karte 1'); await f.fail('Karte 2');
    move(f, 'Karte 1', 'Planning');
    f.store.skipQueuedCard({ projectId: f.project.id, workflowId: f.flowOf('Karte 2')!.id, reason: 'Nicht mehr nötig' });
    move(f, 'Karte 2', 'To Do');
    await f.reachLimit('Karte 3');
    move(f, 'Karte 3', 'To Do');
    expect(f.starts).toHaveLength(3);
    expect(f.flowOf('Karte 1')).toMatchObject({ state: 'paused', queueHold: {} });
    for (const title of ['Karte 1', 'Karte 2', 'Karte 3']) expect(f.flowOf(title)!.queueReturned).toBeUndefined();
  }, TIME);
});

describe('cards in To Do that the queue leaves alone', () => {
  it('are counted, so that nobody looks for a free card in vain', () => {
    const f = board({ cards: 2, capacity: 2 });
    f.store.createWorkflow({ projectId: f.project.id, name: 'Eigener Ablauf', cardIds: [f.id('Karte 1')], steps: [{ id: 'one', columnId: f.columns[2]!.id, agentId: f.codex.id, requireApproval: true }] });
    expect(queueOutlook(f.store, f.project.id)).toMatchObject({ next: [{ title: 'Karte 2' }], leftOut: 1 });
    switchOn(f);
    expect(f.running()).toEqual(['Karte 2']);
    expect(queueOutlook(f.store, f.project.id)).toMatchObject({ next: [], leftOut: 1 });
  }, TIME);
});
