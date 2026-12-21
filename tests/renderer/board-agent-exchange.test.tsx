// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TeamCoordinationGroup, TeamCoordinationMessage } from '../../src/shared/team-coordination';
import { currentAgreements, enqueuePulses, exchangeThreads, readExchangePulses } from '../../src/renderer/board-agent-exchange';
import { BoardAgentExchange } from '../../src/renderer/components/BoardAgentExchange';

const clock = (ms: number) => new Date(1_800_000_000_000 + ms).toISOString();
const question: TeamCoordinationMessage = { id: 'q', runId: 'run-a', cardId: 'a', kind: 'question',
  text: 'Which field?', replyTo: null, createdAt: clock(100) };
const answer: TeamCoordinationMessage = { id: 'r', runId: 'run-b', cardId: 'b', kind: 'answer',
  text: 'Use label.', replyTo: 'q', createdAt: clock(200), fetchedAt: null };
const group = (messages: TeamCoordinationMessage[], ids = ['a', 'b']): TeamCoordinationGroup => ({
  id: 'contract', revision: 1, agreement: 'Agree on labels.', stale: false, messages, updatedAt: clock(0),
  cards: ids.map(id => ({ id, title: 'Card ' + id, revision: 3, changed: false, active: true })),
});
const cards = group([]).cards.map(card => ({ ...card, coordination: { id: 'contract', openQuestions: 1 } }));

it('distinguishes unanswered, stopped, answered, missed and fetched and checks both run and card', () => {
  const pending = group([question]);
  const ended = group([{ ...question, askingRunEnded: true }]);
  const run = { runId: 'run-a', cardId: 'a' };
  expect(exchangeThreads([pending], [])[0]?.status).toBe('open');
  expect(exchangeThreads([pending], [{ ...run, state: 'stop_requested' }])[0]?.status).toBe('open');
  expect(exchangeThreads([pending], [{ ...run, cardId: 'b', state: 'cancelled' }])[0]?.status).toBe('open');
  expect(exchangeThreads([pending], [{ ...run, state: 'stopped' }])[0]?.status).toBe('ended');
  expect(exchangeThreads([ended], [])[0]?.status).toBe('ended');
  expect(exchangeThreads([group([question, answer])], [])[0]?.status).toBe('waiting');
  expect(exchangeThreads([group([...ended.messages, answer])], [])[0]?.status).toBe('missed');
  expect(exchangeThreads([group([question, { ...answer, fetchedAt: undefined }])], [])[0]?.status).toBe('unknown');
  expect(exchangeThreads([group([question, { ...answer, fetchedAt: clock(300) }])], [])[0]?.status).toBe('fetched');
});

it('drops stale agreements and unlinked or revised cards before rendering message text', () => {
  const original = group([question]);
  expect(currentAgreements([original], cards)).toEqual([original]);
  expect(currentAgreements([{ ...original, stale: true }], cards)).toEqual([]);
  expect(currentAgreements([original], cards.slice(1))).toEqual([]);
  expect(currentAgreements([original], cards.map(row => ({ ...row, revision: 4 })))).toEqual([]);
  expect(currentAgreements([original], cards.map(row => ({ ...row, coordination: undefined })))).toEqual([]);
});

it('only animates an unambiguous append and never a receipt, import, earlier message or stale backlog', () => {
  const many = ['a', 'b', 'c'];
  const baseline = readExchangePulses(undefined, [group([], many)], clock(0), 0);
  const peer = group([question, answer], many);
  const result = readExchangePulses(baseline.cursor, [peer], clock(250), 250);
  expect(result.pulses).toEqual([{ from: 'b', to: 'a', id: 'r', createdAt: Date.parse(answer.createdAt), queuedAt: 250 }]);
  const fetched = group([question, { ...answer, fetchedAt: clock(300) }], many);
  expect(readExchangePulses(result.cursor, [fetched], clock(300), 300).pulses).toEqual([]);
  expect(readExchangePulses(undefined, [peer], clock(250), 250).pulses).toEqual([]);
  expect(readExchangePulses(baseline.cursor, [{ ...peer, revision: 2 }], clock(250), 250).pulses).toEqual([]);
  expect(readExchangePulses(baseline.cursor, [peer], clock(250), 60_000).pulses).toEqual([]);
  expect(readExchangePulses(baseline.cursor, [group([{ ...question, createdAt: clock(-50) }])], clock(250), 250).pulses).toEqual([]);
});

