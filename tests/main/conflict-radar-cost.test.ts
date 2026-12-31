import type * as Processes from 'node:child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reviewCardWorktreeConflicts } from '../../src/main/conflict-radar';
import { commit, finishedCard, git, lines, put } from './finished-card';

const count = vi.hoisted(() => ({ starts: 0 }));
vi.mock('node:child_process', async original => {
  const real = await original<typeof Processes>(), { promisify } = await import('node:util');
  const execFile = (...all: unknown[]) => { count.starts++; return (real.execFile as (...all: unknown[]) => unknown)(...all); };
  return { ...real, execFile: Object.assign(execFile, { [promisify.custom]: promisify(real.execFile) }) };
});

let card: ReturnType<typeof finishedCard>;
beforeEach(() => { card = finishedCard(); card.folder(); });
afterEach(() => card.remove());

async function further(title: string) {
  const id = card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title, description: '' }).id;
  await card.run(cwd => { put(cwd, `${title}.ts`, lines(3)); commit(cwd, title); }, { card: id });
  return card.folder(id);
}

// The comparison repeats as long as agents run, and each start of Git costs a busy computer about a tenth of a second.
it('starts Git at most seven times for each further card folder', async () => {
  const starts = async () => {
    count.starts = 0;
    expect((await reviewCardWorktreeConflicts(card.store, card.cardId)).state).toBe('clear');
    return count.starts;
  };
  await further('first');
  const one = await starts();
  await further('second');
  expect(await starts() - one).toBeLessThanOrEqual(7);
});

it('compares no folder that has left the branch of its card', async () => {
  const folder = await further('first');
  const peer = async () => (await reviewCardWorktreeConflicts(card.store, card.cardId)).peers[0];
  expect(await peer()).toMatchObject({ state: 'clear', changedCount: 1 });
  for (const left of [['switch', '-qc', 'elsewhere'], ['switch', '-q', '--detach']]) {
    git(folder, ...left);
    expect(await peer()).toMatchObject({ state: 'unknown', changedCount: null, reason: 'Worktree gehört nicht mehr zum erwarteten Projekt und Branch.' });
  }
});
