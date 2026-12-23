// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { TEAM_RUN_READY, TEAM_RUN_WAITING, type TeamRunDependency } from '../../src/shared/team-run-gate';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';
import { memberAgentPreferenceKey } from '../../src/renderer/member-agent-preference';
import { ManagerRunOrder, TeamRunDependencies } from '../../src/renderer/components/TeamRunDependencies';
import { TeamWorkspaceView } from '../../src/renderer/components/TeamWorkspaceView';

// Keep the real board, agent setup, navigation, permission checks and manager order panel.
vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({ TeamCardDraftEditor: () => null }));
vi.mock('../../src/renderer/components/TeamProjectDiscussion', () => ({ TeamProjectDiscussion: () => null }));
vi.mock('../../src/renderer/components/TeamManagerSettingsPanel', () => ({ TeamManagerSettingsPanel: () => null }));
vi.mock('../../src/renderer/components/TeamManagerActivity', () => ({ TeamManagerActivity: () => null }));

type Card = CollaborativeTeamBoard['cards'][number];
const id = (n: number) => `10000${n}00-0000-4000-8000-000000000000`;
const scope = { projectId: id(1), workspaceId: id(2) };
const columnId = id(3), memberId = id(4), agentId = id(5);
const stamp = '2026-03-04T10:00:00.000Z';

function card(key: number, title: string, dependencies: TeamRunDependency[] = []): Card {
  const cardId = id(key);
  return { id: cardId, title, columnId, priority: 'none', runningSince: null, revision: 3, assigneeMemberId: null,
    plannedDueDate: null, completedAt: null, planningArea: null, nextStep: null, memberRun: null,
    ...(dependencies.length ? { runGate: { cardId, canStart: dependencies.every(dep => dep.status !== 'blocked'), dependencies } } : {}) };
}
const parent = card(6, 'Inventar');
const waiting: TeamRunDependency = { prerequisiteCardId: parent.id, source: 'whiteboard',
  status: 'blocked', detail: TEAM_RUN_WAITING.question, runId: null };
const ready: TeamRunDependency = { ...waiting, status: 'member', detail: TEAM_RUN_READY.member, runId: id(9) };
const child = card(7, 'Shop', [waiting]);
const released = card(7, 'Shop', [ready]);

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
  await act(async () => root.unmount());
  host.remove();
  localStorage.removeItem('branchloom:board-layout:v1:' + encodeURIComponent(`team:${scope.workspaceId}:${scope.projectId}:${memberId}`));
  localStorage.removeItem(memberAgentPreferenceKey(scope.workspaceId, scope.projectId, memberId));
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function install(cards: Card[], canManageAgreement = false) {
  const board: CollaborativeTeamBoard = { projectName: 'Katalog', observedAt: stamp, queueState: 'off', projectPauseState: 'active',
    truncated: false, columns: [{ id: columnId, name: 'Offen', startsAgent: false }], recentMemberRuns: [], cards };
  const member = { id: memberId, displayName: 'Ada', role: canManageAgreement ? 'admin' : 'developer', roleRevision: 0, projectAccess: 'edit',
    canEditDraft: false, canManageTask: false, canStartAgent: true };
  const project = { id: scope.projectId, name: board.projectName, canEditDraft: false, canStartAgent: true,
    canManageTask: false, canAcceptPlan: canManageAgreement, canProposePlan: false, canShareResult: false };
  const api = {
    teamBoard: vi.fn().mockResolvedValue(board),
    teamWorkspace: vi.fn().mockResolvedValue({ member, workspaceName: 'Team', projects: [project] }),
    teamProjectMembers: vi.fn().mockResolvedValue([member]),
    teamProjectPresence: vi.fn().mockResolvedValue([]),
    teamWhiteboard: vi.fn().mockResolvedValue({ projectId: project.id, revision: 0, nodes: [], edges: [] }),
    teamCardPlanningRequests: vi.fn().mockResolvedValue([]),
    teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [], hasMore: false }),
    teamMemberRunForCard: vi.fn().mockResolvedValue(null),
    pendingTeamMemberReportForCard: vi.fn().mockResolvedValue(null),
    localTeamMemberActivity: vi.fn().mockResolvedValue({}),
    onTeamMemberWorkerEvent: vi.fn(() => () => undefined),
    teamAgentSetup: vi.fn().mockResolvedValue({ kind: 'commit', revision: 1, commit: 'a'.repeat(40),
      localCommit: 'a'.repeat(40), canManage: false, checkoutPath: 'synthetic', ready: true }),
    agents: vi.fn().mockResolvedValue([{ id: agentId, name: 'Local', kind: 'codex', command: 'codex', args: [],
      model: null, enabled: true }]),
    locateAgents: vi.fn().mockResolvedValue([{ profileId: agentId, kind: 'codex', command: 'codex',
      available: true, status: 'found', version: null }]),
    startTeamMemberAgent: vi.fn().mockResolvedValue({ runId: id(8), state: 'succeeded', exitCode: 0, reportConfirmed: true }),
  };
  vi.stubGlobal('studio', api);
  return { board, api };
}

