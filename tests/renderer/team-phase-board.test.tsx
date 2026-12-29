// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';
import { TeamCardColumnControl } from '../../src/renderer/components/TeamCardColumnControl';
import { memberAgentPreferenceKey } from '../../src/renderer/member-agent-preference';
import { TEAM_PHASE_APPROVAL, type TeamPhaseRules } from '../../src/shared/team-phase-rules';

vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({ TeamCardDraftEditor: () => null }));

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [projectId, workspaceId, memberId, plan, build, done, shop, wait, run, agentId, group] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(uuid) as
  [string, string, string, string, string, string, string, string, string, string, string];
const observedAt = '2026-12-23T10:00:00.000Z';
const plain: TeamPhaseRules = { start: 'none', access: 'profile', next: 'project', nextColumnId: null };
const codex = { kind: 'codex' as const, model: null, effort: null };
const lane = (id: string, name: string, rules: Partial<TeamPhaseRules> = {}, more: object = {}) => ({ id, name, startsAgent: false, revision: 3, tint: 'default', rules: { ...plain, ...rules }, ...more });
const card = (id: string, title: string, more: object = {}) => ({ id, columnId: plan, title, priority: 'none', runningSince: null, memberRun: null, completedAt: null, revision: 2, assigneeMemberId: null, ...more });
const approval = [lane(plan, 'Planung', { start: 'ask', access: 'read-only', next: 'approval', nextColumnId: build }, { agent: codex }), lane(build, 'Umsetzung'), lane(done, 'Fertig')];
const cards = [card(shop, 'Shop', { phase: { wait: 'leave', since: observedAt, runId: run } }), card(wait, 'Suche', { phase: { wait: 'start', since: observedAt, runId: null } })];

async function open({ role = 'owner', columns = approval as object[], items = cards as object[], kind = 'codex', known = true, studio = {} } = {}) {
  const owner = role === 'owner', none = vi.fn().mockResolvedValue(null);
  const moveTeamCard = vi.fn(async (_input: object) => ({})), setTeamPhaseRules = vi.fn(async (_input: object) => ({}));
  const startTeamMemberAgent = vi.fn(async (_input: object) => ({ runId: run, state: 'succeeded', reportConfirmed: true }));
  const board = { projectName: 'Shop', observedAt, queueState: 'off', projectPauseState: 'active', truncated: false, supportsBoardChanges: true, supportsColumnSettings: true, supportsColumnPlan: true,
    ...(known && { supportsPhaseRules: true }), columnOrderRevision: 'a'.repeat(64), columns, cards: items };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.setItem(memberAgentPreferenceKey(workspaceId, projectId, memberId), agentId);
  vi.stubGlobal('studio', { moveTeamCard, setTeamPhaseRules, startTeamMemberAgent, changeTeamBoard: vi.fn(), applyTeamColumnPlan: vi.fn(), changeTeamColumn: vi.fn(),
    codexModels: async () => [], teamCardReferences: async () => ({ projectId, items: [] }),
    teamBoard: async () => structuredClone(board), teamMemberRunEvents: async () => ({ events: [], hasMore: false }),
    teamWorkspace: async () => ({ member: { id: memberId, displayName: 'Sam', role }, projects: [{ id: projectId, name: 'Shop',
      canEditDraft: true, canManageTask: owner, canStartAgent: owner, canShareResult: false, canProposePlan: true, canAcceptPlan: owner }] }),
    teamProjectMembers: async () => [{ id: memberId, displayName: 'Sam', role, roleRevision: 0, projectAccess: 'edit', canEditDraft: true, canManageTask: owner, canStartAgent: owner }],
    teamMemberCheckout: async () => '/synthetic', agents: async () => [{ id: agentId, name: 'Local agent', kind, command: kind, args: [], model: null, enabled: true }],
    pendingCardPlanningDecisions: async () => ({ items: [], truncated: false }), teamCardPlanningRequests: async () => [],
    teamWhiteboard: async () => ({ projectId, revision: 0, nodes: [], edges: [] }), localTeamMemberActivity: async () => ({}),
    teamMemberRunForCard: none, pendingTeamMemberReportForCard: none, teamMemberRunCollisions: none, pendingTeamCardCreate: none,
    pendingTeamMemberResultShare: none, teamConnections: async () => [], onTeamMemberWorkerEvent: () => () => undefined, ...studio });
  const show = HTMLDialogElement.prototype.showModal, close = HTMLDialogElement.prototype.close;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); localStorage.clear(); vi.unstubAllGlobals();
    HTMLDialogElement.prototype.showModal = show; HTMLDialogElement.prototype.close = close;
  });
  await act(async () => root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Shop" onTeam={() => undefined} />));
  const find = (label: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent!.trim().startsWith(label));
  const drag = (target: Element, type: string) => act(async () => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: { types: ['text/card-id'], setData: () => {}, getData: () => shop, setDragImage: () => {}, effectAllowed: '', dropEffect: '' } });
    target.dispatchEvent(event);
  });
  return { host, find, drag, moveTeamCard, setTeamPhaseRules, startTeamMemberAgent,
    tile: (id: string) => host.querySelector<HTMLElement>(`[data-card-id="${id}"] .task-card`)!, column: (id: string) => host.querySelector<HTMLElement>(`[data-column-id="${id}"]`)!,
    sheet: () => host.querySelector<HTMLElement>('.remote-team-card-detail')!, choice: () => document.querySelector<HTMLDialogElement>('.team-move-choice'),
    click: (target: Element | null | undefined) => act(async () => { (target as HTMLElement).click(); }) };
}

