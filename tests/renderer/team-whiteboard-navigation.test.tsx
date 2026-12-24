// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

vi.mock('../../src/renderer/components/TeamWorkspaceView', () => ({
  TeamWorkspaceView: ({ area, workspaceId, projectId, focusWhiteboard }: {
    area: string; workspaceId: string; projectId: string;
    focusWhiteboard?: { workspaceId: string; projectId: string; nodeId: string } | null;
  }) => <div data-testid="team-workspace" data-area={area} data-workspace={workspaceId}
    data-project={projectId} data-focused-node={focusWhiteboard?.nodeId ?? ''} />,
}));
vi.mock('../../src/renderer/components/RemoteTeamBoardView', () => ({
  RemoteTeamBoardView: ({ onTeam, focusCardId }: { onTeam: (nodeId?: string) => void; focusCardId?: string }) =>
    <button data-card-focus={focusCardId} type="button" onClick={() => onTeam('node-a')}>Open linked team plan</button>,
}));

import { App } from '../../src/renderer/App';

it('routes a member board card link to the same team whiteboard node', async () => {
  const snapshot = vi.fn(() => new Promise(() => undefined));
  const teamIdeas = vi.fn(async () => ({ projectId: 'project-a', texts: false, ideas: [] }));
  const mount = document.createElement('div'); document.body.append(mount);
  const root = createRoot(mount);
  const priorApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    projects: async () => [],
    agents: async () => [],
    teamBoard: async () => ({ columns: [{ id: 'todo', name: 'Offen' }],
      cards: [{ id: 'shared-task', title: 'Aufgabe aus dem Team', columnId: 'todo' }] }),
    teamWhiteboard: async () => ({ projectId: 'project-a', nodes: [] }),
    teamIdeas,
    teamCalendarEvents: async () => ({ projectId: 'project-a', events: [] }),
    teamMemberRunEvents: async () => ({ events: [], hasMore: false }),
    teamProjectMembers: async () => [{ id: 'guest', role: 'editor', projectAccess: 'edit', roleRevision: 0 }],
    teamManagerSettings: async () => null,
    teamWorkspace: async () => ({ member: { workspaceId: 'workspace-a', id: 'guest', role: 'editor', revokedAt: null },
      projects: [{ id: 'project-a', name: 'Shared' }] }),
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot,
    hostedTeamProject: async () => null,
    teamDesignGuide: async ({ workspaceId, projectId }: { workspaceId: string; projectId: string }) => ({
      workspaceId, projectId, memberId: 'guest', approved: { text: workspaceId + ':' + projectId, revision: 1 },
    }),
    teamProjectPresence: async () => [],
    setTeamProjectPresence: async () => [],
    teamConnections: async () => [{ workspaceId: 'workspace-a', memberId: 'guest', role: 'editor' }],
    pendingTeamJoin: async () => null,
    ownedTeamWorkspaces: async () => [],
    reviewInboxItems: async () => ({ items: [], hasMore: false }),
    agentQuestionDecisionCount: async () => 0,
    onSessionEvent: () => () => undefined,
    onBrowserSearchShortcut: () => () => undefined,
  } });
  try {
    await act(async () => { root.render(<App />); });
    const navigate = async (label: string) => {
      const button = mount.querySelector<HTMLButtonElement>(`nav[aria-label="Gemeinsames Projekt"] button[aria-label="${label}"]`)!;
      await act(async () => { button.click(); });
    };
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true })); });
    const result = mount.querySelector<HTMLButtonElement>('.search-inline [role=option]');
    expect(result?.textContent).toContain('Aufgabe aus dem Team');
    await act(async () => { result!.click(); });
    expect(mount.querySelector('[data-card-focus]')?.getAttribute('data-card-focus')).toBe('shared-task');
    expect(mount.querySelector('.search-inline')).toBeNull();
    expect(snapshot).not.toHaveBeenCalled();
    await navigate('Kalender');
    await act(async () => { mount.querySelectorAll<HTMLButtonElement>('.calendar-mode button')[1]!.click(); });
    expect(mount.querySelector('.calendar-mode button[aria-pressed=true]')?.textContent).toContain('Aufgaben und Läufe');
    expect(mount.querySelector('[data-testid="team-workspace"]')).toBeNull();
    await navigate('Board');
    for (const [label, area] of [['Team', 'team'], ['Kalender', 'calendar'], ['Entscheidungen', 'reviews']]) {
      await navigate(label!);
      expect(mount.querySelector<HTMLElement>('[data-testid="team-workspace"]')?.dataset)
        .toMatchObject({ area, workspace: 'workspace-a', project: 'project-a' });
    }
    await navigate('Ideenraum');
    await act(async () => { await import('../../src/renderer/components/SharedIdeasView'); });
    expect(mount.querySelector('.shared-ideas')?.textContent).toContain('Privates Ideengespräch');
    const tools = mount.querySelector<HTMLDetailsElement>('details.header-tools')!;
    const quickSettings = tools.querySelector<HTMLElement>('summary[aria-label="Schnelleinstellungen"]')!;
    await act(async () => quickSettings.click());
    expect(tools.open).toBe(true);
    // The refresh of the app also reaches the open ideas.
    const reads = teamIdeas.mock.calls.length;
    expect(reads).toBeGreaterThan(0);
    await act(async () => tools.querySelector<HTMLButtonElement>('button[aria-label="Aktualisieren"]')!.click());
    expect(teamIdeas).toHaveBeenCalledTimes(reads + 1);
    if (!tools.open) await act(async () => quickSettings.click());
    await act(async () => tools.querySelector<HTMLButtonElement>('button[aria-label="Agenten"]')!.click());
    expect(tools.open).toBe(false);
    await act(async () => { await import('../../src/renderer/components/SharedAgentView'); });
    expect(mount.querySelector('.agent-overview')?.textContent).toContain('Automatischer Start');
    await navigate('Design');
    await act(async () => { await import('../../src/renderer/components/SharedDesignView'); });
    expect(mount.querySelector('.shared-design-rules')?.textContent).toContain('workspace-a:project-a');
    expect(mount.querySelector('.empty-intro')).toBeNull();
    const launcher = mount.querySelector<HTMLButtonElement>('.topbar-actions button[aria-label="Projektgespräch öffnen"]')!;
    expect(launcher.getAttribute('aria-haspopup')).toBe('dialog');
    await act(async () => launcher.click());
    expect(launcher.getAttribute('aria-expanded')).toBe('true');
    expect(mount.querySelector('.project-chat-host.dock:not([hidden])')?.textContent).toContain('Agenten');
    expect(mount.querySelector('.shared-design-rules')).not.toBeNull();
    const scopes = () => [...mount.querySelectorAll<HTMLButtonElement>('.project-chat-scope button')];
    expect(scopes().map((button) => button.textContent)).toEqual(['Team', 'Agenten']);
    expect(scopes()[1]?.getAttribute('aria-current')).toBe('page');
    await act(async () => scopes()[0]!.click());
    expect(mount.querySelector('.project-chat-scope strong')?.textContent).toBe('Teamchat');
    expect(scopes().map((button) => button.textContent)).toEqual(['Agenten']);
    await act(async () => {
      scopes()[0]!.click();
      await import('../../src/renderer/components/AgentFeedPanel');
    });
    expect(mount.querySelector('.agent-feed')).not.toBeNull();
    expect(scopes().map((button) => button.textContent)).toEqual(['Team', 'Agenten']);
    expect(scopes()[1]?.getAttribute('aria-current')).toBe('page');
    expect(snapshot).not.toHaveBeenCalled();
    await act(async () => scopes()[0]!.click());
    expect(mount.querySelector('.agent-feed')).toBeNull();
    expect(mount.querySelector('.project-chat-scope strong')?.textContent).toBe('Teamchat');
    await act(async () => mount.querySelector<HTMLButtonElement>('.project-chat-close')!.click());
    expect(launcher.getAttribute('aria-expanded')).toBe('false');
    expect(mount.querySelector('.project-chat-host.dock[hidden]')).not.toBeNull();
    expect(mount.querySelector('.empty-intro')).toBeNull();
    expect(scopes().map((button) => button.textContent)).toEqual(['Agenten']);
    await navigate('Board');
    await act(async () => { [...mount.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Open linked team plan')!.click(); });
    expect(mount.querySelector('[data-testid="team-workspace"]')?.getAttribute('data-focused-node')).toBe('node-a');
    expect(mount.querySelector('[data-testid="team-workspace"]')?.getAttribute('data-area')).toBe('whiteboard');
    expect(snapshot).not.toHaveBeenCalled();
  } finally {
    await act(async () => { root.unmount(); });
    if (priorApi) Object.defineProperty(window, 'studio', priorApi); else Reflect.deleteProperty(window, 'studio');
    if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    mount.remove();
  }
});
