import { randomUUID } from 'node:crypto';
import { setProjectRunPause } from '../../src/main/project-pause';
import { afterEach, expect, it } from 'vitest';
import { agentQuestionDecisionCount, agentQuestions, answerAgentQuestions, recordAgentQuestion } from '../../src/main/agent-questions';
import { localCardStates } from '../../src/main/local-card-states';
import { cardStartParts } from '../../src/main/start-package';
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
const again = (f: Board, workflowId: string) => { f.queue.retryCard(queueRetry(f.store.workflow(workflowId))); };
const rules = Array.from({ length: 120 }, (_, index) => `Rule ${index}: keep it simple.`).join('\n');
const told = (f: Board, title: string) => cardStartParts(f.store, { cardId: f.id(title), checkout: { path: f.path, ownFolder: true } }).find(part => part.id === 'answers')!.text;
const answer = (f: Board, id: string, text: string, goOn = (workflowId: string) => again(f, workflowId)) =>
  answerAgentQuestions(f.store, { projectId: f.project.id, questionIds: [id], expectedRevisions: { [id]: shown(f, id).cardRevision }, answer: text },
    () => { throw new Error('This one-shot run cannot accept terminal input.'); }, goOn);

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
  again(f, f.flowOf('Karte 1')!.id);
  expect(shown(f, first.id)).toMatchObject({ delivery: 'delivered', deliveryNote: null });
  f.queue.retryCard(queueRetry(f.flowOf('Karte 2')!));
  expect(shown(f, second.id)).toMatchObject({ ended: false, receivable: false });
  expect(agentQuestionDecisionCount(f.store, f.project.id)).toBe(0);
}, TIME);

it('gives the next run every word of these answers, and shortens them once a run had them', async () => {
  const f = running(1, 1);
  const first = ask(f, 'Karte 1', 'Which rules?'), second = ask(f, 'Karte 1', 'Which names?');
  await f.stopShort('Karte 1');
  answer(f, first.id, rules, () => undefined);
  answer(f, second.id, rules.replaceAll('Rule', 'Name'), () => undefined);
  expect(told(f, 'Karte 1')).toContain('- You asked: Which rules?\n  The user answered: Rule 0: keep it simple.\n  Rule 1');
  for (const last of ['Rule 119', 'Name 119']) expect(told(f, 'Karte 1')).toContain(last);
  // No place was free, so nothing has reached the agent yet.
  expect(shown(f, first.id)).toMatchObject({ delivery: 'prepared', deliveryNote: null });
  again(f, f.flowOf('Karte 1')!.id);
  expect(told(f, 'Karte 1')).not.toContain('Rule 119');
  expect(shown(f, first.id).delivery).toBe('delivered');
}, TIME);

it('goes on by itself with an answer that came while the run was still working', async () => {
  const f = running(4, 3), titles = ['Karte 1', 'Karte 2', 'Karte 3'];
  for (const title of titles) {
    const { id } = ask(f, title, `May ${title} use the old tool?`);
    expect(shown(f, id)).toMatchObject({ receivable: true, oneShot: true });
    // The program takes no input. The answer lies ready and is not lost.
    expect(answer(f, id, rules)).toMatchObject([{ delivery: 'prepared', deliveryNote: null, receivable: false }]);
    expect(told(f, title)).toContain('Rule 119');
  }
  for (const title of titles) await f.stopShort(title);
  expect(titles.map(title => starts(f, title))).toEqual([2, 2, 2]);
  expect([f.now().state, f.flowOf('Karte 1')!.queueHold, starts(f, 'Karte 4')]).toEqual(['running', undefined, 0]);
  expect(agentQuestions(f.store, f.project.id).map(item => item.delivery)).toEqual(['delivered', 'delivered', 'delivered']);
  // The answers have arrived. A run that ends undone once more is a matter for the person.
  await f.stopShort('Karte 1');
  expect(starts(f, 'Karte 1')).toBe(2);
  expect(f.flowOf('Karte 1')).toMatchObject({ state: 'paused', queueHold: {} });
}, TIME);

it('needs no second run when the agent gets done in spite of its question, and never repeats a run that broke', async () => {
  const f = running(2, 2);
  for (const title of ['Karte 1', 'Karte 2']) answer(f, ask(f, title, 'Which colour?').id, 'Green.');
  await f.succeed('Karte 1'); await f.fail('Karte 2');
  expect([starts(f, 'Karte 1'), starts(f, 'Karte 2')]).toEqual([1, 1]);
  expect(f.column('Karte 1')).toBe('Review');
  expect(f.flowOf('Karte 2')).toMatchObject({ state: 'paused', pauseReason: 'review' });
  expect(told(f, 'Karte 2')).toContain('The user answered: Green.');
}, TIME);

it('starts nothing after the queue has stopped, and takes the answered card along when somebody starts it again', async () => {
  const f = running(2, 2);
  answer(f, ask(f, 'Karte 1', 'Which colour?').id, 'Green.');
  // The end of the queue comes while its agents still work. They may finish their step.
  f.store.db.prepare('UPDATE project_queues SET run_until = ? WHERE project_id = ?').run(new Date(Date.now() - 1_000).toISOString(), f.project.id);
  f.queue.onBoardChanged(f.project.id);
  expect(f.now().state).toBe('paused');
  await f.stopShort('Karte 1');
  expect([starts(f, 'Karte 1'), f.flowOf('Karte 1')!.startError]).toEqual([1, undefined]);
  f.start({ templateWorkflowId: f.now().templateWorkflowId!, runUntil: null });
  expect(starts(f, 'Karte 1')).toBe(2);
  expect(f.flowOf('Karte 1')).toMatchObject({ state: 'running' });
}, TIME);

it('waits without a complaint while the whole project is stopped', async () => {
  const f = running(2, 2);
  answer(f, ask(f, 'Karte 1', 'Which colour?').id, 'Green.');
  setProjectRunPause(f.store, { projectId: f.project.id, paused: true });
  await f.stopShort('Karte 1');
  expect([starts(f, 'Karte 1'), f.flowOf('Karte 1')!.startError]).toEqual([1, undefined]);
  await f.succeed('Karte 2');
  setProjectRunPause(f.store, { projectId: f.project.id, paused: false });
  // The queue of a project that was stopped only goes on when somebody starts it.
  f.queue.onBoardChanged(f.project.id);
  expect(starts(f, 'Karte 1')).toBe(1);
  f.start({ templateWorkflowId: f.now().templateWorkflowId!, runUntil: null });
  expect(starts(f, 'Karte 1')).toBe(2);
}, TIME);
