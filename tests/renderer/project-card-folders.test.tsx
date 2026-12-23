// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectCardFolders } from '../../src/renderer/components/ProjectCardFolders';
import type { LanguagePreference } from '../../src/renderer/language';
import type { CardFolder, CardFoldersView, KeepReason, RemovalOutcome, RemoveCardFolder } from '../../src/shared/worktree-removal';

const folder = (cardId: string, keep: KeepReason | null = null): CardFolder => ({ cardId, title: `Task ${cardId}`, path: `/synthetic/worktrees/${cardId}`, branch: `jarvis/card-${cardId}`, finished: false, lastUsedAt: '2026-03-01T10:00:00.000Z', keep, token: keep ? null : `token-${cardId}`, uploaded: keep ? null : true, ignored: [] });
const view = (folders: CardFolder[], removed: CardFoldersView['removed'] = []): CardFoldersView => ({ projectId: 'p1', stopScript: false, folders, removed });
const read = vi.fn<(projectId: string) => Promise<CardFoldersView>>();
const remove = vi.fn<(input: RemoveCardFolder) => Promise<RemovalOutcome>>();
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  read.mockReset().mockResolvedValue(view([folder('a'), folder('b', 'unmerged')]));
  remove.mockReset().mockResolvedValue('removed');
  Object.assign(window, { studio: { cardFolders: read, removeCardFolder: remove } });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const render = (language: LanguagePreference = 'de') => act(async () => root.render(<ProjectCardFolders projectId="p1" language={language} />));
const buttons = () => [...host.querySelectorAll('button')];
const button = (name: string) => buttons().find(item => item.textContent === name || item.getAttribute('aria-label') === name)!;
const click = (name: string) => act(async () => button(name).click());
const row = (id: string) => host.querySelector(`li[data-card="${id}"]`)!;

