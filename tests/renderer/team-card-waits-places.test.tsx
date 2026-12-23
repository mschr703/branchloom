// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';
import { TEAM_RUN_READY, TEAM_RUN_WAITING, type TeamRunDependency } from '../../src/shared/team-run-gate';

vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({ TeamCardDraftEditor: () => null }));

type Card = CollaborativeTeamBoard['cards'][number];
const id = (n: number) => `10000${n}00-0000-4000-8000-000000000000`;
const scope = { projectId: id(1), workspaceId: id(2) };
const plan = id(3), done = id(4), memberId = id(5), menuId = id(6), orderId = id(7), payId = id(8);
const stamp = '2026-03-04T10:00:00.000Z';
const waiting: TeamRunDependency = { prerequisiteCardId: menuId, source: 'manual', status: 'blocked', detail: TEAM_RUN_WAITING.missing, runId: null };
const byHand: TeamRunDependency = { ...waiting, hand: { releasedAt: null } };
const released: TeamRunDependency = { ...waiting, status: 'released', detail: TEAM_RUN_READY.released, waits: TEAM_RUN_WAITING.missing, hand: { releasedAt: stamp, by: memberId } };
const card = (cardId: string, title: string, dependencies: TeamRunDependency[] = [], more: Partial<Card> = {}): Card => ({ id: cardId, title, columnId: plan, priority: 'none', runningSince: null, revision: 3,
  assigneeMemberId: null, plannedDueDate: null, completedAt: null, planningArea: null, nextStep: null, memberRun: null,
  ...(dependencies.length ? { runGate: { cardId, canStart: dependencies.every(item => item.status !== 'blocked'), dependencies } } : {}), ...more });
const menu = card(menuId, 'Speisekarte', [], { columnId: done, completedAt: stamp }), pay = card(payId, 'Bezahlung');

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let references: { id: string; title: string; columnName: string; stamp: string }[];
beforeEach(() => {
  references = [];
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); localStorage.clear();
  vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals();
});

async function open(cards: Card[], role: 'admin' | 'developer' = 'admin', less: { canManageTask?: false; canAcceptPlan?: false; archived?: true } = {}) {
  const decides = role === 'admin';
  const board = (list: Card[]): CollaborativeTeamBoard => ({ projectName: 'Beispielprojekt', observedAt: stamp, queueState: 'off', projectPauseState: 'active', truncated: false, supportsCardReleases: true,
    columns: [{ id: plan, name: 'Geplant', startsAgent: false }, { id: done, name: 'Erledigt', startsAgent: false }], recentMemberRuns: [], cards: list });
  const member = { id: memberId, displayName: 'Ada', role, roleRevision: 0, projectAccess: 'edit', canEditDraft: false, canManageTask: decides, canStartAgent: false };
  const api = {
    teamBoard: vi.fn().mockResolvedValue(board(cards)),
    teamWorkspace: vi.fn().mockResolvedValue({ member, workspaceName: 'Team', projects: [{ id: scope.projectId, name: 'Beispielprojekt', canEditDraft: false, canStartAgent: false,
      canManageTask: decides, canAcceptPlan: decides, canProposePlan: true, canShareResult: false, ...less }] }),
    teamProjectMembers: vi.fn().mockResolvedValue([member]), teamProjectPresence: vi.fn().mockResolvedValue([]),
    teamWhiteboard: vi.fn().mockResolvedValue({ projectId: scope.projectId, revision: 0, nodes: [], edges: [] }),
    pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ items: [], truncated: false }), teamCardPlanningRequests: vi.fn().mockResolvedValue([]),
    teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [], hasMore: false }), teamMemberRunForCard: vi.fn().mockResolvedValue(null),
    pendingTeamMemberReportForCard: vi.fn().mockResolvedValue(null), pendingTeamCardCreate: vi.fn().mockResolvedValue(null), localTeamMemberActivity: vi.fn().mockResolvedValue({}),
    onTeamMemberWorkerEvent: vi.fn(() => () => undefined), agents: vi.fn().mockResolvedValue([]),
    teamCardReferences: vi.fn(async () => ({ projectId: scope.projectId, items: references })),
    changeTeamRunOrder: vi.fn().mockResolvedValue({}), releaseTeamCards: vi.fn().mockResolvedValue({}),
  };
  vi.stubGlobal('studio', api);
  await act(async () => root.render(<RemoteTeamBoardView {...scope} projectName="Beispielprojekt" onTeam={vi.fn()} />));
  return { api, refresh: async (list: Card[]) => { api.teamBoard.mockResolvedValue(board(list)); await act(async () => { await vi.advanceTimersByTimeAsync(3000); }); } };
}
const click = (element: HTMLElement | null | undefined) => act(async () => element!.click());
const named = (label: string, within: ParentNode = document) => [...within.querySelectorAll('button')].find(item => item.textContent!.trim() === label || item.getAttribute('aria-label') === label);
const tile = (cardId: string) => host.querySelector<HTMLButtonElement>(`[data-card-id="${cardId}"] .task-card, tr[data-card-id="${cardId}"] .team-planner-table-task button`)!;
const table = () => click([...host.querySelectorAll<HTMLButtonElement>('.board-layout-switch button')].find(item => item.textContent === 'Tabelle'));
const details = () => host.querySelector<HTMLElement>('.remote-team-card-detail');

