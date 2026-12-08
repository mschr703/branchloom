// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import type { Idea } from '../../src/shared/ideas';
import type { ProjectSnapshot } from '../../src/shared/types';

const snapshot = {
  project: { id: 'synthetic-project', name: 'Synthetic project', path: 'C:\\synthetic', createdAt: '' },
  columns: [{ id: 'todo', projectId: 'synthetic-project', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [], agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'synthetic-project', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} satisfies ProjectSnapshot;
const idea: Idea = {
  id: 'saved-idea', projectId: snapshot.project.id, title: 'Onboarding', body: 'Sketch the path',
  category: 'idea', turns: [], cardId: null, mergedIntoIdeaId: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

async function renderFlow(hosted: boolean, projectSnapshot: ProjectSnapshot = snapshot) {
  const createWhiteboardNode = vi.fn(async () => ({ id: 'placed-node' }));
  const whiteboard = vi.fn(async () => ({ nodes: [], edges: [] }));
  const teamProjectLink = vi.fn(async () => hosted ? { workspaceId: 'team-one' } : null);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    ideas: vi.fn(async () => [idea]), createWhiteboardNode, whiteboard, teamProjectLink,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenWhiteboard = vi.fn();
  await act(async () => {
    root.render(<IdeasView snapshot={projectSnapshot} mutate={async <T,>(action: () => Promise<T>) => action()}
      onOpenCard={() => undefined} onOpenWhiteboard={onOpenWhiteboard} />);
  });
  return { host, root, onOpenWhiteboard, createWhiteboardNode, whiteboard, previousApi };
}

it('opens a source-bound whiteboard draft from a saved idea after the user clicks', async () => {
  const flow = await renderFlow(false);
  try {
    const action = [...flow.host.querySelectorAll<HTMLButtonElement>('.ideas-note-foot button')]
      .find((button) => button.textContent?.includes('Auf Whiteboard'));
    expect(action).toBeTruthy();
    await act(async () => { action!.click(); });
    expect(flow.createWhiteboardNode).toHaveBeenCalledOnce();
    expect(flow.onOpenWhiteboard).toHaveBeenCalledWith('placed-node');
  } finally {
    await act(async () => { flow.root.unmount(); });
    if (flow.previousApi) Object.defineProperty(window, 'studio', flow.previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('offers only manual-start columns when turning an idea into a card', async () => {
  const projectSnapshot: ProjectSnapshot = { ...snapshot, columns: [
    { ...snapshot.columns[0]!, autoStart: true },
    { ...snapshot.columns[0]!, id: 'manual', name: 'Planning', position: 1 },
  ] };
  const flow = await renderFlow(false, projectSnapshot);
  try {
    await act(async () => { flow.host.querySelector<HTMLButtonElement>('.ideas-note-open')!.click(); });
    const column = flow.host.querySelector<HTMLSelectElement>('.ideas-convert-controls select');
    expect(column).toBeTruthy();
    expect([...column!.options].map((option) => option.textContent)).toEqual(['Planning']);
    expect(column!.value).toBe('manual');
  } finally {
    await act(async () => { flow.root.unmount(); });
    if (flow.previousApi) Object.defineProperty(window, 'studio', flow.previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('explains why a hosted project cannot use the local whiteboard placement', async () => {
  const flow = await renderFlow(true);
  try {
    const action = [...flow.host.querySelectorAll<HTMLButtonElement>('.ideas-note-foot button')]
      .find((button) => button.textContent?.includes('Auf Whiteboard'))!;
    await act(async () => { action.click(); });
    expect(flow.host.querySelector('[role="alert"]')?.textContent).toContain('Teamprojekte');
    expect(flow.whiteboard).not.toHaveBeenCalled();
    expect(flow.createWhiteboardNode).not.toHaveBeenCalled();
    expect(flow.onOpenWhiteboard).not.toHaveBeenCalled();
  } finally {
    await act(async () => { flow.root.unmount(); });
    if (flow.previousApi) Object.defineProperty(window, 'studio', flow.previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});
