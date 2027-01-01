import { afterEach, describe, expect, it } from 'vitest';
import { boardReviewData } from '../../src/main/board-reviews';
import { createCardSplit, previewCardSplit } from '../../src/main/card-split';
import { cardWaits, changeCardWait } from '../../src/main/card-waits';
import { ensureCardWorktree, mergeCardWorktree, reviewCardWorktree } from '../../src/main/git-worktree';
import { holdSessionUntilExit, releaseExitedSession } from '../../src/main/local-session-occupancy';
import { cardRunGate, reserveCardSession, setCardRunDependencies } from '../../src/main/parallel-runs';
import { queueOutlook } from '../../src/main/queue-outlook';
import { confirmWhiteboardEdgeDependency, createWhiteboardEdge, createWhiteboardNode, previewWhiteboardEdgeDependency } from '../../src/main/whiteboard';
import { directWorkflowLinks } from '../../src/main/workflow-card-link';
import { applyWorkflowPlan, discardWorkflowPlanRun, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { board, closeBoards, finishByHand, type Board } from './queue-side-by-side-fixture';

afterEach(closeBoards);

function split(f: Board, title: string, names: string[], sequential = true) {
  const input = { cardId: f.id(title), columnId: f.columns[0]!.id,
    items: names.map((title, i) => ({ title, description: '', dependsOnIndex: sequential && i ? i - 1 : null })) };
  return createCardSplit(f.store, { ...input, token: previewCardSplit(f.store, input).token, confirm: true });
}

const link = (f: Board, title: string, ...before: string[]) =>
  setCardRunDependencies(f.store, { cardId: f.id(title), prerequisiteCardIds: before.map(f.id) });
const next = (f: Board) => f.store.runnableQueueCandidates(f.project.id).map(card => card.title);
const before = (f: Board, title: string) => cardRunGate(f.store, f.id(title)).dependencies.map(item => item.prerequisiteTitle).sort();

function connect(f: Board, from: string, to: string) {
  const projectId = f.project.id;
  const node = (title: string, x: number) => createWhiteboardNode(f.store, { projectId, title, x, y: 0, reference: { kind: 'card', cardId: f.id(title) } });
  const edge = createWhiteboardEdge(f.store, { projectId, sourceId: node(from, 0).id, targetId: node(to, 260).id, label: 'Order' });
  const request = { projectId, edgeId: edge.id, direction: 'source-before-target' as const };
  const preview = previewWhiteboardEdgeDependency(f.store, request);
  return confirmWhiteboardEdgeDependency(f.store, { ...request, previewToken: preview.previewToken });
}

function applyPlan(f: Board, titles: string[], after: number[][]) {
  const projectId = f.project.id;
  const bindings = titles.map((title, i) => ({ taskId: 'item' + i, card: f.store.card(f.id(title)) }));
  const plan = saveWorkflowPlan(f.store, { projectId, previous: null, plan: { name: 'Bundle', tasks: bindings.map(({ card, taskId }, i) => ({
    id: taskId, title: card.title, description: 'Sample', after: after[i]!.map(index => bindings[index]!.taskId),
    steps: [{ columnId: f.columns[2]!.id, role: null, requireApproval: false, instruction: 'Check the result' }],
  })) } });
  applyWorkflowPlan(f.store, { ...plan, requestId: 'stages', bindings });
}

function chain(git = false) {
  const f = board({ cards: 3, capacity: 2, git });
  link(f, 'Karte 2', 'Karte 1');
  link(f, 'Karte 3', 'Karte 2');
  split(f, 'Karte 2', ['First part', 'Last part']);
  return f;
}

describe('split queue order', () => {
  describe('late split conditions', () => {
    it('checks a review on the original even after a nested part receives its own release', () => {
      const f = board({ cards: 1, git: false });
      split(f, 'Karte 1', ['First part', 'Last part']);
      split(f, 'First part', ['Outline', 'Details']);
      finishByHand(f, 'Outline', 'Details');
      expect(next(f)).toEqual(['Details']);
      const review = boardReviewData(f.store.db, f.project.id, { action: 'assign', revision: 0,
        cardIds: [f.id('Karte 1')], role: 'qa', required: true }, true, null);
      f.reopen();
      expect(next(f)).toEqual([]);
      expect(() => reserveCardSession(f.store, { cardId: f.id('Details'), agentId: f.codex.id })).toThrow(/Prüfung der Ausgangskarte/);
      boardReviewData(f.store.db, f.project.id, { action: 'remove', revision: review.revision, ids: [review.reviews[0]!.id] }, true, null);
      expect(next(f)).toEqual(['Details']);
    });

    it.each(['manual', 'whiteboard'])('refuses a new %s input to parts already released by hand', source => {
      const f = board({ cards: 3, git: false });
      link(f, 'Karte 3', 'Karte 2');
      split(f, 'Karte 2', ['List', 'Grid'], false);
      finishByHand(f, 'List', 'Karte 3');
      finishByHand(f, 'Grid', 'Karte 3');
      link(f, 'Karte 2'); // Saving the same empty selection is not a new condition.
      expect(cardRunGate(f.store, f.id('Karte 3')).canStart).toBe(true);
      const add = () => source === 'manual' ? link(f, 'Karte 2', 'Karte 1') : connect(f, 'Karte 1', 'Karte 2');
      expect(() => add()).toThrow(/Teilkart/);
      f.reopen();
      expect(before(f, 'Karte 2')).toEqual([]);
      expect(before(f, 'Karte 3')).toEqual(['Grid', 'List']);
      expect(cardRunGate(f.store, f.id('Karte 3')).canStart).toBe(true);
      expect(f.store.db.prepare('SELECT count(*) FROM card_dependency_releases').pluck().get()).toBe(2);
      expect(f.starts).toHaveLength(0);
    });

    it('permits a new input before work and refuses another while a nested part is running', () => {
      const f = board({ cards: 3, git: false });
      split(f, 'Karte 2', ['First part', 'Last part']);
      split(f, 'First part', ['Outline', 'Details']);
      link(f, 'Karte 2', 'Karte 1');
      expect(before(f, 'Outline')).toEqual(['Karte 1']);
      finishByHand(f, 'Karte 1', 'Outline');
      const run = reserveCardSession(f.store, { cardId: f.id('Outline'), agentId: f.codex.id });
      expect(() => link(f, 'Karte 2', 'Karte 1', 'Karte 3')).toThrow(/Teilkart/);
      expect(before(f, 'Outline')).toEqual(['Karte 1']);
      expect(f.store.sessionState(run.id)).toBe('running');
    });
  });

  it('keeps a part blocked until the original PTY exits', () => {
    const f = board({ cards: 1, capacity: 2 });
    split(f, 'Karte 1', ['First part', 'Last part']);
    const start = (cardId: string) => reserveCardSession(f.store, { cardId, agentId: f.codex.id,
      worktreePath: ensureCardWorktree(f.store, cardId).path });
    const session = start(f.id('Karte 1')), part = f.id('First part');
    holdSessionUntilExit(f.store.db, session.id);
    try {
      f.store.finishSession(session.id, 'stopped', null);
      expect(next(f)).toEqual([]);
      expect(() => start(part)).toThrow(/Ausgangskarte/);
      expect(f.store.latestSession(part)).toBeNull();
    } finally { releaseExitedSession(f.store.db, session.id); }
    expect(next(f)).toEqual(['First part']);
    expect(start(part).cardId).toBe(part);
  }, 30_000);

  it('starts each part once and waits for its real files before claiming the next card', async () => {
    const f = chain(true);
    f.start();
    const order = ['Karte 1', 'First part', 'Last part', 'Karte 3'];
    for (const [i, title] of order.slice(0, -1).entries()) {
      expect(f.running()).toEqual([title]);
      await f.succeed(title);
      const following = order[i + 1]!;
      expect(f.running()).toEqual([]);
      expect(f.flowOf(following)).toBeNull();
      expect(f.store.cardWorktree(f.id(following))).toBeFalsy();
      expect(queueOutlook(f.store, f.project.id).waiting.cards.find(row => row.title === following)?.waitsFor)
        .toContainEqual({ title, state: 'result' });
      const cardId = f.id(title), review = reviewCardWorktree(f.store, cardId)!;
      mergeCardWorktree(f.store, { cardId, previewToken: review.previewToken, confirm: true });
      f.queue.onBoardChanged(f.project.id);
      f.queue.onBoardChanged(f.project.id);
      expect(f.running()).toEqual([following]);
      expect(f.git(f.store.cardWorktree(f.id(following))!.path, 'merge-base', 'HEAD', review.sourceHead)).toBe(review.sourceHead);
    }
    expect(f.starts.map(item => item.title)).toEqual(order);
    expect(f.flowOf('Karte 2')).toBeNull();
  }, 120_000);

  it('requires explicit releases across nested splits, including after reopening', () => {
    const f = chain();
    split(f, 'First part', ['Outline', 'Details']);
    split(f, 'Last part', ['List', 'Grid'], false);
    f.reopen();
    expect(next(f)).toEqual(['Karte 1']);
    expect(() => reserveCardSession(f.store, { cardId: f.id('Outline'), agentId: f.codex.id })).toThrow(/Karte 1/);
    expect(before(f, 'Karte 3')).toEqual(['Grid', 'List']);
    finishByHand(f, 'Karte 1', 'Outline');
    expect(next(f)).toEqual(['Outline']);
    finishByHand(f, 'Outline', 'Details');
    expect(next(f)).toEqual(['Details']);
    finishByHand(f, 'Details', 'List');
    expect(next(f)).toEqual(['List']);
    finishByHand(f, 'Details', 'Grid');
    expect(next(f).sort()).toEqual(['Grid', 'List']);
    finishByHand(f, 'List', 'Karte 3');
    f.reopen();
    expect(next(f)).toEqual(['Grid']);
    f.store.moveCard({ id: f.id('Grid'), columnId: f.columns.find(item => item.name === 'Done')!.id });
    expect(next(f)).toEqual([]);
    expect(cardWaits(f.store, f.project.id)[f.id('Karte 3')]).toContainEqual(expect.objectContaining({ title: 'Grid', state: 'confirm' }));
    finishByHand(f, 'Grid', 'Karte 3');
    expect(next(f)).toEqual(['Karte 3']);
    expect(f.starts).toHaveLength(0);
  });

  it('preserves direct links when adding or removing another wait and restores the original after archiving all parts', () => {
    const f = chain();
    const extra = f.card('Extra');
    const wait = (waits: boolean) => changeCardWait(f.store, { cardId: f.id('Karte 3'), prerequisiteCardId: extra.id, waits });
    wait(true);
    expect(before(f, 'Karte 3')).toEqual(['Extra', 'Last part']);
    wait(false);
    expect(before(f, 'Karte 3')).toEqual(['Last part']);
    for (const title of ['First part', 'Last part']) f.store.setCardArchived({ id: f.id(title), archived: true });
    expect(before(f, 'Karte 3')).toEqual(['Karte 2']);
    expect(next(f)).toEqual(['Karte 1', 'Extra']);
  });

  it('rejects new loops through a part or a displaced parent without saving the link', () => {
    const f = chain();
    expect(() => link(f, 'Karte 1', 'First part')).toThrow(/Zyklus/);
    expect(() => link(f, 'Last part', 'Karte 3')).toThrow(/Zyklus/);
    expect(next(f)).toEqual(['Karte 1']);
  });

  it('keeps each independent manual release current and fails closed on a partial archive', () => {
    const f = board({ cards: 2, git: false });
    link(f, 'Karte 2', 'Karte 1');
    split(f, 'Karte 1', ['List', 'Grid'], false);
    finishByHand(f, 'List', 'Karte 2');
    finishByHand(f, 'Grid', 'Karte 2');
    expect(next(f)).toEqual(['Karte 2']);
    const id = f.id('List');
    f.store.moveCard({ id, columnId: f.columns[2]!.id });
    f.store.updateCard({ id, description: 'List by date' });
    f.store.moveCard({ id, columnId: f.columns.find(item => item.name === 'Done')!.id });
    f.reopen();
    expect(next(f)).toEqual([]);
    expect(cardWaits(f.store, f.project.id)[f.id('Karte 2')]).toContainEqual(expect.objectContaining({ title: 'List', state: 'confirm', again: true }));
    f.store.setCardArchived({ id, archived: true });
    expect(next(f)).toEqual([]);
    expect(cardRunGate(f.store, f.id('Karte 2')).blockers.join(' ')).toContain('wieder her');
    f.store.setCardArchived({ id, archived: false });
    expect(next(f)).toEqual([]);
    finishByHand(f, 'List', 'Karte 2');
    expect(next(f)).toEqual(['Karte 2']);
  });

  it('keeps confirmed whiteboard edges alongside manual inputs and refuses a back edge', () => {
    const f = board({ cards: 4, git: false });
    link(f, 'Karte 2', 'Karte 1');
    connect(f, 'Karte 4', 'Karte 2');
    connect(f, 'Karte 2', 'Karte 3');
    split(f, 'Karte 2', ['One', 'Two']);
    expect(before(f, 'One')).toEqual(['Karte 1', 'Karte 4']);
    expect(before(f, 'Karte 3')).toEqual(['Two']);
    expect(() => connect(f, 'Karte 3', 'One')).toThrow(/Zyklus|cycle/);
    expect(before(f, 'One')).toEqual(['Karte 1', 'Karte 4']);
    expect(f.store.db.prepare('SELECT count(*) FROM whiteboard_edge_dependencies').pluck().get()).toBe(2);
  });

  it('does not turn a partial archive warning into a project-wide cycle', () => {
    const f = board({ cards: 3, git: false });
    split(f, 'Karte 1', ['First part', 'Last part']);
    f.store.setCardArchived({ id: f.id('First part'), archived: true });
    expect(() => link(f, 'Karte 1', 'Last part')).toThrow(/Zyklus|Teilkart/);
    // An older project already has this link. The archived first part cannot inherit it.
    f.store.db.prepare('INSERT INTO card_run_dependencies (child_card_id, prerequisite_card_id, created_at) VALUES (?, ?, ?)')
      .run(f.id('Karte 1'), f.id('Last part'), new Date().toISOString());
    f.reopen();
    link(f, 'Karte 3', 'Karte 2');
    expect(before(f, 'Karte 3')).toEqual(['Karte 2']);
    const blocked = cardRunGate(f.store, f.id('Last part'));
    expect(blocked.canStart).toBe(false);
    expect(blocked.blockers.join(' ')).toContain('wieder her');
  });

  it('counts eight distinct ends, never a hold on their original, when editing another link', () => {
    const f = board({ cards: 5, git: false });
    link(f, 'Karte 2', 'Karte 1');
    const parts = Array.from({ length: 8 }, (_, i) => 'Part ' + i);
    split(f, 'Karte 1', parts, false);
    link(f, 'Karte 2', 'Karte 1', parts[0]!); // Same endpoint reached by two paths.
    expect(before(f, 'Karte 2')).toEqual(parts);
    const review = boardReviewData(f.store.db, f.project.id, { action: 'assign', revision: 0,
      cardIds: [f.id('Karte 1')], role: 'qa', required: true }, true, null);
    f.reopen();
    link(f, 'Karte 4', 'Karte 3');
    expect(before(f, 'Karte 4')).toEqual(['Karte 3']);
    const blocked = cardRunGate(f.store, f.id('Karte 2'));
    expect(blocked.canStart).toBe(false);
    expect(blocked.blockers.join(' ')).toContain('Prüfung der Ausgangskarte');
    expect(blocked.blockers.join(' ')).not.toContain('acht Vorgänger');
    const holds = cardWaits(f.store, f.project.id)[f.id('Karte 2')]!.filter(wait => wait.holdOnly);
    expect(holds.map(wait => wait.title)).toEqual(['Karte 1']);
    expect(() => link(f, 'Karte 2', 'Karte 1', 'Karte 5')).toThrow(/acht Vorgänger/);
    boardReviewData(f.store.db, f.project.id, { action: 'remove', revision: review.revision, ids: [review.reviews[0]!.id] }, true, null);
    expect(before(f, 'Karte 2')).toEqual(parts);
    expect(() => link(f, parts[0]!, 'Karte 2')).toThrow(/Zyklus/);
  });

  it.each(['First part', 'Last part'])('checks the return path through an archived entry when a card waits on %s', part => {
    const f = board({ cards: 4, git: false });
    split(f, 'Karte 1', ['First part', 'Last part']);
    link(f, 'Karte 2', part);
    f.store.setCardArchived({ id: f.id('First part'), archived: true });
    expect(() => link(f, 'Karte 1', 'Karte 2')).toThrow(/Zyklus/);
    expect(() => connect(f, 'Karte 2', 'Karte 1')).toThrow(/Zyklus/);
    link(f, 'Karte 4', 'Karte 3');
    f.reopen();
    f.store.setCardArchived({ id: f.id('First part'), archived: false });
    expect(before(f, 'First part')).toEqual([]);
    expect(before(f, 'Karte 2')).toEqual([part]);
    expect(before(f, 'Karte 4')).toEqual(['Karte 3']);
  });

  it.each(['Karte 1', 'Last part'])('keeps only the intended direct choice when removing %s after a split', remove => {
    const f = board({ cards: 2, git: false });
    split(f, 'Karte 1', ['First part', 'Last part']);
    const cardId = f.id('Karte 2');
    const change = (title: string, waits: boolean) => changeCardWait(f.store, { cardId, prerequisiteCardId: f.id(title), waits });
    const direct = () => directWorkflowLinks(f.store, f.project.id, true).filter(link => link.nextId === cardId)
      .map(link => link.firstId).sort();
    change('Last part', true);
    change('Karte 1', true);
    f.reopen();
    expect(direct()).toEqual([f.id('Last part'), f.id('Karte 1')].sort());
    expect(before(f, 'Karte 2')).toEqual(['Last part']);
    change(remove, false);
    f.reopen();
    const remaining = remove === 'Last part' ? 'Karte 1' : 'Last part';
    expect(direct()).toEqual([f.id(remaining)]);
    expect(before(f, 'Karte 2')).toEqual(['Last part']);
    expect(next(f)).toEqual(['First part']);
    change(remaining, false);
    expect(direct()).toEqual([]);
    expect(before(f, 'Karte 2')).toEqual([]);
    expect(next(f)).toContain('Karte 2');
    expect(f.store.latestSession(cardId)).toBeNull();
  });

  it('refuses a board link that would close a loop through a plan-only predecessor of a part', () => {
    const f = board({ cards: 4, git: false });
    split(f, 'Karte 1', ['First part', 'Last part']);
    applyPlan(f, ['Karte 2', 'First part'], [[], [0]]);
    f.reopen();
    expect(() => link(f, 'Karte 2', 'Karte 1')).toThrow(/Zyklus/);
    expect(before(f, 'Karte 2')).toEqual([]);
    expect(cardWaits(f.store, f.project.id)[f.id('First part')]).toMatchObject([{ source: 'plan', cardId: f.id('Karte 2') }]);
    link(f, 'Karte 4', 'Karte 3');
    discardWorkflowPlanRun(f.store, { projectId: f.project.id, runId: 'stages' });
    link(f, 'Karte 2', 'Karte 1');
    expect(before(f, 'Karte 2')).toEqual(['Last part']);
    expect(before(f, 'Karte 4')).toEqual(['Karte 3']);
    expect(f.starts).toHaveLength(0);
  });

  it('rolls back both plan-only steps that would close a loop through an original outside the plan', () => {
    const f = board({ cards: 3, git: false });
    split(f, 'Karte 1', ['First part', 'Last part']);
    link(f, 'Karte 2', 'Karte 1');
    const prior = f.store.snapshot(f.project.id).workflows;
    expect(() => applyPlan(f, ['Karte 2', 'Karte 3', 'First part'], [[], [0], [1]])).toThrow(/Zyklus/);
    f.reopen();
    expect(f.store.snapshot(f.project.id).workflows).toEqual(prior);
    expect(f.store.db.prepare('SELECT * FROM workflow_plan_members').all()).toEqual([]);
    expect(before(f, 'Karte 2')).toEqual(['Last part']);
    expect(next(f)).toContain('First part');
  });

  it.each([true, false])('checks all the new plan inputs together before saving any workflow (bind original: %s)', bind => {
    const f = board({ cards: 4, git: false });
    split(f, 'Karte 1', Array.from({ length: bind ? 8 : 7 }, (_, i) => 'Piece ' + i), false);
    if (!bind) link(f, 'Karte 3', 'Karte 1');
    const tasks = [bind ? 'Karte 1' : 'Karte 4', 'Karte 2', 'Karte 3'];
    const prior = f.store.snapshot(f.project.id).workflows;
    expect(() => applyPlan(f, tasks, [[], [], [0, 1]])).toThrow(/acht Vorgänger/);
    expect(f.store.snapshot(f.project.id).workflows).toEqual(prior);
    expect(f.store.db.prepare('SELECT * FROM workflow_plan_members').all()).toEqual([]);
    applyPlan(f, tasks, [[], [], [0]]);
    expect(f.store.snapshot(f.project.id).workflows).toHaveLength(prior.length + 3);
    if (!bind) expect(cardWaits(f.store, f.project.id)[f.id('Karte 3')]).toHaveLength(8);
    expect(f.starts).toHaveLength(0);
  });

  it('reserves the eighth input while a parallel part is archived', () => {
    const f = board({ cards: 3, git: false });
    const parts = Array.from({ length: 8 }, (_, i) => 'Page ' + i);
    split(f, 'Karte 1', parts, false);
    f.store.setCardArchived({ id: f.id('Page 0'), archived: true });
    expect(() => link(f, 'Karte 2', 'Karte 1', 'Karte 3')).toThrow(/acht Vorgänger/);
    link(f, 'Karte 2', 'Karte 1');
    f.reopen();
    f.store.setCardArchived({ id: f.id('Page 0'), archived: false });
    expect(before(f, 'Karte 2')).toEqual(parts);
  });

  it('allows an unrelated edit and repair in a project with an earlier split cycle', () => {
    const f = board({ cards: 5, git: false });
    split(f, 'Karte 1', ['First part', 'Last part']);
    const old = f.store.db.prepare('INSERT INTO card_run_dependencies (child_card_id, prerequisite_card_id, created_at) VALUES (?, ?, ?)');
    old.run(f.id('Karte 1'), f.id('Last part'), new Date().toISOString());
    f.reopen();
    link(f, 'Karte 3', 'Karte 2');
    split(f, 'Karte 4', ['Green', 'Blue']);
    connect(f, 'Karte 3', 'Karte 5');
    expect(before(f, 'Karte 5')).toEqual(['Karte 3']);
    expect(before(f, 'Karte 3')).toEqual(['Karte 2']);
    expect(before(f, 'First part')).toEqual(['Last part']);
    expect(() => link(f, 'Karte 2', 'Karte 3')).toThrow(/Zyklus/);
    expect(() => link(f, 'Green', 'Karte 4')).toThrow(/Zyklus/);
    link(f, 'Karte 1');
    expect(before(f, 'First part')).toEqual([]);
    expect(next(f)).toContain('First part');
  });

  it('does not silently drop one of nine independent inputs to a successor', () => {
    const f = board({ cards: 3, git: false });
    link(f, 'Karte 3', 'Karte 1', 'Karte 2');
    expect(() => split(f, 'Karte 2', Array.from({ length: 8 }, (_, i) => 'Part ' + i), false)).toThrow(/acht Vorgänger/);
    expect(before(f, 'Karte 3')).toEqual(['Karte 1', 'Karte 2']);
    expect(f.store.queueDividedCards(f.project.id)).toEqual([]);
  });
});
