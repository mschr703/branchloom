// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import { BoardView } from '../../src/renderer/components/BoardView';

const stamp = '2026-01-01T12:30:00.000Z';
const snapshot = {
  project: { id: 'project', name: 'Synthetic project', path: 'C:\\synthetic', createdAt: stamp },
  columns: [{ id: 'todo', projectId: 'project', name: 'To Do', position: 0, autoStart: false,
    agentId: null, model: null, effort: null }],
  cards: [{ id: 'card', projectId: 'project', columnId: 'todo', title: 'Review invitation flow',
    description: '', priority: 'none', labels: [], position: 0, createdAt: stamp,
    updatedAt: stamp, archivedAt: null }],
  agents: [], sessions: [], workflows: [], notes: [],
} as ProjectSnapshot;

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(window, 'studio');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('loads owner-authenticated member reports into the same board session dock', async () => {
  const hostedTeamMemberActivity = vi.fn().mockResolvedValue({ ownerMemberId: 'owner',
    observedAt: stamp, truncated: false, runs: [{ runId: 'run', cardId: 'card',
      actorId: 'colleague', actorName: 'Colleague', state: 'running', updatedAt: stamp }] });
  Object.defineProperty(window, 'studio', { configurable: true, value: { hostedTeamMemberActivity } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<BoardView snapshot={snapshot}
      mutate={async <T,>(action: () => Promise<T>) => action()} />); });
    expect(hostedTeamMemberActivity).toHaveBeenCalledWith('project');
    expect(host.querySelector('.board-session-toggle')?.textContent).toContain('1 Team-Meldung');
    await act(async () => host.querySelector<HTMLButtonElement>('.board-session-toggle')!.click());
    expect(host.querySelector('.board-session-member-reports')?.textContent).toContain('Colleague');
    expect(host.querySelector('.board-session-member-reports')?.textContent).toContain('Review invitation flow');
    expect(host.querySelector('.board-session-member-reports')?.textContent).toContain('Die letzte Meldung bestätigt nur den damaligen Zustand');
  } finally {
    await act(async () => { root.unmount(); });
    host.remove();
  }
});
