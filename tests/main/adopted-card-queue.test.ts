import { afterEach, describe, expect, it } from 'vitest';
import { attestIntegrationReview } from '../../src/main/integration-evidence';
import { approveIntegration, enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { usualQueueColumns } from '../../src/shared/queue-route';
import { waitsForALook } from '../../src/shared/queue-cards';
import { board, closeBoards, type Board } from './queue-side-by-side-fixture';

afterEach(closeBoards);
const TIME = 60_000;

const switchOn = (f: Board) => {
  const { work, done } = usualQueueColumns(f.columns);
  f.start({ templateWorkflowId: f.store.saveQueueRoute({ projectId: f.project.id, name: 'Automatik', workColumnId: work, doneColumnId: done, agentId: f.codex.id, model: null, effort: null }).id });
};
/** What the button „Übernehmen“ does, one call after the other. */
const adopt = (f: Board, title: string) => {
  const cardId = f.id(title);
  enqueueIntegration(f.store, cardId); prepareIntegration(f.store, cardId);
  attestIntegrationReview(f.store, { cardId, confirm: true });
  approveIntegration(f.store, { cardId, confirm: true });
  f.queue.onBoardChanged(f.project.id);
};

describe('adopting a result while the queue works', () => {
  it('finishes the card and lets the one behind it start', async () => {
    const f = board({ cards: 2, capacity: 2 });
    setCardRunDependencies(f.store, { cardId: f.id('Karte 2'), prerequisiteCardIds: [f.id('Karte 1')] });
    switchOn(f);
    await f.succeed('Karte 1');
    expect(f.column('Karte 1')).toBe('Review');
    expect(waitsForALook(f.flowOf('Karte 1')!)).toBe(true);
    expect(f.running()).toEqual([]);
    adopt(f, 'Karte 1');
    expect(f.column('Karte 1')).toBe('Done');
    expect(f.flowOf('Karte 1')).toMatchObject({ state: 'done', currentStep: 2 });
    expect(f.running()).toEqual(['Karte 2']);
    expect(f.now()).toMatchObject({ state: 'running', completedCount: 1 });
  }, TIME);

  it('does not disturb the cards beside it', async () => {
    const f = board({ cards: 3, capacity: 2 });
    switchOn(f);
    await f.succeed('Karte 1');
    const before = f.running();
    expect(before).toHaveLength(2);
    adopt(f, 'Karte 1');
    expect(f.running()).toEqual(before);
    expect(f.active()).toEqual(before);
    expect(f.now().state).toBe('running');
  }, TIME);

  it('leaves a paused queue paused', async () => {
    const f = board({ cards: 2, capacity: 1 });
    switchOn(f);
    await f.succeed('Karte 1');
    f.pause();
    const reason = f.now().pauseReason;
    adopt(f, 'Karte 1');
    expect(f.column('Karte 1')).toBe('Done');
    expect(f.now()).toMatchObject({ state: 'paused', pauseReason: reason });
    expect(f.running()).toEqual([]);
  }, TIME);
});
