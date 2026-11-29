// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamWorkspaceView } from '../../src/renderer/components/TeamWorkspaceView';

vi.mock('../../src/renderer/components/TeamWorkspaceSettings', () => ({ TeamWorkspaceSettings: () => null }));
vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
vi.mock('../../src/renderer/components/TeamPlanRequestInbox', () => ({ TeamPlanRequestInbox: ({ workspaceId, projectId, focusRequestId }: {
  workspaceId: string; projectId: string; focusRequestId: string | null;
}) => <div data-testid="target" data-workspace={workspaceId} data-project={projectId} data-request={focusRequestId} /> }));
const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
afterEach(() => {
  if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
  if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('opens a plan request in its linked workspace when another saved workspace is listed first', async () => {
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId: 'first', displayName: 'First', role: 'member', memberId: 'm1' },
      { workspaceId: 'second', displayName: 'Second', role: 'member', memberId: 'm2' }]),
    teamWorkspace: vi.fn((id: string) => Promise.resolve({ member: { displayName: 'Alex', role: 'editor' },
      projects: id === 'second' ? [{ id: 'project-2', name: 'Target', canEditDraft: true, canManageTask: false, canProposePlan: true, canAcceptPlan: false }] :
        [{ id: 'project-1', name: 'Other', canEditDraft: true, canManageTask: false, canProposePlan: true, canAcceptPlan: false }] })),
    teamBoard: vi.fn().mockResolvedValue({ projectName: 'Target', projectId: 'project-2', columns: [], cards: [], observedAt: '2026-11-29T00:00:00.000Z', truncated: false }),
    teamProjectMembers: vi.fn().mockResolvedValue([]), teamProjectPresence: vi.fn().mockResolvedValue([]),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<TeamWorkspaceView projectId="project-2" focusPlanRequest={{ workspaceId: 'second', projectId: 'project-2', requestId: 'r2' }} />));
    const target = host.querySelector<HTMLElement>('[data-testid="target"]');
    expect(target?.dataset).toMatchObject({ workspace: 'second', project: 'project-2', request: 'r2' });
    const selectors = [...host.querySelectorAll<HTMLSelectElement>('.team-workspace-switches select')];
    expect(selectors[0]?.value).toBe('second');
    expect(selectors[1]?.value).toBe('project-2');
  } finally { await act(async () => root.unmount()); host.remove(); }
});
