// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { ProjectChatReply } from '../../src/shared/project-chat';
import type { ProjectSnapshot, SessionEvent } from '../../src/shared/types';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

it('keeps an old refresh result out of the newly selected project', async () => {
  const mount = document.createElement('div'); document.body.append(mount);
  const root = createRoot(mount);
  const priorApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const initialA = deferred<ProjectSnapshot>();
  const refreshA = deferred<ProjectSnapshot>();
  const pendingB = deferred<ProjectSnapshot>();
  let aCalls = 0;
  const snapshot = vi.fn((id: string) => id === 'project-a'
    ? ++aCalls === 1 ? initialA.promise : refreshA.promise
    : pendingB.promise);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    projects: async () => [
      { id: 'project-a', name: 'Project A', path: '/synthetic/a', createdAt: '' },
      { id: 'project-b', name: 'Project B', path: '/synthetic/b', createdAt: '' },
    ],
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot,
    reviewInboxItems: async () => ({ items: [], hasMore: false }),
    agentQuestionDecisionCount: async () => 0,
    onSessionEvent: () => () => undefined,
    onBrowserSearchShortcut: () => () => undefined,
  } });
  try {
    await act(async () => { root.render(<App />); });
    expect(snapshot).toHaveBeenCalledWith('project-a');
    await act(async () => { mount.querySelector<HTMLButtonElement>('button[title="Aktualisieren"]')!.click(); });
    expect(snapshot).toHaveBeenCalledTimes(2);
    await act(async () => { mount.querySelector<HTMLButtonElement>('.project-switcher-trigger')!.click(); });
    await act(async () => { document.querySelector<HTMLButtonElement>('.project-switcher-project button[aria-label*="Project B"]')!.click(); });
    expect(snapshot).toHaveBeenCalledWith('project-b');

    await act(async () => { refreshA.resolve({ project: { id: 'project-a', name: 'Project A' } } as ProjectSnapshot); });
    expect(mount.querySelector('.view-area')).toBeNull();
    expect(mount.querySelector('.content-message')).not.toBeNull();
    expect(mount.querySelector<HTMLButtonElement>('.project-switcher-trigger')?.getAttribute('aria-label')).toContain('Project B');
  } finally {
    await act(async () => { root.unmount(); });
    if (priorApi) Object.defineProperty(window, 'studio', priorApi); else Reflect.deleteProperty(window, 'studio');
    if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    mount.remove();
  }
});

it('looks again at once, also in the inbox, when somebody in the team hands something over', async () => {
  const mount = document.body.appendChild(document.createElement('div')), root = createRoot(mount), listeners = new Set<(event: SessionEvent) => void>();
  // The board itself does not matter here, so it never arrives.
  const snapshot = vi.fn(() => new Promise<ProjectSnapshot>(() => undefined)), reviewInboxItems = vi.fn(async () => ({ items: [], hasMore: false }));
  onTestFinished(async () => { await act(async () => root.unmount()); mount.remove(); vi.unstubAllGlobals(); });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { projects: async () => [{ id: 'project-a', name: 'Project A', path: '/synthetic/a', createdAt: '' }], projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot, reviewInboxItems, agentQuestionDecisionCount: async () => 0, onBrowserSearchShortcut: () => () => undefined,
    onSessionEvent: (listener: (event: SessionEvent) => void) => { listeners.add(listener); return () => listeners.delete(listener); } });
  await act(async () => { root.render(<App />); });
  const before = [snapshot.mock.calls.length, reviewInboxItems.mock.calls.length];
  await act(async () => { for (const listener of [...listeners]) listener({ sessionId: '', cardId: '', type: 'evidence', data: 'Board changed' }); });
  expect([snapshot.mock.calls.length, reviewInboxItems.mock.calls.length]).toEqual([before[0]! + 1, before[1]! + 1]);
});

it('still opens the other project when the draft of a goal arrives for the previous one meanwhile', async () => {
  const mount = document.body.appendChild(document.createElement('div')), root = createRoot(mount), reply = deferred<ProjectChatReply>(), pendingB = deferred<ProjectSnapshot>();
  const project = (id: string) => ({ id, name: id === 'project-a' ? 'Project A' : 'Project B', path: `/synthetic/${id}`, createdAt: '' });
  const snapshot = (id: string) => ({ project: project(id), columns: [], cards: [], sessions: [], workflows: [], notes: [], goals: [],
    agents: [{ id: 'agent', name: 'Lou', kind: 'codex', command: 'codex', args: [], enabled: true, model: null }],
    queue: { projectId: id, state: 'off' }, runPause: { state: 'active', running: [] } }) as unknown as ProjectSnapshot;
  const projectGoals = vi.fn(async () => ({ goals: [], goalId: 'goal' }));
  onTestFinished(async () => { await act(async () => root.unmount()); mount.remove(); vi.unstubAllGlobals(); });
  // The app opens the last project again, here the one of the test before.
  localStorage.clear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('studio', { projects: async () => [project('project-a'), project('project-b')], projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: (id: string) => id === 'project-a' ? Promise.resolve(snapshot(id)) : pendingB.promise, workflowAgentSettings: async () => ({ agentId: 'agent', model: null, effort: null }),
    discussProject: () => reply.promise, projectGoals, hostedTeamProject: async () => null, reviewInboxItems: async () => ({ items: [], hasMore: false }), agentQuestionDecisionCount: async () => 0,
    onSessionEvent: () => () => undefined, onBrowserSearchShortcut: () => () => undefined });
  await act(async () => { root.render(<App />); });
  const inChat = async <T extends HTMLElement>(name: string, selector: string) => {
    const ready = () => mount.querySelector<T>(`[aria-description="${name}"] ${selector}:not(:disabled)`);
    for (let i = 0; i < 12 && !ready(); i++) await act(async () => { await vi.dynamicImportSettled(); });
    return ready();
  };
  await act(async () => mount.querySelector<HTMLButtonElement>('.project-chat-launcher')!.click());
  const asked = (await inChat<HTMLTextAreaElement>('Project A', '#project-chat-message'))!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(asked, 'My goal: customers book online');
    asked.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const send = (await inChat('Project A', '.chat-send'))!;
  await act(async () => send.click());
  await act(async () => {
    const picker = mount.querySelector<HTMLSelectElement>('#project-select')!;
    picker.value = 'project-b'; picker.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const proposal = { title: 'Book online', text: '', signs: [], parts: [] };
  await act(async () => reply.resolve({ answer: 'Here is a draft.', sources: [], indexedAt: null, index: { projectId: 'project-a', indexedAt: null }, suggestion: { kind: 'goal', title: 'Book online', body: '', steps: [], goal: { proposal } } } as unknown as ProjectChatReply));
  expect(projectGoals).toHaveBeenCalledOnce();
  await act(async () => pendingB.resolve(snapshot('project-b')));
  expect(await inChat('Project B', '#project-chat-message')).not.toBeNull();
});
