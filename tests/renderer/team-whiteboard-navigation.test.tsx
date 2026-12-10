// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

vi.mock('../../src/renderer/components/TeamWorkspaceView', () => ({
  TeamWorkspaceView: ({ onOpenBoard, focusWhiteboard }: {
    onOpenBoard: (target: { workspaceId: string; projectId: string; projectName: string }) => void;
    focusWhiteboard?: { workspaceId: string; projectId: string; nodeId: string } | null;
  }) => <div data-testid="team-workspace" data-focused-node={focusWhiteboard?.nodeId ?? ''}>
    <button type="button" onClick={() => onOpenBoard({ workspaceId: 'workspace-a', projectId: 'project-a', projectName: 'Shared' })}>Open shared board</button>
  </div>,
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
    projects: async () => [{ id: 'project-a', name: 'Shared', path: '/synthetic/a', createdAt: '' }],
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: () => new Promise(() => undefined),
    hostedTeamProject: async () => null,
    teamProjectPresence: async () => [],
    setTeamProjectPresence: async () => [],
    teamConnections: async () => [],
    pendingTeamJoin: async () => null,
    ownedTeamWorkspaces: async () => [],
    reviewInboxItems: async () => ({ items: [], hasMore: false }),
    agentQuestionDecisionCount: async () => 0,
    onSessionEvent: () => () => undefined,
    onBrowserSearchShortcut: () => () => undefined,
  } });
  try {
    await act(async () => { root.render(<App />); });
    await act(async () => { mount.querySelector<HTMLButtonElement>('button[aria-label="Team"]')!.click(); });
    await act(async () => { await Promise.resolve(); });
    expect(mount.querySelector('[data-testid="team-workspace"]')).not.toBeNull();
    await act(async () => { mount.querySelector<HTMLButtonElement>('[data-testid="team-workspace"] button')!.click(); });
    await act(async () => { [...mount.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Open linked team plan')!.click(); });
    expect(mount.querySelector('[data-testid="team-workspace"]')?.getAttribute('data-focused-node')).toBe('node-a');
  } finally {
    await act(async () => { root.unmount(); });
    if (priorApi) Object.defineProperty(window, 'studio', priorApi); else Reflect.deleteProperty(window, 'studio');
    if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    mount.remove();
  }
});
