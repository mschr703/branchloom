// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { ProjectSnapshot } from '../../src/shared/types';

vi.mock('../../src/renderer/components/BoardView', () => ({ BoardView: () => <div data-testid="board-content">Board</div> }));
vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
vi.mock('../../src/renderer/components/NotificationCenter', () => ({ NotificationCenter: () => null }));
vi.mock('../../src/renderer/components/ProjectWhiteboardView', async () => {
  const React = await import('react');
  return { ProjectWhiteboardView: ({ registerLeaveGuard, onOpenIdea }: {
    registerLeaveGuard?: (guard: () => boolean) => () => void; onOpenIdea?: (id: string) => void;
  }) => {
    const [dirty, setDirty] = React.useState(false);
    React.useLayoutEffect(() => registerLeaveGuard?.(() => !dirty || window.confirm('Discard Whiteboard edit?')),
      [registerLeaveGuard, dirty]);
    return <div data-testid="whiteboard-content"><button type="button" onClick={() => setDirty(true)}>Edit box</button>
      <button type="button" onClick={() => onOpenIdea?.('idea-a')}>Open source idea</button>
      {dirty ? <span>Unsaved Whiteboard edit</span> : null}</div>;
  } };
});

const project = (id: string) => ({ id, name: id === 'project-a' ? 'Project A' : 'Project B', path: `/synthetic/${id}`, createdAt: '' });
const snapshot = (id: string) => ({
  project: project(id), columns: [{ id: `${id}-todo`, projectId: id, name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [], agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: id, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
  runPause: { state: 'active', running: [] },
} as ProjectSnapshot);

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

it('guards unsaved Whiteboard edits across views, projects and source links without retaining a cancelled target', async () => {
  const priorApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  Element.prototype.scrollIntoView = vi.fn();
  const confirm = vi.fn().mockReturnValue(false);
  vi.stubGlobal('confirm', confirm);
  const snapshotCall = vi.fn(async (id: string) => snapshot(id));
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    projects: async () => [project('project-a'), project('project-b')],
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: snapshotCall, ideas: async () => [{ id: 'idea-a', projectId: 'project-a', title: 'Source idea', body: 'Synthetic source',
      category: 'idea', turns: [], cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null,
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }],
    reviewInboxItems: async () => ({ items: [], hasMore: false }), agentQuestionDecisionCount: async () => 0,
    hostedTeamProject: async () => null, onSessionEvent: () => () => undefined,
    onBrowserSearchShortcut: () => () => undefined,
  } });
  const mount = document.createElement('div'); document.body.append(mount);
  const root = createRoot(mount);
  const button = (label: string) => [...mount.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes(label));
  try {
    await act(async () => { root.render(<App />); });
    await act(async () => { mount.querySelector<HTMLButtonElement>('.side-nav button[aria-label="Whiteboard"]')!.click(); });
    await act(async () => { button('Edit box')!.click(); });

    await act(async () => { mount.querySelector<HTMLButtonElement>('.side-nav button[aria-label="Board"]')!.click(); });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(mount.textContent).toContain('Unsaved Whiteboard edit');
    expect(mount.querySelector('[data-testid="board-content"]')).toBeNull();

    await act(async () => { mount.querySelector<HTMLButtonElement>('.project-switcher-trigger')!.click(); });
    await act(async () => { document.querySelector<HTMLButtonElement>('.project-switcher-project button[aria-label*="Project B"]')!.click(); });
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(snapshotCall).not.toHaveBeenCalledWith('project-b');
    expect(mount.textContent).toContain('Unsaved Whiteboard edit');

    await act(async () => { button('Open source idea')!.click(); });
    expect(confirm).toHaveBeenCalledTimes(3);
    expect(mount.querySelector('[data-testid="whiteboard-content"]')).not.toBeNull();
    confirm.mockReturnValue(true);
    await act(async () => { mount.querySelector<HTMLButtonElement>('.side-nav button[aria-label="Ideenraum"]')!.click(); });
    expect(confirm).toHaveBeenCalledTimes(4);
    expect(mount.querySelector('.ideas-editor-head h3')?.textContent).toBe('Neue Notiz');
  } finally {
    await act(async () => { root.unmount(); });
    if (priorApi) Object.defineProperty(window, 'studio', priorApi); else Reflect.deleteProperty(window, 'studio');
    if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    mount.remove();
  }
});
