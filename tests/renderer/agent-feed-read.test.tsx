// @vitest-environment jsdom
import { act } from 'react';
import { AgentFeedPanel } from '../../src/renderer/components/AgentFeedPanel';
import type { BriefRequest } from '../../src/renderer/work-target';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { TeamActiveMemberRunPage } from '../../src/main/team-workspace';
import type { TeamReadScope } from '../../src/renderer/components/useTeamProjectRead';
import { useAgentFeed, type AgentFeed } from '../../src/renderer/use-agent-feed';
import type { AgentQuestion } from '../../src/shared/agent-questions';
import type { SessionRunEvidence } from '../../src/shared/session-evidence';
import type { ProjectSnapshot, Session } from '../../src/shared/types';

const startedAt = '2026-03-16T08:30:00Z', endedAt = '2026-03-16T08:40:00Z';
const run: Session = { id: 'one', projectId: 'p', cardId: 'first', agentId: 'a', state: 'exited',
  startedAt, endedAt, exitCode: 0, output: 'PRIVATE terminal' };
const running: Session = { ...run, state: 'running', endedAt: null, exitCode: null };
const second: Session = { ...run, id: 'two', cardId: 'second' };
function project(sessions: Session[] = [run], id = 'p'): ProjectSnapshot {
  return {
    project: { id, name: 'PRIVATE project', path: 'PRIVATE directory', createdAt: startedAt },
    cards: ['first', 'second'].map((cardId, position) => ({ id: cardId, projectId: id, columnId: 'todo',
      title: 'PRIVATE duplicate', description: 'PRIVATE description', priority: 'none', labels: [], position,
      wireframeRequired: false, createdAt: startedAt, updatedAt: startedAt, archivedAt: null, assigneeMemberId: null })),
    agents: [{ id: 'a', name: 'PRIVATE agent', kind: 'codex', command: 'sample', args: [], enabled: true, model: null }],
    sessions: sessions.map(session => ({ ...session, projectId: id })), columns: [], workflows: [], notes: [],
    queue: { projectId: id, state: 'off', templateWorkflowId: null, activeWorkflowId: null,
      pauseReason: null, completedCount: 0, updatedAt: null },
    runPause: { projectId: id, state: 'active', requestedAt: null, running: [] },
  };
}
function receipt({ projectId, sessionId }: { projectId: string; sessionId: string }): SessionRunEvidence {
  return { projectId, sessionId, cardId: sessionId === 'two' ? 'second' : 'first', linkedQa: [],
    finalMessage: 'PRIVATE report from ' + projectId, launch: { sessionId, agentName: 'PRIVATE launch name',
      agentKind: 'codex', mode: 'one-shot', configuredModel: null, configuredEffort: null, profileArgumentCount: 0,
      promptDelivery: 'argv', sources: [], git: { scope: 'project', head: null, dirty: null, checkedAt: startedAt },
      version: null, versionCheck: 'unchecked', versionCheckedAt: null, recordedAt: startedAt } };
}
type View = { request?: BriefRequest; snapshot?: ProjectSnapshot | null; target?: TeamReadScope; viewing?: boolean; chatOpen?: boolean; results?: boolean; mount?: number };
function setup() {
  localStorage.clear();
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  let memberId = 'reader';
  const api = {
    agentQuestions: vi.fn(async (): Promise<AgentQuestion[]> => []),
    sessionRunEvidence: vi.fn(async (input: Parameters<typeof receipt>[0]) => receipt(input)),
    teamWorkspace: vi.fn(async (workspaceId: string) => ({
      member: { workspaceId, id: memberId, role: 'viewer', revokedAt: null },
      projects: [{ id: 'remote', archived: false }],
    })),
    teamMemberRunEvents: vi.fn(async () => ({ events: [{ projectId: 'remote', cardId: 'first', cardTitle: 'PRIVATE team card',
      sequence: 1, kind: 'succeeded', actorId: 'worker', actorName: 'PRIVATE worker', runId: 'one', occurredAt: startedAt }] })),
    teamActiveMemberRuns: vi.fn(async (): Promise<TeamActiveMemberRunPage> => ({ observedAt: endedAt, runs: [], truncated: false })),
  };
  vi.stubGlobal('studio', api);
  const host = document.createElement('div');
  const root = createRoot(host);
  let current: AgentFeed;
  function Reader({ request, snapshot = null, target, viewing = false, results = false, chatOpen }: View) {
    current = useAgentFeed(snapshot, target ?? null, 'en', viewing, results, chatOpen);
    const noop = () => {};
    return viewing ? <AgentFeedPanel request={request} language="en" target={null} local={!!snapshot} feed={current}
      onProject={noop} onBoard={noop} onCard={noop} onDiscuss={noop} onRun={noop} onQuestion={noop} onCheck={noop} /> : null;
  }
  onTestFinished(async () => {
    await act(async () => { root.unmount(); });
    hidden.mockRestore();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    localStorage.clear();
  });
  return {
    api, host, read: () => current, stored: () => JSON.stringify({ ...localStorage }),
    render: (view: View) => act(async () => {
      memberId = view.target?.expectedMemberId ?? 'reader';
      root.render(<Reader key={view.mount ?? 0} {...view} />);
    }),
    visible: (visible: boolean) => act(async () => {
      hidden.mockReturnValue(!visible);
      document.dispatchEvent(new Event('visibilitychange'));
    }),
  };
}

