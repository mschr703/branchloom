import { join } from 'node:path';
import type * as Processes from 'node:child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reviewCardWorktreeConflicts } from '../../src/main/conflict-radar';
import { cardFolders, removeCardFolder } from '../../src/main/worktree-removal';
import { finishedCard, lines, put } from './finished-card';

/** Called for every start of Git. */
const git = vi.hoisted(() => ({ started: (_args: string[]) => undefined as void }));
vi.mock('node:child_process', async original => {
  const real = await original<typeof Processes>(), { promisify } = await import('node:util');
  const execFile = (...all: unknown[]) => { git.started(all[1] as string[]); return (real.execFile as (...all: unknown[]) => unknown)(...all); };
  return { ...real, execFile: Object.assign(execFile, { [promisify.custom]: promisify(real.execFile) }) };
});

let card: ReturnType<typeof finishedCard>;
beforeEach(() => { card = finishedCard(); put(card.folder(), 'page.css', lines(3)); });
afterEach(() => { vi.useRealTimers(); git.started = () => undefined; card.remove(); });

const another = (title: string) => card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title, description: '' }).id;
/** Branchloom knows this folder, but somebody else deleted it. */
const lost = (title: string) => {
  const cardId = another(title), { store, projectId } = card;
  return store.saveCardWorktree({ cardId, projectId, sourceRoot: card.repo, path: join(store.worktreeBase, projectId, cardId), branch: `jarvis/card-${cardId}` });
};
const compare = (cardId = card.cardId) => reviewCardWorktreeConflicts(card.store, cardId);

it('warns about the same file, no matter how many other cards have a folder', async () => {
  put(card.folder(another('Waits for the person')), 'page.css', lines(5));
  for (let index = 0; index < 21; index++) lost(`Lost ${index}`);
  const result = await compare();
  expect(result.state).toBe('overlap');
  expect(result.peers.filter(peer => peer.state === 'overlap')).toMatchObject([{ cardTitle: 'Waits for the person', commonPaths: ['page.css'] }]);
  expect(result.peers.find(peer => peer.cardTitle === 'Lost 7')).toMatchObject({ state: 'unknown', reason: 'Gespeicherter Karten-Worktree fehlt.' });
});

it('does not count a folder that Branchloom took away itself', async () => {
  const { store, projectId } = card, done = another('Done');
  card.folder(done);
  const folder = (await cardFolders(store, projectId)).folders.find(item => item.cardId === done)!;
  expect(await removeCardFolder(store, { projectId, cardId: done, token: folder.token!, confirmed: true })).toBe('removed');
  const result = await compare();
  expect(result.peers).toEqual([]);
  expect(result.state).toBe('clear');
  expect((await compare(done)).state).toBe('idle');
});

it('compares running cards and the newest ones first and says when the time was too short', async () => {
  const running = another('Running');
  card.begin({ card: running });
  for (let index = 0; index < 8; index++) card.folder(another(`Finished ${index}`));
  let compared = 0;
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
  git.started = args => { if (args.includes('status') && ++compared === 5) vi.setSystemTime(Date.now() + 60_000); };
  const result = await compare();
  expect(result.peers.map(peer => peer.cardTitle)).toEqual(['Running', 'Finished 7', 'Finished 6', 'Finished 5']);
  expect([result.state, result.reason]).toEqual(['unknown', 'Die Zeit reichte nicht für alle. 5 Karten sind nicht verglichen.']);
});
