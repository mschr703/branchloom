// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';

it('keeps the compact picker usable with multiple shared projects and no local folder', async () => {
  const mount = document.createElement('div'); document.body.append(mount);
  const root = createRoot(mount);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    projects: async () => [],
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    teamConnections: async () => [{ workspaceId: 'ws', memberId: 'peer' }],
    ownedTeamWorkspaces: async () => [],
    teamWorkspace: async () => ({ member: { workspaceId: 'ws', id: 'peer', revokedAt: null },
      projects: [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }] }),
    reviewInboxItems: async () => ({ items: [], hasMore: false }),
    agentQuestionDecisionCount: async () => 0,
    onSessionEvent: () => () => undefined,
    onBrowserSearchShortcut: () => () => undefined,
  });
  try {
    await act(async () => { root.render(<App />); });
    expect(mount.querySelector('.empty-intro h2')?.textContent).toBe('Freigegebene Projekte');
    await act(async () => { mount.querySelector<HTMLButtonElement>('.mobile-workspace .project-switcher-trigger')!.click(); });
    expect(document.querySelectorAll('.project-switcher-project[data-workspace-id="ws"]')).toHaveLength(2);
  } finally {
    await act(async () => { root.unmount(); });
    vi.unstubAllGlobals();
    mount.remove();
  }
});

it('shows another member only on their reported view and clears stale navigation presence', async () => {
  const mount = document.createElement('div'); document.body.append(mount);
  const root = createRoot(mount);
  const priorApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  let offline = false;
  const presence = vi.fn(async () => {
    if (offline) throw new Error('Disconnected');
    return [
      { memberId: 'owner', displayName: 'My account', view: 'board' as const, observedAt: new Date().toISOString() },
      { memberId: 'peer', displayName: 'Ava Chen', view: 'workflows' as const, observedAt: new Date().toISOString() },
    ];
  });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    projects: async () => [
      { id: 'project-a', name: 'Project A', path: '/synthetic/a', createdAt: '' },
      { id: 'project-b', name: 'Project B', path: '/synthetic/b', createdAt: '' },
    ],
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: () => new Promise(() => undefined),
    teamProjectLink: async (id: string) => id === 'project-a' ? { workspaceId: 'workspace-a' } : null,
    teamWorkspace: async () => ({ member: { id: 'owner', role: 'owner', revokedAt: null },
      projects: [{ id: 'project-a', name: 'Project A' }] }),
    teamProjectMembers: async () => [],
    teamBoard: async () => ({ cards: [], columns: [] }),
    hostedTeamProject: async () => null,
    teamProjectPresence: presence,
    setTeamProjectPresence: async () => [],
    teamConnections: async () => [],
    teamInvitations: async () => [],
    teamTailnetStatus: async () => ({ enabled: false, coordinatorUrl: null, reconnecting: false }),
    pendingTeamJoin: async () => null,
    ownedTeamWorkspaces: async () => [],
    reviewInboxItems: async () => ({ items: [], hasMore: false }),
    agentQuestionDecisionCount: async () => 0,
    onSessionEvent: () => () => undefined,
    onBrowserSearchShortcut: () => () => undefined,
  } });
  try {
    await act(async () => { root.render(<App />); });
    await act(async () => { await Promise.resolve(); });
    expect(presence).toHaveBeenCalledWith({ workspaceId: 'workspace-a', projectId: 'project-a' });
    expect(mount.querySelector<HTMLButtonElement>('button[aria-label="Workflows · Aktuell hier: Ava Chen"]')).not.toBeNull();
    expect(mount.textContent).not.toContain('My account');
    expect(mount.querySelector<HTMLButtonElement>('button[aria-label="Board · Aktuell hier: Ava Chen"]')).toBeNull();

    await act(async () => { mount.querySelector<HTMLButtonElement>('button[aria-label="Team"]')!.click(); });
    // Team now shares the project's navigation and presence scope.
    expect(mount.querySelector<HTMLButtonElement>('button[aria-label="Workflows · Aktuell hier: Ava Chen"]')).not.toBeNull();
    await act(async () => { mount.querySelector<HTMLButtonElement>('button[aria-label="Board"]')!.click(); });
    expect(mount.querySelector<HTMLButtonElement>('button[aria-label="Workflows · Aktuell hier: Ava Chen"]')).not.toBeNull();

    offline = true;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(mount.querySelector<HTMLButtonElement>('button[aria-label*="Ava Chen"]')).toBeNull();

    await act(async () => { mount.querySelector<HTMLButtonElement>('.project-switcher-trigger')!.click(); });
    await act(async () => { document.querySelector<HTMLButtonElement>('.project-switcher-project button[aria-label*="Project B"]')!.click(); });
    expect(mount.querySelector<HTMLButtonElement>('button[aria-label*="Ava Chen"]')).toBeNull();
  } finally {
    await act(async () => { root.unmount(); });
    if (priorApi) Object.defineProperty(window, 'studio', priorApi); else Reflect.deleteProperty(window, 'studio');
    if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    mount.remove();
  }
});