const click = (element: HTMLElement) => act(async () => element.click());
const button = (selector: string) => host.querySelector<HTMLButtonElement>(selector)!;
const start = () => button('.remote-member-worker-actions button.primary-button');
const pollBoard = () => act(async () => { await vi.advanceTimersByTimeAsync(3000); });

async function chooseAgent() {
  const select = host.querySelector<HTMLSelectElement>('.remote-member-worker-agent select')!;
  expect(select.value).toBe('');
  expect(start().disabled).toBe(true);
  await act(async () => {
    select.value = agentId;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(select.value).toBe(agentId);
}

it.each(['Kanban', 'Tabelle'])('prevents a worker start in %s until the current prerequisite is released and rechecks on refresh', async layout => {
  const { board, api } = install([parent, child]);
  await act(async () => root.render(<RemoteTeamBoardView {...scope} projectName={board.projectName} onTeam={vi.fn()} />));
  const tile = button(`[data-card-id="${child.id}"] .task-card`);
  expect(tile.textContent).toContain('Wartet auf „Inventar“');
  expect(tile.getAttribute('aria-describedby')?.split(' ')).toContain('board-card-waits-' + child.id);
  if (layout === 'Tabelle') {
    await click([...host.querySelectorAll<HTMLButtonElement>('.board-layout-switch button')].find(item => item.textContent === layout)!);
    await click(button(`tr[data-card-id="${child.id}"] .team-planner-table-task button`));
  } else await click(tile);
  await chooseAgent();
  expect(api.locateAgents).toHaveBeenCalledWith({ profileIds: [agentId], refresh: false });
  expect(host.querySelector('.card-waits-list')?.textContent).toContain(TEAM_RUN_WAITING.question);
  expect(start().disabled).toBe(true);
  await click(start());
  expect(api.startTeamMemberAgent).not.toHaveBeenCalled();

  api.teamBoard.mockResolvedValue({ ...board, cards: [parent, released] });
  await pollBoard();
  expect(start().disabled).toBe(false);
  expect(host.querySelector('.card-waits-list')?.textContent).toContain('Lauf #' + ready.runId!.slice(0, 8));
  expect(host.querySelector('.card-waits-line')?.textContent).toBe('Frei, Vorgänger erledigt');
  expect(api.startTeamMemberAgent).not.toHaveBeenCalled();

  api.teamBoard.mockResolvedValue(board);
  await pollBoard();
  expect(start().disabled).toBe(true);
  await click(start());
  expect(api.startTeamMemberAgent).not.toHaveBeenCalled();
  api.teamBoard.mockResolvedValue({ ...board, cards: [parent, released] });
  await pollBoard();
  await click(start());
  expect(api.startTeamMemberAgent).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedRevision: child.revision,
    cardId: child.id, expectedMemberId: memberId, agentId });
});