it('marks the column and the waiting cards on the board', async () => {
  const f = await open();
  expect(f.column(plan).querySelector('.column-header [role="img"][aria-label*="Weiter nur mit Freigabe"]')!.getAttribute('aria-label')).toContain('Nur lesen');
  expect(f.column(build).querySelector('.column-header [aria-label*="Freigabe"]')).toBeNull();
  expect(f.tile(shop).textContent).toContain('wartet auf Freigabe');
  expect(f.tile(wait).textContent).toContain('wartet auf Start');
});

it('lets a card go on from its details and approves exactly the run that was seen', async () => {
  const f = await open();
  await f.click(f.tile(shop));
  await f.click(f.find('Freigeben und nach „Umsetzung“', f.sheet()));
  expect(f.moveTeamCard).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, expectedMemberId: memberId, cardId: shop, columnId: build, expectedRevision: 2, expectedAutoStart: false,
    mutationId: expect.any(String), approval: { runId: run } });
});

it('asks before a dragged card leaves such a column and sends nothing until then', async () => {
  const f = await open();
  await f.drag(f.tile(shop), 'dragstart');
  await f.drag(f.column(done), 'dragover');
  await f.drag(f.column(done), 'drop');
  expect(f.moveTeamCard).not.toHaveBeenCalled();
  expect(f.choice()!.textContent).toContain('Von hier geht die Karte nur mit einer Freigabe weiter.');
  await f.click(f.find('Freigeben und verschieben', f.choice()!));
  expect(f.moveTeamCard).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: shop, columnId: done, approval: { runId: run } }));
});

it('does not offer to move several cards past an approval', async () => {
  const f = await open({ items: [...cards, card(uuid(20), 'Fertiges', { columnId: build })] });
  await f.click(f.find('Karten auswählen'));
  await f.click(f.host.querySelector('.team-selection-tools input'));
  await f.click(f.find('Ausgewählte verschieben'));
  const dialog = document.querySelector<HTMLElement>('.team-selection-preview')!, select = dialog.querySelector('select')!;
  const to = (id: string) => act(async () => { select.value = id; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await to(done);
  expect([...dialog.querySelectorAll('li')].map(item => item.textContent!.includes('Weiter nur mit Freigabe'))).toEqual([true, true, false]);
  expect(dialog.textContent).toContain('Öffne die Karte und gib sie dort frei.');
  expect(f.find('Verschieben', dialog)!.disabled).toBe(true);
  await to(plan);
  expect(dialog.textContent).not.toContain('Freigabe');
  expect(f.find('Verschieben', dialog)!.disabled).toBe(false);
});

it('moves back without any approval', async () => {
  const f = await open({ columns: [lane(done, 'Eingang'), ...approval.slice(0, 2)] });
  await f.drag(f.tile(shop), 'dragstart');
  await f.drag(f.column(done), 'dragover');
  await f.drag(f.column(done), 'drop');
  expect(f.choice()).toBeNull();
  expect(f.moveTeamCard.mock.calls[0]![0]).not.toHaveProperty('approval');
});

it('says what is missing when the rule was set only a moment ago', async () => {
  const f = await open({ columns: [lane(plan, 'Planung'), lane(build, 'Umsetzung')], studio: { moveTeamCard: async () => { throw Error(TEAM_PHASE_APPROVAL); } } });
  await f.drag(f.tile(shop), 'dragstart');
  await f.drag(f.column(build), 'dragover');
  await f.drag(f.column(build), 'drop');
  expect(f.host.querySelector('.inline-error')!.textContent).toContain('nur mit einer Freigabe weiter');
});

it('tells the server that a run here only reads and leads from the notice to the start', async () => {
  const f = await open();
  await f.click(f.tile(wait));
  await f.click(f.find('Start vorbereiten', f.sheet()));
  expect(document.activeElement!.id).toBe('execution-' + wait);
  await f.click(f.find('Agent starten', f.sheet().querySelector('.remote-member-worker-actions')!) ?? f.sheet().querySelector('.remote-member-worker-actions .primary-button'));
  expect(f.startTeamMemberAgent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: wait, readOnly: true }));
});

