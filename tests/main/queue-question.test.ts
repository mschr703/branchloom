import { randomUUID } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import { agentQuestionDecisionCount, agentQuestions, answerAgentQuestions, recordAgentQuestion } from '../../src/main/agent-questions';
import { localCardStates } from '../../src/main/local-card-states';
import { queueRetry } from '../../src/shared/queue-cards';
import { usualQueueColumns } from '../../src/shared/queue-route';
import { board, closeBoards, type Board } from './queue-side-by-side-fixture';

afterEach(closeBoards);
const TIME = 60_000;

function running(cards: number, capacity: number): Board {
  const f = board({ cards, capacity }), { work, done } = usualQueueColumns(f.columns);
  f.start({ templateWorkflowId: f.store.saveQueueRoute({ projectId: f.project.id, name: 'Automatik', workColumnId: work, doneColumnId: done, agentId: f.claude.id, model: null, effort: null }).id });
  return f;
}
function ask(f: Board, title: string, question: string) {
  const session = f.sessionOf(title);
  f.store.db.prepare('INSERT OR IGNORE INTO session_card_revisions (session_id, card_id, content_revision) SELECT ?, id, content_revision FROM cards WHERE id = ?').run(session.id, session.cardId);
  return recordAgentQuestion(f.store, { sessionId: session.id, requestId: randomUUID(), question });
}
const shown = (f: Board, id: string) => agentQuestions(f.store, f.project.id).find(item => item.id === id)!;
const starts = (f: Board, title: string) => f.starts.filter(start => start.title === title).length;
const answer = (f: Board, id: string, text: string, goOn = (workflowId: string) => { f.queue.retryCard(queueRetry(f.store.workflow(workflowId))); }) =>
  answerAgentQuestions(f.store, { projectId: f.project.id, questionIds: [id], expectedRevisions: { [id]: shown(f, id).cardRevision }, answer: text },
    () => { throw new Error('Nothing is sent to a run that has ended.'); }, goOn);

it('keeps the question of a run that ended with it, and does not take it for a failure', async () => {
  const f = running(5, 3);
  for (const title of ['Karte 1', 'Karte 2', 'Karte 3']) { ask(f, title, `May ${title} use the old tool?`); await f.stopShort(title); }
  expect(f.now().state).toBe('running');
  expect(f.running()).toEqual(['Karte 4', 'Karte 5']);
  expect(f.flowOf('Karte 1')).toMatchObject({ state: 'paused', pauseReason: 'review', question: { text: 'May Karte 1 use the old tool?' }, queueHold: { reason: 'Der Agent wartet auf deine Antwort.' } });
  expect(agentQuestionDecisionCount(f.store, f.project.id)).toBe(3);
  expect(agentQuestions(f.store, f.project.id)[0]).toMatchObject({ ended: true, receivable: false, paused: false });
  expect(localCardStates(f.store, f.store.snapshot(f.project.id)).get(f.id('Karte 1'))?.needs?.length).toBeGreaterThan(0);
}, TIME);

it('goes on with this card alone as soon as the answer is there', async () => {
  const f = running(3, 2), first = ask(f, 'Karte 1', 'May I use the old tool?');
  await f.stopShort('Karte 1');
  const other = ask(f, 'Karte 2', 'Which colour?');
  await f.stopShort('Karte 2');
  expect(answer(f, first.id, 'No, leave it untested.')).toMatchObject([{ delivery: 'delivered', answer: 'No, leave it untested.' }]);
  expect([starts(f, 'Karte 1'), starts(f, 'Karte 2')]).toEqual([2, 1]);
  expect(f.flowOf('Karte 1')).toMatchObject({ state: 'running' });
  expect(f.flowOf('Karte 1')!.question).toBeUndefined();
  expect(shown(f, other.id)).toMatchObject({ ended: true, delivery: 'open' });
  // The second click of a double click.
  expect(() => answer(f, first.id, 'No, leave it untested.')).toThrow('already answered');
  expect(starts(f, 'Karte 1')).toBe(2);
}, TIME);

it('waits for every answer the same run needs', async () => {
  const f = running(1, 1), first = ask(f, 'Karte 1', 'May I use the old tool?'), second = ask(f, 'Karte 1', 'Which colour?');
  await f.stopShort('Karte 1');
  expect(answer(f, first.id, 'No.')).toMatchObject([{ delivery: 'prepared' }]);
  expect(starts(f, 'Karte 1')).toBe(1);
  expect(f.flowOf('Karte 1')!.question).toMatchObject({ id: second.id });
  answer(f, second.id, 'Green.');
  expect(starts(f, 'Karte 1')).toBe(2);
  expect([shown(f, first.id).delivery, shown(f, second.id).delivery]).toEqual(['delivered', 'delivered']);
}, TIME);

it('keeps the answer when the card could not start, and drops a question once the card went on without it', async () => {
  const f = running(2, 2), first = ask(f, 'Karte 1', 'May I use the old tool?'), second = ask(f, 'Karte 2', 'Which colour?');
  await f.stopShort('Karte 1'); await f.stopShort('Karte 2');
  expect(answer(f, first.id, 'No.', () => { throw new Error('No free place.'); })).toMatchObject([{ delivery: 'prepared', answer: 'No.', deliveryNote: 'No free place.' }]);
  expect(f.flowOf('Karte 1')!.question).toBeUndefined();
  f.queue.retryCard(queueRetry(f.flowOf('Karte 2')!));
  expect(shown(f, second.id)).toMatchObject({ ended: false, receivable: false });
  expect(agentQuestionDecisionCount(f.store, f.project.id)).toBe(0);
}, TIME);
