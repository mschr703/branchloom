import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CardPages } from '../../src/main/card-page';
import { saveDevEnvironmentProfile, type DevEnvironmentRunner } from '../../src/main/dev-environment';
import { StudioStore } from '../../src/main/store';

let root: string, store: StudioStore, projectId: string, a: string, b: string, runs: Map<string, { id: string; port: number }>, pages: CardPages;
const open = vi.fn(async () => undefined);
const runner = { card: (cardId: string) => { const run = runs.get(cardId); return run ? { ...run, cardId, projectId, state: 'ready', managed: true, url: `http://127.0.0.1:${run.port}/` } : null; } } as unknown as DevEnvironmentRunner;
const ports = { isCurrent: (cardId: string, runId: string) => runs.get(cardId)?.id === runId, cardOn: (port: number) => [...runs].find(([, run]) => run.port === port)?.[0] ?? null };
const next = (cardId = a) => { const { source, url } = pages.state(cardId).next; return [source, url]; };
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'card-page-')); store = new StudioStore(join(root, 'studio.sqlite')); runs = new Map(); open.mockClear();
  projectId = store.createProject({ name: 'Beispielprojekt', path: root }).id;
  [a, b] = ['Suche', 'Filter'].map(title => store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title }).id) as [string, string];
  pages = new CardPages(store, runner, ports, () => ({ openCard: open }));
});
afterEach(() => { store.close(); rmSync(root, { recursive: true, force: true }); });

describe('the address a card preview starts with', () => {
  it('is an empty choice until there is one', async () => {
    expect(next()).toEqual(['none', null]);
    expect(await pages.open({ cardId: a, address: null })).toMatchObject({ next: { source: 'none', url: null } });
    expect(open).not.toHaveBeenCalled();
  });

  it('is what this card showed last, then its running preview, then the start page of the project', () => {
    pages.setHome({ projectId, address: 'https://start.example/app' });
    expect(next()).toEqual(['project', 'https://start.example/app']);
    runs.set(a, { id: 'run-1', port: 41001 });
    expect(next()).toEqual(['preview', 'http://127.0.0.1:41001/']);
    expect(next(b)).toEqual(['project', 'https://start.example/app']);
    pages.visited(a, 'https://other.example/seite');
    expect(next()).toEqual(['card', 'https://other.example/seite']);
    expect(next(b)).toEqual(['project', 'https://start.example/app']);
  });

  it('keeps the page of its own preview, not the port', () => {
    runs.set(a, { id: 'run-1', port: 41001 }); pages.visited(a, 'http://127.0.0.1:41001/konto?token=geheim#/teil?x=1');
    expect(next()).toEqual(['card', 'http://127.0.0.1:41001/konto#/teil']);
    runs.set(a, { id: 'run-2', port: 41777 });
    expect(next()).toEqual(['card', 'http://127.0.0.1:41777/konto#/teil']);
    pages.visited(a, 'http://127.0.0.1:41777//evil.example/x'); expect(next()).toEqual(['card', 'http://127.0.0.1:41777//evil.example/x']);
    runs.delete(a); runs.set(b, { id: 'run-3', port: 41001 });
    expect(next()).toEqual(['none', null]);
    // A random card id can contain these digits.
    expect(JSON.stringify(store.db.prepare('SELECT * FROM card_pages').all()).replaceAll(a, '')).not.toMatch(/geheim|4100|4177/u);
  });

  it('is never the preview of another card, also when the address was fine before', () => {
    pages.visited(a, 'http://127.0.0.1:41001/'); pages.setHome({ projectId, address: 'http://127.0.0.1:41002/' });
    expect(next()).toEqual(['card', 'http://127.0.0.1:41001/']);
    runs.set(b, { id: 'run-1', port: 41001 });
    expect(next()).toEqual(['project', 'http://127.0.0.1:41002/']);
    runs.set(b, { id: 'run-1', port: 41002 }); pages.visited(a, 'http://127.0.0.1:41002/');
    expect(next()).toEqual(['card', 'http://127.0.0.1:41001/']);
    const fresh = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Export' }).id;
    expect(next(fresh)).toEqual(['none', null]);
  });

  it('survives a restart and forgets the token of a login', () => {
    pages.visited(a, 'https://other.example/seite?code=1#access_token=geheim'); pages.setHome({ projectId, address: 'start.example' });
    store.close(); store = new StudioStore(join(root, 'studio.sqlite')); pages = new CardPages(store, runner, ports, () => ({ openCard: open }));
    expect(next()).toEqual(['card', 'https://other.example/seite']);
    expect(pages.state(b).home).toBe('https://start.example/');
    expect(pages.setHome({ projectId, address: null })).toBeNull(); expect(pages.state(b).home).toBeNull();
  });
});

