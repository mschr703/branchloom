import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { deviceRunOverview, queueHead } from '../../src/main/device-run-overview';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { queueOutlook } from '../../src/main/queue-outlook';
import { queueStartPreview } from '../../src/main/queue-start-review';
import { WAITING_FOR_LIMIT } from '../../src/shared/queue-cards';
import { board, closeBoards, type Board } from './queue-side-by-side-fixture';

/** Every look at a card starts several Git processes and holds the app up for that long, above all on Windows. */
const looks = vi.hoisted(() => ({ code: [] as string[], folder: [] as string[] }));
vi.mock('../../src/main/predecessor-code', async (original) => {
  const real = await original<typeof import('../../src/main/predecessor-code')>();
  return { ...real, missingPredecessorCode: (...input: Parameters<typeof real.missingPredecessorCode>) => { looks.code.push(input[1]); return real.missingPredecessorCode(...input); } };
});
vi.mock('../../src/main/git-worktree', async (original) => {
  const real = await original<typeof import('../../src/main/git-worktree')>();
  return { ...real, reviewCardWorktree: (...input: Parameters<typeof real.reviewCardWorktree>) => { looks.folder.push(input[1]); return real.reviewCardWorktree(...input); } };
});
afterEach(() => { vi.useRealTimers(); closeBoards(); });

let f: Board;
/** Karte 3 and Karte 4 wait for the finished work of Karte 1 and Karte 2, Karte 5 runs, Karte 6 needs nobody. */
beforeEach(async () => {
  f = board({ cards: 6, capacity: 2 });
  for (const [card, before] of [['Karte 3', 'Karte 1'], ['Karte 4', 'Karte 2']] as const) setCardRunDependencies(f.store, { cardId: f.id(card), prerequisiteCardIds: [f.id(before)] });
  f.start();
  await f.succeed('Karte 1');
  await f.succeed('Karte 2');
  await f.succeed('Karte 6');
  looks.code = []; looks.folder = [];
});
const waiting = () => [f.id('Karte 3'), f.id('Karte 4')];

it('looks at each waiting card once when the board changes', () => {
  f.queue.onBoardChanged(f.project.id);
  expect(looks).toEqual({ code: waiting(), folder: [] });
});

it('looks at each waiting card once for what comes next', () => {
  expect(queueOutlook(f.store, f.project.id).waiting.cards.map(card => card.title)).toEqual(['Karte 3', 'Karte 4']);
  expect(looks).toEqual({ code: waiting(), folder: [] });
});

it('does not compare a predecessor again whose whole work the project has', () => {
  const branch = (title: string) => f.store.cardWorktree(f.id(title))!.branch;
  execFileSync('git', ['-c', 'user.name=Example', '-c', 'user.email=qa@example.invalid', 'merge', '-q', '--no-ff', '-m', 'Adopt', branch('Karte 1')], { cwd: f.path, windowsHide: true });
  const { next, waiting: { cards } } = queueOutlook(f.store, f.project.id);
  expect(next.map(card => card.title)).toEqual(['Karte 3']);
  expect(cards.map(card => card.title)).toEqual(['Karte 4']);
  expect(looks).toEqual({ code: waiting(), folder: [] });
});

it('looks at each waiting card once before a start', () => {
  f.queue.pause(f.project.id);
  looks.code = []; looks.folder = [];
  queueStartPreview(f.store, { projectId: f.project.id, templateWorkflowId: f.template.id, durationHours: 1 });
  expect(looks).toEqual({ code: waiting(), folder: [] });
});

it('looks at each waiting card once for all runs of this device, and at none when Git was already asked', () => {
  const { waiting: shown, projects } = deviceRunOverview(f.store);
  expect(shown).toMatchObject([{ kind: 'queue', title: 'Karte 3', reason: 'prerequisite', behind: 1 }]);
  expect(looks).toEqual({ code: waiting(), folder: [] });
  const heads = new Map([[f.project.id, queueHead(f.store, f.project.id)]]);
  looks.code = [];
  expect(deviceRunOverview(f.store, heads)).toMatchObject({ waiting: shown, projects });
  // The card went on while Git was asked. Until the next reading nothing is said about the queue.
  f.store.moveCard({ id: f.id('Karte 3'), columnId: f.columns.at(-1)!.id });
  expect(deviceRunOverview(f.store, heads).waiting).toEqual([]);
  expect(deviceRunOverview(f.store, new Map()).waiting).toEqual([]);
  expect(looks).toEqual({ code: [], folder: [] });
});

it('does not look again and again while a provider is at its usage limit', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  f.store.createCard({ projectId: f.project.id, columnId: f.columns.find(item => item.name === 'To Do')!.id, title: 'Karte 7' });
  f.queue.onBoardChanged(f.project.id);
  await f.reachLimit('Karte 7');
  f.store.createCard({ projectId: f.project.id, columnId: f.columns.find(item => item.name === 'To Do')!.id, title: 'Karte 8' });
  f.queue.onBoardChanged(f.project.id);
  expect(f.now().pauseReason).toBe(WAITING_FOR_LIMIT);
  f.queue.checkWaiting();
  looks.code = [];
  f.queue.checkWaiting();
  await f.at(30);
  f.queue.checkWaiting();
  expect(looks.code).toEqual([]);
  f.commit(f.path, 'other.txt', 'other');
  f.queue.checkWaiting();
  expect(looks.code).toEqual(waiting());
});