it.each(['Kanban', 'Tabelle'])('says on the card in %s what it waits for, and tells it to a screen reader', async layout => {
  const { refresh } = await open([card(orderId, 'Bestellung', [waiting]), { ...menu, completedAt: null, columnId: plan }]);
  if (layout === 'Tabelle') await table();
  const hint = () => tile(orderId).getAttribute('aria-describedby')?.split(' ').map(item => document.getElementById(item)?.textContent) ?? [];
  expect(tile(orderId).textContent).toContain('Wartet auf „Speisekarte“');
  expect(hint()).toEqual(['Wartet auf „Speisekarte“']);
  await refresh([card(orderId, 'Bestellung', [byHand]), menu]);
  expect(hint()).toEqual(['Freigabe offen: „Speisekarte“ ist erledigt']);
  await refresh([card(orderId, 'Bestellung', [released]), menu]);
  expect(hint()).toEqual(['Frei, Vorgänger erledigt']);
  expect(tile(menuId).getAttribute('aria-describedby')).toBeNull();
});

it.each(['Kanban', 'Tabelle'])('keeps the mark of a reference in %s, which waits for nothing and is never done', async layout => {
  references = [{ id: menuId, title: 'Speisekarte', columnName: 'Erledigt', stamp }];
  await open([card(orderId, 'Bestellung', [waiting]), { ...menu, completedAt: null }]);
  if (layout === 'Tabelle') await table();
  expect(tile(menuId).querySelector('.card-reference-mark')!.textContent).toBe('Referenz');
  expect(tile(orderId).querySelector('.card-reference-mark')).toBeNull();
  await click(tile(orderId));
  expect(details()!.querySelector('.card-waits-list')!.textContent).toContain('Referenz, wird nicht erledigt');
});

it('has the field in the details of every card and saves for the member of this device', async () => {
  const { api } = await open([card(orderId, 'Bestellung'), pay]);
  await click(tile(orderId));
  const field = details()!.querySelector<HTMLElement>('.card-waits')!;
  expect(field.textContent).toContain('Diese Karte wartet auf keine andere.');
  expect(details()!.querySelector('.team-order-editor')).toBeNull();
  const search = field.querySelector('input')!, before = api.teamBoard.mock.calls.length;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'beza');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(field.querySelector<HTMLElement>('[role=option]'));
  expect(api.changeTeamRunOrder).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...scope, expectedMemberId: memberId, action: 'add', childCardId: orderId, prerequisiteCardId: payId }));
  expect(api.teamBoard.mock.calls.length).toBeGreaterThan(before);
});

it('leads from the field to the other card', async () => {
  await open([card(orderId, 'Bestellung', [waiting]), menu]);
  await click(tile(orderId));
  await click(named('Speisekarte', details()!));
  expect(details()!.querySelector('h3')!.textContent).toBe('Speisekarte');
  expect(details()!.querySelector('.card-waits-next')!.textContent).toBe('Auf diese Karte wartet: Bestellung');
});

it('asks above the shared board, releases for the team and then says which card is free', async () => {
  const { api, refresh } = await open([card(orderId, 'Bestellung', [byHand]), menu]);
  expect(host.textContent).toContain('„Speisekarte“ ist erledigt. Darauf wartet „Bestellung“.');
  await click(named('Freigeben', host));
  expect(api.releaseTeamCards).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: memberId, cardId: menuId, expectedRevision: 3, cardIds: [orderId], released: true });
  await refresh([card(orderId, 'Bestellung', [released]), menu]);
  expect(host.textContent).toContain('„Bestellung“ ist jetzt frei.');
  await click(tile(orderId));
  expect(details()!.querySelector('.card-waits-list')!.textContent).toMatch(/von Ada$|von AdaZurücknehmen/u);
});

it.each(['Kanban', 'Tabelle'])('offers the field in the menu of a card in %s and returns to it', async layout => {
  const { api } = await open([card(orderId, 'Bestellung', [byHand]), menu]);
  if (layout === 'Tabelle') await table();
  const row = tile(orderId).closest('[data-card-id]')!, menuButton = row.querySelector<HTMLButtonElement>('.card-quick-trigger')!;
  await click(menuButton);
  await click(named('Wartet auf …'));
  const dialog = document.querySelector<HTMLDialogElement>('dialog.card-waits-dialog')!;
  expect(dialog.open).toBe(true);
  expect(document.querySelector('.card-quick-popover')).toBeNull();
  expect(dialog.querySelector('h2')!.textContent).toBe('Bestellung');
  await click(named('Freigeben', dialog));
  expect(api.releaseTeamCards).toHaveBeenCalledOnce();
  await click(named('Schließen', dialog));
  expect(document.querySelector('dialog.card-waits-dialog')).toBeNull();
  expect(document.activeElement).toBe(menuButton);
});

