import { afterEach, describe, expect, it, vi } from 'vitest';
import { setDeviceRunLimit } from '../../src/main/device-runs';
import { deviceRunOverview } from '../../src/main/device-run-overview';
import { globalInboxItems } from '../../src/main/global-inbox';
import { setCardRunDependencies, setProjectRunCapacity } from '../../src/main/parallel-runs';
import { queueOutlook } from '../../src/main/queue-outlook';
import { queueResults } from '../../src/main/queue-results';
import { queueStartPreview, startReviewedProjectQueue } from '../../src/main/queue-start-review';
import { saveCardWorkspace } from '../../src/main/card-workspace';
import { setIntegrationTestScript } from '../../src/main/integration-evidence';
import { board, closeBoards, type Board } from './queue-side-by-side-fixture';

afterEach(closeBoards);
const waits = (f: Board, title: string, ...prerequisites: string[]) =>
  setCardRunDependencies(f.store, { cardId: f.id(title), prerequisiteCardIds: prerequisites.map(f.id) });
const preview = (f: Board, input = {}) => queueStartPreview(f.store, { projectId: f.project.id, templateWorkflowId: f.template.id, durationHours: 1, ...input });

describe('what the queue will do', () => {
  it('names the next cards, how many run at once and why a card waits', async () => {
    const f = board({ cards: 6, capacity: 4 });
    waits(f, 'Karte 2', 'Karte 1');
    waits(f, 'Karte 4', 'Karte 1', 'Karte 3');
    expect(queueOutlook(f.store, f.project.id)).toEqual({ width: { cards: 4, set: 4, reason: null }, commit: true, deviceLimit: null,
      next: ['Karte 1', 'Karte 3', 'Karte 5', 'Karte 6'].map(title => ({ id: f.id(title), title })),
      waiting: { more: false, cards: [
        { id: f.id('Karte 2'), title: 'Karte 2', waitsFor: [{ title: 'Karte 1', state: 'open' }] },
        { id: f.id('Karte 4'), title: 'Karte 4', waitsFor: [{ title: 'Karte 1', state: 'open' }, { title: 'Karte 3', state: 'open' }] },
      ] }, leftOut: 0, divided: [] });
    f.start();
    await f.succeed('Karte 1');
    f.store.moveCard({ id: f.id('Karte 3'), columnId: f.columns.at(-1)!.id });
    expect(queueOutlook(f.store, f.project.id).waiting.cards.map(card => card.waitsFor)).toEqual([
      [{ title: 'Karte 1', state: 'result' }],
      expect.arrayContaining([{ title: 'Karte 1', state: 'result' }]),
    ]);
  });

  it('says that a card finished by hand still needs the release of a person', () => {
    const f = board({ cards: 2 });
    waits(f, 'Karte 2', 'Karte 1');
    f.store.moveCard({ id: f.id('Karte 1'), columnId: f.columns.at(-1)!.id });
    expect(queueOutlook(f.store, f.project.id).waiting.cards).toEqual([
      { id: f.id('Karte 2'), title: 'Karte 2', waitsFor: [{ title: 'Karte 1', state: 'release' }] }]);
  });

  it('finds the free cards behind many that wait', () => {
    const f = board({ cards: 9 });
    for (let index = 2; index <= 8; index += 1) waits(f, `Karte ${index}`, 'Karte 1');
    const view = queueOutlook(f.store, f.project.id);
    expect(view.next.map(card => card.title)).toEqual(['Karte 1', 'Karte 9']);
    expect(view.waiting).toMatchObject({ more: true, cards: { length: 5 } });
  });

  it('shows only the first cards of a long column and says that there are more', () => {
    const f = board({ cards: 16 });
    for (let index = 9; index <= 16; index += 1) waits(f, `Karte ${index}`, 'Karte 1');
    const view = queueOutlook(f.store, f.project.id);
    expect(view.next.map(card => card.title)).toEqual(['Karte 1', 'Karte 2', 'Karte 3', 'Karte 4', 'Karte 5']);
    expect(view.waiting.cards.map(card => card.title)).toEqual(['Karte 9', 'Karte 10', 'Karte 11', 'Karte 12', 'Karte 13']);
    expect(view.waiting.more).toBe(true);
    for (const title of ['Karte 9', 'Karte 10', 'Karte 11']) setCardRunDependencies(f.store, { cardId: f.id(title), prerequisiteCardIds: [] });
    expect(queueOutlook(f.store, f.project.id).waiting).toMatchObject({ more: false, cards: Array.from({ length: 5 }, (_, index) => ({ title: `Karte ${index + 12}` })) });
  });

  it('names a smaller limit of this device and the reason for a single card', () => {
    const f = board({ capacity: 3, git: false });
    setDeviceRunLimit(f.store.db, 2);
    expect(queueOutlook(f.store, f.project.id)).toMatchObject({ width: { cards: 1, set: 3, reason: 'no-git' }, deviceLimit: 2 });
  });
});

