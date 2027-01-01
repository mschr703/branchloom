import { afterEach, describe, expect, it } from 'vitest';
import { createCardSplit, previewCardSplit } from '../../src/main/card-split';
import { cardWaits, changeCardWait, freeCards, releaseCardWaits } from '../../src/main/card-waits';
import { cardRunGate, reserveCardSession } from '../../src/main/parallel-runs';
import { createWhiteboardEdge, createWhiteboardNode, deleteWhiteboardEdge } from '../../src/main/whiteboard';
import { board, closeBoards, finishByHand, type Board } from './queue-side-by-side-fixture';

afterEach(closeBoards);

function splitBoard(git = false) {
  const f = board({ cards: 1, git, capacity: 1 });
  const input = { cardId: f.id('Karte 1'), columnId: f.columns[0]!.id, items: [
    { title: 'T1', description: '', dependsOnIndex: null },
    { title: 'T2', description: '', dependsOnIndex: 0 },
  ] };
  createCardSplit(f.store, { ...input, token: previewCardSplit(f.store, input).token, confirm: true });
  return f;
}

/** Before split inheritance, a saved whiteboard edge could make the original wait
 * for one of its own parts. Only the historical confirmation bypasses today's editor. */
function restoreOldEdge(f: Board, first: string) {
  const projectId = f.project.id;
  const node = (title: string, x: number) => createWhiteboardNode(f.store, {
    projectId, title, x, y: 0, reference: { kind: 'card', cardId: f.id(title) },
  });
  const edge = createWhiteboardEdge(f.store, {
    projectId, sourceId: node(first, 0).id, targetId: node('Karte 1', 260).id, label: 'Order',
  });
  f.store.db.prepare(`INSERT INTO whiteboard_edge_dependencies (edge_id, child_card_id, prerequisite_card_id, created_at)
    VALUES (?, ?, ?, ?)`).run(edge.id, f.id('Karte 1'), f.id(first), edge.updatedAt);
  f.reopen();
  return () => deleteWhiteboardEdge(f.store, {
    projectId, id: edge.id, expectedUpdatedAt: edge.updatedAt, confirmDependencyRemoval: true,
  });
}

async function complete(f: Board, title: string) {
  const { id } = f.store.createWorkflow({ projectId: f.project.id, name: title, cardIds: [f.id(title)], steps: f.template.steps });
  f.workflows.setState({ id, state: 'running' });
  expect(f.running()).toEqual([title]);
  await f.succeed(title, false);
  expect(f.store.workflow(id).state).toBe('done');
}

