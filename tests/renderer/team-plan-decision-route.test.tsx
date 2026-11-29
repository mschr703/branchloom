// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { DecisionInbox } from '../../src/renderer/components/DecisionInbox';
import type { ProjectSnapshot } from '../../src/shared/types';

vi.mock('../../src/renderer/components/RequirementConflictsPanel', () => ({ RequirementConflictsPanel: () => null }));
vi.mock('../../src/renderer/components/AgentQuestions', () => ({ AgentQuestions: () => null }));
const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
afterEach(() => {
  if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
  if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('routes a team approval from Decision Inbox to the exact linked workspace and project', async () => {
  const target = vi.fn();
  const teamProjectLink = vi.fn().mockResolvedValue({ workspaceId: 'second-workspace' });
  const teamWorkspace = vi.fn().mockResolvedValue({ member: { id: 'owner', role: 'owner', displayName: 'Owner' },
    projects: [{ id: 'project', canAcceptPlan: true }] });
  const listTeamPlanRequests = vi.fn().mockResolvedValue([{ id: 'request-1', projectId: 'project', nodeId: 'node',
    sourceRevision: 2, targetColumnId: 'col', title: 'Sketch approval', description: '', requesterId: 'member', requesterName: 'Alex',
    status: 'pending', createdAt: '2026-11-29T00:00:00.000Z', decidedById: null, decidedByName: null, decidedAt: null, reason: null, cardId: null }]);
  Object.defineProperty(window, 'studio', { configurable: true, value: { teamProjectLink, teamWorkspace, listTeamPlanRequests,
    reviewInboxItems: vi.fn().mockResolvedValue({ items: [], hasMore: false }) } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const snapshot = { project: { id: 'project', name: 'Synthetic', path: 'C:\\synthetic', createdAt: '' }, columns: [], cards: [], agents: [], sessions: [], workflows: [], notes: [],
    queue: { projectId: 'project', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null } } as ProjectSnapshot;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<DecisionInbox snapshot={snapshot} onOpenWorkflow={() => undefined} onOpenQueue={() => undefined}
      onOpenSession={() => undefined} onOpenCard={() => undefined} onOpenDiffComment={() => undefined} onOpenQaReport={() => undefined}
      onAcknowledgeSession={() => undefined} onOpenPlan={() => undefined} onOpenTeamPlanRequest={target} />));
    expect(host.textContent).toContain('Sketch approval');
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Antrag prüfen'))!.click());
    expect(target).toHaveBeenCalledWith({ workspaceId: 'second-workspace', projectId: 'project', requestId: 'request-1' });
  } finally { await act(async () => root.unmount()); host.remove(); }
});