describe('card folders in the project settings', () => {
  it('looks only when asked and offers removal only where nothing would be lost', async () => {
    await render();
    expect(read).not.toHaveBeenCalled();
    await click('Ordner prüfen');
    expect(row('a').textContent).toContain('Kann weg');
    expect(row('b').textContent).toContain('Enthält Commits, die noch nicht übernommen sind.');
    expect(buttons().map(item => item.getAttribute('aria-label') ?? item.textContent)).toEqual(['Erneut prüfen', 'Ordner von Task a entfernen']);
  });

  it('names the ignored files and removes them only after a question of their own', async () => {
    read.mockResolvedValue(view([{ ...folder('a', 'ignored'), token: 'token-a', uploaded: true, ignored: ['node_modules/', 'result.log'] }, folder('b', 'ignored')]));
    await render(); await click('Ordner prüfen');
    expect(row('b').querySelector('button')).toBeNull();
    await click('Ordner von Task a entfernen');
    expect(row('a').textContent).toContain('Diese Dateien gibt es vielleicht nur hier. Sie werden endgültig gelöscht:');
    expect([...row('a').querySelectorAll('li')].map(item => item.textContent)).toEqual(['node_modules/', 'result.log']);
    await click('Ordner und diese Dateien löschen');
    expect(remove).toHaveBeenCalledExactlyOnceWith({ projectId: 'p1', cardId: 'a', token: 'token-a', confirmed: true, ignored: true, withoutScript: false });
  });

  it('says which folder the automatic cleanup leaves alone, but still lets the person remove it', async () => {
    read.mockResolvedValue(view([folder('a'), { ...folder('b'), uploaded: false }]));
    await render(); await click('Ordner prüfen');
    expect(row('a').textContent).not.toContain('hochgeladen');
    expect(row('b').textContent).toContain('Nicht alle Commits sind hochgeladen. Das automatische Aufräumen lässt den Ordner deshalb stehen.');
    expect(button('Ordner von Task b entfernen')).toBeTruthy();
  });

  it('names the place of a folder whose removal stopped halfway', async () => {
    read.mockResolvedValue(view([{ ...folder('a', 'unfinished'), path: '/synthetic/worktrees/.removing-a' }]));
    await render(); await click('Ordner prüfen');
    expect(row('a').textContent).toContain('Das Entfernen ist noch nicht fertig.');
    expect(row('a').textContent).toContain('/synthetic/worktrees/.removing-a');
    expect(row('a').querySelector('button')).toBeNull();
  });

  it('names the folder and what stays before it removes anything', async () => {
    await render(); await click('Ordner prüfen'); await click('Ordner von Task a entfernen');
    expect(remove).not.toHaveBeenCalled();
    expect(row('a').textContent).toContain('/synthetic/worktrees/a');
    expect(row('a').textContent).toContain('Der Branch jarvis/card-a und alle Läufe bleiben.');
    await click('Behalten');
    expect(remove).not.toHaveBeenCalled();
    await click('Ordner von Task a entfernen');
    read.mockResolvedValue(view([folder('b', 'unmerged')], [{ cardId: 'a', title: 'Task a', branch: 'jarvis/card-a', at: '2026-03-02T10:00:00.000Z', automatic: false }]));
    await click('Ordner entfernen');
    expect(remove).toHaveBeenCalledExactlyOnceWith({ projectId: 'p1', cardId: 'a', token: 'token-a', confirmed: true, ignored: false, withoutScript: false });
    expect(row('a')).toBeNull();
    expect(host.textContent).toContain('Task a, 2. März 2026');
  });

  it('says that a folder changed in the meantime and shows its new state', async () => {
    await render(); await click('Ordner prüfen'); await click('Ordner von Task a entfernen');
    remove.mockResolvedValue('changed'); read.mockResolvedValue(view([folder('a', 'changes')]));
    await click('Ordner entfernen');
    expect(host.querySelector('[role=alert]')!.textContent).toBe('Der Ordner hat sich seit der Prüfung geändert. Es wurde nichts entfernt.');
    expect(row('a').textContent).toContain('Enthält Änderungen, die noch nicht committet sind.');
  });

  it('shows an error of Windows or Git and keeps the list', async () => {
    await render(); await click('Ordner prüfen'); await click('Ordner von Task a entfernen');
    remove.mockRejectedValue(new Error("Error invoking remote method 'studio:removeCardFolder': Error: Ein Programm benutzt den Ordner noch."));
    await click('Ordner entfernen');
    expect(host.querySelector('[role=alert]')!.textContent).toBe('Ein Programm benutzt den Ordner noch.');
    expect(row('a')).not.toBeNull();
  });

  it('offers to leave out the stop script only after it failed', async () => {
    read.mockResolvedValue({ ...view([folder('a')]), stopScript: true });
    await render(); await click('Ordner prüfen'); await click('Ordner von Task a entfernen');
    expect(row('a').textContent).toContain('Vorher läuft dein Stoppskript.');
    expect(button('Ohne Stoppskript entfernen')).toBeUndefined();
    remove.mockRejectedValueOnce(new Error('Der Befehl „docker compose down“ ist fehlgeschlagen (Code 1).'));
    await click('Ordner entfernen');
    expect(host.querySelector('[role=alert]')!.textContent).toContain('docker compose down');
    await click('Ohne Stoppskript entfernen');
    expect(remove).toHaveBeenLastCalledWith({ projectId: 'p1', cardId: 'a', token: 'token-a', confirmed: true, ignored: false, withoutScript: true });
    expect(host.querySelector('[role=alert]')).toBeNull();
  });

  it('says when there is no folder at all', async () => {
    read.mockResolvedValue(view([]));
    await render(); await click('Ordner prüfen');
    expect(host.textContent).toContain('In diesem Projekt gibt es zurzeit keinen Arbeitsordner einer Karte.');
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('has no German left in %s', async language => {
    read.mockResolvedValue(view((['busy', 'uncertain', 'changes', 'ignored', 'unmerged', 'git', 'unreadable', 'unfinished'] as const).map((keep, index) => folder(String(index), keep)).concat({ ...folder('x', 'ignored'), token: 'x', uploaded: false, ignored: ['a.log'] }),
      [{ cardId: 'a', title: 'Task a', branch: 'b', at: '2026-03-02T10:00:00.000Z', automatic: true }]));
    await render(language);
    await act(async () => buttons()[0]!.click());
    await act(async () => buttons().at(-1)!.click());
    expect(host.textContent).not.toMatch(/Ordner|Karte|Läuf|entfern|Enthält|Kann weg|\{\d\}|undefined/);
  });
});