describe('opening a page next to the card', () => {
  it('uses the session of this card and names its running preview', async () => {
    runs.set(a, { id: 'run-1', port: 41001 });
    await pages.open({ cardId: a, address: null });
    expect(open).toHaveBeenLastCalledWith({ kind: 'project', projectId }, { cardId: a, title: 'Suche', url: 'http://127.0.0.1:41001/', runId: 'run-1', keep: true });
    await pages.open({ cardId: a, address: '/konto' });
    expect(open).toHaveBeenLastCalledWith({ kind: 'project', projectId }, { cardId: a, title: 'Suche', url: 'http://127.0.0.1:41001/konto', runId: 'run-1' });
    await pages.open({ cardId: a, address: 'https://other.example/x' });
    expect(open).toHaveBeenLastCalledWith({ kind: 'project', projectId }, { cardId: a, title: 'Suche', url: 'https://other.example/x', runId: null });
  });

  it('refuses the port of another card, a path without a preview and anything that is not a web page', async () => {
    runs.set(b, { id: 'run-1', port: 41002 });
    await expect(pages.open({ cardId: a, address: 'http://127.0.0.1:41002/' })).rejects.toThrow('gehört zur Vorschau einer anderen Karte');
    await expect(pages.open({ cardId: a, address: 'http://localhost:41002/' })).rejects.toThrow('gehört zur Vorschau einer anderen Karte');
    await expect(pages.open({ cardId: a, address: '/konto' })).rejects.toThrow('läuft nicht');
    for (const address of ['file:///etc/passwd', 'javascript:alert(1)', 'https://a:b@c.example']) await expect(pages.open({ cardId: a, address })).rejects.toThrow();
    expect(() => pages.setHome({ projectId, address: 'file:///etc' })).toThrow(); expect(() => pages.setHome({ projectId: 'x', address: null })).toThrow();
    expect(open).not.toHaveBeenCalled();
  });

  it('is forgotten with the browser data of its project, but the chosen start page stays', () => {
    const other = store.createProject({ name: 'Zweites Projekt', path: join(root, '..') }).id;
    const far = store.createCard({ projectId: other, columnId: store.snapshot(other).columns[0]!.id, title: 'Fern' }).id;
    for (const id of [a, far]) pages.visited(id, 'https://other.example/seite');
    pages.setHome({ projectId, address: 'https://start.example/' });
    pages.forget(projectId);
    expect(next()).toEqual(['project', 'https://start.example/']); expect(next(far)).toEqual(['card', 'https://other.example/seite']);
  });

  it('offers no start for an archived card', () => {
    expect(pages.state(a).canStart).toBe(false);
    saveDevEnvironmentProfile(store, { projectId, executable: process.execPath, args: ['server.js', '--host', '127.0.0.1', '--port', '{port}'], healthPath: '/', healthMarker: 'READY:' });
    expect(pages.state(a).canStart).toBe(true);
    store.db.prepare("UPDATE cards SET archived_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(a);
    expect(pages.state(a).canStart).toBe(false);
  });
});
