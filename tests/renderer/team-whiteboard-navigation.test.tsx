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
  RemoteTeamBoardView: ({ onTeam }: { onTeam: (nodeId?: string) => void }) =>
    <button type="button" onClick={() => onTeam('node-a')}>Open linked team plan</button>,
}));

import { App } from '../../src/renderer/App';

it('routes a member board card link to the same team whiteboard node', async () => {
  const mount = document.createElement('div'); document.body.append(mount);
  const root = createRoot(mount);
  const priorApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    projects: async () => [],
    teamWorkspace: async () => ({ member: { workspaceId: 'workspace-a', id: 'guest', role: 'editor', revokedAt: null },
      projects: [{ id: 'project-a', name: 'Shared' }] }),
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: () => new Promise(() => undefined),
    hostedTeamProject: async () => null,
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
    for (const [label, area] of [['Team', 'team'], ['Kalender', 'calendar'], ['Entscheidungen', 'reviews']]) {
      await navigate(label!);
      expect(mount.querySelector<HTMLElement>('[data-testid="team-workspace"]')?.dataset)
        .toMatchObject({ area, workspace: 'workspace-a', project: 'project-a' });
    }
    await navigate('Board');
    await act(async () => { [...mount.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Open linked team plan')!.click(); });
    expect(mount.querySelector('[data-testid="team-workspace"]')?.getAttribute('data-focused-node')).toBe('node-a');
    expect(mount.querySelector('[data-testid="team-workspace"]')?.getAttribute('data-area')).toBe('whiteboard');
  } finally {
    await act(async () => { root.unmount(); });
    if (priorApi) Object.defineProperty(window, 'studio', priorApi); else Reflect.deleteProperty(window, 'studio');
    if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    mount.remove();
  }
});