it('preserves the original recap through a card conversation and leaves new arrivals unread while it is open', async () => {
  const f = setup();
  const original = project([run]);
  const later = project([run, second]);
  await f.render({ snapshot: original, viewing: true, chatOpen: true });
  expect(f.read().fresh.has('local:one')).toBe(true);
  const marker = f.stored();
  await f.render({ snapshot: later, results: true, chatOpen: true });
  expect(f.read().unread).toBe(1);
  expect(f.stored()).toBe(marker);
  await f.render({ snapshot: later, viewing: true, chatOpen: true });
  expect(f.read().fresh).toEqual(new Set(['local:one', 'local:two']));
  await f.render({ snapshot: later, chatOpen: false });
  await f.render({ snapshot: later, viewing: true, chatOpen: true });
  expect(f.read().fresh.size).toBe(0);
});

it('counts same-title cards separately, excludes earlier attempts and reads only on a feed visit', async () => {
  const f = setup();
  const snapshot = project([run, second, { ...run, id: 'old', state: 'failed', startedAt: '2026-03-16T08:00:00Z' }]);
  await f.render({ snapshot, results: true });
  expect(f.read().items).toHaveLength(3);
  expect(f.read().items.find(item => item.sessionId === 'one')?.report).toBe('PRIVATE report from p');
  expect(f.read().unread).toBe(2);
  expect(localStorage.length).toBe(0);
  await f.render({ snapshot, viewing: true });
  expect(f.read().unread).toBe(0);
  expect(f.read().fresh.has('local:one')).toBe(true);
  expect(f.read().fresh.has('local:two')).toBe(true);
  expect(localStorage.length).toBe(1);
  expect(f.stored()).not.toContain('PRIVATE');
  await f.render({ snapshot });
  expect(f.read().fresh.size).toBe(0);
  expect(f.read().since).not.toBe('');
  await f.render({ snapshot, mount: 1 });
  expect(f.read().unread).toBe(0);
  expect(f.read().fresh.size).toBe(0);
});

it('remembers a result viewed with a check while the next visit is still loading its evidence', async () => {
  const f = setup();
  const snapshot = project();
  let reportId = 'initial';
  f.api.sessionRunEvidence.mockImplementation(async input => ({
    ...receipt(input), linkedQa: [{ reportId, startedAt, endedAt, linkedAt: endedAt, status: 'passed' as const,
      requestedUrl: 'https://example.test', viewportWidth: 800, viewportHeight: 600 }],
  }));
  await f.render({ snapshot, results: true });
  await f.render({ snapshot, viewing: true });
  expect(f.read().items[0]?.qaReportId).toBe('initial');
  await f.render({ snapshot, mount: 1 });
  expect(f.read().unread).toBe(0);
  reportId = 'new-check';
  await f.render({ snapshot, mount: 1, results: true });
  expect(f.read().unread).toBe(1);
});

it('isolates identical local run signatures by project, including after a remount', async () => {
  const f = setup();
  await f.render({ snapshot: project(), viewing: true });
  await f.render({ snapshot: project([run], 'other') });
  expect(f.read()).toMatchObject({ unread: 1, since: '' });
  await f.render({ snapshot: project(), mount: 1 });
  expect(f.read().unread).toBe(0);
  await f.render({ snapshot: project([run], 'other'), mount: 1 });
  expect(f.read().unread).toBe(1);
});

