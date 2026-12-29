// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';

const page = vi.hoisted(() => (name: string) => () => <div data-page={name}><input aria-label="Field" /></div>);
vi.mock('../../src/renderer/components/BoardView', () => ({ BoardView: page('board') }));
vi.mock('../../src/renderer/components/AgentView', () => ({ AgentView: page('agents') }));
vi.mock('../../src/renderer/components/CommandTerminalView', () => ({ CommandTerminalView: () => <div data-page="terminal"><div className="xterm"><textarea /></div></div> }));
vi.mock('../../src/renderer/components/BrowserView', () => ({ BrowserView: page('browser') }));
vi.mock('../../src/renderer/components/ProjectChat', () => ({ ProjectChat: page('chat') }));

import { App } from '../../src/renderer/App';
import { resetAllShortcuts, saveShortcut } from '../../src/renderer/shortcuts';

beforeEach(() => { localStorage.clear(); resetAllShortcuts(); });

const project = { id: 'island', name: 'Synthetic Island', path: 'C:\\synthetic', createdAt: '2026-01-01T00:00:00.000Z' };
const empty = { project, columns: [{ id: 'todo', projectId: 'island', name: 'Offen', position: 0 }], cards: [], agents: [], sessions: [], workflows: [],
  notes: [], queue: { state: 'off' }, runPause: { state: 'active', running: [] } };

async function open(projects = [project]) {
  const setSearchShortcuts = vi.fn(async () => undefined);
  const api: Record<string, unknown> = {
    projects: async () => projects, snapshot: async () => empty, setSearchShortcuts,
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    teamConnections: async () => [], ownedTeamWorkspaces: async () => [], teamInvitations: async () => [], teamProjectLink: async () => null,
    hostedTeamProject: async () => null, pendingTeamJoin: async () => null,
    reviewInboxItems: async () => ({ items: [], hasMore: false }), agentQuestionDecisionCount: async () => 0, commandTerminals: async () => [],
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', new Proxy(api, { get: (known, key: string) => known[key]
    ?? (key.startsWith('on') ? () => () => undefined : () => new Promise(() => undefined)) }));
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createRoot(mount);
  onTestFinished(async () => { await act(async () => root.unmount()); mount.remove(); vi.unstubAllGlobals(); });
  const settle = () => act(async () => { await vi.dynamicImportSettled(); });
  await act(async () => root.render(<App />));
  await settle();
  const press = async (key: string, more: KeyboardEventInit = {}, from: Element = document.body) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more });
    await act(async () => { from.dispatchEvent(event); });
    await settle();
    return event;
  };
  const shown = () => mount.querySelector<HTMLElement>('main [data-page]')?.dataset.page;
  const searching = () => mount.querySelector('.search-trigger')?.getAttribute('aria-expanded') === 'true';
  return { mount, press, shown, searching, setSearchShortcuts };
}

it('opens the search with the usual key and shows it on the button', async () => {
  const { mount, press, searching } = await open();
  const search = mount.querySelector('.search-trigger')!;
  expect(search.getAttribute('aria-label')).toBe('Projekt durchsuchen');
  expect(search.querySelector('.search-compact-label')?.textContent).toBe('Suchen');
  expect(search.querySelector('.search-compact-label')?.getAttribute('aria-hidden')).toBe('true');
  expect(search.querySelector('kbd')?.textContent).toBe('Strg K');
  expect(mount.querySelector('.search-trigger')?.getAttribute('title')).toContain('(Strg+K)');
  expect((await press('k', { ctrlKey: true })).defaultPrevented).toBe(true);
  expect(searching()).toBe(true);
});

it('follows a changed search key at once, also in the web preview', async () => {
  const { mount, press, searching, setSearchShortcuts } = await open();
  expect(setSearchShortcuts).toHaveBeenLastCalledWith(['Mod+K']);
  await act(async () => { saveShortcut('search', ['Mod+J']); });
  expect(mount.querySelector('.search-trigger kbd')?.textContent).toBe('Strg J');
  expect(setSearchShortcuts).toHaveBeenLastCalledWith(['Mod+J']);
  expect((await press('k', { ctrlKey: true })).defaultPrevented).toBe(false);
  expect(searching()).toBe(false);
  await press('j', { ctrlKey: true });
  expect(searching()).toBe(true);
});

it('drops the hint on the button once the search has no key', async () => {
  const { mount } = await open();
  await act(async () => { saveShortcut('search', []); });
  expect(mount.querySelector('.search-trigger kbd')).toBeNull();
  expect(mount.querySelector('.search-trigger')?.getAttribute('title')).not.toMatch(/[()]/);
});

it('opens views with keys the person has chosen, and not before', async () => {
  const { mount, press, shown } = await open();
  expect(shown()).toBe('board');
  await press('2', { altKey: true, code: 'Digit2' });
  expect(shown()).toBe('board');
  saveShortcut('open:agents', ['Alt+2']);
  saveShortcut('open:board', ['Alt+1']);
  saveShortcut('open:terminal', ['F8']);
  await press('2', { altKey: true, code: 'Digit2' }, mount.querySelector('main input')!);
  expect(shown()).toBe('agents');
  await press('F8');
  expect(shown()).toBe('terminal');
  // The running program keeps its keys.
  expect((await press('1', { altKey: true, code: 'Digit1' }, mount.querySelector('.xterm textarea')!)).defaultPrevented).toBe(false);
  expect(shown()).toBe('terminal');
  await press('1', { altKey: true, code: 'Digit1' });
  expect(shown()).toBe('board');
});

it('leaves the keys alone while a dialog is open or no project is', async () => {
  saveShortcut('open:agents', ['Alt+2']);
  const { press, shown } = await open();
  const dialog = document.createElement('div');
  dialog.setAttribute('aria-modal', 'true');
  document.body.append(dialog);
  expect((await press('2', { altKey: true, code: 'Digit2' })).defaultPrevented).toBe(false);
  expect(shown()).toBe('board');
  dialog.remove();
  await press('2', { altKey: true, code: 'Digit2' });
  expect(shown()).toBe('agents');
});

it('does nothing without a project', async () => {
  saveShortcut('open:agents', ['Alt+2']);
  const { press, shown } = await open([]);
  expect((await press('2', { altKey: true, code: 'Digit2' })).defaultPrevented).toBe(false);
  expect((await press('k', { ctrlKey: true })).defaultPrevented).toBe(false);
  expect(shown()).toBeUndefined();
});
