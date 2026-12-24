// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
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
afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

it('protects unsent agent work on a project change, including when chat is hidden', async () => {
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
    workflowAgentSettings: async () => ({ agentId: null, model: null, effort: null }),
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
    const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
    const chat = () => act(async () => { button('.project-chat-launcher').click(); });
    const text = () => document.querySelector<HTMLTextAreaElement>('#work-message')!;
    const selectB = () => act(async () => {
      const picker = mount.querySelector<HTMLSelectElement>('#project-select')!;
      picker.value = 'project-b';
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await chat();
    // The chat opens with the manager. Work of an agent is one tab further.
    await act(async () => { [...document.querySelectorAll<HTMLButtonElement>('.project-chat-scope button')].find(item => item.textContent === 'Agenten')!.click(); });
    // Opening the host loads the hub and then its feed via separate Suspense boundaries.
    for (let i = 0; i < 4 && !text(); i++) await act(async () => { await vi.dynamicImportSettled(); });
    expect(text(), document.querySelector('.project-chat-host')?.textContent?.slice(-250)).toBeInstanceOf(HTMLTextAreaElement);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(text(), 'Needs a second pass');
      text().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { button('.project-chat-close').click(); });
    expect(confirm).not.toHaveBeenCalled();
    await selectB();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(snapshotCall).not.toHaveBeenCalledWith('project-b');
    await chat();
    expect(text().value).toBe('Needs a second pass');
    confirm.mockReturnValue(true);
    await selectB();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(snapshotCall).toHaveBeenCalledWith('project-b');
    expect(text()?.value ?? '').toBe('');
  } finally {
    await act(async () => { root.unmount(); });
    if (priorApi) Object.defineProperty(window, 'studio', priorApi); else Reflect.deleteProperty(window, 'studio');
    if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    mount.remove();
  }
});
