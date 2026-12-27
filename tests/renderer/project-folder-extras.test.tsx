// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectFolderExtras } from '../../src/renderer/components/ProjectFolderExtras';
import type { LanguagePreference } from '../../src/renderer/language';
import type { ChosenExtra, ExtraPreview, FolderExtrasView, SaveFolderExtras } from '../../src/shared/worktree-extras';

const item = (path: string, change: Partial<ExtraPreview> = {}): ExtraPreview => ({ path, folder: true, files: ['settings.json'], fileCount: 1, bytes: 1536, more: false, sensitive: [], copyProblem: null, linkProblem: null, ...change });
const known: Record<string, ExtraPreview> = {
  local: item('local', { files: ['key.pem', 'settings.json'], fileCount: 2, sensitive: ['key.pem'] }),
  packages: item('packages', { files: ['a.js'], fileCount: 200, more: true, copyProblem: 'too-many' }),
  '.env.local': item('.env.local', { folder: false, files: ['.env.local'], sensitive: ['.env.local'], linkProblem: 'file', bytes: 12 }),
};
const chosen = (kind: ChosenExtra['kind'], path: string, problem: ChosenExtra['problem'] = null): ChosenExtra => ({ ...known[path]!, kind, problem });
const view = (list: ChosenExtra[] = []): FolderExtrasView => ({ projectId: 'p1', repositoryId: 'r1', repositoryPath: '/synthetic/shop', moreCandidates: false, chosen: list,
  candidates: Object.values(known).map(({ path, folder, sensitive }) => ({ path, folder, sensitive: path === '.env.local' && sensitive.length > 0 })) });

const read = vi.fn<(projectId: string) => Promise<FolderExtrasView>>();
const look = vi.fn<(input: { projectId: string; path: string }) => Promise<ExtraPreview>>();
const write = vi.fn<(input: SaveFolderExtras) => Promise<FolderExtrasView>>();
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  read.mockReset().mockResolvedValue(view());
  look.mockReset().mockImplementation(async ({ path }) => known[path]!);
  write.mockReset().mockImplementation(async ({ extras }) => view([...extras.copies.map(path => chosen('copy', path)), ...extras.links.map(path => chosen('link', path))]));
  Object.assign(window, { studio: { folderExtras: read, previewFolderExtra: look, saveFolderExtras: write } });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const render = (language: LanguagePreference = 'de') => act(async () => root.render(<ProjectFolderExtras projectId="p1" language={language} />));
const text = () => host.textContent!;
const select = () => host.querySelector('select')!;
const button = (name: string) => [...host.querySelectorAll('button')].find(entry => entry.textContent === name || entry.getAttribute('aria-label') === name)!;
const pick = (value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select(), value); select().dispatchEvent(new Event('change', { bubbles: true })); });
const click = (name: string) => act(async () => button(name).click());

