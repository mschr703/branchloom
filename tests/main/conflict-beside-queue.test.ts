import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startCardMerge, stopCardMerge } from '../../src/main/card-merge-steps';
import { saveCardWork } from '../../src/main/card-work-commit';
import { divergentIntegration, joinDivergentIntegration } from '../../src/main/divergent-integration';
import { attestIntegrationReview, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { approveIntegration, enqueueIntegration, integrationQueue, prepareIntegration, releaseIntegration, withdrawIntegration } from '../../src/main/integration-queue';
import { usualQueueColumns } from '../../src/shared/queue-route';
import { board, closeBoards, runByHand, type Board } from './queue-side-by-side-fixture';

const TIME = 60_000;
let f: Board;
const inLine = () => integrationQueue(f.store, f.project.id).filter(item => item.state !== 'integrated').map(item => f.store.card(item.cardId).title);
const succeed = async (title: string, text: string) => {
  f.commit(f.store.cardWorktree(f.id(title))!.path, 'fare.txt', text);
  await f.succeed(title, false);
};
const adopt = (title: string, withoutTest = false) => {
  const cardId = f.id(title);
  enqueueIntegration(f.store, cardId); prepareIntegration(f.store, cardId);
  attestIntegrationReview(f.store, { cardId, confirm: true });
  const { state } = approveIntegration(f.store, { cardId, confirm: true, ...(withoutTest && { withoutTest }) });
  f.queue.onBoardChanged(f.project.id);
  return state;
};
/** The button „Übernehmen“ up to the question who decides. */
const conflicts = (title: string) => {
  const cardId = f.id(title);
  enqueueIntegration(f.store, cardId);
  expect(prepareIntegration(f.store, cardId).state).toBe('blocked');
  return joinDivergentIntegration(f.store, cardId).conflicts;
};

afterEach(closeBoards);

describe('a conflict while the queue goes on', () => {
  /** Two cards of the queue changed the same line. The first one is in the project, and the queue goes on with others. */
  beforeEach(async () => {
    f = board({ cards: 5, capacity: 2 });
    f.commit(f.path, 'fare.txt', 'fare 1\n');
    const { work, done } = usualQueueColumns(f.columns);
    f.start({ templateWorkflowId: f.store.saveQueueRoute({ projectId: f.project.id, name: 'Automatik', workColumnId: work, doneColumnId: done, agentId: f.codex.id, model: null, effort: null }).id });
    await succeed('Karte 1', 'fare 2\n'); await succeed('Karte 2', 'fare 3\n');
    expect(adopt('Karte 1')).toBe('integrated');
    expect(f.running()).toEqual(['Karte 3', 'Karte 4']);
  });

  it('is solved in the folder of the card, and nobody has to pause the queue', async () => {
    expect(conflicts('Karte 2')).toEqual(['fare.txt']);
    expect(startCardMerge(f.store, { cardId: f.id('Karte 2') })).toMatchObject({ open: ['fare.txt'] });
    expect(inLine()).toEqual([]);
    expect([f.now().state, f.running()]).toEqual(['running', ['Karte 3', 'Karte 4']]);

    // A place gets free only when no card is left, so the agent of the person starts then.
    for (const title of ['Karte 3', 'Karte 4', 'Karte 5']) await f.succeed(title);
    await runByHand(f, 'Karte 2', { own: true, loose: 'note.txt' });
    writeFileSync(join(f.store.cardWorktree(f.id('Karte 2'))!.path, 'fare.txt'), 'fare 2 and 3\n');
    saveCardWork(f.store, { cardId: f.id('Karte 2') });
    // The project has no test, so the person confirms the joined result without one.
    expect(adopt('Karte 2', true)).toBe('integrated');
    expect([f.column('Karte 2'), f.now().state, f.git(f.path, 'show', 'HEAD:fare.txt')]).toEqual(['Done', 'running', 'fare 2 and 3']);
  }, TIME);

  it('can be left, also twice and after the merge began', () => {
    const head = f.git(f.path, 'rev-parse', 'HEAD'), cardId = f.id('Karte 2');
    for (let round = 0; round < 2; round += 1) {
      expect(conflicts('Karte 2')).toEqual(['fare.txt']);
      withdrawIntegration(f.store, cardId);
      expect([inLine(), divergentIntegration(f.store, cardId)]).toEqual([[], null]);
    }
    startCardMerge(f.store, { cardId }); stopCardMerge(f.store, { cardId });
    expect(f.git(f.store.cardWorktree(cardId)!.path, 'status', '--porcelain')).toBe('');
    expect([f.git(f.path, 'rev-parse', 'HEAD'), f.now().state, f.running()]).toEqual([head, 'running', ['Karte 3', 'Karte 4']]);
  }, TIME);
});

it('keeps its place in the line only as long as the queue works on the card', async () => {
  let pass!: () => void;
  const f = board({ cards: 3, capacity: 2, check: (store, _project, _flow, cardId) => new Promise(done => { enqueueIntegration(store, cardId); pass = done; }) });
  setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
  f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
  f.start();
  await f.succeed('Karte 1');
  const cardId = f.id('Karte 1');
  expect(f.active()).toContain('Karte 1');
  expect(() => withdrawIntegration(f.store, cardId)).toThrow('The queue is still working on this card.');
  expect(releaseIntegration(f.store, cardId)).toBe(false);
  pass();
  // The test left no proof here, so the queue sets the card aside for a person.
  await vi.waitFor(() => expect(f.active()).not.toContain('Karte 1'));
  withdrawIntegration(f.store, cardId);
  expect([integrationQueue(f.store, f.project.id), f.now().state]).toEqual([[], 'running']);
}, TIME);
