import { afterEach, describe, expect, it, vi } from 'vitest';
import { setCardAgentChoice } from '../../src/main/card-agent-choice';
import { deviceRunOverview } from '../../src/main/device-run-overview';
import { globalInboxItems } from '../../src/main/global-inbox';
import { continueLimitedRun } from '../../src/main/usage-limit-route';
import { endLimitWait, limitWait } from '../../src/main/usage-limit-wait';
import { WAITING_FOR_LIMIT } from '../../src/shared/queue-cards';
import { queueAtLimit, queueLimitPause } from '../../src/shared/usage-limit';
import { board, closeBoards, type Board } from './queue-side-by-side-fixture';

afterEach(() => { vi.useRealTimers(); closeBoards(); });
const TIME = 60_000;
/** These cards bring Claude Code, the others follow their column with Codex. */
const byClaude = (f: Board, ...titles: string[]) => {
  f.store.updateColumn({ id: f.columns[2]!.id, agentId: f.codex.id });
  for (const title of titles) setCardAgentChoice(f.store, { projectId: f.project.id, cardId: f.id(title), choice: { agentId: f.claude.id, model: null, effort: null } });
};
const wait = (f: Board, title: string) => limitWait(f.store.db, f.sessionOf(title).id);
const until = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

describe('the usage limit of a provider while several cards run', () => {
  it('keeps the card and lends its place to the next one with another provider', async () => {
    const f = board({ cards: 5, capacity: 2 });
    byClaude(f, 'Karte 4');
    f.start();
    await f.reachLimit('Karte 1');
    expect(f.running()).toEqual(['Karte 2', 'Karte 4']);
    expect(f.active()).toEqual(['Karte 1', 'Karte 2', 'Karte 4']);
    expect(f.now()).toMatchObject({ state: 'running', completedCount: 0 });
    expect(f.flowOf('Karte 1')!.queueHold).toBeUndefined();
  }, TIME);

  it('starts no further card with the same provider and says why a place stays free', async () => {
    const f = board({ cards: 4, capacity: 2 });
    f.start();
    await f.reachLimit('Karte 1');
    expect(f.running()).toEqual(['Karte 2']);
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: WAITING_FOR_LIMIT });
    await f.succeed('Karte 2');
    expect(f.starts.map(start => start.title)).toEqual(['Karte 1', 'Karte 2']);
  }, TIME);

  it('starts none either when the provider did not say when the limit ends', async () => {
    const f = board({ cards: 4, capacity: 2 });
    f.start();
    await f.reachLimit('Karte 1', null);
    await f.succeed('Karte 2');
    expect(f.starts.map(start => start.title)).toEqual(['Karte 1', 'Karte 2']);
  }, TIME);

  it('goes on with the same conversation when the time has come and then takes the next cards', async () => {
    const f = board({ cards: 4, capacity: 2 });
    f.start();
    const conversation = f.sessionOf('Karte 1').codexThreadId;
    await f.reachLimit('Karte 1');
    await f.at(62);
    expect(f.running()).toEqual(['Karte 2', 'Karte 1'].sort());
    expect(f.sessionOf('Karte 1').codexThreadId).toBe(conversation);
    await f.succeed('Karte 1');
    expect(f.running()).toEqual(['Karte 2', 'Karte 3']);
    expect(f.now()).toMatchObject({ state: 'running', completedCount: 1, pauseReason: null });
  }, TIME);

  it('fills the places that stayed free as soon as the card goes on', async () => {
    const f = board({ cards: 5, capacity: 3 });
    f.start();
    await f.reachLimit('Karte 1');
    await f.succeed('Karte 2');
    expect(f.running()).toEqual(['Karte 3']);
    await f.at(62);
    expect(f.running().sort()).toEqual(['Karte 1', 'Karte 3', 'Karte 4']);
  }, TIME);

  it('starts no new card in the minute before the begun one goes on', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const f = board({ cards: 6, capacity: 3 });
    f.start();
    await f.reachLimit('Karte 1');
    await f.succeed('Karte 2');
    vi.setSystemTime(f.state.now + 60 * 60_000 + 10_000);
    f.queue.checkWaiting();
    expect(f.running()).toEqual(['Karte 3']);
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: WAITING_FOR_LIMIT });
  }, TIME);

  it('keeps a place for the begun card once its time has come', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const f = board({ cards: 6, capacity: 3 });
    f.start();
    await f.reachLimit('Karte 1');
    await f.succeed('Karte 2');
    await f.at(60);
    f.state.now += 61_000;
    vi.setSystemTime(f.state.now);
    f.queue.checkWaiting();
    expect(f.running()).toEqual(['Karte 3', 'Karte 4']);
    await f.monitor.poll();
    expect(f.running().sort()).toEqual(['Karte 1', 'Karte 3', 'Karte 4']);
  }, TIME);

  it('keeps no place for a second card whose limit still holds', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const f = board({ cards: 6, capacity: 3 });
    byClaude(f, 'Karte 3', 'Karte 4', 'Karte 5', 'Karte 6');
    f.start();
    await f.reachLimit('Karte 1', 30);
    await f.reachLimit('Karte 2', 90);
    expect(f.running()).toEqual(['Karte 3', 'Karte 4', 'Karte 5']);
    await f.at(30);
    vi.setSystemTime(Date.now() + 90_000);
    await f.succeed('Karte 3');
    expect(f.running()).toEqual(['Karte 4', 'Karte 5']);
    await f.succeed('Karte 4');
    expect(f.running()).toEqual(['Karte 5', 'Karte 6']);
  }, TIME);

  it('gives the next free place to the card whose time has come, before a new one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const f = board({ cards: 6, capacity: 2 });
    byClaude(f, 'Karte 3', 'Karte 4', 'Karte 5', 'Karte 6');
    f.start();
    await f.reachLimit('Karte 1');
    expect(f.running()).toEqual(['Karte 2', 'Karte 3']);
    await f.at(62);
    expect(wait(f, 'Karte 1')).toMatchObject({ waitsForSlot: true });
    await f.succeed('Karte 3');
    expect(f.running()).toEqual(['Karte 2']);
    await f.at(1);
    expect(f.running()).toEqual(['Karte 1', 'Karte 2']);
  }, TIME);

  it.each([false, true])('pauses when only cards at the limit are left, and all of them go on together (app closed in between: %s)', async (closed) => {
    const f = board({ cards: 4, capacity: 2 });
    f.start();
    await f.reachLimit('Karte 1'); await f.reachLimit('Karte 2', 70);
    expect(f.now()).toMatchObject({ state: 'paused', pauseReason: queueLimitPause('Codex') });
    expect(f.active()).toEqual(['Karte 1', 'Karte 2']);
    expect(deviceRunOverview(f.store).paused.map(item => item.kind)).toEqual(['session', 'session']);
    if (closed) f.reopen();
    await f.at(62);
    expect(f.now()).toMatchObject({ state: 'running' });
    expect(f.running()).toContain('Karte 1');
    await f.at(10);
    expect(f.running().sort()).toEqual(['Karte 1', 'Karte 2']);
    await f.succeed('Karte 1');
    expect(f.running()).toEqual(['Karte 2', 'Karte 3']);
  }, TIME);

  it('stays paused when the person does not want one of these cards to go on', async () => {
    const f = board({ cards: 4, capacity: 2 });
    f.start();
    await f.reachLimit('Karte 1'); await f.reachLimit('Karte 2');
    const asks = () => globalInboxItems(f.store, { category: 'paused' }).items.map(item => item.kind);
    expect(asks()).not.toContain('queue');
    endLimitWait(f.store, { projectId: f.project.id, sessionId: f.sessionOf('Karte 2').id });
    expect(asks()).toContain('queue');
    await f.at(62);
    expect(f.running()).toEqual(['Karte 1']);
    expect(f.now()).toMatchObject({ state: 'paused', pauseReason: queueLimitPause('Codex') });
    expect(f.starts.map(start => start.title)).toEqual(['Karte 1', 'Karte 2', 'Karte 1']);
  }, TIME);

  it('is not cut short by a pause and a new start of the queue', async () => {
    const f = board({ cards: 4, capacity: 2 });
    byClaude(f, 'Karte 3');
    f.start();
    await f.reachLimit('Karte 1');
    f.pause();
    f.start();
    expect(f.starts.filter(start => start.title === 'Karte 1')).toHaveLength(1);
    expect(f.active()).toContain('Karte 1');
    expect(wait(f, 'Karte 1')).not.toBeNull();
  }, TIME);

  it('does not count the limit as one of three failures in a row', async () => {
    const f = board({ cards: 8, capacity: 4 });
    byClaude(f, 'Karte 1', 'Karte 2', 'Karte 5', 'Karte 6', 'Karte 7');
    f.start();
    await f.fail('Karte 1'); await f.fail('Karte 2');
    await f.reachLimit('Karte 3');
    expect(f.now().state).toBe('running');
    await f.fail('Karte 5');
    expect(f.now()).toMatchObject({ state: 'paused', pauseReason: expect.stringContaining('Drei Karten nacheinander') });
    expect(f.flowOf('Karte 3')!.queueHold).toBeUndefined();
  }, TIME);

  it('asks at each card when the end time comes before the limit is over', async () => {
    const f = board({ cards: 4, capacity: 2 });
    f.start({ runUntil: until(30) });
    await f.reachLimit('Karte 1'); await f.reachLimit('Karte 2');
    expect(f.now().state).toBe('paused');
    expect(f.now().pauseReason).toMatch(new RegExp(`^${queueAtLimit('Codex')}Die Endzeit der Warteschlange`));
    for (const title of ['Karte 1', 'Karte 2']) expect(wait(f, title)).toMatchObject({ ask: 'blocked', resumeAt: null, detail: expect.stringMatching(/^Die Endzeit/) });
    await f.at(62);
    expect(f.running()).toEqual([]);
  }, TIME);

  it('asks at each card when the queue had promised to stop its agents at the end time', async () => {
    const f = board({ cards: 2, capacity: 2 });
    f.start({ runUntil: until(120), requestStopAtDeadline: true });
    await f.reachLimit('Karte 1'); await f.reachLimit('Karte 2');
    expect(f.now().pauseReason).toMatch(new RegExp(`^${queueAtLimit('Codex')}Die Zusage`));
    expect(wait(f, 'Karte 2')).toMatchObject({ ask: 'blocked' });
  }, TIME);

  it('lets a person continue one card at once while the queue goes on', async () => {
    const f = board({ cards: 4, capacity: 2 });
    f.start();
    await f.reachLimit('Karte 1');
    f.state.now += 60_000;
    continueLimitedRun(f.store, { workflows: f.workflows, queue: f.queue }, f.sessionOf('Karte 1').id, 'person');
    expect(f.running().sort()).toEqual(['Karte 1', 'Karte 2']);
    expect(f.now()).toMatchObject({ state: 'running' });
  }, TIME);

  it('takes new cards again when the limit of the provider is over, although the card itself needs a decision', async () => {
    const f = board({ cards: 4, capacity: 2 });
    f.start();
    await f.reachLimit('Karte 1');
    f.queue.checkWaiting();
    expect(f.running()).toEqual(['Karte 2']);
    f.store.db.prepare("UPDATE session_limit_waits SET ask = 'time', resume_at = NULL, resets_at = ?").run(new Date(Date.now() - 1_000).toISOString());
    f.queue.checkWaiting();
    expect(f.running()).toEqual(['Karte 2', 'Karte 3']);
    expect(f.active()).toEqual(['Karte 1', 'Karte 2', 'Karte 3']);
  }, TIME);
});
