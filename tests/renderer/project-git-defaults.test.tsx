// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectGitDefaults } from '../../src/renderer/components/ProjectGitDefaults';
import type { LanguagePreference } from '../../src/renderer/language';
import type { GitDefaultsView, GitFetchState, SaveGitDefaults } from '../../src/shared/git-defaults';

const never: GitFetchState = { remote: null, lastSuccessAt: null, lastAttemptAt: null, problem: null, nextAt: null };
const view = (change: Partial<GitDefaultsView> = {}): GitDefaultsView => ({ projectId: 'p1', repositoryId: 'r1', repositoryPath: '/synthetic/shop', checkedOut: 'main', baseMissing: false, fetch: never,
  defaults: { baseRef: null, autoFetch: false, fetchMinutes: 15, ownFolder: false, autoCleanup: false, prRefresh: false, prException: false },
  branches: [{ ref: 'refs/heads/main', name: 'main', remote: false }, { ref: 'refs/remotes/origin/main', name: 'origin/main', remote: true }], ...change });

const read = vi.fn<(projectId: string) => Promise<GitDefaultsView>>();
const write = vi.fn<(input: SaveGitDefaults) => Promise<GitDefaultsView>>();
const fetchNow = vi.fn<(projectId: string) => Promise<GitDefaultsView>>();
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let current = view();
  read.mockReset().mockImplementation(async () => current);
  write.mockReset().mockImplementation(async input => current = view({ ...current, defaults: input.defaults }));
  fetchNow.mockReset().mockImplementation(async () => current = view({ ...current, fetch: { ...never, remote: 'origin', lastSuccessAt: '2026-03-01T10:00:00.000Z', lastAttemptAt: '2026-03-01T10:00:00.000Z' } }));
  Object.assign(window, { studio: { gitDefaults: read, saveGitDefaults: write, fetchGitRemote: fetchNow } });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); });

const render = (language: LanguagePreference = 'de', projectId = 'p1') => act(async () => root.render(<ProjectGitDefaults key={projectId} projectId={projectId} language={language} />));
const text = () => host.textContent!;
const base = () => host.querySelector<HTMLSelectElement>('select')!;
const box = (name: string) => [...host.querySelectorAll('label')].find(label => label.textContent!.startsWith(name))!.querySelector('input')!;
const auto = () => box('Automatisch abrufen');
const button = () => host.querySelector<HTMLButtonElement>('button')!;
const choose = (select: HTMLSelectElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value); select.dispatchEvent(new Event('change', { bubbles: true }));
});
const click = (target: HTMLElement) => act(async () => target.click());

