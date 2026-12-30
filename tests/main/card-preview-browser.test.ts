import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cardPreviewPorts, openCardPreview } from '../../src/main/card-preview-browser';
import type { DevEnvironmentRunner } from '../../src/main/dev-environment';
import { StudioStore } from '../../src/main/store';

let root: string, store: StudioStore, projectId: string, cards: string[], dead: Set<string>, owner: Promise<void>;
const add = (id: string, card: number, port: number, state = 'ready') => store.db.prepare(`INSERT INTO dev_environment_runs (id, project_id, card_id, worktree_path, branch, port, pid, state, started_at) VALUES (?, ?, ?, 'w', 'b', ?, 1, ?, ?)`)
  .run(id, projectId, cards[card], port, state, new Date().toISOString());
const run = (id: string) => { const row = store.db.prepare('SELECT * FROM dev_environment_runs WHERE id = ?').get(id) as { card_id: string; port: number; state: string };
  return { id, projectId, cardId: row.card_id, port: row.port, state: dead.has(id) ? 'interrupted' : row.state, managed: true, url: `http://127.0.0.1:${row.port}/` }; };
const runner = { card: (cardId: string) => { const row = store.db.prepare('SELECT id FROM dev_environment_runs WHERE card_id = ? ORDER BY rowid DESC').get(cardId) as { id: string } | undefined; return row ? run(row.id) : null; },
  verifyCurrentPreviewAsync: async (_cardId: string, id: string) => { await owner; if (run(id).state !== 'ready') throw new Error('not ready'); return run(id); } } as unknown as DevEnvironmentRunner;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'card-preview-browser-')); store = new StudioStore(join(root, 'studio.sqlite')); dead = new Set(); owner = Promise.resolve();
  projectId = store.createProject({ name: 'Beispielprojekt', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  cards = ['Suche', 'Filter'].map(title => store.createCard({ projectId, columnId, title }).id);
});
afterEach(() => { store.close(); rmSync(root, { recursive: true, force: true }); });

it('knows which card runs on which port, and forgets a run that is over', () => {
  add('run-a', 0, 41001); add('run-b', 1, 41002, 'starting');
  const ports = cardPreviewPorts(store, runner);
  expect(ports.isCurrent(cards[0]!, 'run-a')).toBe(true);
  expect(ports.isCurrent(cards[1]!, 'run-a')).toBe(false);
  expect(ports.isCurrent(cards[1]!, 'run-b')).toBe(false);
  expect([ports.cardOn(41001), ports.cardOn(41002), ports.cardOn(3000)]).toEqual([cards[0], cards[1], null]);
  store.db.prepare("UPDATE dev_environment_runs SET state = 'stopped' WHERE id = 'run-a'").run();
  expect(ports.isCurrent(cards[0]!, 'run-a')).toBe(false);
  expect(ports.cardOn(41001)).toBeNull();
  dead.add('run-b');
  expect(ports.cardOn(41002)).toBeNull();
});

it('opens the run the main process has checked, in the project of the card', async () => {
  add('run-a', 0, 41001);
  const openCard = vi.fn(async () => undefined);
  expect(await openCardPreview(store, runner, { openCard } as never, { cardId: cards[0]!, expectedRunId: 'run-a' })).toMatchObject({ id: 'run-a' });
  expect(openCard).toHaveBeenCalledWith({ kind: 'project', projectId }, { cardId: cards[0], runId: 'run-a', title: 'Suche', url: 'http://127.0.0.1:41001/' });
  store.db.prepare("UPDATE dev_environment_runs SET state = 'stopped' WHERE id = 'run-a'").run();
  await expect(openCardPreview(store, runner, { openCard } as never, { cardId: cards[0]!, expectedRunId: 'run-a' })).rejects.toThrow('not ready');
  await expect(openCardPreview(store, runner, null, { cardId: cards[0]!, expectedRunId: 'run-a' })).rejects.toThrow('nicht verfügbar');
  expect(openCard).toHaveBeenCalledTimes(1);
});

it('waits in the background for the owner of the port and opens nothing before', async () => {
  add('run-a', 0, 41001);
  const openCard = vi.fn(async () => undefined), open = () => openCardPreview(store, runner, { openCard } as never, { cardId: cards[0]!, expectedRunId: 'run-a' });
  let known!: () => void;
  owner = new Promise(done => { known = done; });
  const opening = open();
  await new Promise(done => setTimeout(done, 20));
  expect(openCard).not.toHaveBeenCalled();
  known();
  expect(await opening).toMatchObject({ id: 'run-a' });
  expect(openCard).toHaveBeenCalledTimes(1);
  owner = Promise.reject(new Error('Another process owns this preview port.'));
  await expect(open()).rejects.toThrow('Another process');
  expect(openCard).toHaveBeenCalledTimes(1);
});
