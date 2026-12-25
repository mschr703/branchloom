// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { ResultWay } from '../../src/renderer/chat-card-state';
const seen = vi.fn();
vi.mock('../../src/renderer/components/TeamProjectDiscussion', () => ({ TeamProjectDiscussion: ({ resultWay }: { resultWay: ResultWay }) => { seen(resultWay); return null; } }));
import { TeamProjectChatPane } from '../../src/renderer/components/TeamProjectChatPane';

const project = { id: 'project', canEditDraft: true, canProposePlan: true, canManageTask: true, canAcceptPlan: true, canStartAgent: true, canShareResult: true };
async function way(role: 'owner' | 'developer', cloud: boolean, more: object = {}): Promise<ResultWay> {
  seen.mockClear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { teamProjectLink: async () => ({ workspaceId: 'team' }), teamBoard: async () => ({ cards: [] }), teamWorkspace: async () => ({ member: { id: 'ada', role, workspaceId: 'team' }, projects: [project], ...more }) });
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(() => { vi.unstubAllGlobals(); });
  await act(async () => { root.render(<TeamProjectChatPane projectId="project" active {...(cloud && { remoteWorkspaceId: 'team', expectedMemberId: 'ada' })} />); });
  await vi.waitFor(async () => { await act(async () => undefined); expect(seen).toHaveBeenCalled(); });
  const first = seen.mock.lastCall![0];
  // The chat looks again when the window comes back to the front. The answer stays the same.
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await act(async () => undefined);
  expect(seen.mock.lastCall![0]).toEqual(first);
  // Two chats of different people in one window would answer for each other.
  act(() => root.unmount()); host.remove();
  return seen.mock.lastCall![0];
}

it('leads the owner from the chat to a result where the team runs on this device as well as in the cloud', async () => {
  expect(await way('owner', false)).toEqual({ pickup: 'open', maySend: true });
  expect(await way('owner', true, { resultPickup: true })).toEqual({ pickup: 'open', maySend: true });
});

it('promises nobody else anything', async () => {
  expect((await way('developer', false)).pickup).toBeUndefined();
  // An owner whose team runs on another device cannot reach a result from here.
  expect((await way('owner', true)).pickup).toBeUndefined();
  expect((await way('owner', true, { noResultPickup: true })).pickup).toBe('closed');
});
