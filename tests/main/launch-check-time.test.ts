import type { ExecFileSyncOptions, SpawnSyncOptions } from 'node:child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { assertMemoryCheckout, inspectCardMemoryGit } from '../../src/main/card-memory-git';
import { changeCardWait, releaseCardWaits } from '../../src/main/card-waits';
import { finishedWork } from '../../src/main/finished-work';
import { attachMemoryGitSource } from '../../src/main/memory-git-source';
import { missingPredecessorCode } from '../../src/main/predecessor-code';
import { previousRun } from '../../src/main/run-handoff';
import { captureRunGit } from '../../src/main/session-evidence';
import { CARD_MEMORY_STALE } from '../../src/shared/card-memory';
import { commit, finishedCard, git, put } from './finished-card';

/** A busy computer. Each start of Git takes this long on a clock of its own, so that nobody waits for it here. */
const computer = vi.hoisted(() => ({ start: 0, now: 0 }));
vi.mock('node:child_process', async original => {
  const real = await original<typeof import('node:child_process')>();
  const late = () => Object.assign(new Error('Git took too long'), { code: 'ETIMEDOUT' });
  const inTime = (limit = Infinity) => {
    computer.now += Math.min(computer.start, limit);
    return computer.start < limit;
  };
  return { ...real,
    spawnSync: (command: string, args: string[], { timeout, ...options }: SpawnSyncOptions = {}) => inTime(timeout)
      ? real.spawnSync(command, args, options) : { pid: 0, output: [], stdout: '', stderr: '', status: null, signal: 'SIGTERM', error: late() },
    execFileSync: (command: string, args: string[], { timeout, ...options }: ExecFileSyncOptions = {}) => {
      if (!inTime(timeout)) throw late();
      return real.execFileSync(command, args, options);
    } };
});

let card: ReturnType<typeof finishedCard>;
beforeEach(() => {
  Object.assign(computer, { start: 0, now: 0 });
  vi.spyOn(performance, 'now').mockImplementation(() => computer.now);
  card = finishedCard({ title: 'Checkout', description: 'The pay button is green.' });
});
afterEach(() => { vi.restoreAllMocks(); card.remove(); });

it('knows what a run changed after a start on a busy computer', async () => {
  card.folder();
  computer.start = 2_000;
  const session = card.begin();
  computer.start = 0;
  await card.finish(session, cwd => put(cwd, 'page.css', 'button { color: green }\n'));
  // Otherwise most reviews no longer start by themselves, and the next run on this card hears nothing of this one.
  expect(await finishedWork(card.store, card.cardId)).toMatchObject({ mixed: false, files: [{ path: 'page.css' }] });
  expect(previousRun(card.store, card.cardId)).toMatchObject({ git: { files: ['page.css'] } });
});

it('starts with the chosen memory on a busy computer', async () => {
  const { store, projectId, cardId, repo } = card, head = git(repo, 'rev-parse', 'HEAD');
  const { id } = store.saveNote({ projectId, title: 'Colours', body: 'Buttons are green.', tags: [], links: [] });
  await attachMemoryGitSource(store, { projectId, noteId: id, commit: head });
  const { target } = (await inspectCardMemoryGit(store, cardId, false, [id]))!;
  computer.start = 2_000;
  expect(() => assertMemoryCheckout(target!, repo, head)).not.toThrow();
  computer.start = 60_000;
  expect(() => assertMemoryCheckout(target!, repo, head)).toThrow(CARD_MEMORY_STALE);
});

it('finds the code of the card before on a busy computer', async () => {
  const { store, projectId, columnId, cardId } = card;
  await card.run(cwd => { put(cwd, 'page.css', 'button { color: green }\n'); commit(cwd); }, { own: false });
  const next = store.createCard({ projectId, columnId, title: 'Receipt' }).id;
  changeCardWait(store, { cardId: next, prerequisiteCardId: cardId, waits: true });
  store.moveCard({ id: cardId, columnId: store.snapshot(projectId).columns.find(column => column.name === 'Done')!.id });
  const revision = store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(cardId) as number;
  releaseCardWaits(store, { prerequisiteCardId: cardId, revision, cardIds: [next], released: true });
  computer.start = 2_000;
  expect(missingPredecessorCode(store, next, true)).toEqual([]);
});

it('holds the app for ten seconds at most when Git does not come back', () => {
  const folder = card.folder();
  Object.assign(computer, { start: 60_000, now: 0 });
  expect(captureRunGit(folder, 'card-worktree')).toMatchObject({ head: null, dirty: null });
  expect(computer.now).toBeLessThanOrEqual(10_000);
});