describe('additional files for new card folders', () => {
  it('saves checkout paths separately from copied files and labels estimates for each card', async () => {
    const checkout = { selected: ['src'], files: 1, bytes: 128, fullBytes: 4096, needed: 8192, freeMemory: 16384, freeBytes: 32768,
      copies: [{ title: 'Menu', cardId: 'c1', bytes: 128 }] };
    read.mockResolvedValue({ ...view([chosen('copy', 'local')]), checkout });
    write.mockImplementationOnce(async input => ({ ...view([chosen('copy', 'local')]), checkout: { ...checkout, selected: input.selected! } }));
    await render();
    expect(text()).toContain('Menu');
    expect(text()).toContain('Dateigrößen beim Anlegen');
    expect(button('Auswahl speichern').disabled).toBe(true);
    await pick('packages');
    expect(button('Verknüpfen').disabled).toBe(true);
    const field = host.querySelector('textarea')!;
    expect(field.value).toBe('src');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'src\nshared\n');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('Auswahl speichern');
    expect(write).toHaveBeenLastCalledWith({ projectId: 'p1', repositoryId: 'r1', extras: { copies: ['local'], links: [] }, selected: ['src', 'shared'] });
    expect(field.value).toBe('src\nshared');
  });

  it('starts empty and saves nothing just by looking at a choice', async () => {
    await render();
    expect([...select().querySelectorAll('optgroup')].map(group => [group.label, [...group.children].map(entry => entry.textContent)])).toEqual([['Ordner', ['local', 'packages']], ['Dateien', ['.env.local']]]);
    expect(button('Kopieren')).toBeUndefined();
    await pick('local');
    expect(text()).toContain('2 Dateien, 1,5 KB');
    expect(text()).toContain('Kann Zugangsdaten enthalten: key.pem');
    expect([...host.querySelectorAll('details li')].map(entry => entry.textContent)).toEqual(['key.pem', 'settings.json']);
    expect(write).not.toHaveBeenCalled();
  });

  it('copies a small folder and links a large one, with the consequence in words', async () => {
    await render();
    await pick('local'); await click('Kopieren');
    expect(write).toHaveBeenLastCalledWith({ projectId: 'p1', repositoryId: 'r1', extras: { copies: ['local'], links: [] } });
    expect([...select().options].map(entry => entry.value)).toEqual(['', 'packages', '.env.local']);
    await pick('packages');
    expect(button('Kopieren').disabled).toBe(true);
    expect(text()).toContain('Mehr als 200 Dateien');
    expect(text()).toContain('Ändert oder löscht ein Agent dort etwas, gilt das sofort überall.');
    await click('Verknüpfen');
    expect(write).toHaveBeenLastCalledWith({ projectId: 'p1', repositoryId: 'r1', extras: { copies: ['local'], links: ['packages'] } });
    expect(host.querySelectorAll('li[data-extra]')).toHaveLength(2);
    expect(host.querySelector('li[data-extra=packages]')!.textContent).toContain('teilen sich diesen Ordner');
  });

  it('says before linking how the files of the project could be lost on Windows, and once for all chosen links', async () => {
    const warning = 'Unter Windows sperrt Branchloom den Arbeitsordner gegen Löschen, solange er Verknüpfungen hat.';
    await render(); await pick('local');
    expect(text()).toContain(warning);
    expect(text()).toContain('Kopieren ist sicherer.');
    await pick('.env.local');
    expect(text()).not.toContain(warning);
    read.mockResolvedValue(view([chosen('link', 'local'), chosen('link', 'packages'), chosen('copy', '.env.local')]));
    act(() => root.unmount()); root = createRoot(host);
    await render();
    expect(text().split(warning)).toHaveLength(2);
    for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const) {
      await render(language);
      expect(text()).toContain('Windows');
      expect(text()).not.toContain(warning);
    }
  });

  it('does not offer to link a file', async () => {
    await render(); await pick('.env.local');
    expect(button('Verknüpfen').disabled).toBe(true);
    expect(button('Kopieren').disabled).toBe(false);
  });

  it('removes one choice and keeps the others', async () => {
    read.mockResolvedValue(view([chosen('copy', 'local'), chosen('link', 'packages')]));
    await render(); await click('local entfernen');
    expect(write).toHaveBeenLastCalledWith({ projectId: 'p1', repositoryId: 'r1', extras: { copies: [], links: ['packages'] } });
  });

  it('separates what is only missing from what stops new cards', async () => {
    read.mockResolvedValue(view([chosen('copy', 'local', 'missing'), chosen('link', 'packages', 'symlink')]));
    await render();
    expect(host.querySelector('li[data-extra=local]')!.textContent).toContain('Neue Karten starten ohne diesen Eintrag.');
    expect(host.querySelector('li[data-extra=packages]')!.textContent).toContain('Neue Karten starten erst wieder im eigenen Arbeitsordner, wenn das geklärt ist.');
  });

  it('shows a refused change and the state that is really saved', async () => {
    await render(); await pick('local');
    write.mockRejectedValue(new Error("Error invoking remote method 'studio:saveFolderExtras': Error: „local“ ist oder enthält eine Verknüpfung."));
    await click('Kopieren');
    expect(host.querySelector('[role=alert]')!.textContent).toBe('„local“ ist oder enthält eine Verknüpfung.');
    expect(host.querySelectorAll('li[data-extra]')).toHaveLength(0);
  });

  it('ignores a late preview of another choice', async () => {
    let late!: (value: ExtraPreview) => void;
    look.mockImplementationOnce(() => new Promise(resolve => { late = resolve; }));
    await render(); await pick('packages'); await pick('local');
    await act(async () => late(known.packages!));
    expect(text()).toContain('2 Dateien');
    expect(text()).not.toContain('Mehr als 200');
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('has no German left in %s', async language => {
    read.mockResolvedValue(view([chosen('copy', 'local', 'missing'), chosen('link', 'packages', 'symlink')]));
    await render(language); await pick('.env.local');
    expect(text()).not.toMatch(/Datei|Ordner|Karte|Verknüpf|Kopie(?!r)|Entfernen|Zugangsdaten/);
    expect(text()).not.toMatch(/\{\d\}|undefined/);
  });
});
