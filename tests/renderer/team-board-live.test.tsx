// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';
import type { TeamBoardWatchEvent } from '../../src/shared/team-board-watch';

vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({ TeamCardDraftEditor: () => null }));

const uuid = (end: number) => `00000000-0000-4000-8000-${String(end).padStart(12, '0')}`;
const workspaceId = uuid(1), projectId = uuid(2), me = uuid(3), todo = uuid(4), done = uuid(5), cardId = uuid(6);
const boardWith = (columnId: string) => ({ projectName: 'Synthetic app', observedAt: '2026-12-22T10:00:00.000Z', queueState: 'off',
  projectPauseState: 'active', truncated: false, totalCards: 1,
  columns: [{ id: todo, name: 'To do', startsAgent: false }, { id: done, name: 'Fertig', startsAgent: false }],
  cards: [{ id: cardId, columnId, title: 'Getränk ausgeben', priority: 'none', runningSince: null, revision: 0, assigneeMemberId: null }] });

let host: HTMLElement, root: Root;
let board: ReturnType<typeof boardWith>;
let listeners: Set<(event: TeamBoardWatchEvent) => void>;
let hidden = false;
const read = vi.fn();
const start = vi.fn();
const stop = vi.fn();
const saved = Object.getOwnPropertyDescriptor(window, 'studio');

beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  HTMLDialogElement.prototype.close ??= function () { this.open = false; };
  board = boardWith(todo);
  listeners = new Set();
  hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  read.mockReset().mockImplementation(async () => board);
  start.mockReset().mockResolvedValue(undefined);
  stop.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamBoard: read, startTeamBoardWatch: start, stopTeamBoardWatch: stop,
    onTeamBoardEvent: (listener: (event: TeamBoardWatchEvent) => void) => { listeners.add(listener); return () => listeners.delete(listener); },
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: me, displayName: 'Sam', role: 'admin' }, projects: [{ id: projectId,
      name: 'Synthetic app', canEditDraft: true, canManageTask: true, canStartAgent: false, canShareResult: false,
      canProposePlan: true, canAcceptPlan: true }] }),
    teamProjectMembers: vi.fn().mockResolvedValue([]), teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [], hasMore: false }),
    pendingTeamCardCreate: vi.fn().mockResolvedValue(null), localTeamMemberActivity: vi.fn().mockResolvedValue({}),
    pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ items: [], truncated: false }),
    teamCardPlanningRequests: vi.fn().mockResolvedValue([]), agents: vi.fn().mockResolvedValue([]),
    teamMemberCheckout: vi.fn().mockResolvedValue(null), teamMemberRunForCard: vi.fn().mockResolvedValue(null),
    pendingTeamMemberReportForCard: vi.fn().mockResolvedValue(null), teamMemberRunCollisions: vi.fn().mockResolvedValue(null),
    previewTeamMemberResult: vi.fn().mockResolvedValue(null), pendingTeamMemberResultShare: vi.fn().mockResolvedValue(null),
    checkTeamMemberResultShareReceipt: vi.fn().mockResolvedValue(null), teamConnections: vi.fn().mockResolvedValue([]),
    teamWhiteboard: vi.fn().mockResolvedValue({ projectId, revision: 0, nodes: [], edges: [] }),
    onTeamMemberWorkerEvent: vi.fn().mockReturnValue(() => undefined),
  } });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); localStorage.clear(); vi.useRealTimers();
  Reflect.deleteProperty(document, 'hidden');
  if (saved) Object.defineProperty(window, 'studio', saved); else Reflect.deleteProperty(window, 'studio');
});

const show = () => act(async () => root.render(
  <RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />));
const watchId = () => start.mock.calls.at(-1)![0].watchId as string;
const tell = (type: TeamBoardWatchEvent['type'], id = watchId()) => act(async () => { for (const item of listeners) item({ watchId: id, type }); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const column = (id: string) => host.querySelector<HTMLElement>(`[data-column-id="${id}"]`)!.textContent;

it('shows a colleague moving a card as soon as the host reports it', async () => {
  await show();
  expect(start).toHaveBeenCalledExactlyOnceWith({ watchId: expect.any(String), workspaceId, projectId });
  await tell('connected');
  board = boardWith(done);
  await tell('changed');
  expect(column(done)).toContain('Getränk ausgeben');
  expect(column(todo)).not.toContain('Getränk ausgeben');
});

it('reads once on every new connection, then only every fifteen seconds', async () => {
  await show();
  expect(read).toHaveBeenCalledTimes(1);
  await tell('connected');
  expect(read).toHaveBeenCalledTimes(2);
  await wait(14_000);
  expect(read).toHaveBeenCalledTimes(2);
  await wait(4_000);
  expect(read).toHaveBeenCalledTimes(3);
});

it('keeps asking every three seconds without a connection and again after losing it', async () => {
  await show();
  await wait(6_000);
  expect(read).toHaveBeenCalledTimes(3);
  await tell('connected');
  read.mockClear();
  await tell('disconnected');
  expect(read).toHaveBeenCalledTimes(1);
  await wait(6_000);
  expect(read).toHaveBeenCalledTimes(3);
});

it('works like before with an app shell that has no such connection', async () => {
  Object.assign(window.studio, { startTeamBoardWatch: undefined, onTeamBoardEvent: undefined });
  await show();
  await wait(6_000);
  expect(read).toHaveBeenCalledTimes(3);
});

it('keeps asking when the connection cannot be opened at all', async () => {
  start.mockRejectedValue(new Error('Invalid team board watch.'));
  await show();
  await wait(6_000);
  expect(read).toHaveBeenCalledTimes(3);
});

it('waits for a running read and then reads exactly once more', async () => {
  await show();
  await tell('connected');
  let release!: () => void;
  read.mockClear();
  read.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve(boardWith(todo)); }));
  await tell('changed');
  board = boardWith(done);
  await tell('changed');
  await tell('changed');
  await wait(500);
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => release());
  await wait(500);
  expect(read).toHaveBeenCalledTimes(2);
  expect(column(done)).toContain('Getränk ausgeben');
});

it('stays quiet in a hidden window and reads when it is shown again', async () => {
  await show();
  await tell('connected');
  read.mockClear();
  hidden = true;
  await tell('changed');
  await wait(60_000);
  expect(read).not.toHaveBeenCalled();
  board = boardWith(done);
  hidden = false;
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(read).toHaveBeenCalledTimes(1);
  expect(column(done)).toContain('Getränk ausgeben');
});

it('returns to regular reads at once when this device goes offline', async () => {
  await show();
  await tell('connected');
  read.mockClear();
  await act(async () => { window.dispatchEvent(new Event('offline')); });
  expect(read).toHaveBeenCalledTimes(1);
  await wait(3_000);
  expect(read).toHaveBeenCalledTimes(2);
});

it('ignores other boards and closes its own connection when the board is left', async () => {
  await show();
  const id = watchId();
  await tell('connected');
  read.mockClear();
  await tell('changed', uuid(99));
  expect(read).not.toHaveBeenCalled();
  await act(async () => root.render(<p>Other view</p>));
  expect(stop).toHaveBeenCalledExactlyOnceWith(id);
  expect(listeners.size).toBe(0);
  await wait(60_000);
  expect(read).not.toHaveBeenCalled();
});

it('keeps its control read after the clock of this device was set back', async () => {
  await show();
  await tell('connected');
  read.mockClear();
  vi.setSystemTime(Date.now() - 3_600_000);
  await wait(3_000);
  expect(read).toHaveBeenCalledTimes(1);
});
