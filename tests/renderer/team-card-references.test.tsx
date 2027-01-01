// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';
import type { ReferencePreview, ReferenceRequest } from '../../src/shared/card-reference';

vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({ TeamCardDraftEditor: () => null }));

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [projectId, workspaceId, memberId, todo, auto, rules, shop] = [1, 2, 3, 4, 5, 6, 7].map(uuid) as [string, string, string, string, string, string, string];
const card = (id: string, title: string) => ({ id, columnId: todo, title, priority: 'none', runningSince: null, revision: 0, assigneeMemberId: null });
const board = { projectName: 'Automatenstadt', observedAt: '2026-12-22T10:00:00.000Z', queueState: 'off', projectPauseState: 'active', truncated: false,
  supportsBoardChanges: true, columns: [{ id: todo, name: 'To Do', startsAgent: false }, { id: auto, name: 'Bauen', startsAgent: true },
    { id: uuid(8), name: 'Später', startsAgent: false }],
  cards: [card(rules, 'Regeln'), card(shop, 'Shop')] };
const row = (id: string, more: Partial<ReferencePreview> = {}): ReferencePreview => ({ id, title: board.cards.find(item => item.id === id)!.title,
  columnName: 'To Do', stamp: 'stamp-' + id, reference: false, protection: null, waiting: [], runs: 0, ...more });

async function open({ role = 'owner', marked = [rules], old = false, language = 'de' as const, me = memberId } = {}) {
  let ids = marked, fail = false;
  const manager = role === 'owner';
  const items = () => ids.map(id => { const { title, columnName } = row(id); return { id, title, columnName, stamp: 'marker-' + id }; });
  const calls: ReferenceRequest[] = [];
  const teamCardReferences = vi.fn(async ({ request }: { workspaceId: string; expectedMemberId: string; request: ReferenceRequest }) => {
    if (old) return undefined;
    if (request.action === 'preview') return { projectId, items: items(), preview: request.cardIds.map(id => row(id, { reference: ids.includes(id) })) };
    if (request.action === 'list') return { projectId, items: items() };
    calls.push(request);
    if (fail) throw Error('Team run order changed. Reload before retrying.');
    const changed = request.cards.map(item => item.id);
    ids = request.action === 'convert' ? [...ids, ...changed] : ids.filter(id => !changed.includes(id));
    return { projectId, items: items() };
  });
  const moveTeamCard = vi.fn();
  const agent = { id: uuid(9), name: 'Local Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true };
  const none = vi.fn().mockResolvedValue(null);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { teamCardReferences, moveTeamCard, changeTeamBoard: vi.fn(),
    teamBoard: async () => structuredClone(board), teamMemberRunEvents: async () => ({ events: [], hasMore: false }),
    teamWorkspace: async () => ({ member: { id: me, displayName: 'Sam', role }, projects: [{ id: projectId, name: 'Automatenstadt',
      canEditDraft: false, canManageTask: manager, canStartAgent: true, canShareResult: false, canProposePlan: manager, canAcceptPlan: manager }] }),
    teamProjectMembers: async () => [], teamMemberCheckout: async () => 'C:\\synthetic', agents: async () => [agent],
    pendingCardPlanningDecisions: async () => ({ items: [], truncated: false }), teamCardPlanningRequests: async () => [],
    teamWhiteboard: async () => ({ projectId, revision: 0, nodes: [], edges: [] }), localTeamMemberActivity: async () => ({}),
    teamMemberRunForCard: none, pendingTeamMemberReportForCard: none, teamMemberRunCollisions: none, pendingTeamCardCreate: none,
    pendingTeamMemberResultShare: none, teamConnections: async () => [], onTeamMemberWorkerEvent: () => () => undefined });
  const show = HTMLDialogElement.prototype.showModal, close = HTMLDialogElement.prototype.close;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event('close')); };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); localStorage.clear(); vi.unstubAllGlobals();
    HTMLDialogElement.prototype.showModal = show; HTMLDialogElement.prototype.close = close;
  });
  await act(async () => { root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Automatenstadt"
    onTeam={() => undefined} language={language} />); });
  const find = (label: string, scope: ParentNode = document) =>
    [...scope.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.trim() === label);
  return { host, calls, teamCardReferences, find, setFail(next: boolean) { fail = next; },
    dialog: () => document.querySelector<HTMLDialogElement>('dialog.card-reference')!,
    on: (id: string) => host.querySelector(`.board-card-wrap[data-card-id="${id}"]`)!,
    click: (label: string, scope?: ParentNode) => act(async () => { find(label, scope)!.click(); }),
    menu: (id: string) => act(async () => { host.querySelector<HTMLButtonElement>(`[data-card-id="${id}"] .card-quick-trigger`)!.click(); }) };
}