describe('local starts after reopening an older split', () => {
  it('pauses before moving the second part or preparing its folder despite a completed first step', async () => {
    const f = splitBoard(true);
    await complete(f, 'T1');
    const cardId = f.id('T2');
    expect(cardRunGate(f.store, cardId).dependencies[0]?.status).toBe('workflow');
    const { id } = f.store.createWorkflow({ projectId: f.project.id, name: 'Next', cardIds: [cardId],
      steps: [{ ...f.template.steps[0]!, useWorktree: true }] });
    const remove = restoreOldEdge(f, 'T2');
    f.workflows.setState({ id, state: 'running' });
    expect(f.store.workflow(id).state).toBe('paused');
    expect(f.store.workflow(id).startError?.message).toMatch(/Zyklus/);
    expect(f.store.card(cardId).columnId).toBe(f.columns[0]!.id);
    expect(f.store.cardWorktree(cardId)).toBeFalsy();
    expect(f.store.latestSession(cardId)).toBeNull();
    remove();
    expect(f.running()).toEqual([]);
    f.workflows.setState({ id, state: 'running' });
    expect(f.starts.map(run => run.title)).toEqual(['T1', 'T2']);
    expect(f.store.cardWorktree(cardId)).toBeTruthy();
  }, 30_000);

  it('keeps the previous hand release, but only claims independent work while the loop exists', async () => {
    const f = splitBoard();
    finishByHand(f, 'T1', 'T2');
    f.card('Independent');
    const gate = () => cardRunGate(f.store, f.id('T2'));
    expect(gate().dependencies[0]?.status).toBe('released');
    const remove = restoreOldEdge(f, 'T2');
    expect(gate().blockers.join(' ')).toMatch(/Zyklus/);
    f.start();
    expect(f.running()).toEqual(['Independent']);
    await f.succeed('Independent', false);
    expect(f.flowOf('T2')).toBeNull();
    expect(f.store.latestSession(f.id('T2'))).toBeNull();
    if (f.now().state === 'running') f.pause();
    remove();
    expect(gate().dependencies[0]?.status).toBe('released');
    expect(f.store.runnableQueueCandidates(f.project.id).map(card => card.title)).toEqual(['T2']);
    f.start();
    expect(f.starts.map(run => run.title)).toEqual(['Independent', 'T2']);
  }, 30_000);

  it('keeps both successors blocked when archiving the entry hides an old loop', () => {
    const f = splitBoard();
    const cardId = f.card('Next').id, later = f.card('Later').id;
    f.card('Unrelated');
    changeCardWait(f.store, { cardId, prerequisiteCardId: f.id('T2'), waits: true });
    changeCardWait(f.store, { cardId: later, prerequisiteCardId: cardId, waits: true });
    finishByHand(f, 'T2', 'Next');
    finishByHand(f, 'Next', 'Later');
    const gate = (id: string) => cardRunGate(f.store, id);
    const check = () => {
      expect(gate(cardId).canStart).toBe(false);
      expect(gate(later).canStart).toBe(false);
      expect(freeCards(f.store).has(later)).toBe(false);
      expect(f.store.runnableQueueCandidates(f.project.id).map(card => card.title)).toEqual(['Unrelated']);
    };
    expect(gate(later).canStart).toBe(true);
    const remove = restoreOldEdge(f, 'T2');
    check();
    f.store.setCardArchived({ id: f.id('T1'), archived: true });
    f.reopen();
    check();
    const link = { prerequisiteCardId: f.id('T2'), cardIds: [cardId], revision: cardWaits(f.store, f.project.id)[cardId]!
      .find(wait => wait.cardId === f.id('T2'))!.revision };
    releaseCardWaits(f.store, { ...link, released: false });
    expect(() => releaseCardWaits(f.store, { ...link, released: true })).toThrow(/Zyklus/);
    f.store.setCardArchived({ id: f.id('T1'), archived: false });
    check();
    remove();
    expect(gate(cardId).canStart).toBe(false);
    expect(cardWaits(f.store, f.project.id)[cardId]![0]?.state).toBe('confirm');
    releaseCardWaits(f.store, { ...link, released: true });
    expect(gate(cardId).canStart).toBe(true);
    expect(gate(later).canStart).toBe(true);
  });

  it.each(['hand', 'workflow'])('blocks a successor even with a matching %s release from a part in a cycle', async kind => {
    const f = splitBoard();
    const cardId = f.card('Next').id;
    f.card('Unrelated');
    changeCardWait(f.store, { cardId, prerequisiteCardId: f.id('Karte 1'), waits: true });
    if (kind === 'hand') finishByHand(f, 'T2', 'Next');
    else { await complete(f, 'T1'); await complete(f, 'T2'); }
    const gate = () => cardRunGate(f.store, cardId);
    expect(gate().canStart).toBe(true);
    const remove = restoreOldEdge(f, 'T2');
    expect(gate().canStart).toBe(false);
    expect(gate().blockers.join(' ')).toMatch(/Zyklus/);
    const waits = () => cardWaits(f.store, f.project.id)[cardId]!;
    expect(waits()[0]).toMatchObject({ state: 'open', reason: expect.stringMatching(/Zyklus/) });
    expect(freeCards(f.store).has(cardId)).toBe(false);
    expect(f.store.runnableQueueCandidates(f.project.id).map(card => card.title)).toEqual(['Unrelated']);
    if (kind === 'hand') {
      expect(waits()[0]?.releasedAt).toBeTypeOf('string');
      expect(() => releaseCardWaits(f.store, { prerequisiteCardId: f.id('T2'), cardIds: [cardId],
        released: true, revision: waits()[0]!.revision })).toThrow(/Zyklus/);
    }
    remove();
    expect(gate().canStart).toBe(true);
    expect(waits()[0]?.state).toBe('done');
    expect(f.store.latestSession(cardId)).toBeNull();
  }, 30_000);

  it.each(['T1', 'T2'])('refuses manual reservation when the original waits on a previously completed %s', async first => {
    const f = splitBoard();
    await complete(f, 'T1');
    if (first === 'T2') await complete(f, 'T2');
    const cardId = f.id('T1'), previous = f.sessionOf('T1').id;
    const remove = restoreOldEdge(f, first);
    // T1 inherits either a self-edge or a back edge to T2, which already depends on T1.
    const reserve = () => reserveCardSession(f.store, { cardId, agentId: f.codex.id });
    expect(() => reserve()).toThrow(/Zyklus/);
    expect(f.sessionOf('T1').id).toBe(previous);
    expect(f.running()).toEqual([]);
    remove();
    f.reopen();
    expect(cardRunGate(f.store, cardId).dependencies).toEqual([]);
    expect(reserve().id).not.toBe(previous);
  }, 30_000);
});
