// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { ProjectSnapshot } from '../../src/shared/types';

const board = vi.hoisted(() => ({ broken: false }));
vi.mock('../../src/renderer/components/BoardView', () => ({ BoardView: () => {
  if (board.broken) throw Error('Synthetic failure');
  return <div data-testid="board-content">Board</div>;
} }));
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
afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); localStorage.clear(); });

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

it('keeps what was typed to the manager for its own project, without a question, and holds the window for it', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Element.prototype.scrollIntoView = vi.fn();
  const confirm = vi.fn(() => false), agent = { id: 'agent', name: 'Lou', kind: 'codex', command: 'codex', args: [], enabled: true, model: null };
  vi.stubGlobal('confirm', confirm);
  vi.stubGlobal('studio', {
    projects: async () => [project('project-a'), project('project-b')], projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: async (id: string) => ({ ...snapshot(id), agents: [agent] }), workflowAgentSettings: async () => ({ agentId: 'agent', model: null, effort: null }),
    reviewInboxItems: async () => ({ items: [], hasMore: false }), agentQuestionDecisionCount: async () => 0, hostedTeamProject: async () => null,
    onSessionEvent: () => () => undefined, onBrowserSearchShortcut: () => () => undefined,
  });
  const mount = document.body.appendChild(document.createElement('div')), root = createRoot(mount);
  onTestFinished(async () => { board.broken = false; await act(async () => root.unmount()); });
  await act(async () => root.render(<App />));
  const field = async (name: string) => {
    const ready = () => mount.querySelector<HTMLTextAreaElement>(`[aria-description="${name}"] #project-chat-message:not(:disabled)`);
    for (let i = 0; i < 12 && !ready(); i++) await act(async () => { await vi.dynamicImportSettled(); });
    return ready()!;
  };
  const open = (id: string) => act(async () => {
    const picker = mount.querySelector<HTMLSelectElement>('#project-select')!;
    picker.value = id; picker.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const press = (name: string) => act(async () => [...mount.querySelectorAll('button')].find(item => item.textContent === name)!.click());
  await act(async () => mount.querySelector<HTMLButtonElement>('.project-chat-launcher')!.click());
  const typed = await field('Project A');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(typed, 'Which card comes first?');
    typed.dispatchEvent(new Event('input', { bubbles: true }));
  });
  board.broken = true;
  const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await open('project-b');
  expect((await field('Project B')).value).toBe('');
  // The text waits where nobody sees it now. A fresh window would lose it.
  await press('Noch einmal versuchen');
  await press('Branchloom neu laden');
  expect(mount.querySelector('.view-failure [role=status]')?.textContent).toContain('Das Fenster bleibt offen.');
  report.mockRestore();
  board.broken = false;
  await open('project-a');
  expect((await field('Project A')).value).toBe('Which card comes first?');
  expect(confirm).not.toHaveBeenCalled();
});
