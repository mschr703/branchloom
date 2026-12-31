import type { ExecFileOptions } from 'node:child_process';
import { renameSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { refreshProjectMemoryIndex, searchProjectMemoryIndex } from '../../src/main/project-memory-index';
import { commit, finishedCard, git, put } from './finished-card';

/** A busy computer. Git gets one millisecond for each question chosen here, far too little to start. */
const computer = vi.hoisted(() => ({ busy: (_question: string[]): boolean => false }));
vi.mock('node:child_process', async original => {
  const real = await original<typeof import('node:child_process')>(), { promisify } = await import('node:util'), run = promisify(real.execFile);
  return { ...real, execFile: Object.assign(real.execFile.bind(null), { [promisify.custom]: (command: string, args: string[], options: ExecFileOptions) =>
    run(command, args, computer.busy(args) ? { ...options, timeout: 1 } : options) }) };
});
const calm = () => false;
let card: ReturnType<typeof finishedCard>;
const read = () => refreshProjectMemoryIndex(card.store, card.projectId);
const found = (query: string) => searchProjectMemoryIndex(card.store, { projectId: card.projectId, query, kind: 'code' }).hits.length;
const write = (name: string, text: string) => { put(card.repo, `src/${name}.ts`, `export const ${text};\n`); commit(card.repo, name); };

beforeEach(() => { card = finishedCard(); write('roof', "stationRoof = 'glass'"); });
afterEach(() => { computer.busy = calm; card.remove(); });

it('keeps what it read last while Git gives no answer, says so and catches up later', async () => {
  const before = await read();
  expect(before).toMatchObject({ state: 'ready', warning: null });
  write('tower', "clockTower = 'brick'");
  computer.busy = () => true;
  const during = await read();
  expect(during).toMatchObject({ state: 'partial', gitRef: before.gitRef, indexedAt: before.indexedAt, counts: before.counts });
  expect(during.warning).toContain('Git hat gerade nicht geantwortet');
  expect(found('stationRoof')).toBe(1);
  computer.busy = calm;
  expect(await read()).toMatchObject({ state: 'ready', warning: null });
  expect(found('clockTower')).toBe(1);
});

it('never reads another branch only because the question about main got no answer', async () => {
  git(card.repo, 'switch', '-q', '-c', 'draft');
  write('draft', "ropeBridge = 'draft'");
  computer.busy = question => question.some(part => part.startsWith('refs/heads/main'));
  expect(await read()).toMatchObject({ state: 'git-unavailable', gitRef: null });
  expect(found('ropeBridge')).toBe(0);
});

it('still forgets code and commits once the folder has no Git', async () => {
  await read();
  renameSync(join(card.repo, '.git'), join(card.repo, 'old'));
  expect(await read()).toMatchObject({ state: 'git-unavailable', gitRef: null });
  expect(found('stationRoof')).toBe(0);
});