it('keeps the longer menu next to its button at the end of a small window', async () => {
  await open([card(orderId, 'Bestellung', [byHand]), menu]);
  const trigger = tile(orderId).closest('[data-card-id]')!.querySelector<HTMLButtonElement>('.card-quick-trigger')!;
  const at = async (top: number) => {
    trigger.getBoundingClientRect = () => ({ top, bottom: top + 30, left: 300, right: 330 }) as DOMRect;
    await click(trigger);
    const { style } = document.querySelector<HTMLElement>('.card-quick-popover')!, found = { top: style.top, bottom: style.bottom, maxHeight: style.maxHeight };
    await click(trigger);
    return found;
  };
  vi.stubGlobal('innerHeight', 760);
  expect(await at(100)).toEqual({ top: '135px', bottom: '', maxHeight: '300px' });
  expect(await at(650)).toEqual({ top: '', bottom: '115px', maxHeight: '300px' });
  vi.stubGlobal('innerHeight', 400);
  expect(await at(170)).toEqual({ top: '205px', bottom: '', maxHeight: '187px' });
});

it('shows a member without the right to accept plans everything, but leaves the decision to the others', async () => {
  const { refresh } = await open([card(orderId, 'Bestellung', [byHand]), menu], 'developer');
  expect(tile(orderId).textContent).toContain('Freigabe offen: „Speisekarte“ ist erledigt');
  expect(named('Freigeben')).toBeUndefined();
  expect(host.querySelector(`[data-card-id="${orderId}"] .card-quick-trigger`)).toBeNull();
  await click(tile(orderId));
  const field = details()!.querySelector<HTMLElement>('.card-waits')!;
  expect(field.textContent).toContain('Erledigt, Freigabe fehlt noch');
  expect(field.textContent).toContain('Owner und Admins mit Planfreigabe legen fest, worauf eine Karte wartet.');
  expect(field.querySelector('input')).toBeNull();
  await refresh([card(orderId, 'Bestellung', [released]), menu]);
  expect(host.textContent).toContain('„Bestellung“ ist jetzt frei.');
});

it.each([
  ['may not change tasks', { canManageTask: false as const }],
  ['may not accept plans', { canAcceptPlan: false as const }],
  ['looks at an archived project', { archived: true as const }],
])('leaves the decision to others for an admin who %s', async (_, less) => {
  await open([card(orderId, 'Bestellung', [byHand]), menu], 'admin', less);
  expect(named('Freigeben')).toBeUndefined();
  const trigger = tile(orderId).closest('[data-card-id]')!.querySelector<HTMLElement>('.card-quick-trigger');
  if (trigger) await click(trigger);
  expect(named('Wartet auf …')).toBeUndefined();
  await click(tile(orderId));
  expect(details()!.querySelector('.card-waits input')).toBeNull();
});

it.each(['Kanban', 'Tabelle'])('keeps the last known state in %s without a connection and offers no change', async layout => {
  const { api } = await open([card(orderId, 'Bestellung', [byHand]), menu]);
  if (layout === 'Tabelle') await table();
  api.teamBoard.mockRejectedValue(new Error('Coordinator is unavailable.'));
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(named('Freigeben')).toBeUndefined();
  const trigger = tile(orderId).closest('[data-card-id]')!.querySelector<HTMLElement>('.card-quick-trigger');
  if (trigger) await click(trigger);
  expect(named('Wartet auf …')).toBeUndefined();
  await click(tile(orderId));
  const field = details()!.querySelector('.card-waits')!;
  expect(field.textContent).toContain('Erledigt, Freigabe fehlt noch');
  expect(field.textContent).toContain('Letzter bekannter Stand.');
  expect(field.querySelector('input')).toBeNull();
});

it('closes the field of a card that left the board', async () => {
  const { refresh } = await open([card(orderId, 'Bestellung', [waiting]), menu]);
  await click(tile(orderId).closest('[data-card-id]')!.querySelector<HTMLButtonElement>('.card-quick-trigger'));
  await click(named('Wartet auf …'));
  await refresh([menu]);
  expect(document.querySelector('dialog.card-waits-dialog')).toBeNull();
  // It does not jump up again when the card comes back.
  await refresh([card(orderId, 'Bestellung', [waiting]), menu]);
  expect(document.querySelector('dialog.card-waits-dialog')).toBeNull();
});
