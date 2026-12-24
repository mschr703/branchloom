// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { TeamActiveMemberRunPage, TeamMemberRunEvent } from '../../src/main/team-workspace';
import type { LanguagePreference } from '../../src/renderer/language';
import { teamAgentEvents, teamAgentItems } from '../../src/renderer/team-agent-events';
import { useTeamAgentFeed } from '../../src/renderer/use-team-agent-feed';

const project = { workspaceId: 'team', projectId: 'project' };
const target = { ...project, expectedMemberId: 'reader' };
const at = (seconds: number) => new Date(Date.parse('2026-03-16T08:30:00Z') + seconds * 1000).toISOString();
const source = { actorName: 'Ada', actorId: 'ada', cardTitle: 'Shop', cardId: 'card', runId: 'run' };
const running = { ...source, updatedAt: at(-3), state: 'running' as const, stopRequestedAt: null };
const active: TeamActiveMemberRunPage = { observedAt: at(0), runs: [], truncated: false };
const event = (sequence: number, kind: TeamMemberRunEvent['kind'],
  extra: Partial<TeamMemberRunEvent> = {}): TeamMemberRunEvent =>
  ({ ...source, sequence, kind, occurredAt: at(sequence - 20), projectId: project.projectId, ...extra });
const page = (...events: TeamMemberRunEvent[]) => ({ events, hasMore: false });
const workspace = (id = 'reader', role = 'viewer') => ({
  member: { workspaceId: 'team', id, role, revokedAt: null as string | null },
  projects: [{ id: 'project', canStartAgent: false, archived: false }],
});
type Target = Parameters<typeof useTeamAgentFeed>[0];

