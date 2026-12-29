import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OutputEvents } from '../../src/main/output-events';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function fixture() {
  const sent: string[] = [], moments = new Set<number>();
  const events = new OutputEvents(({ cardId, type, data }) => { sent.push(`${cardId}: ${type === 'output' ? data : type}`); moments.add(Date.now()); });
  const output = (cardId: string, data: string) => events.send({ sessionId: `run-${cardId}`, cardId, type: 'output', data });
  return { sent, moments, events, output };
}

it('shows the first piece at once and collects the next ones of all runs for a tenth of a second', async () => {
  const { sent, output } = fixture();
  output('fence', '1');
  expect(sent).toEqual(['fence: 1']);
  output('fence', '2'); output('gate', 'a'); output('fence', '3');
  expect(sent).toEqual(['fence: 1']);
  await vi.advanceTimersByTimeAsync(100);
  expect(sent).toEqual(['fence: 1', 'fence: 23', 'gate: a']);
  // Nothing came for a while, so the next piece is a first one again.
  await vi.advanceTimersByTimeAsync(100);
  output('gate', 'b');
  expect(sent.at(-1)).toBe('gate: b');
});

it('reaches the window ten times a second at most while four terminals redraw thirty times, without losing a character', async () => {
  const { sent, moments, output } = fixture(), cards = ['fence', 'gate', 'pond', 'shed'];
  for (let i = 0; i < 31; i++) {
    for (const card of cards) output(card, `${i},`);
    await vi.advanceTimersByTimeAsync(32);
  }
  await vi.advanceTimersByTimeAsync(100);
  expect(moments.size).toBeLessThanOrEqual(11);
  const whole = Array.from({ length: 31 }, (_, i) => `${i},`).join('');
  for (const card of cards)
    expect(sent.filter(line => line.startsWith(`${card}: `)).map(line => line.slice(card.length + 2)).join('')).toBe(whole);
});

it('lets the end of a run follow the text before it', () => {
  const { sent, events, output } = fixture();
  output('fence', '1'); output('fence', '2'); output('gate', 'a');
  events.send({ sessionId: 'run-fence', cardId: 'fence', type: 'state', data: 'Agent exited (0)', state: 'exited' });
  expect(sent).toEqual(['fence: 1', 'fence: 2', 'fence: state']);
});

it('shows what a person types without delay, and only in that terminal', async () => {
  const { sent, events, output } = fixture();
  output('fence', '1'); output('fence', '2'); output('gate', 'a');
  events.typed('run-fence');
  output('fence', 'x');
  expect(sent).toEqual(['fence: 1', 'fence: 2x']);
  output('fence', 'y');
  expect(sent.at(-1)).toBe('fence: y');
  // A second after the last key it is a run like the others.
  await vi.advanceTimersByTimeAsync(1_000);
  output('fence', '3'); output('fence', '4');
  expect(sent.slice(-2)).toEqual(['gate: a', 'fence: 3']);
});

it('hands over what is waiting before the window reads the saved text, and never a second time', async () => {
  const { sent, events, output } = fixture();
  output('fence', '1'); output('fence', '2'); output('gate', 'a');
  events.release();
  expect(sent).toEqual(['fence: 1', 'fence: 2', 'gate: a']);
  events.release();
  await vi.advanceTimersByTimeAsync(500);
  expect(sent).toHaveLength(3);
});