it('ignores a late evidence response after switching to a project with an identical run ID', async () => {
  const f = setup();
  let resolve!: (row: SessionRunEvidence) => void;
  f.api.sessionRunEvidence.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await f.render({ snapshot: project(), results: true });
  await f.render({ snapshot: project([run], 'other'), results: true });
  await act(async () => { resolve(receipt({ projectId: 'p', sessionId: 'one' })); });
  expect(f.read().items[0]?.report).toBe('PRIVATE report from other');
  expect(f.read().evidence.map(row => row.projectId)).toEqual(['other']);
  expect(localStorage.length).toBe(0);
});

it('keeps separate visit markers for two readers of the same workspace and project', async () => {
  const f = setup();
  const target = { workspaceId: 'workspace', projectId: 'remote', expectedMemberId: 'alice' };
  const other = { ...target, expectedMemberId: 'bob' };
  await f.render({ target });
  expect(f.read().unread).toBe(1);
  await f.render({ target, viewing: true });
  await f.render({ target: other });
  expect(f.read()).toMatchObject({ unread: 1, since: '' });
  await f.render({ target: other, viewing: true });
  expect(localStorage.length).toBe(2);
  expect(f.stored()).not.toContain('PRIVATE');
  await f.render({ target });
  expect(f.read().unread).toBe(0);
  expect(f.read().since).not.toBe('');
});

it('treats a process exit as new after reading its start, even with an identical timestamp', async () => {
  const f = setup();
  const snapshot = project([running]);
  await f.render({ snapshot });
  expect(f.read().unread).toBe(0);
  await f.render({ snapshot, viewing: true });
  await f.render({ snapshot });
  expect(f.read().fresh.size).toBe(0);
  await f.render({ snapshot: project([{ ...run, endedAt: startedAt }]) });
  expect(f.read().unread).toBe(1);
  expect(f.read().fresh).toEqual(new Set(['local:one']));
});

it('counts a live question but stores no question text or terminal data', async () => {
  const f = setup();
  const snapshot = project([running]);
  f.api.agentQuestions.mockResolvedValue([{ id: 'q', projectId: 'p', cardId: 'first', sessionId: 'one',
    cardTitle: 'PRIVATE duplicate', agentName: 'PRIVATE agent', question: 'PRIVATE question', askedAt: endedAt,
    sessionState: 'running', cardRevision: 1, currentRevision: 1, cardArchived: false, receivable: true,
    delivery: 'open', deliveredAt: null, deliveryNote: null, answerId: null, answer: null, answerSource: null, answeredAt: null }]);
  await f.render({ snapshot });
  expect(f.read().items[0]?.detail).toBe('PRIVATE question');
  expect(f.read().unread).toBe(1);
  await f.render({ snapshot, viewing: true });
  expect(f.stored()).not.toContain('PRIVATE');
  await f.render({ snapshot });
  expect(f.read().unread).toBe(0);
});

it('does not re-count read items while hidden and highlights only arrivals on return', async () => {
  const f = setup();
  await f.render({ snapshot: project(), viewing: true });
  const before = f.stored();
  await f.visible(false);
  expect(f.read().unread).toBe(0);
  await f.render({ snapshot: project([run, second]), viewing: true });
  expect(f.read().unread).toBe(1);
  expect(f.stored()).toBe(before);
  await f.visible(true);
  expect(f.read().unread).toBe(0);
  expect(f.read().fresh).toEqual(new Set(['local:two']));
  await f.render({ snapshot: project([run, second]), mount: 1 });
  expect(f.read().unread).toBe(0);
});

it('keeps the notice level on this device independently of visit state and project names', async () => {
  const f = setup();
  await f.render({ snapshot: project() });
  expect(f.read().pulse?.level).toBe('balanced');
  await act(async () => { f.read().pulse?.choose('quiet'); });
  expect(f.read().unread).toBe(1);
  expect(f.stored()).not.toContain('PRIVATE');
  await f.render({ snapshot: project([run], 'other'), mount: 2 });
  expect(f.read().pulse?.level).toBe('quiet');
  expect(f.read().since).toBe('');
});

it('never promotes a refreshed heartbeat to a missed team event', async () => {
  const f = setup();
  const target = { workspaceId: 'workspace', projectId: 'remote', expectedMemberId: 'alice' };
  const update = (updatedAt: string) => f.api.teamActiveMemberRuns.mockResolvedValue({
    observedAt: endedAt, truncated: false, runs: [{ runId: 'active', cardId: 'second', cardTitle: 'PRIVATE',
      actorId: 'worker', actorName: 'PRIVATE', state: 'running', updatedAt, stopRequestedAt: null }],
  });
  update('2026-03-16T08:39:57Z');
  await f.render({ target, viewing: true });
  expect(f.read().items.find(item => item.runId === 'active')?.state).toBe('running');
  update('2026-03-16T08:39:59Z');
  await f.render({ target, mount: 2 });
  expect(f.read().fresh.size).toBe(0);
  expect(f.stored()).not.toContain('PRIVATE');
});


