import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { saveCardWorkspace } from '../../src/main/card-workspace';
import { deviceRunOverview } from '../../src/main/device-run-overview';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { assertPredecessorCode } from '../../src/main/predecessor-code';
import { queueOutlook } from '../../src/main/queue-outlook';
import { queueStartPreview } from '../../src/main/queue-start-review';
import { saveTeamCoordination } from '../../src/main/team-coordination';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { WAITING_FOR_CARDS } from '../../src/shared/queue-cards';
import { board, closeBoards, finishByHand, runByHand, type Board, type BoardOptions } from './queue-side-by-side-fixture';

afterEach(closeBoards);

/** Karte 2 builds on Karte 1. The person let an agent work on Karte 1 without the queue and finished the card. */
async function built(options: BoardOptions, leaves: Parameters<typeof runByHand>[2], before: (f: Board) => void = () => undefined) {
  const f = board({ cards: 3, capacity: 2, ...options });
  setCardRunDependencies(f.store, { cardId: f.id('Karte 2'), prerequisiteCardIds: [f.id('Karte 1')] });
  before(f);
  await runByHand(f, 'Karte 1', leaves);
  finishByHand(f, 'Karte 1', 'Karte 2');
  return f;
}
const waiting = (f: Board) => queueOutlook(f.store, f.project.id).waiting.cards.map(card => [card.title, ...card.waitsFor.map(wait => `${wait.title}: ${wait.state}`)]);

