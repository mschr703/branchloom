// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { ProjectSnapshot } from '../../src/shared/types';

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
