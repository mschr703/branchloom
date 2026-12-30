// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { chatCardState, type ResultWay } from '../../src/renderer/chat-card-state';
import { chatManagerText } from '../../src/renderer/components/team-chat-manager-language';
import { rememberSentResult } from '../../src/renderer/sent-results';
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

it('uses the selected project for corrections, including when its permissions change', async () => {
  const wayIn = (changes: object) => way('developer', true, {
    resultPickup: true, projects: [{ ...project, id: 'other', memberCorrections: true }, { ...project, ...changes }],
  });
  expect(await wayIn({})).toEqual({ pickup: 'open', maySend: true });
  expect(await wayIn({ memberCorrections: true })).toEqual({ pickup: 'open', maySend: true, memberCorrections: true });
  for (const blocked of [{ canStartAgent: false }, { canShareResult: false }, { archived: true }]) {
    expect(await wayIn({ memberCorrections: true, ...blocked })).toEqual({ pickup: 'open', maySend: false });
  }
});

it('offers a new review in the chat only when the server and member support corrections and a newer board lacks the prior receipt', async () => {
  const pickup = { resultPickup: true, memberCorrections: true };
  const enabled = await way('developer', true, pickup);
  expect(enabled.memberCorrections).toBe(true);
  expect((await way('owner', true, pickup)).memberCorrections).toBeUndefined();
  expect((await way('developer', true, { memberCorrections: true })).memberCorrections).toBeUndefined();
  const blocked = await way('developer', true, { ...pickup, projects: [{ ...project, canStartAgent: false }] });
  expect(blocked.memberCorrections).toBeUndefined();
  expect(blocked.maySend).toBe(false);
  const at = '2026-12-24T10:00:00Z', later = '2026-12-24T10:01:00Z', earlier = '2026-12-24T09:30:00Z';
  const lastMemberRun = { runId: 'mine', actorId: 'ada', actorName: 'Ada', cardId: 'card', updatedAt: earlier, state: 'succeeded', exitCode: 0 };
  const people = [{ id: 'mara', name: 'Mara', owner: true }, { id: 'ada', name: 'Ada' }];
  const state = (more: object = {}, changes: object = {}, service = enabled) => {
    const data = { projectPauseState: 'active', observedAt: later, cards: [{ id: 'card', lastMemberRun, ...changes }],
      recentMemberRuns: [], columns: [], ...more } as unknown as CollaborativeTeamBoard;
    return chatCardState(data, data.cards[0], 'ada', chatManagerText.speak('de'), { way: { ...service, people } });
  };
  onTestFinished(() => localStorage.clear());
  expect(state().act).toBe('send');
  expect(state({}, {}, blocked).act).toBeUndefined();
  expect(state({ repositoryBases: true }).act).toBeUndefined();
  expect(state({}, { coordination: {} }).act).toBeUndefined();
  expect(state({}, { base: {} }).act).toBeUndefined();
  rememberSentResult('mine', at);
  const olderDecision = { transferId: 'different', runId: 'earlier', memberId: 'ada', receivedAt: earlier, decision: 'declined' };
  expect(state()).toMatchObject({ label: 'Die frühere Sendung ist nicht mehr verfügbar.', act: 'send', result: 'mine' });
  expect(state({}, { lastResult: olderDecision }).act).toBe('send');
  expect(state({}, {}, await way('developer', true, { resultPickup: true })).act).toBeUndefined();
  for (const changes of [{ runId: 'mine' }, { receivedAt: later }, { receivedAt: at }, { decision: null }])
    expect(state({}, { lastResult: { ...olderDecision, ...changes } }).act).not.toBe('send');
  for (const changes of [{ observedAt: earlier }, { observedAt: at }, { observedAt: 'bad-date' }, { projectPauseState: 'paused' }, { repositoryBases: true }])
    expect(state(changes).act).not.toBe('send');
  for (const changes of [{ coordination: {} }, { base: {} }, { lastMemberRun: { ...lastMemberRun, actorId: 'mara' } }])
    expect(state({}, changes).act).not.toBe('send');
});