it('keeps reference folds private to each member and leaves the title, menu and keyboard shortcut usable', async () => {
  const f = await open({ marked: [rules, shop] });
  const toggle = (id: string) => f.on(id).querySelector<HTMLButtonElement>('.reference-fold')!;
  const face = f.on(rules).querySelector<HTMLButtonElement>('.task-card')!;
  await act(async () => toggle(rules).click());
  expect(toggle(rules).getAttribute('aria-expanded')).toBe('false');
  expect(toggle(shop).getAttribute('aria-expanded')).toBe('true');
  expect(face.getAttribute('aria-describedby')).toBe(f.on(rules).querySelector('.card-reference-mark')!.id);
  expect(face.querySelector('.task-card-kicker')).toBeNull();
  expect(face.draggable).toBe(true);
  expect(f.host.querySelector('.remote-team-card-detail')).toBeNull();
  await act(async () => { face.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true })); });
  const move = document.querySelector('.team-move-choice')!;
  expect(move).not.toBeNull();
  await f.click('Abbrechen', move);
  await f.menu(rules);
  expect(f.find('Wieder zur Aufgabe machen …')).toBeDefined();
  await f.menu(rules);
  await act(async () => face.querySelector('strong')!.click());
  expect(f.host.querySelector('.remote-team-card-detail .card-reference-notice')).not.toBeNull();
  expect(f.calls).toEqual([]);
  const same = await open();
  expect(same.on(rules).querySelector('.reference-fold')?.getAttribute('aria-expanded')).toBe('false');
  const other = await open({ me: uuid(20) });
  expect(other.on(rules).querySelector('.reference-fold')?.getAttribute('aria-expanded')).toBe('true');
});

it('drags a folded shared reference by its title without reopening it or changing its contents', async () => {
  const f = await open();
  const toggle = f.on(rules).querySelector<HTMLButtonElement>('.reference-fold')!;
  await act(async () => toggle.click());
  const title = f.on(rules).querySelector('strong')!;
  const dataTransfer = { setData: vi.fn(), setDragImage: vi.fn() };
  const drag = (name: string) => act(async () => {
    title.dispatchEvent(Object.assign(new Event(name, { bubbles: true, cancelable: true }), { dataTransfer, clientX: 50, clientY: 60 }));
  });
  await drag('dragstart');
  expect(dataTransfer.setData).toHaveBeenCalledWith('text/card-id', rules);
  expect(document.querySelector('.board-drag-preview .task-card[data-folded]')?.textContent).toContain('Regeln');
  await drag('dragend');
  expect(document.querySelector('.board-drag-preview')).toBeNull();
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(f.calls).toEqual([]);
});

it('marks a shared reference and lets the owner change a card after a preview', async () => {
  const f = await open();
  expect(f.on(rules).querySelector('.card-reference-mark')?.textContent).toBe('Referenz');
  expect(f.host.querySelectorAll('.card-reference-mark')).toHaveLength(1);
  await f.menu(shop);
  await f.click('Zur Referenz machen …');
  expect(f.dialog().textContent).toContain('Das gilt für alle im Projekt.');
  await f.click('Abbrechen', f.dialog());
  expect(f.calls).toEqual([]);
  await f.menu(shop);
  await f.click('Zur Referenz machen …');
  await f.click('Zur Referenz machen (1)', f.dialog());
  expect(f.calls).toEqual([{ action: 'convert', projectId, confirmed: true, cards: [{ id: shop, stamp: 'stamp-' + shop }] }]);
  expect(f.teamCardReferences).toHaveBeenLastCalledWith(expect.objectContaining({ workspaceId, expectedMemberId: memberId }));
  expect(f.on(shop).querySelector('.card-reference-mark')).not.toBeNull();
  expect(f.host.textContent).toContain('Zur Referenz gemacht: 1');
});