describe('the review before a start', () => {
  it('shows how many cards run at once and which ones wait, and asks again when the number changes', () => {
    const f = board({ cards: 3, capacity: 3 });
    waits(f, 'Karte 2', 'Karte 1');
    const review = preview(f);
    expect(review).toMatchObject({ width: { cards: 3, set: 3, reason: null }, deviceLimit: null, begun: [] });
    expect(review.candidates.map(card => card.title)).toEqual(['Karte 1', 'Karte 3']);
    expect(review.waiting).toEqual({ more: false, cards: [{ id: f.id('Karte 2'), title: 'Karte 2', waitsFor: [{ title: 'Karte 1', state: 'open' }] }] });
    setProjectRunCapacity(f.store, { projectId: f.project.id, capacity: 2 });
    expect(() => startReviewedProjectQueue(f.store, f.queue, { projectId: f.project.id, state: 'running', templateWorkflowId: f.template.id,
      durationHours: 1, reviewToken: review.token })).toThrow('settings changed');
    expect(f.starts).toHaveLength(0);
  });

  it('says which begun cards go on and which are set aside, as the start then does', async () => {
    const f = board({ cards: 4, steps: [{}, { agentId: null }], capacity: 2 });
    f.start();
    f.pause();
    expect(preview(f).begun.map(({ title, setAside }) => ({ title, setAside }))).toEqual([{ title: 'Karte 1', setAside: true }, { title: 'Karte 2', setAside: true }]);
    const review = preview(f, { requestStopAtDeadline: true });
    startReviewedProjectQueue(f.store, f.queue, { projectId: f.project.id, state: 'running', templateWorkflowId: f.template.id,
      durationHours: 1, requestStopAtDeadline: true, reviewToken: review.token });
    expect(f.active()).toEqual(['Karte 3', 'Karte 4']);
    expect(f.flowOf('Karte 1')!.queueHold).toBeDefined();
  });

  it('still sets the interrupted cards aside when the number was reduced to one meanwhile', () => {
    const f = board({ cards: 4, capacity: 2 });
    f.start();
    f.pause();
    setProjectRunCapacity(f.store, { projectId: f.project.id, capacity: 1 });
    expect(preview(f).begun.map(card => card.setAside)).toEqual([true, true]);
    f.start();
    expect(f.running()).toEqual(['Karte 3']);
    expect(['Karte 1', 'Karte 2'].map(title => Boolean(f.flowOf(title)!.queueHold))).toEqual([true, true]);
  });

  it('goes on with a card that was only between two steps when the time was up', async () => {
    const f = board({ cards: 3, capacity: 2, steps: [{}, {}] });
    f.start({ runUntil: new Date(Date.now() + 60_000).toISOString() });
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ['Date'] });
    try {
      f.queue.onBoardChanged(f.project.id);
      await f.succeed('Karte 1');
      expect(f.flowOf('Karte 1')).toMatchObject({ state: 'paused', pauseReason: 'user' });
      expect(preview(f).begun.map(({ title, setAside }) => ({ title, setAside }))).toEqual([{ title: 'Karte 1', setAside: false }, { title: 'Karte 2', setAside: false }]);
    } finally { vi.useRealTimers(); }
  });

  it('names a card that has to run alone, but not when its route has folders of its own anyway', () => {
    const alone = (steps?: Parameters<typeof board>[0]) => {
      const f = board({ cards: 2, capacity: 2, ...steps });
      saveCardWorkspace(f.store.db, f.id('Karte 2'), { folder: 'project', baseRef: null });
      return preview(f).candidates.map(card => card.alone);
    };
    expect(alone()).toEqual([undefined, true]);
    expect(alone({ steps: [{ useWorktree: true }] })).toEqual([undefined, undefined]);
  });

  it('is still true when a begun card went on meanwhile, but not when a card changed that the start would take', () => {
    const f = board({ cards: 3, capacity: 2, steps: [{ requireApproval: true }] });
    f.start();
    f.pause();
    const review = preview(f), edit = (title: string) => f.store.updateCard({ ...f.store.card(f.id(title)), description: 'New' });
    const start = (reviewToken: string) => startReviewedProjectQueue(f.store, f.queue, { projectId: f.project.id, state: 'running', templateWorkflowId: f.template.id,
      durationHours: 1, reviewToken });
    expect(review.begun.map(card => card.title)).toEqual(['Karte 1', 'Karte 2']);
    f.store.moveCard({ id: f.id('Karte 1'), columnId: f.columns.at(-1)!.id });
    edit('Karte 2');
    expect(preview(f).token).toBe(review.token);
    edit('Karte 3');
    expect(() => start(review.token)).toThrow('settings changed');
    expect(start(preview(f).token).state).toBe('running');
  });

  it('no longer counts a finished card as begun, unless the queue tests it', async () => {
    const f = board({ cards: 3, capacity: 2 });
    f.start();
    f.pause();
    f.store.db.prepare("UPDATE workflows SET state = 'done' WHERE id = ?").run(f.flowOf('Karte 1')!.id);
    expect(preview(f).begun.map(card => card.title)).toEqual(['Karte 2']);
    setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
    f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
    expect(preview(f).begun.map(card => card.title)).toEqual(['Karte 1', 'Karte 2']);
  });

  it('does not offer the stop at the end time while a begun card goes on', () => {
    const f = board({ cards: 3, capacity: 2, steps: [{ requireApproval: true }] });
    f.start();
    f.pause();
    const review = preview(f);
    expect(review.begun.map(card => card.setAside)).toEqual([false, false]);
    expect(review.canRequestStopAtDeadline).toBeUndefined();
    expect(() => preview(f, { requestStopAtDeadline: true })).toThrow('stop request');
  });
});

