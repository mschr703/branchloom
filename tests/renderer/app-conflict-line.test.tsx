// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { ProjectSnapshot } from '../../src/shared/types';

vi.mock('../../src/renderer/components/BoardView', () => ({ BoardView: () => <div className="board" /> }));
vi.mock('../../src/renderer/components/MemoryView', () => ({ MemoryView: () => <div>Memory</div> }));
vi.mock('../../src/renderer/components/NotificationCenter', () => ({ NotificationCenter: () => null }));

const at = '2026-01-02T00:00:00.000Z';
const local = { project: { id: 'project', name: 'Plan', path: '/synthetic', createdAt: at }, columns: [], cards: [], agents: [], workflows: [], notes: [],
  sessions: [{ id: 'session', projectId: 'project', cardId: 'card', agentId: 'agent', state: 'running', startedAt: at, endedAt: null, exitCode: null, output: '' }],
  queue: { projectId: 'project', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
  runPause: { state: 'active', running: [{ id: 'session', kind: 'agent' }] } } as unknown as ProjectSnapshot;

it('keeps the line about the same files once while somebody moves between the pages', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    projects: async () => [local.project], projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }), snapshot: async () => local,
    reviewProjectConflicts: async () => ({ projectId: 'project', checkedAt: at, state: 'unknown', runningCount: 1, pairCount: 0, pairs: [], issues: [], reason: null }),
    teamConnections: async () => [], ownedTeamWorkspaces: async () => [], teamProjectLink: async () => null, hostedTeamProject: async () => null,
    agentQuestionDecisionCount: async () => 0, reviewInboxItems: async () => ({ items: [], hasMore: false }),
    onSessionEvent: () => () => undefined, onBrowserSearchShortcut: () => () => undefined,
  });
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<App />));
  await vi.waitFor(async () => { await act(async () => { await vi.dynamicImportSettled(); }); expect(host.querySelector('.conflict-line')).not.toBeNull(); });
  for (const page of ['Memory', 'Board', 'Memory', 'Board']) {
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>('nav[aria-label="Hauptnavigation"] button')].find(button => button.textContent?.includes(page))!.click());
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(host.querySelectorAll('.conflict-line'), page).toHaveLength(1);
  }
});