it('keeps the start button locked on an opened reference and offers the way back', async () => {
  const f = await open();
  const start = async (id: string) => {
    await act(async () => { f.on(id).querySelector<HTMLButtonElement>('.task-card')!.click(); });
    const agents = f.host.querySelector<HTMLSelectElement>('.remote-member-worker-agent select')!;
    await act(async () => { agents.value = uuid(9); agents.dispatchEvent(new Event('change', { bubbles: true })); });
    return f.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!.disabled;
  };
  expect(await start(shop)).toBe(false);
  expect(await start(rules)).toBe(true);
  const sheet = f.host.querySelector('.remote-team-card-detail')!;
  expect(sheet.querySelector('.card-reference-notice')?.textContent).toContain('Kein Agent kann diese Karte starten.');
  await f.click('Wieder zur Aufgabe machen …', sheet);
  await f.click('Wieder zur Aufgabe machen (1)', f.dialog());
  expect(f.calls).toMatchObject([{ action: 'restore', cards: [{ id: rules, stamp: 'marker-' + rules }] }]);
  expect(sheet.querySelector('.card-reference-notice')).toBeNull();
});

it('writes nothing after a conflict and asks for a new check', async () => {
  const f = await open();
  await f.menu(shop);
  await f.click('Zur Referenz machen …');
  f.setFail(true);
  await f.click('Zur Referenz machen (1)', f.dialog());
  expect(f.dialog().querySelector('[role="alert"]')?.textContent).toContain('Es wurde nichts übernommen');
  expect(f.on(shop).querySelector('.card-reference-mark')).toBeNull();
});

it('changes a whole selection at once', async () => {
  const f = await open({ marked: [] });
  await f.click('Karten auswählen');
  await act(async () => { f.host.querySelector<HTMLInputElement>('.team-selection-tools input')!.click(); });
  await f.click('Zur Referenz machen …', f.host.querySelector('.team-selection-tools')!);
  await f.click('Zur Referenz machen (2)', f.dialog());
  expect(f.calls).toMatchObject([{ cards: [{ id: rules }, { id: shop }] }]);
  expect(f.host.querySelectorAll('.card-reference-mark')).toHaveLength(2);
  expect(f.host.querySelector('.team-selection-tools')).toBeNull();
});

it('does not announce an agent start when a reference moves to an automatic column', async () => {
  const f = await open();
  for (const [id, warned] of [[shop, true], [rules, false]] as const) {
    await f.menu(id);
    await act(async () => { [...document.querySelectorAll<HTMLButtonElement>('.card-quick-popover button')].find(item => item.textContent!.startsWith('Verschieben'))!.click(); });
    const choice = document.querySelector('.team-move-choice')!, select = choice.querySelector('select')!;
    await act(async () => { select.value = auto; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(!!choice.querySelector('.team-card-start-warning')).toBe(warned);
    await f.click('Abbrechen', choice);
  }
});

it('shows members the mark without any control', async () => {
  const guest = await open({ role: 'developer' });
  expect(guest.on(rules).querySelector('.card-reference-mark')).not.toBeNull();
  await act(async () => { guest.on(rules).querySelector<HTMLButtonElement>('.task-card')!.click(); });
  expect(guest.host.querySelector('.card-reference-notice')).not.toBeNull();
  expect(guest.find('Wieder zur Aufgabe machen …')).toBeUndefined();
});

it('offers nothing on an older team server', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  onTestFinished(() => { vi.useRealTimers(); });
  const f = await open({ old: true });
  expect(f.host.querySelector('.card-reference-mark')).toBeNull();
  await f.menu(shop);
  expect(f.find('Zur Referenz machen …')).toBeUndefined();
  await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
  expect(f.teamCardReferences).toHaveBeenCalledTimes(1);
});