describe('what the views say about a queue with several cards', () => {
  it('counts a finished card whose test failed as open until a person deals with it', async () => {
    const f = board({ cards: 2, check: async () => { throw new Error('verify failed'); } });
    setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
    f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
    f.start();
    await f.succeed('Karte 1');
    await new Promise(resolve => setTimeout(resolve, 0));
    const result = () => queueResults(f.store, f.project.id).latestItems.find(item => item.cardTitle === 'Karte 1')!;
    expect(result()).toMatchObject({ status: 'needs-attention', hold: 'Automatischer Kartentest nicht bestanden: verify failed' });
    expect(f.now().completedCount).toBe(0);
    const open = () => globalInboxItems(f.store, { category: 'review' }).items.filter(item => item.sourceId === f.flowOf('Karte 1')!.id);
    expect(open()).toEqual([expect.objectContaining({ kind: 'workflow', category: 'review',
      detail: 'Automatischer Kartentest nicht bestanden: verify failed' })]);
    f.reopen();
    expect(result().status).toBe('needs-attention');
    f.store.moveCard({ id: f.id('Karte 1'), columnId: f.columns.at(-1)!.id });
    expect(result()).toMatchObject({ status: 'done' });
    expect(result().hold).toBeUndefined();
    expect(f.flowOf('Karte 1')!.queueHold).toBeUndefined();
    expect(f.now().completedCount).toBe(1);
    expect(open()).toEqual([]);
  });

  it('no longer lists such a card once it is archived or taken over', async () => {
    const f = board({ cards: 3, check: async () => { throw new Error('verify failed'); } });
    setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
    f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
    f.start();
    for (const title of ['Karte 1', 'Karte 2']) { await f.succeed(title); await new Promise(resolve => setTimeout(resolve, 0)); }
    expect(['Karte 1', 'Karte 2'].map(title => Boolean(f.flowOf(title)!.queueHold))).toEqual([true, true]);
    f.store.db.prepare('UPDATE cards SET archived_at = ? WHERE id = ?').run(new Date().toISOString(), f.id('Karte 1'));
    f.store.db.prepare(`INSERT INTO integration_items (project_id, card_id, repository_key, target_branch, source_head, target_head, card_fingerprint, state, created_at, updated_at)
      VALUES (?, ?, 'synthetic', 'main', 'a', 'b', 'c', 'integrated', '2026-01-01', '2026-01-01')`).run(f.project.id, f.id('Karte 2'));
    expect(['Karte 1', 'Karte 2'].map(title => f.flowOf(title)!.queueHold)).toEqual([undefined, undefined]);
  });

  it('gives the reason with a card that was set aside', async () => {
    const f = board({ cards: 3 });
    f.start();
    await f.fail('Karte 1');
    const items = queueResults(f.store, f.project.id).latestItems;
    expect(items.find(item => item.cardTitle === 'Karte 1')).toMatchObject({ status: 'needs-attention', hold: expect.stringContaining('Agentenlauf prüfen') });
    expect(items.filter(item => item.hold)).toHaveLength(1);
    expect(globalInboxItems(f.store, { category: 'review' }).items.filter(item => item.sourceId === f.flowOf('Karte 1')!.id)).toHaveLength(1);
  });

  it('lists the runs of the device with the number that really counts', async () => {
    const f = board({ cards: 5, capacity: 3 });
    waits(f, 'Karte 5', 'Karte 4');
    f.start();
    const view = () => deviceRunOverview(f.store);
    expect(view().running.map(run => run.title)).toEqual(['Karte 1', 'Karte 2', 'Karte 3']);
    expect(view().waiting).toMatchObject([{ kind: 'queue', title: 'Karte 4', reason: 'project', behind: 1 }]);
    expect(view().projects[0]!.effective).toEqual({ value: 3, source: 'project' });
    for (const title of ['Karte 1', 'Karte 2', 'Karte 3']) await f.succeed(title);
    expect(view().waiting).toMatchObject([{ kind: 'queue', title: 'Karte 5', reason: 'prerequisite', behind: 0, detail: expect.stringContaining('Karte 4') }]);
  });

  it('still says that the queue decides when it takes one card at a time', () => {
    const f = board({ cards: 3, capacity: 3, git: false });
    f.start();
    const view = deviceRunOverview(f.store);
    expect(view.waiting).toMatchObject([{ title: 'Karte 2', reason: 'queue', behind: 1 }]);
    expect(view.projects[0]!.effective).toEqual({ value: 1, source: 'queue' });
  });
});
