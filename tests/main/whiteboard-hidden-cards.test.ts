import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { hiddenWhiteboardCards, hideWhiteboardCards } from '../../src/main/whiteboard-hidden-cards';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-hidden-'));
  const file = join(root, 'store.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const project = (name: string) => { const path = join(root, name); mkdirSync(path); return store.createProject({ name, path }).id; };
  const projectId = project('one'), other = project('two');
  const create = (title: string, id = projectId) => store.createCard({ projectId: id, title, columnId: store.snapshot(id).columns[0]!.id }).id;
  return { get store() { return store; }, root, projectId, other, create,
    hidden: (id = projectId) => hiddenWhiteboardCards(store, id),
    hide: (cardIds: string[], hidden = true, id = projectId) => hideWhiteboardCards(store, { projectId: id, cardIds, hidden }),
    reopen() { store.close(); store = new StudioStore(file); } };
}

describe('cards a person keeps off the whiteboard', () => {
  it('remembers them per project, also after a restart, and leaves the cards as they are', () => {
    const { store, projectId, other, create, hide, hidden, reopen } = fixture();
    const [first, second, third] = [create('Infos'), create('Links'), create('Aufgabe')];
    const before = store.snapshot(projectId);
    hide([first, second]);
    hide([second]);
    expect(store.snapshot(projectId)).toEqual(before);
    expect(hidden().sort()).toEqual([first, second].sort());
    expect(hidden(other)).toEqual([]);
    reopen();
    expect(hidden().sort()).toEqual([first, second].sort());
    hide([first, third], false);
    expect(hidden()).toEqual([second]);
  });

  it('saves all of them or none', () => {
    const { store, other, create, hide, hidden } = fixture();
    const mine = create('Infos'), foreign = create('Fremd', other);
    expect(() => hide([mine, foreign])).toThrow('Karte fehlt in diesem Projekt');
    expect(() => hide([mine, 'missing'])).toThrow('Karte fehlt in diesem Projekt');
    expect(hidden()).toEqual([]);
    hide([foreign], true, other);
    expect(() => hide([foreign], false)).toThrow('Karte fehlt in diesem Projekt');
    expect(hidden(other)).toEqual([foreign]);
    store.db.prepare('DELETE FROM cards WHERE id = ?').run(foreign);
    expect(hidden(other)).toEqual([]);
  });

  it('refuses anything that is not a list of cards', () => {
    const { create, hide, hidden, projectId, store } = fixture();
    const id = create('Infos');
    for (const cardIds of [[], 'x', [1], [''], Array.from({ length: 1_001 }, () => id)]) expect(() => hide(cardIds as string[])).toThrow('Ungültige Kartenauswahl');
    expect(() => hideWhiteboardCards(store, { projectId, cardIds: [id], hidden: 'yes' as unknown as boolean })).toThrow('Ungültige Kartenauswahl');
    expect(hidden()).toEqual([]);
  });

  it('belongs to local projects only', () => {
    const { store, projectId, create, hide } = fixture();
    const id = create('Infos');
    createTeamWorkspace(store.db, { workspaceName: 'Shared', ownerName: 'Owner', projectId });
    expect(() => hide([id])).toThrow('lokalen Projekten');
  });
});
