import { afterEach, expect, it } from 'vitest';
import { DONE_MARKER } from '../../src/main/cli';
import { REVIEW_PASS_MARKER } from '../../src/main/queue-agent-review';
import { queueRetry } from '../../src/shared/queue-cards';
import { board, closeBoards, type Board } from './queue-side-by-side-fixture';

afterEach(closeBoards);
const TIME = 120_000, SAID = 'The second report still gives points.', PASSED = `No blocking findings.\n${REVIEW_PASS_MARKER}\n${DONE_MARKER}`;

/** A queue whose cards are written by Codex and reviewed by Claude Code. */
function reviewedQueue(cards: number, capacity: number): Board {
  const f = board({ cards, capacity });
  const [write] = f.template.steps;
  const route = f.store.createWorkflow({ projectId: f.project.id, name: 'Write and review', cardIds: f.template.cardIds, steps: [
    { ...write!, useWorktree: true },
    { ...write!, id: 'review', columnId: f.columns[3]!.id, agentId: f.claude.id, useWorktree: true, qualityReview: true },
  ] });
  f.start({ templateWorkflowId: route.id });
  return f;
}
const last = (f: Board, title: string) => f.starts.filter(start => start.title === title).at(-1)!;
const starts = (f: Board, title: string) => f.starts.filter(start => start.title === title).map(start => [start.agentId === f.codex.id ? 'Codex' : 'Claude', start.readOnly === true]);
const review = (f: Board, title: string, said: string) => f.end(title, 0, said);
const refuse = async (f: Board, title: string) => { await f.succeed(title); await review(f, title, SAID); };
const go = (f: Board, title: string, correct = false, shown = f.flowOf(title)!) => f.queue.retryCard({ ...queueRetry(shown), ...(correct && { correct: true }) });

it('goes on without a card the review did not release and takes it back once its agent corrects it', async () => {
  const f = reviewedQueue(3, 3);
  await refuse(f, 'Karte 1');
  const shown = f.flowOf('Karte 1')!;
  expect(shown).toMatchObject({ state: 'paused', currentStep: 1, refused: { step: 0, cards: [{ text: SAID }] } });
  expect(shown.queueHold).toBeDefined();
  expect(f.now().state).toBe('running');
  expect(f.active()).not.toContain('Karte 1');

  go(f, 'Karte 1', true, shown);
  expect(f.flowOf('Karte 1')).toMatchObject({ state: 'running', currentStep: 0 });
  expect(f.flowOf('Karte 1')!.queueHold).toBeUndefined();
  expect(f.active()).toContain('Karte 1');
  expect(last(f, 'Karte 1')).toMatchObject({ agentId: f.codex.id, rework: [{ about: 'review', reason: SAID }] });
  // The second click of a double click.
  expect(() => go(f, 'Karte 1', true, shown)).toThrow('Workflow changed');

  await f.succeed('Karte 1');
  await review(f, 'Karte 1', PASSED);
  expect(starts(f, 'Karte 1')).toEqual([['Codex', false], ['Claude', true], ['Codex', false], ['Claude', true]]);
  expect(f.flowOf('Karte 1')!.state).toBe('done');
  expect(f.store.db.prepare('SELECT card_id FROM queue_agent_reviews').pluck().all()).toEqual([f.id('Karte 1')]);
}, TIME);

it('corrects the card while a queue that takes one card at a time has stopped because of it', async () => {
  const f = reviewedQueue(2, 1);
  await refuse(f, 'Karte 1');
  expect(f.now().state).toBe('paused');
  go(f, 'Karte 1', true);
  expect(f.running()).toEqual(['Karte 1']);
  expect(last(f, 'Karte 1')).toMatchObject({ agentId: f.codex.id, rework: [{ reason: SAID }] });
  expect(starts(f, 'Karte 2')).toEqual([]);
}, TIME);

it('accepts the release of a card that an earlier start of the queue took, but not for taking it over unattended', async () => {
  const f = reviewedQueue(2, 1);
  await refuse(f, 'Karte 1');
  go(f, 'Karte 1', true);
  f.queue.setState({ projectId: f.project.id, state: 'running' });
  await f.succeed('Karte 1');
  await review(f, 'Karte 1', PASSED);
  expect(f.flowOf('Karte 1')).toMatchObject({ state: 'done' });
  expect(f.now().state).toBe('running');
  expect(f.running()).toEqual(['Karte 2']);
  expect(f.store.db.prepare('SELECT card_id FROM queue_agent_reviews').pluck().all()).toEqual([]);
}, TIME);

it.each([1, 3])('learns that the review of a card could not begin, with %i cards at a time', async capacity => {
  const f = reviewedQueue(4, capacity), why = expect.stringContaining('cannot see bild.png') as string;
  f.commit(last(f, 'Karte 1').folder!, 'bild.png', '\0\x01');
  await f.succeed('Karte 1', false);
  expect(f.flowOf('Karte 1')).toMatchObject({ state: 'paused', currentStep: 1, startError: { message: why } });
  if (capacity === 1) expect(f.now()).toMatchObject({ state: 'paused', pauseReason: why });
  else {
    expect(f.flowOf('Karte 1')!.queueHold).toMatchObject({ reason: why });
    expect(f.running()).toEqual(['Karte 2', 'Karte 3', 'Karte 4']);
  }
}, TIME);

it('still corrects the card when the first start of its agent failed', async () => {
  const f = reviewedQueue(2, 2);
  await refuse(f, 'Karte 1');
  f.state.refuses = 'Karte 1';
  expect(() => go(f, 'Karte 1', true)).toThrow('Synthetic refusal');
  expect(f.flowOf('Karte 1')).toMatchObject({ state: 'paused', currentStep: 0 });
  f.state.refuses = '';
  // Whoever starts it from here on knows nothing about the review, neither the queue itself nor a restarted app.
  go(f, 'Karte 1');
  expect(last(f, 'Karte 1')).toMatchObject({ agentId: f.codex.id, rework: [{ about: 'review', reason: SAID }] });
  expect(starts(f, 'Karte 1')).toEqual([['Codex', false], ['Claude', true], ['Codex', false]]);
}, TIME);
