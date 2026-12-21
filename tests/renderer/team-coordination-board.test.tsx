// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BoardView } from '../../src/renderer/components/BoardView';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';
import type { HostedTeamMemberActivity } from '../../src/main/team-local-service';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamCoordinationLink } from '../../src/shared/team-coordination';
import type { Card, ProjectSnapshot } from '../../src/shared/types';

const projectId = 'coordination-project', workspaceId = 'workspace', memberId = 'member';
const stamp = '2026-01-01T10:00:00.000Z';
const cards: Card[] = ['requester', 'peer', 'independent'].map((id, position) => ({
  id, projectId, columnId: 'todo', title: id, priority: 'none', description: '', labels: [], position,
  archivedAt: null, createdAt: stamp, updatedAt: stamp, assigneeMemberId: null, wireframeRequired: false,
}));
const snapshot: ProjectSnapshot = {
  project: { id: projectId, name: 'Synthetic', path: '/synthetic', createdAt: stamp },
  columns: [{ id: 'todo', projectId, name: 'To Do', autoStart: false, position: 0, agentId: null, model: null, effort: null }],
  cards, agents: [], workflows: [], sessions: [], notes: [],
  queue: { projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
  runPause: { projectId, state: 'active', requestedAt: null, running: [] },
};

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  for (const id of [projectId, `team:${workspaceId}:${projectId}:${memberId}`]) {
    localStorage.removeItem('branchloom:board-layout:v1:' + encodeURIComponent(id));
  }
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function installBoard() {
  let links: Record<string, TeamCoordinationLink> = {
    requester: { id: 'group', openQuestions: 1, askedHere: 1 },
    peer: { id: 'group', openQuestions: 1, askedHere: 0 },
  };
  const hostedTeamMemberActivity = vi.fn(async (): Promise<HostedTeamMemberActivity> => ({
    ownerMemberId: 'owner', observedAt: stamp, truncated: false, runs: [], recent: [], coordinationByCard: links,
  }));
  const teamBoard = vi.fn(async (): Promise<CollaborativeTeamBoard> => ({
    projectName: 'Synthetic', observedAt: stamp, queueState: 'off', projectPauseState: 'active', truncated: false,
    columns: [{ id: 'todo', name: 'To Do' }], recentMemberRuns: [],
    cards: cards.map(({ id, title, columnId, priority }) => ({
      id, title, columnId, priority, runningSince: null, revision: 1, assigneeMemberId: null,
      plannedDueDate: null, completedAt: null, planningArea: null, nextStep: null, memberRun: null,
      ...(links[id] ? { coordination: links[id] } : {}),
    })),
  }));
  vi.stubGlobal('studio', {
    hostedTeamMemberActivity, teamBoard,
    teamWorkspace: async () => ({ member: { id: memberId, role: 'developer', displayName: 'Sam' },
      projects: [{ id: projectId, canManageTask: false, canStartAgent: false, canAcceptPlan: false }] }),
    teamMemberRunEvents: async () => ({ events: [], hasMore: false }),
    teamProjectMembers: async () => [], localTeamMemberActivity: async () => ({}),
    onTeamMemberWorkerEvent: () => () => undefined,
  });
  return { hostedTeamMemberActivity, teamBoard, setLinks: (next: typeof links) => { links = next; } };
}

function hint(layout: 'kanban' | 'table', id: string) {
  const item = host.querySelector(`${layout === 'kanban' ? '.board-card-wrap' : 'tr'}[data-card-id="${id}"]`);
  expect(item?.textContent).toContain(id);
  const marker = item!.querySelector('.team-question-hint');
  const descriptions = item!.querySelector('button')!.getAttribute('aria-describedby')?.split(' ') ?? [];
  if (marker) expect(marker.id).toBe('team-question-' + id);
  expect(descriptions.includes('team-question-' + id)).toBe(Boolean(marker));
  return marker?.textContent ?? null;
}

async function switchTo(label: string) {
  const button = [...host.querySelectorAll<HTMLButtonElement>('.board-layout-switch button')]
    .find((item) => item.textContent === label);
  await act(async () => { button!.click(); });
}

it.each(['host', 'member'] as const)('shows which card can answer in both %s layouts and clears on the next poll', async (role) => {
  const api = installBoard();
  await act(async () => {
    root.render(role === 'host' ? <BoardView snapshot={snapshot} mutate={(action) => action()} />
      : <RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic" onTeam={vi.fn()} />);
  });
  const read = role === 'host' ? api.hostedTeamMemberActivity : api.teamBoard;
  expect(read).toHaveBeenCalledOnce();
  for (const layout of ['kanban', 'table'] as const) {
    if (layout === 'table') await switchTo('Tabelle');
    expect(hint(layout, 'requester')).toBe('1 offene Frage · Antwort ausstehend');
    if (role === 'member' && layout === 'kanban') {
      expect(host.querySelector('[data-card-id="requester"]')?.textContent).toContain('Kein aktiver Lauf gemeldet');
    }
    expect(hint(layout, 'peer')).toBe('1 offene Frage · Antwort möglich');
    expect(hint(layout, 'independent')).toBeNull();
  }
  api.setLinks({ requester: { id: 'group', openQuestions: 2, askedHere: 1 },
    peer: { id: 'group', openQuestions: 2, askedHere: 1 } });
  await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
  expect(hint('table', 'requester')).toBe('2 offene Fragen · 1 selbst gestellt · 1 beantwortbar');
  expect(hint('table', 'peer')).toBe('2 offene Fragen · 1 selbst gestellt · 1 beantwortbar');
  expect(hint('table', 'independent')).toBeNull();
  api.setLinks({ requester: { id: 'group', openQuestions: 0, askedHere: 0 },
    peer: { id: 'group', openQuestions: 0, askedHere: 0 } });
  await act(async () => { await vi.advanceTimersByTimeAsync(2_999); });
  expect(hint('table', 'peer')).toContain('1 beantwortbar');
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(read).toHaveBeenCalledTimes(3);
  expect(hint('table', 'peer')).toBeNull();
  expect(host.querySelector('.team-question-hint')).toBeNull();
  await switchTo('Kanban');
  for (const card of cards) expect(hint('kanban', card.id)).toBeNull();
});

it('shows only the latest member report for the matching host card without inventing a local run', async () => {
  const api = installBoard();
  const member = { runId: 'live', cardId: 'peer', actorId: memberId, actorName: 'Sam',
    state: 'running' as const, updatedAt: stamp, stopRequestedAt: null };
  const base = { ownerMemberId: 'owner', observedAt: stamp, truncated: false, recent: [],
    coordinationByCard: { peer: { id: 'group', openQuestions: 1, askedHere: 0 } } };
  api.hostedTeamMemberActivity.mockResolvedValueOnce({ ...base, runs: [member,
    { ...member, actorName: 'Earlier', runId: 'old', updatedAt: '2026-01-01T09:00:00.000Z' }] });
  await act(async () => { root.render(<BoardView snapshot={snapshot} mutate={(action) => action()} />); });
  const peer = () => host.querySelector('[data-card-id="peer"]')!;
  expect(peer().textContent).toContain('Laufend gemeldet · Sam');
  expect(peer().textContent).not.toMatch(/Kein Agent zugewiesen|Earlier/);
  expect(peer().querySelector('button')?.getAttribute('aria-describedby')).toContain('board-card-agent-peer');
  expect(peer().querySelector('.task-card.is-running')).toBeNull();
  expect(host.querySelector('[data-card-id="independent"]')?.textContent).not.toContain('Sam');
  await switchTo('Tabelle');
  expect(peer().querySelector('.planner-table-report')?.textContent).toContain('Laufend gemeldet · Sam');
  expect(peer().querySelector('button')?.getAttribute('aria-describedby')).toContain('team-run-peer');
  expect(hint('table', 'peer')).toContain('Antwort möglich');
  api.hostedTeamMemberActivity.mockResolvedValueOnce({ ...base, observedAt: '2026-01-01T10:01:00.000Z', runs: [member] });
  await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
  expect(peer().textContent).toContain('Zustand ungewiss');
  expect(peer().textContent).not.toContain('Laufend gemeldet');
  api.hostedTeamMemberActivity.mockResolvedValueOnce({ ...base, runs: [{ ...member, stopRequestedAt: stamp }] });
  await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
  expect(peer().textContent).toContain('Stopp angefordert');
  await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
  expect(peer().querySelector('.planner-table-report')).toBeNull();
  expect(peer().querySelector('button')?.getAttribute('aria-describedby')).not.toContain('team-run-peer');
});

it('translates both roles in English and does not infer a role from old counts alone', async () => {
  const api = installBoard();
  await act(async () => { root.render(<BoardView snapshot={snapshot} language="en" mutate={(action) => action()} />); });
  for (const layout of ['kanban', 'table'] as const) {
    if (layout === 'table') await switchTo('Table');
    expect(hint(layout, 'requester')).toBe('1 open question · Awaiting reply');
    expect(hint(layout, 'peer')).toBe('1 open question · Can reply');
    expect(hint(layout, 'independent')).toBeNull();
  }
  api.setLinks({ requester: { id: 'group', openQuestions: 2 }, peer: { id: 'group', openQuestions: 2 } });
  await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
  expect(hint('table', 'requester')).toBe('2 open questions · Team-Memory');
  await switchTo('Kanban');
  expect(hint('kanban', 'peer')).toBe('2 open questions · Team-Memory');
});

it('drops member hints when the coordinator revokes access between polls', async () => {
  const api = installBoard();
  await act(async () => { root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
    projectName="Synthetic" onTeam={vi.fn()} />); });
  expect(hint('kanban', 'peer')).toContain('Antwort möglich');
  api.teamBoard.mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
  await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
  expect(api.teamBoard).toHaveBeenCalledTimes(2);
  expect(host.querySelector('.team-question-hint')).toBeNull();
  expect(host.querySelector('[data-card-id]')).toBeNull();
});

it.each(['host', 'member'] as const)('shows receipt details on the %s board without sending or acknowledging anything', async role => {
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  HTMLDialogElement.prototype.close ??= function () { this.open = false; };
  installBoard();
  const expectedMemberId = role === 'host' ? 'owner' : memberId;
  const peer = { id: 'peer', revision: 1, title: 'Field names', active: true, changed: false };
  const requester = { ...peer, id: 'requester', title: 'Purchase' };
  const question = { id: 'q', cardId: requester.id, runId: 'original', kind: 'question', replyTo: null,
    text: 'Which field?', createdAt: stamp };
  const answer = { id: 'a', cardId: peer.id, runId: 'other', kind: 'answer', replyTo: question.id,
    text: 'Use label.', createdAt: stamp, fetchedAt: null };
  const teamCoordination = vi.fn(async () => ({ workspaceId, projectId, cardId: peer.id, canManage: false,
    group: { id: 'group', revision: 1, stale: false, agreement: 'Agree on labels.', cards: [requester, peer],
      messages: [question, answer] } }));
  const start = vi.fn();
  Object.assign(window.studio, { teamCoordination, startDeviceManager: start, saveTeamCoordination: start });
  const team = { workspaceId, revisions: { requester: 1, peer: 1 } };
  await act(async () => {
    root.render(role === 'host' ? <BoardView snapshot={{ ...snapshot, team }} mutate={action => action()} />
      : <RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic" onTeam={vi.fn()} />);
  });
  expect(teamCoordination).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, cardId: peer.id, expectedMemberId });
  expect(document.querySelector('.board-exchange-pulse')).toBeNull();
  expect(host.textContent).not.toContain(question.text);
  const trigger = host.querySelector<HTMLButtonElement>('.exchange-trigger')!;
  await act(async () => { trigger.focus(); trigger.click(); });
  const sheet = document.querySelector<HTMLDialogElement>('.exchange-sheet')!;
  expect(sheet.open).toBe(true);
  expect(sheet.textContent).toContain('Agree on labels.');
  expect(sheet.textContent).toContain(question.text);
  expect(sheet.textContent).toContain(answer.text);
  expect(sheet.textContent).toContain('Abruf durch den fragenden Lauf ist noch nicht belegt');
  expect(sheet.textContent).toContain('Eine Antwort allein belegt keine Umsetzung.');
  expect(teamCoordination).toHaveBeenCalledOnce();
  await act(async () => { sheet.dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(document.querySelector('.exchange-sheet')).toBeNull();
  expect(start).not.toHaveBeenCalled();
});