it.each(['Kanban', 'Tabelle'])('links a filtered-out prerequisite in %s, preserving the accessible blocker and question hints', async layout => {
  const { board, api } = install([{ ...child, coordination: { id: id(8), openQuestions: 1, askedHere: 0 } }, parent]);
  await act(async () => root.render(<RemoteTeamBoardView {...scope} projectName={board.projectName} onTeam={vi.fn()} />));
  if (layout === 'Tabelle')
    await click([...host.querySelectorAll<HTMLButtonElement>('.board-layout-switch button')].find(item => item.textContent === layout)!);
  const search = host.querySelector<HTMLInputElement>('input[aria-label="Karten suchen"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, child.title);
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(host.querySelector(`[data-card-id="${parent.id}"]`)).toBeNull();
  const opener = button(`[data-card-id="${child.id}"] ${layout === 'Tabelle' ? '.team-planner-table-task button' : '.task-card'}`);
  expect(opener.textContent).toContain('Wartet auf „' + parent.title + '“');
  const hints = opener.getAttribute('aria-describedby')?.split(' ') ?? [];
  expect(hints).toEqual(expect.arrayContaining(['board-card-waits-' + child.id, 'team-question-' + child.id]));
  for (const hint of hints) expect(document.getElementById(hint)?.textContent).toBeTruthy();
  await click(opener);
  const link = button('.card-waits-list button');
  expect(link.textContent).toBe(parent.title);
  expect(host.querySelector('.card-waits-list')?.textContent).toContain('Whiteboard');
  link.focus();
  expect(document.activeElement).toBe(link);
  await click(link);
  expect(host.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Karte ' + parent.title);
  expect(api.teamMemberRunForCard).toHaveBeenLastCalledWith({ ...scope, cardId: parent.id });
  expect(host.querySelector('.card-waits-list')).toBeNull();
  await chooseAgent();
  expect(start().disabled).toBe(false);
  expect(api.startTeamMemberAgent).not.toHaveBeenCalled();
});

it('keeps unsaved team agreements in place until the member confirms leaving for the prerequisite', async () => {
  const { board, api } = install([parent, child], true);
  const save = vi.fn();
  Object.assign(api, {
    pendingTeamCardCreate: vi.fn().mockResolvedValue(null),
    teamCoordination: vi.fn(async ({ cardId }: { cardId: string }) => ({ ...scope, cardId, canManage: true, group: null })),
    saveTeamCoordination: save,
  });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await act(async () => root.render(<RemoteTeamBoardView {...scope} projectName={board.projectName}
    focusCardId={child.id} onTeam={vi.fn()} />));
  await click(host.querySelector('.team-coordination summary')!);
  await click(button('.team-coordination-actions .secondary-button'));
  const editor = () => host.querySelector<HTMLTextAreaElement>('.team-coordination-editor textarea');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(editor(), 'Unfinished agreement');
    editor()!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(button('.card-waits-list button'));
  expect(confirm).toHaveBeenCalledOnce();
  expect(editor()?.value).toBe('Unfinished agreement');
  expect(host.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Karte ' + child.title);
  confirm.mockReturnValue(true);
  await click(button('.card-waits-list button'));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(editor()).toBeNull();
  expect(host.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Karte ' + parent.title);
  expect(save).not.toHaveBeenCalled();
  expect(api.startTeamMemberAgent).not.toHaveBeenCalled();
});

it('removes links and start permission from a cached board until the current team read succeeds', async () => {
  const { board, api } = install([parent, released]);
  await act(async () => root.render(<RemoteTeamBoardView {...scope} projectName={board.projectName}
    focusCardId={child.id} onTeam={vi.fn()} />));
  await chooseAgent();
  expect(start().disabled).toBe(false);
  expect(button('.card-waits-list button').textContent).toBe(parent.title);
  api.teamBoard.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await pollBoard();
  expect(host.querySelector('.card-waits')?.textContent).toContain('Letzter bekannter Stand.');
  expect(host.querySelector('.card-waits-list button')).toBeNull();
  expect(start().disabled).toBe(true);
  await click(start());
  expect(api.startTeamMemberAgent).not.toHaveBeenCalled();
  api.teamBoard.mockResolvedValue({ ...board, cards: [parent, child] });
  await pollBoard();
  expect(button('.card-waits-list button').textContent).toBe(parent.title);
  expect(start().disabled).toBe(true);
  expect(host.querySelector('.card-waits-list')?.textContent).toContain(TEAM_RUN_WAITING.question);
});

it('shows only a short reference when a prerequisite is outside the board page and does not invent a link', async () => {
  const open = vi.fn();
  await act(async () => root.render(<TeamRunDependencies card={child} cards={[child]} onOpenCard={open} />));
  expect(host.textContent).toContain('#' + parent.id.slice(0, 6));
  expect(host.textContent).not.toContain(parent.title);
  expect(host.querySelector('button')).toBeNull();
  expect(open).not.toHaveBeenCalled();
});

it('shows the full board order in Manager, prioritizes blockers and opens either end of each directed relation', async () => {
  const finished = { ...card(8, 'Abgeschlossen', [waiting]), completedAt: stamp };
  const other = card(0, 'Import', [ready]);
  const { api, board } = install([other, parent, finished, child]);
  const open = vi.fn();
  await act(async () => root.render(<TeamWorkspaceView {...scope} area="team" projectName={board.projectName} onOpenCard={open} />));
  await click(button('button[data-area="manager"]'));
  const order = host.querySelector<HTMLDetailsElement>('.team-run-order')!;
  expect(order.querySelector('summary')?.textContent).toContain('1 Karte wartet');
  await click(order.querySelector('summary')!);
  expect(order.open).toBe(true);
  expect(order.textContent).not.toContain(finished.title);
  expect([...order.querySelectorAll('.team-run-child button')].map(item => item.textContent)).toEqual([child.title, other.title]);
  await click(button('.team-run-order .team-run-links button'));
  await click(button('.team-run-order .team-run-child button'));
  expect(open.mock.calls).toEqual([[parent.id], [child.id]]);
  expect(api.startTeamMemberAgent).not.toHaveBeenCalled();
});

it('expands additional dependencies and marks offline data as the last known state', async () => {
  const cards = [parent, ...[0, 1, 2, 3, 4].map(key => card(key, 'Aufgabe ' + key, [waiting]))];
  await act(async () => root.render(<ManagerRunOrder cards={cards} offline />));
  expect(host.querySelector('.team-run-order summary')?.textContent).toContain('Letzter Stand');
  expect(host.querySelectorAll('.team-run-child')).toHaveLength(4);
  await click(host.querySelector('.team-run-order summary')!);
  await click(button('.team-run-order > button'));
  expect(host.querySelectorAll('.team-run-child')).toHaveLength(5);
  expect(host.querySelector('.team-run-links button')).toBeNull();
  expect(host.querySelector('.team-run-child button')).toBeNull();
});
