// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';

vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({ TeamCardDraftEditor: () => null }));

const uuid = (end: number) => `00000000-0000-4000-8000-${String(end).padStart(12, '0')}`;
const workspaceId = uuid(1), projectId = uuid(2), me = uuid(3), todo = uuid(4), done = uuid(5);
const card = (index: number, columnId = todo) => ({ id: uuid(1000 + index), columnId, title: 'Karte ' + index, priority: 'none',
  runningSince: null, revision: 0, assigneeMemberId: null });
const boardOf = (count: number) => ({ projectName: 'Synthetic app', observedAt: '2026-12-22T10:00:00.000Z', queueState: 'off',
  projectPauseState: 'active', truncated: false, totalCards: count,
  columns: [{ id: todo, name: 'To do', startsAgent: false }, { id: done, name: 'Fertig', startsAgent: false }],
  cards: Array.from({ length: count }, (_, index) => card(index)) });
let host: HTMLElement, root: Root;
let board: ReturnType<typeof boardOf> & { totalCards?: number };
const saved = Object.getOwnPropertyDescriptor(window, 'studio');

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  HTMLDialogElement.prototype.close ??= function () { this.open = false; };
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamBoard: vi.fn(async () => board),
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
  await act(async () => root.unmount()); host.remove(); localStorage.clear();
  if (saved) Object.defineProperty(window, 'studio', saved); else Reflect.deleteProperty(window, 'studio');
});

const show = (props: Partial<React.ComponentProps<typeof RemoteTeamBoardView>> = {}) => act(async () => root.render(
  <RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} {...props} />));
const lane = (id: string) => host.querySelector<HTMLElement>(`[data-column-id="${id}"]`)!;
const rows = (id = todo) => lane(id).querySelectorAll('.board-card-wrap');
const head = () => host.querySelector('.board-project-identity')!.textContent;

it.each([199, 200, 201, 300])('counts all %i cards and opens the column with the first 60', async count => {
  board = boardOf(count);
  await show();
  expect(head()).toContain(`· ${count} Karten ·`);
  expect(lane(todo).querySelector('.count-pill')!.textContent).toBe(String(count));
  expect(rows()).toHaveLength(60);
  expect(lane(todo).textContent).toContain(`60 von ${count} Karten`);
  expect(host.querySelector('.remote-team-board-limit')).toBeNull();
});

it('searches cards outside the loaded rows and counts the hits', async () => {
  board = boardOf(300);
  await show();
  expect(host.textContent).not.toContain('Karte 287');
  await act(async () => {
    const input = host.querySelector<HTMLInputElement>('.board-search input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Karte 287');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(rows()).toHaveLength(1);
  expect(lane(todo).querySelector('.count-pill')!.textContent).toBe('1');
  expect(lane(todo).querySelector('.column-more')).toBeNull();
});

it('opens a linked card far down and shows its place in the column', async () => {
  board = boardOf(300);
  await show({ focusCardId: card(250).id, focusToken: 1 });
  expect(host.querySelector('.remote-team-card-detail')!.textContent).toContain('Karte 250');
  expect(lane(todo).querySelector('.task-card[aria-pressed="true"]')!.textContent).toContain('Karte 250');
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Karte schließen"]')!.click());
  expect(rows()).toHaveLength(300);
});

it('shows a moved card at the end of a long column and keeps the keyboard on it', async () => {
  board = boardOf(100);
  board.cards.push(card(500, done));
  window.studio.moveTeamCard = vi.fn(async () => {
    board = { ...board, cards: [...board.cards.slice(0, -1), { ...card(500), revision: 1 }] };
    return { cardId: card(500).id, columnId: todo, revision: 1, agentLaunch: null } as never;
  });
  await show();
  const source = lane(done).querySelector<HTMLButtonElement>('.task-card')!;
  await act(async () => { source.focus(); source.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true })); });
  await act(async () => {
    const select = host.querySelector<HTMLSelectElement>('.team-move-choice select')!;
    select.value = todo; select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => host.querySelector<HTMLButtonElement>('.team-move-choice button[type=submit]')!.click());
  expect(window.studio.moveTeamCard).toHaveBeenCalledOnce();
  expect(document.activeElement?.closest<HTMLElement>('[data-card-id]')?.dataset.cardId).toBe(card(500).id);
  expect(rows()).toHaveLength(101);
});

it('says how many cards are missing only when the server did not send all', async () => {
  board = { ...boardOf(200), truncated: true, totalCards: 1250 };
  await show();
  expect(head()).toContain('· 1250 Karten ·');
  expect(host.querySelector('.remote-team-board-limit')!.textContent).toContain('Geladen sind 200 von 1250 Karten.');
  const table = [...host.querySelectorAll<HTMLButtonElement>('.board-filters button')].find(item => item.textContent === 'Tabelle')!;
  await act(async () => table.click());
  expect(host.querySelectorAll('tr[data-card-id]')).toHaveLength(200);
  expect(host.textContent!.split('Geladen sind 200 von 1250 Karten.')).toHaveLength(2);
});

it('names the first cards of an older server without inventing a total', async () => {
  board = { ...boardOf(200), truncated: true, totalCards: undefined as never };
  await show();
  expect(head()).toContain('· 200+ Karten ·');
  expect(host.querySelector('.remote-team-board-limit')!.textContent).toContain('nur die ersten 200 Karten');
});