function setup() {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const api = {
    teamWorkspace: vi.fn(async () => workspace()),
    teamMemberRunEvents: vi.fn(async () => page(event(1, 'succeeded'))),
    teamActiveMemberRuns: vi.fn(async () => active),
    teamProjectLink: vi.fn(async () => ({ workspaceId: 'team' })),
    hostedTeamMemberActivity: vi.fn(async () => ({ ownerMemberId: 'reader' })),
    teamBoard: vi.fn(), hostedTeamProject: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  const root = createRoot(document.createElement('div'));
  const renders: ReturnType<typeof useTeamAgentFeed>[] = [];
  function Reader({ scope, language }: { scope: Target; language: LanguagePreference }) {
    renders.push(useTeamAgentFeed(scope, language));
    return null;
  }
  onTestFinished(async () => {
    await act(async () => { root.unmount(); });
    hidden.mockRestore();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  return {
    api, renders,
    current: () => renders.at(-1)!,
    render: (scope: Target = target, language: LanguagePreference = 'en') => act(async () => {
      root.render(<Reader scope={scope} language={language} />);
    }),
    visible: (visible: boolean) => act(async () => {
      hidden.mockReturnValue(!visible);
      document.dispatchEvent(new Event('visibilitychange'));
    }),
    tick: (ms = 5000) => act(async () => { await vi.advanceTimersByTimeAsync(ms); }),
  };
}

it('reads only a visible, authorized scope and relabels the same safe evidence without polling on each render', async () => {
  const f = setup();
  await f.render(null);
  await f.tick();
  expect(f.current()).toEqual({ items: [], loading: false, unavailable: false });
  expect(f.api.teamWorkspace).not.toHaveBeenCalled();
  const success = { ...event(2, 'succeeded'), report: 'private', agentId: 'private', changedPaths: ['private'],
    reviewMove: { movedAt: at(-4), afterGroupCheck: true, committedRevision: 7 } };
  f.api.teamMemberRunEvents.mockResolvedValue(page(event(1, 'running'), success));
  await f.render();
  const first = f.current().items[0]!;
  expect(f.current().items).toHaveLength(1);
  expect(first).toMatchObject({ label: 'Success reported', detail: 'Moved to review after a joint check',
    source: 'team', state: 'finished', agentName: 'Ada', cardTitle: 'Shop', canOpenCard: true });
  expect(JSON.stringify(first)).not.toContain('private');
  for (const language of ['de', 'fr', 'zh-CN', 'ru'] as const) {
    await f.render({ ...target }, language);
    expect(f.current().items[0]!.id).toBe(first.id);
    expect(f.current().items[0]!.label).not.toBe(first.label);
  }
  expect(f.api.teamWorkspace).toHaveBeenCalledTimes(2);
  expect(f.api.teamMemberRunEvents).toHaveBeenCalledExactlyOnceWith(target);
  expect(f.api.teamActiveMemberRuns).toHaveBeenCalledExactlyOnceWith(target);
  expect(f.api.teamBoard).not.toHaveBeenCalled();
  expect(f.api.hostedTeamMemberActivity).not.toHaveBeenCalled();
  await f.render(null);
  await f.tick();
  expect(f.current().items).toEqual([]);
  expect(f.api.teamWorkspace).toHaveBeenCalledTimes(2);
});

it('withdraws old facts on failure, permission change in flight, revoked access, mismatched source or an archived project', async () => {
  const f = setup();
  await f.render();
  const denied = () => expect(f.current()).toEqual({ items: [], loading: false, unavailable: true });
  await act(async () => { window.dispatchEvent(new Event('offline')); });
  denied();
  await act(async () => { window.dispatchEvent(new Event('online')); });
  expect(f.current().items).toHaveLength(1);
  f.api.teamActiveMemberRuns.mockRejectedValueOnce(Error('private path'));
  await f.tick(); denied();
  await f.tick();
  expect(f.current().items).toHaveLength(1);
  f.api.teamWorkspace.mockResolvedValueOnce(workspace()).mockResolvedValueOnce({
    ...workspace(), projects: [{ id: 'project', canStartAgent: true, archived: false }],
  });
  await f.tick(); denied();
  f.api.teamWorkspace.mockResolvedValueOnce(workspace()).mockResolvedValueOnce({
    ...workspace(), member: { ...workspace().member, revokedAt: at(-3) },
  });
  await f.tick(); denied();
  f.api.teamMemberRunEvents.mockResolvedValueOnce(page(event(1, 'failed', { projectId: 'other' })));
  await f.tick(); denied();
  const before = f.api.teamMemberRunEvents.mock.calls.length;
  f.api.teamWorkspace.mockResolvedValueOnce(workspace('other')).mockResolvedValueOnce({
    ...workspace(), projects: [],
  }).mockResolvedValueOnce({ ...workspace(), projects: [{ ...workspace().projects[0]!, archived: true }] });
  for (let n = 0; n < 3; n++) { await f.tick(); denied(); }
  expect(f.api.teamMemberRunEvents).toHaveBeenCalledTimes(before);
});

it('hides data on the first new render and rejects late responses after a project or identity switch, including A-B-A', async () => {
  const f = setup();
  await f.render();
  let resolve!: (value: ReturnType<typeof page>) => void;
  f.api.teamMemberRunEvents.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await f.tick();
  const before = f.renders.length;
  await f.render({ ...target, projectId: 'other' });
  expect(f.renders[before]).toEqual({ items: [], loading: true, unavailable: false });
  expect(f.current().unavailable).toBe(true);
  await f.render();
  const first = f.current().items[0]!;
  await act(async () => { resolve(page(event(1, 'failed'))); });
  expect(f.current().items).toEqual([first]);
  f.api.teamWorkspace.mockResolvedValue(workspace('new'));
  const next = f.renders.length;
  await f.render({ ...target, expectedMemberId: 'new' });
  expect(f.renders[next]!.items).toEqual([]);
  expect(f.current().items[0]!.id).not.toBe(first.id);
  expect(f.api.teamActiveMemberRuns).toHaveBeenLastCalledWith({ ...target, expectedMemberId: 'new' });
});

it('clears immediately when hidden, polls without overlap and times out a stalled request without accepting its late response', async () => {
  const f = setup();
  await f.render();
  await f.visible(false);
  await f.tick(15_000);
  expect(f.current().items).toEqual([]);
  expect(f.api.teamMemberRunEvents).toHaveBeenCalledTimes(1);
  await f.visible(true);
  expect(f.current().items).toHaveLength(1);
  let resolve!: (value: ReturnType<typeof page>) => void;
  f.api.teamMemberRunEvents.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await f.tick(15_000);
  expect(f.api.teamMemberRunEvents).toHaveBeenCalledTimes(3);
  f.api.teamWorkspace.mockRejectedValue(Error('offline'));
  await f.tick();
  expect(f.current()).toEqual({ items: [], loading: false, unavailable: true });
  await act(async () => { resolve(page(event(1, 'failed'))); });
  expect(f.current().items).toEqual([]);
});

it('checks a local link and a pinned owner without starting the coordinator or falling back to an arbitrary member', async () => {
  const f = setup();
  f.api.teamProjectLink.mockResolvedValueOnce({ workspaceId: 'other' });
  await f.render(project);
  expect(f.api.hostedTeamMemberActivity).not.toHaveBeenCalled();
  expect(f.api.teamWorkspace).not.toHaveBeenCalled();
  await f.tick();
  expect(f.api.teamMemberRunEvents).not.toHaveBeenCalled();
  f.api.teamWorkspace.mockResolvedValue(workspace('reader', 'owner'));
  await f.tick();
  expect(f.current().items[0]?.canOpenCard).toBe(true);
  expect(f.api.teamMemberRunEvents).toHaveBeenCalledExactlyOnceWith(target);
  f.api.hostedTeamMemberActivity.mockResolvedValue({ ownerMemberId: 'other' });
  f.api.teamWorkspace.mockResolvedValue(workspace('other', 'owner'));
  await f.tick();
  expect(f.current().unavailable).toBe(true);
  expect(f.current().items).toEqual([]);
  expect(f.api.teamMemberRunEvents).toHaveBeenCalledTimes(1);
  expect(f.api.hostedTeamProject).not.toHaveBeenCalled();
});

it('keeps stable heartbeat IDs and distinguishes requested stops, stale runs and owner decisions from success', () => {
  const read = (events: TeamMemberRunEvent[], runs = [running], elapsed = 0) =>
    teamAgentItems(teamAgentEvents(target, events, { ...active, runs }, elapsed), 'en');
  const start = event(1, 'running');
  const admin = { actorId: 'manager', actorName: 'Chris' };
  const stop = event(2, 'stop_requested', admin);
  const heartbeat = read([start])[0]!;
  expect(heartbeat.state).toBe('running');
  expect(read([])[0]!.id).toBe(heartbeat.id);
  expect(read([start], [{ ...running, updatedAt: at(-1) }])[0]!.id).toBe(heartbeat.id);
  expect(read([start], [running], 42_001)[0]).toMatchObject({ state: 'attention', label: expect.stringContaining('unknown') });
  expect(read([start], [])[0]?.state).toBe('update');
  expect(read([start, stop])[0]).toMatchObject({ state: 'attention', label: expect.stringContaining('Awaiting'), agentName: 'Ada' });
  expect(read([start, stop, event(3, 'owner_resolved', admin)])[0]).toMatchObject({ state: 'update', agentName: 'Ada' });
  expect(read([start, event(2, 'failed')])[0]?.state).toBe('attention');
  expect(read([start, event(2, 'succeeded')])[0]?.state).toBe('finished');
  // Whoever asked for the stop needs no warning about it, and the worker keeps the name.
  expect(read([start, stop, event(3, 'failed')])[0]).toMatchObject({ state: 'stopped', label: 'Stopped on request', agentName: 'Ada' });
  expect(read([start, stop, event(3, 'succeeded')])[0]?.state).toBe('finished');
  expect(read([])[0]?.canOpenCard).toBe(false);
  expect(() => read([start], [{ ...running, cardId: 'other' }])).toThrow();
  expect(() => read([start], [{ ...running, actorId: 'other' }])).toThrow();
  const foreign = { ...running, projectId: 'other' };
  expect(() => read([], [foreign])).toThrow();
  const check = { ...source, sourceId: 1, projectId: 'other', reportedAt: at(-1) };
  expect(() => teamAgentEvents(target, [], { ...active, checkpoints: [check] }, 0)).toThrow();
  expect(() => read([event(25, 'succeeded')], [])).toThrow();
});

it('marks superseded results and keeps the latest independent status for each worker and card', () => {
  const events = [event(1, 'succeeded', { runId: 'old' }), event(2, 'running'),
    event(3, 'failed', { runId: 'other', cardId: 'other', actorId: 'ben', actorName: 'Ben' })];
  const facts = teamAgentEvents(target, events, { ...active, runs: [running] }, 0);
  expect(teamAgentItems(facts, 'en').map(item => [item.agentName, item.state, !!item.superseded]))
    .toEqual([['Ben', 'attention', false], ['Ada', 'running', false], ['Ada', 'finished', true]]);
});

it('dates a review added after the initial success without making a prior attempt current again', async () => {
  const f = setup();
  await f.render();
  const initial = f.current().items[0]!;
  const reviewMove = { movedAt: at(-2), afterGroupCheck: true, committedRevision: 7 };
  f.api.teamMemberRunEvents.mockResolvedValue(page(event(1, 'succeeded', { reviewMove })));
  await f.tick();
  const moved = f.current().items[0]!;
  expect(moved).toMatchObject({ id: initial.id, runId: initial.runId, at: reviewMove.movedAt,
    reviewMovedAt: reviewMove.movedAt, detail: 'Moved to review after a joint check' });
  expect(moved.at).not.toBe(initial.at);
  await f.render(target, 'de');
  expect(f.current().items[0]).toMatchObject({ id: initial.id, reviewMovedAt: reviewMove.movedAt });
  const attempts = teamAgentEvents(target, [event(1, 'succeeded', { reviewMove }),
    event(2, 'running', { runId: 'next' })], { ...active, runs: [{ ...running, runId: 'next' }] }, 0);
  expect(attempts.find(row => row.runId === 'run')?.superseded).toBe(true);
  expect(attempts.find(row => row.runId === 'next')?.superseded).toBeUndefined();
});

it('ignores future, pre-success and non-success review annotations', () => {
  const move = { movedAt: at(-1), afterGroupCheck: false, committedRevision: 7 };
  for (const row of [event(1, 'failed', { reviewMove: move }),
    event(1, 'succeeded', { reviewMove: { ...move, movedAt: at(1) } }),
    event(1, 'succeeded', { reviewMove: { ...move, movedAt: at(-21) } })]) {
    const [item] = teamAgentItems(teamAgentEvents(target, [row], active, 0), 'en');
    expect(item?.at).toBe(row.occurredAt);
    expect(item?.reviewMovedAt).toBeUndefined();
    expect(item?.detail).toBeUndefined();
  }
});