it('coalesces repeated directions, retains reply direction and bounds both queue length and age', () => {
  const pulse = { id: '1', from: 'a', to: 'b', queuedAt: 0, createdAt: 0 };
  const reverse = { ...pulse, from: 'b', to: 'a', id: '2' };
  expect(enqueuePulses([], [pulse, { ...pulse, id: '3' }, reverse], 1).map(item => item.id)).toEqual(['3', '2']);
  const initial = enqueuePulses([pulse], [pulse, reverse], 10);
  expect(initial.map(item => item.id)).toEqual(['1', '2']);
  const burst = Array.from({ length: 10 }, (_, i) => ({ ...pulse, id: 'p' + i, to: 'c' + i }));
  const queue = enqueuePulses(initial, burst, 25);
  expect(queue.map(item => item.id)).toEqual(['1', 'p7', 'p8', 'p9']);
  expect(enqueuePulses(queue, [], 4_000)).toEqual([]);
});

let root: ReturnType<typeof createRoot>, host: HTMLDivElement;
let left: number, reduced: boolean, messages: TeamCoordinationMessage[];
const target = { workspaceId: 'w', projectId: 'p', expectedMemberId: 'owner' };
const read = vi.fn(async () => ({ ...target, cardId: 'a', canManage: false, group: group(messages) }));
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const path = () => document.querySelector('.board-exchange-pulse path')?.getAttribute('d');
const render = (showTarget = true) => act(async () => {
  root.render(<div className="board-page">
    <BoardAgentExchange {...target} animate cards={cards} language="de" observedAt={clock(0)} onOpenCard={vi.fn()} />
    {cards.slice(0, showTarget ? 2 : 1).map(card => <div key={card.id} className="board-card-wrap" data-card-id={card.id}>
      <button className="task-card" type="button">{card.title}</button></div>)}
  </div>);
});
beforeEach(() => {
  left = 300; messages = []; reduced = false;
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  vi.stubGlobal('studio', { teamCoordination: read });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
    return new DOMRect(this.parentElement?.dataset.cardId === 'b' ? left : 20, 40, 100, 80);
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); read.mockClear();
});

it('plays one short packet at a time, follows scroll and resize, then answers in reverse', async () => {
  await render();
  expect(read).toHaveBeenCalledWith({ ...target, cardId: 'a' });
  expect(path()).toBeUndefined();
  messages = [question, answer];
  await tick(5_000);
  expect(path()).toMatch(/^M 120 80 .*300 80$/);
  expect(document.querySelectorAll('.board-exchange-pulse')).toHaveLength(1);
  expect(document.querySelector('.board-exchange-pulse rect animateMotion')?.getAttribute('path')).toBe(path());
  left = 320;
  await act(async () => { host.dispatchEvent(new Event('scroll')); });
  expect(path()).toMatch(/320 80$/);
  left = 340;
  await act(async () => { window.dispatchEvent(new Event('resize')); });
  expect(path()).toMatch(/340 80$/);
  await tick(850);
  expect(path()).toMatch(/^M 340 80 .*120 80$/);
  await tick(850);
  expect(path()).toBeUndefined();
  await tick(5_000);
  expect(path()).toBeUndefined();
});

it('does not replay loaded history or reconnects and clears stale content on denied access', async () => {
  messages = [question];
  await render();
  expect(path()).toBeUndefined();
  read.mockRejectedValueOnce(Error('Connection failed'));
  await tick(5_000);
  messages = [question, answer];
  await tick(5_000);
  expect(path()).toBeUndefined();
  expect(host.querySelector('.exchange-trigger')).not.toBeNull();
  read.mockRejectedValueOnce(Error('Team access was revoked'));
  await tick(5_000);
  expect(host.querySelector('.exchange-trigger')).toBeNull();
});

it.each(['filtered', 'offscreen', 'reduced'] as const)('keeps details without pulses for %s cards', async mode => {
  if (mode === 'offscreen') left = innerWidth + 20;
  reduced = mode === 'reduced';
  await render(mode !== 'filtered');
  messages = [question, answer];
  await tick(5_000);
  expect(path()).toBeUndefined();
  expect(host.querySelector('.exchange-trigger')?.getAttribute('aria-label')).toBe('Agentenabstimmung · 1');
  expect(host.textContent).not.toContain(question.text);
  left = 300; reduced = false;
  await render();
  await tick(5_000);
  expect(path()).toBeUndefined();
});