describe('a card whose folder would lack the code of the card before', () => {
  it('stays in To Do while those changes lie in the project folder without a commit', async () => {
    const f = await built({}, { loose: 'harvest.txt' });
    expect(waiting(f)).toEqual([['Karte 2', 'Karte 1: project']]);
    f.start();
    expect(f.running()).toEqual(['Karte 3']);
    expect(f.now()).toMatchObject({ state: 'running', pauseReason: WAITING_FOR_CARDS });
    f.reopen();
    expect(waiting(f)).toEqual([['Karte 2', 'Karte 1: project']]);
  });

  it('starts by itself soon after the person committed them outside of the app', async () => {
    const f = await built({}, { loose: 'harvest.txt' });
    f.start();
    f.queue.checkWaiting();
    expect(f.running()).toEqual(['Karte 3']);
    f.git(f.path, 'add', '.'); f.git(f.path, 'commit', '-qm', 'Keep the harvest');
    f.queue.checkWaiting();
    expect(f.running()).toEqual(['Karte 3', 'Karte 2']);
  });

  it('starts when it works in the project folder itself and finds the changes there', async () => {
    const f = await built({ cards: 2 }, { loose: 'harvest.txt' }, board => saveCardWorkspace(board.store.db, board.id('Karte 2'), { folder: 'project', baseRef: null }));
    expect(waiting(f)).toEqual([]);
    f.start();
    expect(f.running()).toEqual(['Karte 2']);
    expect(f.starts[0]!.folder).toBeNull();
  });

  it('follows the route when the queue takes one card at a time', async () => {
    const inProject = await built({ capacity: 1, cards: 2 }, { loose: 'harvest.txt' });
    inProject.start();
    expect(inProject.running()).toEqual(['Karte 2']);
    const inFolder = await built({ capacity: 1, cards: 2, steps: [{ useWorktree: true }] }, { loose: 'harvest.txt' });
    inFolder.start();
    expect(inFolder.running()).toEqual([]);
    expect(waiting(inFolder)).toEqual([['Karte 2', 'Karte 1: project']]);
    // The first step belongs to a person. The folder is the one of the first agent.
    const later = await built({ capacity: 1, cards: 2, steps: [{ agentId: null }, { useWorktree: true }] }, { loose: 'harvest.txt' });
    expect(queueStartPreview(later.store, { projectId: later.project.id, templateWorkflowId: later.template.id, durationHours: 1 }).waiting.cards).toMatchObject([{ title: 'Karte 2' }]);
  });

  it('judges by the route of the review, not by the one saved before', async () => {
    const f = await built({ capacity: 1, cards: 2, steps: [{ useWorktree: true }] }, { loose: 'harvest.txt' });
    const other = f.store.createWorkflow({ projectId: f.project.id, name: 'Im Projektordner', cardIds: [f.template.cardIds[0]!],
      steps: [{ id: 'one', columnId: f.columns[2]!.id, agentId: f.codex.id, requireApproval: false }] });
    f.start();
    f.pause();
    const review = (templateWorkflowId: string) => queueStartPreview(f.store, { projectId: f.project.id, templateWorkflowId, durationHours: 1 });
    expect(review(f.template.id)).toMatchObject({ candidates: [], waiting: { cards: [{ title: 'Karte 2', waitsFor: [{ title: 'Karte 1', state: 'project' }] }] } });
    expect(review(other.id)).toMatchObject({ candidates: [{ title: 'Karte 2' }], waiting: { cards: [] } });
  });

  it('stays while its own folder is older than that code, and starts once it was updated', async () => {
    const f = await built({}, { commit: 'harvest.txt' }, board => { ensureCardWorktree(board.store, board.id('Karte 2')); });
    expect(waiting(f)).toEqual([['Karte 2', 'Karte 1: behind']]);
    f.start();
    f.queue.checkWaiting();
    expect(f.running()).toEqual(['Karte 3']);
    f.git(f.store.cardWorktree(f.id('Karte 2'))!.path, 'merge', '-q', '--ff-only', 'main');
    f.queue.checkWaiting();
    expect(f.running()).toEqual(['Karte 3', 'Karte 2']);
  });

  it('says when Git cannot tell whether the code is there', async () => {
    const f = await built({}, { own: true, loose: 'harvest.txt' });
    expect(waiting(f)).toEqual([['Karte 2', 'Karte 1: result']]);
    const link = join(f.store.cardWorktree(f.id('Karte 1'))!.path, '.git');
    // Git for Windows hides this file, and a hidden file cannot be written over.
    rmSync(link);
    writeFileSync(link, 'gitdir: nowhere\n');
    expect(waiting(f)).toEqual([['Karte 2', 'Karte 1: unknown']]);
  });

  it('starts without that code when the person already agreed to it, until the card before changes', async () => {
    const f = await built({ cards: 2 }, { own: true, commit: 'harvest.txt' });
    assertPredecessorCode(f.store, f.id('Karte 2'), true, [f.id('Karte 1')]);
    expect(waiting(f)).toEqual([]);
    f.commit(f.store.cardWorktree(f.id('Karte 1'))!.path, 'more.txt', 'later');
    expect(waiting(f)).toEqual([['Karte 2', 'Karte 1: result']]);
    assertPredecessorCode(f.store, f.id('Karte 2'), true, [f.id('Karte 1')]);
    f.start();
    expect(f.running()).toEqual(['Karte 2']);
  });

  it('leaves the order of cards with a team agreement to that agreement, but still asks for a takeover', async () => {
    const f = board({ cards: 4, capacity: 2 });
    setCardRunDependencies(f.store, { cardId: f.id('Karte 2'), prerequisiteCardIds: [f.id('Karte 1')] });
    ensureCardWorktree(f.store, f.id('Karte 2'));
    f.store.moveCard({ id: f.id('Karte 4'), columnId: f.columns.find(item => item.name === 'Done')!.id });
    f.start();
    await f.succeed('Karte 1');
    const owner = createTeamWorkspace(f.store.db, { workspaceName: 'Team', projectId: f.project.id, ownerName: 'Owner' });
    const agree = () => saveTeamCoordination(f.store, { projectId: f.project.id, workspaceId: owner.workspaceId, credential: owner.credential, cardId: f.id('Karte 2'),
      cardIds: [f.id('Karte 2'), f.id('Karte 4')], agreement: 'Use JSON.', groupId: null, expectedRevision: 0 });
    f.git(f.path, 'branch', 'before');
    f.git(f.path, 'merge', '-q', '--ff-only', f.store.cardWorktree(f.id('Karte 1'))!.branch);
    expect(waiting(f)).toEqual([['Karte 2', 'Karte 1: behind']]);
    agree();
    expect(waiting(f)).toEqual([]);
    f.git(f.path, 'reset', '-q', '--hard', 'before');
    expect(waiting(f)).toEqual([['Karte 2', 'Karte 1: result']]);
  });

  it('is refused with the reason even when it is claimed directly', async () => {
    const f = await built({ cards: 2 }, { loose: 'harvest.txt' });
    f.start();
    const claim = () => f.store.claimQueueCard(f.project.id, f.id('Karte 2'), f.template.id, { together: true, ownFolder: true });
    const text = 'Die Änderungen von Vorgänger „Karte 1“ liegen ohne Commit im Projektordner. Vor dem Start dieser Queue-Karte committen.';
    expect(claim).toThrow(text);
    expect(deviceRunOverview(f.store).waiting).toMatchObject([{ title: 'Karte 2', reason: 'prerequisite', detail: text }]);
    const older = await built({ cards: 2 }, { commit: 'harvest.txt' }, board => { ensureCardWorktree(board.store, board.id('Karte 2')); });
    older.start();
    expect(deviceRunOverview(older.store).waiting).toMatchObject([{ title: 'Karte 2',
      detail: 'Der Arbeitsordner dieser Karte ist älter als das Ergebnis von Vorgänger „Karte 1“. Vor dem Start dieser Queue-Karte aktualisieren.' }]);
  });

  it('looks into the folders again only after a branch moved', async () => {
    const f = await built({}, { loose: 'harvest.txt' });
    f.start();
    f.queue.checkWaiting();
    let looks = 0;
    const { store } = f, queueLine = store.queueLine.bind(store);
    store.queueLine = ((...input: Parameters<typeof queueLine>) => { looks += 1; return queueLine(...input); }) as typeof store.queueLine;
    f.queue.checkWaiting();
    expect(looks).toBe(0);
    f.git(f.path, 'branch', 'somewhere-else');
    f.commit(f.path, 'other.txt', 'other');
    f.queue.checkWaiting();
    expect(looks).toBeGreaterThan(0);
    expect(f.running()).toEqual(['Karte 3']);
  });
});
