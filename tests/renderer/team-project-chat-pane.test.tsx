// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamProjectChatPane } from '../../src/renderer/components/TeamProjectChatPane';

const previousStudio = window.studio;
afterEach(() => { Object.defineProperty(window, 'studio', { configurable: true, value: previousStudio });
  document.body.replaceChildren(); });

async function mount(api: Record<string, unknown>) {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    pendingTeamProjectMessages: vi.fn().mockResolvedValue([]),
    listTeamManagerReplies: vi.fn().mockResolvedValue([]),
    listTeamTopicMutes: vi.fn().mockResolvedValue([]), ...api,
  } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(<TeamProjectChatPane projectId="project" active />); });
  return { host, unmount: async () => { await act(async () => root.unmount()); host.remove(); } };
}

it('only opens a linked, currently authorized team conversation', async () => {
  const listTeamProjectMessages = vi.fn().mockResolvedValue([{
    id: 'message', projectId: 'project', mutationId: 'mutation', authorId: 'other',
    authorName: 'Teammate', body: 'Shared plan', createdAt: '2026-12-04T20:00:00.000Z',
  }]);
  const view = await mount({ teamProjectLink: vi.fn().mockResolvedValue({ workspaceId: 'workspace' }),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: 'member' }, projects: [{ id: 'project', canEditDraft: false }] }),
    teamBoard: vi.fn().mockResolvedValue({ cards: [] }),
    listTeamProjectMessages });
  try {
    expect(view.host.textContent).toContain('Shared plan');
    expect(view.host.querySelector('textarea')).toBeNull();
    expect(listTeamProjectMessages).toHaveBeenCalledWith({ workspaceId: 'workspace', projectId: 'project', topicCardId: null });
  } finally { await view.unmount(); }
});

it('does not expose a team transcript when the project is not linked', async () => {
  const listTeamProjectMessages = vi.fn();
  const view = await mount({ teamProjectLink: vi.fn().mockResolvedValue(null), listTeamProjectMessages });
  try {
    expect(view.host.textContent).toContain('noch keinem Team-Workspace zugeordnet');
    expect(listTeamProjectMessages).not.toHaveBeenCalled();
  } finally { await view.unmount(); }
});