describe('Git defaults of a project', () => {
  it('names the current branch and separates own from fetched branches', async () => {
    await render();
    expect(base().selectedOptions[0]!.textContent).toBe('Branch im Projektordner, zurzeit main');
    expect([...base().querySelectorAll('optgroup')].map(group => [group.label, group.textContent])).toEqual([['Auf diesem Gerät', 'main'], ['Vom Server abgerufen', 'origin/main']]);
    expect(text()).toContain('noch nichts abgerufen');
    expect(host.querySelectorAll('select')).toHaveLength(1);
  });

  it('saves a choice at once for exactly this repository', async () => {
    await render();
    await choose(base(), 'refs/remotes/origin/main');
    expect(write).toHaveBeenCalledWith({ projectId: 'p1', repositoryId: 'r1', defaults: { baseRef: 'refs/remotes/origin/main', autoFetch: false, fetchMinutes: 15, ownFolder: false, autoCleanup: false, prRefresh: false, prException: false } });
    expect(base().value).toBe('refs/remotes/origin/main');
    const kept = () => [...host.querySelectorAll('[role=status]')].map(item => item.textContent);
    expect(kept()).toEqual(['Gespeichert', '', '', '']);
    await click(auto());
    expect(write.mock.lastCall![0].defaults).toEqual({ baseRef: 'refs/remotes/origin/main', autoFetch: true, fetchMinutes: 15, ownFolder: false, autoCleanup: false, prRefresh: false, prException: false });
    await choose(host.querySelectorAll('select')[1]!, '60');
    expect(write.mock.lastCall![0].defaults.fetchMinutes).toBe(60);
    await click(box('Im eigenen Arbeitsordner starten'));
    expect(write.mock.lastCall![0].defaults.ownFolder).toBe(true);
    await click(box('Ordner fertiger Karten automatisch entfernen'));
    expect(write.mock.lastCall![0].defaults.autoCleanup).toBe(true);
    expect(kept()).toEqual(['', '', '', 'Gespeichert']);
  });

  it('keeps the old choice after a failed save and shows what is there now', async () => {
    await render();
    write.mockRejectedValue(new Error("Error invoking remote method 'studio:saveGitDefaults': Error: Im Projektordner liegt jetzt ein anderes Repository. Bitte neu laden."));
    read.mockResolvedValue(view({ repositoryId: 'r2', checkedOut: 'trunk' }));
    await choose(base(), 'refs/heads/main');
    expect(host.querySelector('[role=alert]')!.textContent).toBe('Im Projektordner liegt jetzt ein anderes Repository. Bitte neu laden.');
    expect(base().value).toBe('');
    expect(text()).toContain('zurzeit trunk');
  });

  it('warns about a base branch that no longer exists', async () => {
    read.mockResolvedValue(view({ baseMissing: true, defaults: { baseRef: 'refs/heads/gone', autoFetch: false, fetchMinutes: 15, ownFolder: false, autoCleanup: false, prRefresh: false, prException: false } }));
    await render();
    expect(base().value).toBe('refs/heads/gone');
    expect(host.querySelector('[role=alert]')!.textContent).toContain('Den Branch gone gibt es nicht mehr');
  });

  it('fetches on request without a second click in between', async () => {
    let done!: (value: GitDefaultsView) => void;
    fetchNow.mockReturnValue(new Promise(resolve => { done = resolve; }));
    await render();
    await click(button());
    expect(button().disabled).toBe(true); expect(text()).toContain('Rufe ab…');
    await act(async () => done(view({ fetch: { ...never, remote: 'origin', lastSuccessAt: '2026-03-01T10:00:00.000Z', lastAttemptAt: '2026-03-01T10:00:00.000Z' } })));
    expect(fetchNow).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Zuletzt abgerufen'); expect(text()).toContain('origin');
  });

  it('shows a failed attempt next to the last successful one', async () => {
    read.mockResolvedValue(view({ defaults: { baseRef: null, autoFetch: true, fetchMinutes: 5, ownFolder: false, autoCleanup: false, prRefresh: false, prException: false },
      fetch: { remote: 'origin', lastSuccessAt: '2026-03-01T10:00:00.000Z', lastAttemptAt: '2026-03-02T10:00:00.000Z', problem: 'sign-in', nextAt: '2026-03-02T10:10:00.000Z' } }));
    await render();
    expect(text()).toMatch(/Zuletzt abgerufen: 1\. März 2026/);
    expect(text()).toMatch(/Letzter Versuch 2\. März 2026.*Der Server verlangt eine Anmeldung/);
    expect(text()).toContain('Nächster Versuch');
  });

  it('follows automatic fetches while it is open and stops afterwards', async () => {
    vi.useFakeTimers();
    await render();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(read).toHaveBeenCalledTimes(1);
    await click(auto());
    read.mockResolvedValue(view({ defaults: { baseRef: null, autoFetch: true, fetchMinutes: 15, ownFolder: false, autoCleanup: false, prRefresh: false, prException: false }, fetch: { ...never, remote: 'origin', lastSuccessAt: '2026-03-01T10:00:00.000Z' } }));
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(text()).toContain('1. März 2026');
    await render('de', 'p2');
    const calls = read.mock.calls.filter(([id]) => id === 'p1').length;
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(read.mock.calls.filter(([id]) => id === 'p1')).toHaveLength(calls);
  });

  it('has the switch for uploading adopted work next to fetching', async () => {
    const gitUpload = vi.fn(async () => ({ repositoryId: 'r1', on: true, target: { place: 'here', address: 'github.com/mara/shop', branch: 'main' }, open: false, busy: false, problem: null, own: 0, waiting: false, lastSuccessAt: null, nextAt: null }));
    Object.assign(window.studio, { gitUpload, onGitUpload: () => () => undefined });
    await render();
    expect(gitUpload).toHaveBeenCalledExactlyOnceWith({ projectId: 'p1', look: true });
    expect(box('Übernommenes automatisch hochladen').checked).toBe(true);
    expect(auto().closest('section, fieldset, div[class*=group]')!.textContent).toContain('Übernommenes automatisch hochladen');
  });

  it('explains a project without Git', async () => {
    read.mockRejectedValue(new Error('Git-Vorgaben brauchen einen Projektordner in einem Git-Repository.'));
    await render();
    expect(host.querySelector('[role=alert]')!.textContent).toBe('Git-Vorgaben brauchen einen Projektordner in einem Git-Repository.');
    expect(host.querySelector('select')).toBeNull();
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('is complete in %s', async language => {
    read.mockResolvedValue(view({ baseMissing: true, defaults: { baseRef: 'refs/heads/gone', autoFetch: true, fetchMinutes: 60, ownFolder: false, autoCleanup: false, prRefresh: false, prException: false }, fetch: { ...never, lastAttemptAt: '2026-03-02T10:00:00.000Z', problem: 'missing' } }));
    await render(language);
    expect(text()).not.toMatch(/Branch im|Arbeitsordner|Abrufen|abrufen|Server verlangt|Versuch|Repository wurde|\{\d\}/);
  });
});