it('keeps a completion outside the active filter unread across a restart', async () => {
  const f = setup();
  const request = { kind: 'active', question: 'What is running?' } as const;
  await f.render({ snapshot: project([running]), viewing: true, request });
  expect(f.host.querySelectorAll('.agent-entry')).toHaveLength(1);
  await f.render({ snapshot: project(), viewing: true, request });
  expect(f.host.querySelectorAll('.agent-entry')).toHaveLength(0);
  expect(f.read().unread).toBe(1);
  await f.render({ snapshot: project(), mount: 1 });
  expect(f.read().fresh).toEqual(new Set(['local:one']));
  await f.render({ snapshot: project(), mount: 1, viewing: true });
  expect(f.read().unread).toBe(0);
  await f.render({ snapshot: project(), mount: 2 });
  expect(f.read().fresh.size).toBe(0);
});

it('does not acknowledge the previous filter when a question changes with the snapshot', async () => {
  const f = setup();
  await f.render({ snapshot: project([]), viewing: true });
  await f.render({ snapshot: project([running, second]), viewing: true,
    request: { kind: 'active', question: 'Running?' } });
  expect(f.host.querySelectorAll('.agent-entry')).toHaveLength(1);
  await f.render({ snapshot: project([running, second]), mount: 1 });
  expect(f.read().fresh).toEqual(new Set(['local:two']));
});

it('acknowledges the next page of jobs only when it is opened', async () => {
  const f = setup();
  const ids = Array.from({ length: 25 }, (_, n) => 'id-' + n);
  const snapshot = project(ids.map(id => ({ ...run, cardId: id, id })));
  snapshot.cards = ids.map(id => ({ ...snapshot.cards[0]!, id }));
  await f.render({ snapshot, viewing: true });
  expect(f.host.querySelectorAll('.agent-entry')).toHaveLength(24);
  expect(f.read().unread).toBe(1);
  await f.render({ snapshot, mount: 1 });
  expect(f.read().unread).toBe(1);
  await f.render({ snapshot, mount: 1, viewing: true });
  await act(async () => { f.host.querySelector<HTMLButtonElement>('.agent-feed-more')!.click(); });
  expect(f.host.querySelectorAll('.agent-entry')).toHaveLength(25);
  await f.render({ snapshot, mount: 2 });
  expect(f.read().unread).toBe(0);
});

it('highlights a later passing check even while the failure remains the action target', async () => {
  const f = setup();
  const snapshot = project();
  let extra = false;
  f.api.sessionRunEvidence.mockImplementation(async input => ({
    ...receipt(input), linkedQa: (extra ? ['failed', 'passed'] as const : ['failed'] as const).map(status => ({
      reportId: status, status, startedAt, endedAt, linkedAt: endedAt, requestedUrl: 'https://example.test',
      viewportWidth: 800, viewportHeight: 600,
    })),
  }));
  await f.render({ snapshot, viewing: true });
  expect(f.read().items[0]?.qaReportId).toBe('failed');
  extra = true;
  await f.render({ snapshot, mount: 1, results: true });
  expect(f.read().items[0]?.qaReportId).toBe('failed');
  expect(f.read().unread).toBe(1);
  await f.render({ snapshot, mount: 1, viewing: true });
  await f.render({ snapshot, mount: 2, results: true });
  expect(f.read().unread).toBe(0);
  expect(f.stored()).not.toContain('PRIVATE');
});

it('counts a confirmed review move after a previously read success exactly once', async () => {
  const f = setup();
  const target = { workspaceId: 'w', projectId: 'remote', expectedMemberId: 'reader' };
  const page = await f.api.teamMemberRunEvents();
  await f.render({ target, viewing: true });
  const moved = page.events.map(event => ({ ...event,
    reviewMove: { movedAt: endedAt, afterGroupCheck: true, committedRevision: 7 } }));
  f.api.teamMemberRunEvents.mockResolvedValue({ events: moved });
  await f.render({ target, mount: 1 });
  expect(f.read().items[0]?.reviewMovedAt).toBe(new Date(endedAt).toISOString());
  expect(f.read().unread).toBe(1);
  await f.render({ target, mount: 1, viewing: true });
  await f.render({ target, mount: 2 });
  expect(f.read().unread).toBe(0);
  expect(f.stored()).not.toContain('PRIVATE');
});
