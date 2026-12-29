import { mkdirSync, renameSync, symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SURFACE } from '../../src/shared/design-surface';
import { finishedWork, type FinishedWork } from '../../src/main/finished-work';
import { surfaceState } from '../../src/main/surface-state';
import { commit, finishedCard, lines, png, put } from './finished-card';

let card: ReturnType<typeof finishedCard>;
beforeEach(() => { card = finishedCard(); });
afterEach(() => card.remove());
const state = async () => {
  const work = await finishedWork(card.store, card.cardId);
  if ('missing' in work) throw new Error(work.missing);
  return surfaceState(work, DEFAULT_SURFACE);
};

describe('the state of the changed design files', () => {
  it('stays the same when the work is only committed or other code changes', async () => {
    await card.run(cwd => { put(cwd, 'page.css', lines(12, 'new')); put(cwd, 'src/Shop.tsx', lines(5)); put(cwd, 'logo.png', png(4, 4)); });
    const before = await state();
    commit(card.folder());
    expect(await state()).toBe(before);
    put(card.folder(), 'server.ts', lines(3));
    expect(await state()).toBe(before);
  });

  it('stays the same when a moved design file is only committed', async () => {
    await card.run(cwd => renameSync(join(cwd, 'page.css'), join(cwd, 'shop.css')));
    const before = await state();
    commit(card.folder());
    expect(await state()).toBe(before);
    renameSync(join(card.folder(), 'shop.css'), join(card.folder(), 'start.css'));
    expect(await state()).not.toBe(before);
  });

  it('changes with the text, a picture, a new file and a deleted one', async () => {
    await card.run(cwd => { put(cwd, 'page.css', lines(12, 'new')); put(cwd, 'logo.png', png(4, 4)); commit(cwd); });
    const seen = new Set([await state()]);
    const next = async (work: (cwd: string) => void) => { work(card.folder()); seen.add(await state()); };
    await next(cwd => put(cwd, 'page.css', lines(12, 'other')));
    await next(cwd => put(cwd, 'logo.png', png(4, 5)));
    await next(cwd => put(cwd, 'more.css', lines(1)));
    await next(cwd => unlinkSync(join(cwd, 'page.css')));
    expect(seen.size).toBe(5);
  });

  it('reads nothing through a link and still notices it', async () => {
    await card.run(cwd => put(cwd, 'page.css', lines(12, 'new')));
    const before = await state();
    mkdirSync(join(card.root, 'elsewhere'));
    put(card.root, 'elsewhere/private.css', 'secret');
    try { symlinkSync(join(card.root, 'elsewhere/private.css'), join(card.folder(), 'linked.css')); } catch { return; /* Windows without the right to create links. */ }
    const linked = await state();
    expect(linked).not.toBe(before);
    put(card.root, 'elsewhere/private.css', 'another secret');
    expect(await state()).toBe(linked);
  });

  it('is unknown when Git does not answer', async () => {
    await card.run(cwd => put(cwd, 'page.css', lines(12, 'new')));
    const work = await finishedWork(card.store, card.cardId) as FinishedWork;
    expect(await surfaceState({ ...work, root: join(card.root, 'data') }, DEFAULT_SURFACE)).toBeNull();
    expect(await surfaceState({ ...work, files: [] }, DEFAULT_SURFACE)).toMatch(/^[0-9a-f]{64}$/);
  });
});
