// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamPresenceReporter } from '../../src/renderer/components/TeamPresenceReporter';
import { publishBoardCardLocation } from '../../src/renderer/team-presence-location';

afterEach(() => { vi.restoreAllMocks(); });

it('reports only a visible project view and clears presence when hidden or switched', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const originalStudio = Object.getOwnPropertyDescriptor(window, 'studio');
  const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
  const originalAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  let hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const hostedTeamProject = vi.fn(async (projectId: string) => ({ workspaceId: `${projectId}-workspace` }));
  const setTeamProjectPresence = vi.fn(async () => []);
  Object.defineProperty(window, 'studio', { configurable: true,
    value: { hostedTeamProject, setTeamProjectPresence } });
  try {
    await act(async () => { root.render(<TeamPresenceReporter projectId="project-a" workspaceId={null} view="board" />); });
    expect(setTeamProjectPresence).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'project-a-workspace', projectId: 'project-a', view: 'board' }));

    await act(async () => { publishBoardCardLocation('project-a', 'card-one'); });
    expect(setTeamProjectPresence).toHaveBeenLastCalledWith(expect.objectContaining({
      projectId: 'project-a', view: 'board', cardId: 'card-one',
    }));

    await act(async () => { publishBoardCardLocation('project-b', 'card-from-another-project'); });
    expect(setTeamProjectPresence).toHaveBeenLastCalledWith(expect.objectContaining({
      projectId: 'project-a', view: 'board', cardId: 'card-one',
    }));

    await act(async () => { publishBoardCardLocation('project-a', null); });
    expect(setTeamProjectPresence.mock.lastCall?.[0]).toMatchObject({ projectId: 'project-a', view: 'board' });
    expect(setTeamProjectPresence.mock.lastCall?.[0]).not.toHaveProperty('cardId');

    await act(async () => { root.render(<TeamPresenceReporter projectId="project-a" workspaceId={null} view="workflows" />); });
    expect(setTeamProjectPresence).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'project-a-workspace', projectId: 'project-a', view: 'workflows' }));
    expect(setTeamProjectPresence.mock.lastCall?.[0]).not.toHaveProperty('cardId');

    hidden = true;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(setTeamProjectPresence).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'project-a-workspace', projectId: 'project-a', view: null }));
    hidden = false;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(setTeamProjectPresence).toHaveBeenLastCalledWith(expect.objectContaining({ workspaceId: 'project-a-workspace', projectId: 'project-a', view: 'workflows' }));

    await act(async () => { root.render(<TeamPresenceReporter projectId="project-b" workspaceId="member-workspace" view="team" />); });
    expect(setTeamProjectPresence).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'project-a-workspace', projectId: 'project-a', view: null }));
    expect(setTeamProjectPresence).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'member-workspace', projectId: 'project-b', view: 'team' }));
  } finally {
    await act(async () => { root.unmount(); });
    publishBoardCardLocation('project-a', null);
    if (originalStudio) Object.defineProperty(window, 'studio', originalStudio); else Reflect.deleteProperty(window, 'studio');
    if (originalHidden) Object.defineProperty(document, 'hidden', originalHidden); else Reflect.deleteProperty(document, 'hidden');
    if (originalAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', originalAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('clears a visible report immediately after an in-flight publish completes while hidden', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const originalStudio = Object.getOwnPropertyDescriptor(window, 'studio');
  const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
  const originalAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  let hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  let finishFirst!: (value: []) => void;
  const first = new Promise<[]>((resolve) => { finishFirst = resolve; });
  const setTeamProjectPresence = vi.fn().mockImplementationOnce(() => first).mockResolvedValue([]);
  Object.defineProperty(window, 'studio', { configurable: true, value: { setTeamProjectPresence } });
  try {
    await act(async () => { root.render(<TeamPresenceReporter projectId="project-a" workspaceId="workspace-a" view="board" />); });
    hidden = true;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await act(async () => { finishFirst([]); });
    expect(setTeamProjectPresence).toHaveBeenLastCalledWith(expect.objectContaining({
      workspaceId: 'workspace-a', projectId: 'project-a', view: null,
    }));
  } finally {
    await act(async () => { root.unmount(); });
    if (originalStudio) Object.defineProperty(window, 'studio', originalStudio); else Reflect.deleteProperty(window, 'studio');
    if (originalHidden) Object.defineProperty(document, 'hidden', originalHidden); else Reflect.deleteProperty(document, 'hidden');
    if (originalAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', originalAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});
