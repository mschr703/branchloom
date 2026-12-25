// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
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
