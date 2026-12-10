// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { Idea } from '../../src/shared/ideas';
import type { ProjectSnapshot } from '../../src/shared/types';

vi.mock('../../src/renderer/components/BoardView', () => ({ BoardView: () => <div data-testid="board-content">Board</div> }));
vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
vi.mock('../../src/renderer/components/NotificationCenter', () => ({ NotificationCenter: () => null }));

const project = (id: string) => ({ id, name: id === 'project-a' ? 'Project A' : 'Project B', path: `/synthetic/${id}`, createdAt: '' });
const snapshot = (id: string) => ({
  project: project(id), columns: [{ id: `${id}-todo`, projectId: id, name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: id === 'project-a' ? [{ id: 'card-a', projectId: id, columnId: `${id}-todo`, title: 'Watering schedule', description: 'Synthetic card', updatedAt: '2026-01-02T00:00:00.000Z', archivedAt: null }] : [],
  agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: id, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
  runPause: { state: 'active', running: [] },
} as ProjectSnapshot);
const savedIdea: Idea = {
  id: 'idea-a', projectId: 'project-a', title: 'Pocket Garden', body: 'Plant a small garden', category: 'idea',
  turns: [], cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

it('keeps an edited idea when sidebar or project navigation is cancelled, then allows a single confirmed leave', async () => {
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
    snapshot: snapshotCall,
    ideas: async (id: string) => id === 'project-a' ? [savedIdea] : [],
    reviewInboxItems: async () => ({ items: [], hasMore: false }),
    agentQuestionDecisionCount: async () => 0,
    hostedTeamProject: async () => null,
    onSessionEvent: () => () => undefined,
    onBrowserSearchShortcut: () => () => undefined,
  } });
  const mount = document.createElement('div'); document.body.append(mount);
  const root = createRoot(mount);
  try {
    await act(async () => { root.render(<App />); });
    await act(async () => { mount.querySelector<HTMLButtonElement>('.side-nav button[aria-label="Ideenraum"]')!.click(); });
    await act(async () => { mount.querySelector<HTMLButtonElement>('.ideas-note-open')!.click(); });
    const body = mount.querySelector<HTMLTextAreaElement>('.ideas-note-field textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(body, 'Plant a small garden\nUnsaved marker');
      body.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(mount.textContent).toContain('Noch nicht gespeichert');

    await act(async () => { mount.querySelector<HTMLButtonElement>('.side-nav button[aria-label="Board"]')!.click(); });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(mount.querySelector<HTMLTextAreaElement>('.ideas-note-field textarea')?.value).toContain('Unsaved marker');
    expect(mount.querySelector('[data-testid="board-content"]')).toBeNull();

    await act(async () => { mount.querySelector<HTMLButtonElement>('.search-trigger')!.click(); });
    await act(async () => { mount.querySelector<HTMLButtonElement>('.search-result')!.click(); });
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(mount.querySelector<HTMLTextAreaElement>('.ideas-note-field textarea')?.value).toContain('Unsaved marker');
    expect(mount.querySelector('.search-inline')).not.toBeNull();

    await act(async () => { mount.querySelector<HTMLButtonElement>('.project-switcher-trigger')!.click(); });
    await act(async () => { document.querySelector<HTMLButtonElement>('.project-switcher-project button[aria-label*="Project B"]')!.click(); });
    expect(confirm).toHaveBeenCalledTimes(3);
    expect(snapshotCall).not.toHaveBeenCalledWith('project-b');
    expect(mount.querySelector<HTMLTextAreaElement>('.ideas-note-field textarea')?.value).toContain('Unsaved marker');

    confirm.mockReturnValue(true);
    await act(async () => { [...mount.querySelectorAll<HTMLButtonElement>('.project-view-tabs button')].find((button) => button.textContent === 'Board')!.click(); });
    expect(confirm).toHaveBeenCalledTimes(4);
    expect(mount.querySelector('[data-testid="board-content"]')).not.toBeNull();
  } finally {
    await act(async () => { root.unmount(); });
    if (priorApi) Object.defineProperty(window, 'studio', priorApi); else Reflect.deleteProperty(window, 'studio');
    if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    mount.remove();
  }
});