it('starts elsewhere without that limit', async () => {
  const f = await open({ items: [card(shop, 'Shop', { columnId: build })] });
  await f.click(f.tile(shop));
  await f.click(f.sheet().querySelector('.remote-member-worker-actions .primary-button'));
  expect(f.startTeamMemberAgent.mock.calls[0]![0]).not.toHaveProperty('readOnly');
});

it('blocks a program that cannot be kept to reading and explains the missing follow-up start', async () => {
  const f = await open({ kind: 'gemini', items: [card(shop, 'Shop', { coordination: { id: group, openQuestions: 0, stale: false } })] });
  await f.click(f.tile(shop));
  expect(f.sheet().querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!.disabled).toBe(true);
  expect(f.sheet().textContent).toContain('„Nur lesen“ geht nur bei Codex und Claude.');
  expect(f.sheet().textContent).toContain('Ein vorgemerkter Folgestart geht hier nicht.');
});

async function openRules(f: Awaited<ReturnType<typeof open>>) {
  await f.click(f.host.querySelector('.board-more-tools:not(.board-team-tools) > summary'));
  await f.click(f.find('Alle Spalten', f.host.querySelector('.board-more-tools:not(.board-team-tools)')!));
  const manager = document.querySelector<HTMLElement>('.column-manager')!;
  await f.click(f.find('Agent und Ablauf', manager));
  return manager;
}

it('opens the rules in the column settings, changeable for the owner and readable for everybody', async () => {
  const f = await open(), manager = await openRules(f);
  const select = manager.querySelector<HTMLSelectElement>('select[aria-label="Wie es danach weitergeht"]')!;
  await act(async () => { select.value = 'stay'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(f.setTeamPhaseRules).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, expectedMemberId: memberId, columnId: plan, expectedRevision: 3,
    rules: { start: 'ask', access: 'read-only', next: 'stay', nextColumnId: null } });
});

it('shows a member the same rules without anything to change', async () => {
  const f = await open({ role: 'developer' }), manager = await openRules(f);
  expect(manager.textContent).toContain('Nur mit Freigabe weiter');
  expect(manager.textContent).toContain('Ändern können das nur der Owner und Admins.');
  expect(manager.textContent).not.toContain('Gilt sofort');
  expect(manager.querySelectorAll('.phase-rules select')).toHaveLength(1);
});

it('shows no rules where the team server does not know them', async () => {
  const f = await open({ known: false, columns: approval.map(({ rules: _rules, ...item }) => item) });
  await f.click(f.host.querySelector('.board-more-tools:not(.board-team-tools) > summary'));
  await f.click(f.find('Alle Spalten', f.host.querySelector('.board-more-tools:not(.board-team-tools)')!));
  expect(document.querySelector('.column-manager')).not.toBeNull();
  expect(document.querySelector('.column-manager-flow')).toBeNull();
});

it('moves from the field on the card with the same approval', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const moveTeamCard = vi.fn(async (_input: object) => ({}));
  vi.stubGlobal('studio', { moveTeamCard });
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<TeamCardColumnControl expectedMemberId={memberId} workspaceId={workspaceId} projectId={projectId} canStartAgent onReload={async () => {}}
    card={cards[0] as never} columns={approval as never} />));
  const select = host.querySelector('select')!;
  await act(async () => { select.value = build; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(host.textContent).toContain('Von hier geht die Karte nur mit einer Freigabe weiter.');
  await act(async () => [...host.querySelectorAll('button')].find(item => item.textContent === 'Freigeben und verschieben')!.click());
  expect(moveTeamCard).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ columnId: build, approval: { runId: run } }));
});
