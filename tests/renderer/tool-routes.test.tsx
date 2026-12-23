// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';

const page = vi.hoisted(() => (name: string) => ({ projectId, snapshot }: { projectId?: string; snapshot?: { project: { id: string } } | null }) =>
  <div data-page={name} data-project={projectId ?? snapshot?.project.id} />);
vi.mock('../../src/renderer/components/BoardView', () => ({ BoardView: page('board') }));
vi.mock('../../src/renderer/components/RemoteTeamBoardView', () => ({ RemoteTeamBoardView: page('board') }));
vi.mock('../../src/renderer/components/AgentView', () => ({ AgentView: page('agents') }));
vi.mock('../../src/renderer/components/SharedAgentView', () => ({ SharedAgentView: page('agents') }));
vi.mock('../../src/renderer/components/CommandTerminalView', () => ({ CommandTerminalView: page('terminal') }));
vi.mock('../../src/renderer/components/TeamTerminalView', () => ({ TeamTerminalView: page('terminal') }));
vi.mock('../../src/renderer/components/BrowserView', () => ({ BrowserView: page('browser') }));
vi.mock('../../src/renderer/components/ProjectChat', () => ({ ProjectChat: page('chat') }));

import { App } from '../../src/renderer/App';

const project = { id: 'island', name: 'Synthetic Island', path: 'C:\\synthetic', createdAt: '2026-01-01T00:00:00.000Z' };
/** A project directly after it was added: columns exist, everything else is empty. */
const empty = { project, columns: [{ id: 'todo', projectId: 'island', name: 'Offen', position: 0 }], cards: [], agents: [], sessions: [], workflows: [],
  notes: [], queue: { state: 'off' }, runPause: { state: 'active', running: [] } };
const team = { teamConnections: async () => [{ workspaceId: 'ws', memberId: 'guest', role: 'editor' }],
  teamWorkspace: async () => ({ member: { workspaceId: 'ws', id: 'guest', role: 'editor', revokedAt: null }, projects: [{ id: 'island', name: 'Synthetic Island' }] }),
  teamBoard: async () => ({ columns: [], cards: [] }), teamProjectMembers: async () => [{ id: 'guest', role: 'editor', projectAccess: 'edit', roleRevision: 0 }],
  teamMemberRunEvents: async () => ({ events: [], hasMore: false }), teamManagerSettings: async () => ({ workspaceId: 'ws', agentId: null }) };

async function open(kind: 'local' | 'team') {
  const api: Record<string, unknown> = {
    projects: async () => kind === 'local' ? [project] : [], snapshot: async () => empty,
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    teamConnections: async () => [], ownedTeamWorkspaces: async () => [], teamInvitations: async () => [], teamProjectLink: async () => null,
    teamProjectPresence: async () => [], setTeamProjectPresence: async () => [], hostedTeamProject: async () => null, pendingTeamJoin: async () => null,
    reviewInboxItems: async () => ({ items: [], hasMore: false }), agentQuestionDecisionCount: async () => 0, commandTerminals: async () => [],
    ...kind === 'team' ? team : {},
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', new Proxy(api, { get: (known, key: string) => known[key]
    ?? (key.startsWith('on') ? () => () => undefined : () => new Promise(() => undefined)) }));
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createRoot(mount);
  onTestFinished(async () => { await act(async () => root.unmount()); mount.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<App />));
  await act(async () => { await vi.dynamicImportSettled(); });
  const settle = () => act(async () => { await vi.dynamicImportSettled(); });
  /** Focus first: a control that cannot take the focus is out of reach for the keyboard. */
  const press = async (control: HTMLElement | null) => {
    control!.focus();
    expect(document.activeElement).toBe(control);
    expect(control!.closest('.sidebar')).toBeNull();
    await act(async () => control!.click());
    await settle();
  };
  const menu = () => mount.querySelector<HTMLDetailsElement>('.header-tools')!;
  const tool = (name: string) => [...menu().querySelectorAll<HTMLButtonElement>('button')].find(item => item.getAttribute('aria-label') === name)!;
  const shown = () => mount.querySelector<HTMLElement>('[data-page]')?.dataset.page;
  return { mount, press, menu, tool, shown };
}

it.each(['local', 'team'] as const)('reaches every former sidebar tool from the header of an empty %s project', async kind => {
  const { mount, press, menu, tool, shown } = await open(kind);
  const sidebar = [...mount.querySelectorAll('.sidebar .side-nav button')].map(item => item.textContent);
  expect(sidebar).toContain('Board');
  for (const name of ['Agenten', 'Projekt-Terminal', 'Webvorschau', 'Einstellungen']) expect(sidebar).not.toContain(name);

  await press(mount.querySelector<HTMLElement>('.topbar .project-terminal-launcher'));
  expect(shown()).toBe('terminal');
  for (const [name, target] of [['Agenten', 'agents'], ['Webvorschau', 'browser']] as const) {
    await press(menu().querySelector('summary'));
    expect(menu().open).toBe(true);
    await press(tool(name));
    expect(shown()).toBe(target);
    expect(tool(name).getAttribute('aria-current')).toBe('page');
    // The menu closes and the keyboard continues where it was opened.
    expect(menu().open).toBe(false);
    expect(document.activeElement).toBe(menu().querySelector('summary'));
  }
  await press(menu().querySelector('summary'));
  await press(tool('Einstellungen'));
  expect(mount.querySelector('.app-settings-page')).toBeTruthy();
});

it.each(['local', 'team'] as const)('opens the agents of an empty %s project from its settings', async kind => {
  const { mount, press, menu, tool, shown } = await open(kind);
  await press(menu().querySelector('summary'));
  await press(tool('Einstellungen'));
  const tabs = () => [...mount.querySelectorAll<HTMLButtonElement>('.app-settings-navigation [role=tab]')];
  tabs()[0]!.focus();
  for (let step = 0; step < tabs().length && document.activeElement?.id !== 'settings-tab-agents'; step++)
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
  expect(document.activeElement?.id).toBe('settings-tab-agents');
  const panel = mount.querySelector<HTMLElement>('#settings-panel-agents')!;
  expect(panel.hidden).toBe(false);
  await press([...panel.querySelectorAll('button')].find(item => /Agent/.test(item.textContent!))!);
  expect(shown()).toBe('agents');
});

it('keeps the header menu in the tab order of a narrow window', async () => {
  const { mount, menu } = await open('local');
  // Narrow headers follow the visual order (reading-flow). Chromium skips the summary of a details element that is a direct item there.
  expect(mount.querySelector('.topbar-actions')!.contains(menu())).toBe(true);
  expect(menu().parentElement!.classList.contains('topbar-actions')).toBe(false);
});

it('closes the header menu with Escape without leaving the page', async () => {
  const { press, menu, tool, shown } = await open('team');
  await press(menu().querySelector('summary'));
  tool('Webvorschau').focus();
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(menu().open).toBe(false);
  expect(document.activeElement).toBe(menu().querySelector('summary'));
  expect(shown()).toBe('board');
});
