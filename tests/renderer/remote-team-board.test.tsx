// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi, onTestFinished } from 'vitest';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';
import type { AgentPreset } from '../../src/shared/types';
import type { TeamPresenceMember } from '../../src/shared/team-presence';
import { memberAgentPreferenceKey } from '../../src/renderer/member-agent-preference';
import { boardCardLocation } from '../../src/renderer/team-presence-location';
import { filterChoice } from './filter-choice';

vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({
  TeamCardDraftEditor: ({ canEdit }: { canEdit: boolean }) => <p>{canEdit ? 'Editable shared draft' : 'Read-only shared draft'}</p>,
}));

const uuid = (end: string) => `00000000-0000-4000-8000-${end}`;
const projectId = uuid('000000000001');
const workspaceId = uuid('000000000002');
const columnId = uuid('000000000003');
const cardId = uuid('000000000004');
const board = { projectName: 'Synthetic app', observedAt: '2026-11-29T10:30:30.000Z', queueState: 'off', projectPauseState: 'active', truncated: false,
  columns: [{ id: columnId, name: 'To Do', startsAgent: false }],
  cards: [{ id: cardId, columnId, title: 'Build sign-in', priority: 'none', runningSince: null, revision: 0, assigneeMemberId: null }] };
const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => {
  if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
  if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
  else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function setup(canManageTask: boolean, canStartAgent = false, canShareResult = false, role = 'viewer',
  planningRights: { canProposePlan?: boolean; canAcceptPlan?: boolean; canEditDraft?: boolean } = {}) {
  const teamBoard = vi.fn().mockResolvedValue(board);
  const pendingTeamCardCreate = vi.fn().mockResolvedValue(null);
  const createTeamCard = vi.fn();
  const acknowledgeTeamCardCreate = vi.fn().mockResolvedValue(undefined);
  const teamMemberRunEvents = vi.fn().mockResolvedValue({ events: [], hasMore: false });
  const teamWorkspace = vi.fn().mockResolvedValue({ member: { id: uuid('000000000097'), displayName: 'Sam', role },
    projects: [{ id: projectId, name: 'Synthetic app', canEditDraft: !!planningRights.canEditDraft, canManageTask,
      canStartAgent, canShareResult, canProposePlan: Boolean(planningRights.canProposePlan),
      canAcceptPlan: Boolean(planningRights.canAcceptPlan) }] });
  const setTeamCardPriority = vi.fn().mockResolvedValue({ revision: 1 });
  const assignTeamCard = vi.fn().mockResolvedValue({ cardId, assigneeMemberId: uuid('000000000097'), revision: 1, repeated: false });
  const teamProjectMembers = vi.fn().mockResolvedValue([{ id: uuid('000000000097'), displayName: 'Ada',
    role: 'developer', roleRevision: 0, projectAccess: 'edit', canEditDraft: true,
    canManageTask: false, canStartAgent: true }]);
  const startTeamMemberAgent = vi.fn().mockResolvedValue({ runId: uuid('000000000099'), state: 'succeeded',
    exitCode: 0, changedPaths: ['src/view.ts'], worktreePath: 'synthetic', reportConfirmed: true });
  const teamMemberRunForCard = vi.fn().mockResolvedValue(null);
  const requestTeamMemberRunStop = vi.fn();
  const pendingTeamMemberReportForCard = vi.fn().mockResolvedValue(null);
  const teamMemberRunCollisions = vi.fn().mockResolvedValue(null);
  const localTeamMemberActivity = vi.fn().mockResolvedValue({});
  const previewTeamMemberResult = vi.fn().mockResolvedValue(null);
  const teamConnections = vi.fn().mockResolvedValue([{ workspaceId, memberId: uuid('000000000097'), displayName: 'Ada',
    role: 'developer', coordinatorUrl: 'http://127.0.0.1:1234' }]);
  const pendingTeamMemberResultShare = vi.fn().mockResolvedValue(null);
  const prepareTeamMemberResultShare = vi.fn();
  const sendTeamMemberResultShare = vi.fn();
  const checkTeamMemberResultShareReceipt = vi.fn().mockResolvedValue(null);
  const cancelTeamMemberResultShare = vi.fn().mockResolvedValue(undefined);
  const pendingCardPlanningDecisions = vi.fn().mockResolvedValue({ items: [], truncated: false });
  const teamCardPlanningRequests = vi.fn().mockResolvedValue([]);
  const teamWhiteboard = vi.fn().mockResolvedValue({ projectId, revision: 0, nodes: [], edges: [] });
  Object.defineProperty(window, 'studio', { configurable: true, value: { teamBoard, pendingTeamCardCreate, createTeamCard, acknowledgeTeamCardCreate, teamMemberRunEvents, teamWorkspace, setTeamCardPriority, assignTeamCard,
    teamMemberCheckout: vi.fn().mockResolvedValue('C:\\synthetic-repo'),
    teamProjectMembers,
    teamMemberRunForCard, requestTeamMemberRunStop, pendingTeamMemberReportForCard, teamMemberRunCollisions, agents: vi.fn().mockResolvedValue([{ id: uuid('000000000098'), name: 'Local Codex',
      kind: 'codex', command: 'codex', args: [], model: null, enabled: true }]),
    localTeamMemberActivity,
    teamConnections, previewTeamMemberResult,
    pendingTeamMemberResultShare, prepareTeamMemberResultShare, sendTeamMemberResultShare,
    checkTeamMemberResultShareReceipt, cancelTeamMemberResultShare,
    pendingCardPlanningDecisions, teamCardPlanningRequests, teamWhiteboard,
    onTeamMemberWorkerEvent: vi.fn().mockReturnValue(() => undefined), startTeamMemberAgent,
    chooseTeamMemberCheckout: vi.fn().mockResolvedValue('C:\\synthetic-repo'),
    stopTeamMemberAgent: vi.fn().mockResolvedValue(true) } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  return { host, root, teamBoard, pendingTeamCardCreate, createTeamCard, acknowledgeTeamCardCreate, teamMemberRunEvents, teamWorkspace, teamWhiteboard, setTeamCardPriority, assignTeamCard, teamProjectMembers, startTeamMemberAgent, teamMemberRunForCard, requestTeamMemberRunStop,
    pendingTeamMemberReportForCard, teamMemberRunCollisions, localTeamMemberActivity, previewTeamMemberResult, teamConnections,
    pendingTeamMemberResultShare, prepareTeamMemberResultShare, sendTeamMemberResultShare,
    pendingCardPlanningDecisions, teamCardPlanningRequests,
    checkTeamMemberResultShareReceipt, cancelTeamMemberResultShare,
    async cleanup() { await act(async () => { root.unmount(); }); host.remove();
      window.localStorage.removeItem(memberAgentPreferenceKey(workspaceId, projectId, uuid('000000000097'))); } };
}

it.each(['ask', 'waiting', 'denied', 'viewer'] as const)('shows a single agent-permission instruction on the team card (%s)', async mode => {
  const role = mode === 'viewer' ? 'viewer' : 'editor';
  const view = setup(false, false, false, role, { canEditDraft: role === 'editor' });
  const self = { id: uuid('000000000097'), displayName: 'Ada', role, roleRevision: 0, projectAccess: role === 'editor' ? 'edit' : 'read',
    canEditDraft: role === 'editor', canManageTask: false, canStartAgent: false };
  view.teamProjectMembers.mockResolvedValue([{ ...self, ...(mode === 'waiting' || mode === 'denied' ?
    { agentRequest: { askedAt: '2026-03-10T09:00:00Z', declinedAt: mode === 'waiting' ? null : '2026-03-10T09:01:00Z' } } : {}) },
    { ...self, id: uuid('000000000096'), displayName: 'Sam', role: 'owner' }]);
  const change = vi.fn(async () => ({ request: { askedAt: '2026-03-10T09:00:00Z' } }));
  Object.assign(window.studio, { changeAgentRequest: change });
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />));
    await act(async () => view.host.querySelector<HTMLButtonElement>('.task-card')!.click());
    const area = () => view.host.querySelector('.remote-card-execution')!;
    if (mode === 'viewer') {
      expect(area().querySelector('.team-agent-request')).toBeNull();
      expect(area().textContent).toContain('Bitte frag die Projektleitung');
    } else {
      expect(area().querySelector('.team-agent-request')).not.toBeNull();
      expect(area().textContent).not.toContain('Bitte frag die Projektleitung');
      const button = () => area().querySelector<HTMLButtonElement>('.team-agent-request button')!;
      expect(button().textContent).toBe(mode === 'ask' ? 'Freigabe anfragen' : mode === 'waiting' ? 'Anfrage zurückziehen' : 'Noch einmal anfragen');
      if (mode === 'ask') {
        await act(async () => button().click());
        expect(change).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, memberId: self.id, action: 'ask' });
        expect(area().textContent).toContain('Freigabe angefragt');
        expect(area().textContent).not.toContain('Bitte frag die Projektleitung');
      }
    }
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

async function selectLocalProfile(host: HTMLElement) {
  const select = host.querySelector<HTMLSelectElement>('.remote-member-worker-agent select')!;
  await act(async () => {
    select.value = uuid('000000000098');
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

it('says at the head of a shared column whether an agent belongs to it, as far as the server tells', async () => {
  const view = setup(false);
  const agent = { kind: 'codex', model: null, effort: 'high' };
  const lane = (end: string, name: string, more: object = {}) => ({ id: uuid(end), name, startsAgent: false, ...more });
  const columns = [{ ...board.columns[0]!, agent }, lane('000000000005', 'Later'), lane('000000000006', 'Auto', { startsAgent: true, agent })];
  const heads = () => [...view.host.querySelectorAll<HTMLElement>('.board-column')].map(item =>
    [item.dataset.runMode, item.querySelector('.column-indicator[role="img"]')?.getAttribute('aria-label') ?? null]);
  const show = (key: string) => act(async () => view.root.render(<RemoteTeamBoardView key={key} workspaceId={workspaceId} projectId={projectId}
    projectName="Synthetic app" onTeam={() => undefined} language="en" />));
  try {
    view.teamBoard.mockResolvedValue({ ...board, supportsCardAgents: true, columns });
    await show('new');
    expect(heads()).toEqual([['manual-agent', 'Agent starts on request'], ['manual', 'No column agent'], ['automatic', 'Agent starts automatically']]);
    // An earlier server only says which columns start by themselves. The rest stays open.
    view.teamBoard.mockResolvedValue({ ...board, columns: columns.map(({ id, name, startsAgent }) => ({ id, name, startsAgent })) });
    await show('earlier');
    expect(heads()).toEqual([['manual', null], ['manual', null], ['automatic', 'Agent starts automatically']]);
  } finally { await view.cleanup(); }
});

it('keeps rights and planning in their menus and clears search, assignee and priority together', async () => {
  const view = setup(true, false, false, 'owner', { canAcceptPlan: true });
  const projectPlanning = vi.fn(), onTeam = vi.fn();
  Object.assign(window.studio, { projectPlanning });
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={onTeam} language="en" />));
    const menu = view.host.querySelector<HTMLDetailsElement>('.board-more-tools:not(.board-team-tools)')!;
    expect(menu.open).toBe(false);
    expect(menu.querySelector('.pp-open')?.textContent).toBe('Organize board');
    expect(view.host.querySelector('.board-project-masthead .team-card-create-trigger')?.textContent).toBe('New card');
    const team = view.host.querySelector<HTMLDetailsElement>('.board-team-tools')!;
    await act(async () => team.querySelector('summary')!.click());
    await act(async () => team.querySelector('button')!.click());
    expect(team.open).toBe(false);
    expect(onTeam).toHaveBeenCalledOnce();
    const filters = view.host.querySelector<HTMLDetailsElement>('.remote-team-metadata-filter')!;
    const select = filters.querySelector<HTMLSelectElement>('.remote-team-assignee-filter select')!;
    const priority = filterChoice(filters, 'Filter by priority');
    const search = view.host.querySelector<HTMLInputElement>('.board-search input')!;
    await act(async () => {
      filters.querySelector('summary')!.click();
      select.value = 'unassigned'; select.dispatchEvent(new Event('change', { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Build');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await priority.choose('Urgent');
    expect(view.host.querySelector('.board-filter-options ~ .board-filter-place > .board-active-filters')?.textContent).toContain('Unassigned');
    expect(view.host.querySelector('.board-active-filters')?.textContent).toContain('Urgent');
    await act(async () => view.host.querySelector<HTMLButtonElement>('button[aria-label="Clear all filters"]')!.click());
    expect(select.value).toBe('all');
    expect(priority.value).toBe('');
    expect(search.value).toBe('');
    expect(view.host.querySelector('.board-active-filters')).toBeNull();
    expect(view.host.querySelector('.board-filter-place')).not.toBeNull();
    expect(projectPlanning).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('summarizes repeated manager suggestions once and retains every affected card in the dialog', async () => {
  const view = setup(false);
  const proto = HTMLDialogElement.prototype, show = proto.showModal, close = proto.close;
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  const titles = ['Check the first release build', 'Check the second release build'];
  const cards = titles.flatMap((title, index) => [0, 1].map(offset => ({
    ...board.cards[0]!, id: uuid(String(600 + index * 2 + offset).padStart(12, '0')), title,
  })));
  view.teamBoard.mockResolvedValue({ ...board, cards });
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />));
    const notices = view.host.querySelectorAll<HTMLButtonElement>('.board-filters .manager-signal-summary');
    expect(notices).toHaveLength(1);
    expect(notices[0]!.querySelector('.manager-signal-count')?.textContent).toBe('2');
    expect(notices[0]!.querySelector('.manager-signal-reason')).toBeNull();
    await act(async () => notices[0]!.click());
    const dialog = document.querySelector('.manager-signal-dialog')!;
    expect(dialog.querySelectorAll('.manager-signal-group')).toHaveLength(1);
    expect(dialog.querySelectorAll('.manager-signal-cards button')).toHaveLength(4);
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await view.cleanup(); proto.showModal = show; proto.close = close; }
});

it.each(['owner', 'admin'])('moves a team column only after the %s confirms the keyboard preview', async role => {
  const canCreate = role === 'owner';
  const view = setup(true, false, false, role, { canAcceptPlan: canCreate });
  const targetColumnId = uuid('000000000022');
  const initial = { ...board, supportsColumnSettings: true, columnOrderRevision: 'a'.repeat(64),
    columns: [{ ...board.columns[0]!, revision: 1, tint: 'default' },
      { id: targetColumnId, name: 'Review', revision: 2, startsAgent: false, tint: 'default' }] };
  view.teamBoard.mockResolvedValue(initial);
  const reorderTeamColumn = vi.fn(async () => {
    const columnOrderRevision = 'b'.repeat(64);
    view.teamBoard.mockResolvedValue({ ...initial, columns: initial.columns.slice().reverse(), columnOrderRevision });
    return { columnId, targetColumnId, columnOrderRevision };
  });
  Object.assign(window.studio, { reorderTeamColumn, changeTeamColumn: vi.fn() });
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} language="en" />));
    const grip = view.host.querySelector<HTMLButtonElement>('.column-grip')!;
    expect(grip.getAttribute('aria-label')).toBe('Move column · To Do');
    expect(grip.nextElementSibling?.className).toBe('column-indicator');
    expect(view.host.querySelector('.column-settings-trigger')).toBeTruthy();
    expect(!!view.host.querySelector('.column-header-add')).toBe(canCreate);
    const press = (key: string) => act(async () => { grip.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
    await press('ArrowRight');
    expect(document.querySelector('.column-grip-preview')?.textContent).toContain('To Do after Review');
    expect(reorderTeamColumn).not.toHaveBeenCalled();
    await press('Enter');
    expect(reorderTeamColumn).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, columnId, targetColumnId,
      expectedOrder: initial.columnOrderRevision, expectedMemberId: uuid('000000000097') });
    expect(view.host.querySelector('.column-title h3')?.textContent).toBe('Review');
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
    expect(view.createTeamCard).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it.each(['owner', 'admin'])('places the %s column editor before Add and saves the name and color together', async role => {
  const view = setup(true, false, false, role, { canAcceptPlan: true });
  const initial = { ...board, supportsColumnSettings: true, columns: [{ ...board.columns[0]!, revision: 6, tint: 'default' }] };
  view.teamBoard.mockResolvedValue(initial);
  const changeTeamColumn = vi.fn(async () => {
    const updated = { columnId, name: 'Ready', tint: 'blue', revision: 7 };
    view.teamBoard.mockResolvedValue({ ...initial, columns: [{ ...updated, id: columnId }] });
    return updated;
  });
  Object.assign(window.studio, { changeTeamColumn });
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} language="en" />));
    const actions = view.host.querySelectorAll<HTMLButtonElement>('.column-header-actions button');
    expect([...actions].map(button => button.className)).toEqual(['column-settings-trigger', 'column-header-add']);
    expect(actions[0]!.getAttribute('aria-label')).toBe('Configure column To Do');
    await act(async () => actions[0]!.click());
    const sheet = document.querySelector<HTMLDialogElement>('dialog.team-column-settings')!;
    expect(sheet.open).toBe(true);
    const name = sheet.querySelector<HTMLInputElement>('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'Ready');
      name.dispatchEvent(new Event('input', { bubbles: true }));
      sheet.querySelector<HTMLButtonElement>('button[data-tint="blue"]')!.click();
    });
    expect(changeTeamColumn).not.toHaveBeenCalled();
    await act(async () => sheet.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    expect(changeTeamColumn).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, columnId, expectedRevision: 6,
      expectedMemberId: uuid('000000000097'), name: 'Ready', tint: 'blue' });
    expect(view.host.querySelector('.board-column[data-tint="blue"] h3')?.textContent).toBe('Ready');
    expect(document.querySelector('dialog.team-column-settings')).toBeNull();
    expect(view.createTeamCard).not.toHaveBeenCalled();
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it.each(['viewer', 'editor', 'read-only admin', 'old server', 'old client', 'archived'])(
  'does not offer unsupported team column writes to %s', async mode => {
    const view = setup(mode !== 'read-only admin', false, false,
      mode === 'viewer' || mode === 'editor' ? mode : 'admin', { canAcceptPlan: true });
    if (mode === 'archived') view.teamWorkspace.mockResolvedValue({
      member: { id: uuid('000000000097'), role: 'admin' }, projects: [{ id: projectId, canManageTask: true, archived: true }],
    });
    if (mode !== 'old client') Object.assign(window.studio, { changeTeamColumn: vi.fn(), reorderTeamColumn: vi.fn() });
    const more = { id: uuid('000000000022'), name: 'Review', startsAgent: false };
    view.teamBoard.mockResolvedValue(mode === 'old server' ? { ...board, columns: [...board.columns, more] } :
      { ...board, supportsColumnSettings: true, columnOrderRevision: 'a'.repeat(64),
        columns: [...board.columns, more].map(item => ({ ...item, revision: 0, tint: 'coral' })) });
    try {
      await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
        projectName="Synthetic app" onTeam={() => undefined} />));
      expect(view.host.querySelector('.board-column')).toBeTruthy();
      expect(view.host.querySelector('.column-settings-trigger')).toBeNull();
      expect(view.host.querySelector('.column-grip')).toBeNull();
      if (mode === 'old server') expect(view.host.querySelector('.column-header-add')).toBeTruthy();
    } finally { await view.cleanup(); }
  },
);

it.each([['admin', true, true], ['admin without plans', false, false], ['editor', true, false]] as const)('offers the starter pack in an empty board to %s only with the right to create cards', async (who, canAcceptPlan, offered) => {
  const view = setup(true, false, false, who === 'editor' ? who : 'admin', { canAcceptPlan }), onStarterPack = vi.fn();
  Object.assign(window.studio, { starterCards: vi.fn() });
  const show = (cards: typeof board.cards) => {
    view.teamBoard.mockResolvedValue({ ...board, cards });
    return act(async () => view.root.render(<RemoteTeamBoardView key={cards.length} workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} onStarterPack={onStarterPack} />));
  };
  const inMenu = () => [...view.host.querySelectorAll<HTMLButtonElement>('.board-more-tools button')].find(item => item.textContent === 'Startpaket');
  try {
    await show([]);
    expect(!!view.host.querySelector('.starter-offer')).toBe(offered); expect(!!inMenu()).toBe(offered);
    await act(async () => view.host.querySelector<HTMLButtonElement>('.starter-offer')?.click());
    expect(onStarterPack).toHaveBeenCalledTimes(offered ? 1 : 0);
    await show(board.cards);
    expect(view.host.querySelector('.starter-offer')).toBeNull(); expect(!!inMenu()).toBe(offered);
  } finally { await view.cleanup(); }
});

it.each([
  ['owner', true, true, true],
  ['admin', true, false, false],
  ['admin', false, true, false],
  ['editor', true, true, false],
] as const)('separates the private draft from the team chat for %s (accept %s, start %s)', async (role, canAcceptPlan, canStartAgent, plan) => {
  const view = setup(true, canStartAgent, false, role, { canAcceptPlan, canEditDraft: true });
  const firstPlan = { openDraft: vi.fn(), discuss: vi.fn() };
  view.teamBoard.mockResolvedValue({ ...board, cards: [] });
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} firstPlan={firstPlan} />));
    const buttons = [...view.host.querySelectorAll<HTMLButtonElement>('.board-first-plan button')];
    const draft = buttons.find(button => button.textContent === 'Mit dem Teammanager planen');
    expect(!!draft).toBe(plan);
    await act(async () => draft?.click());
    expect(firstPlan.openDraft).toHaveBeenCalledTimes(plan ? 1 : 0);
    expect(firstPlan.discuss).not.toHaveBeenCalled();
    await act(async () => buttons.find(button => button.textContent === 'Im Team besprechen')!.click());
    expect(firstPlan.discuss).toHaveBeenCalledExactlyOnceWith('Ich möchte folgendes Projekt planen: ');
    expect(view.createTeamCard).not.toHaveBeenCalled();
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('says once that an empty board has no cards, and leaves empty columns quiet otherwise', async () => {
  const view = setup(true), column = (at: number, purpose?: string) => ({ id: uuid(`00000000003${at}`), name: `Column ${at}`, startsAgent: false, ...(purpose && { purpose }) });
  const columns = [board.columns[0]!, column(1), column(2, 'Everything that is done')], shown = () => [...view.host.querySelectorAll('.empty-column')].map(item => item.textContent);
  try {
    view.teamBoard.mockResolvedValue({ ...board, columns, cards: [] });
    await act(async () => view.root.render(<RemoteTeamBoardView key="empty" workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />));
    expect(shown()).toEqual(['Noch keine Karten', 'Everything that is done']);
    view.teamBoard.mockResolvedValue({ ...board, columns });
    await act(async () => view.root.render(<RemoteTeamBoardView key="cards" workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />));
    expect(view.host.textContent).toContain('Build sign-in');
    expect(shown()).toEqual(['Everything that is done']);
  } finally { await view.cleanup(); }
});

it.each(['admin', 'viewer'])('shows all columns to %s and lets only owner and admin change them together', async role => {
  const dialogs = HTMLDialogElement.prototype;
  Object.assign(dialogs, { showModal() { (this as unknown as HTMLDialogElement).open = true; }, close() { (this as unknown as HTMLDialogElement).open = false; } });
  const view = setup(true, false, false, role, { canAcceptPlan: role === 'admin' });
  const initial = { ...board, supportsColumnSettings: true, supportsColumnPlan: true, columnOrderRevision: 'a'.repeat(64),
    columns: [{ ...board.columns[0]!, revision: 6, tint: 'default', purpose: 'Next tasks', symbol: 'inbox' }] };
  view.teamBoard.mockResolvedValue(initial);
  const applyTeamColumnPlan = vi.fn(async () => ({ columnOrderRevision: 'b'.repeat(64) }));
  Object.assign(window.studio, { applyTeamColumnPlan, changeTeamColumn: vi.fn() });
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} language="en" />));
    expect(!!view.host.querySelector('.column-settings-trigger')).toBe(role === 'admin');
    await act(async () => [...view.host.querySelectorAll('button')].find(item => item.textContent === 'All columns')!.click());
    const dialog = document.querySelector<HTMLDialogElement>('dialog.column-manager')!;
    expect(dialog.textContent).toContain('Next tasks');
    if (role === 'viewer') {
      expect(dialog.querySelector('input, .primary-button')).toBeNull();
      return;
    }
    await act(async () => dialog.querySelector<HTMLButtonElement>('button[data-tint="blue"]')!.click());
    await act(async () => dialog.querySelector<HTMLButtonElement>('.primary-button')!.click());
    expect(applyTeamColumnPlan).not.toHaveBeenCalled();
    await act(async () => dialog.querySelector<HTMLButtonElement>('.primary-button')!.click());
    expect(applyTeamColumnPlan).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, expectedMemberId: uuid('000000000097'),
      expectedOrder: 'a'.repeat(64), columns: [{ id: columnId, name: 'To Do', purpose: 'Next tasks', symbol: 'inbox', tint: 'blue' }] });
    expect(document.querySelector('dialog.column-manager')).toBeNull();
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await view.cleanup(); for (const name of ['showModal', 'close']) Reflect.deleteProperty(dialogs, name); }
});

it('keeps the draft on conflict and does not apply the stale choice over another column revision', async () => {
  const view = setup(true, false, false, 'admin');
  const column = { ...board.columns[0]!, revision: 3, tint: 'default', startsAgent: true };
  view.teamBoard.mockResolvedValue({ ...board, supportsColumnSettings: true, columns: [column], queueState: 'paused' });
  const changeTeamColumn = vi.fn().mockRejectedValue(new Error('Team data changed. Reload before retrying.'));
  Object.assign(window.studio, { changeTeamColumn });
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} language="en" />));
    expect(view.host.querySelector('.column-header-add')).toBeNull();
    await act(async () => view.host.querySelector<HTMLButtonElement>('.column-settings-trigger')!.click());
    const sheet = document.querySelector<HTMLDialogElement>('dialog.team-column-settings')!;
    expect(sheet.querySelector<HTMLInputElement>('input')!.disabled).toBe(true);
    expect(sheet.querySelector('input[type="checkbox"]')).toBeNull();
    await act(async () => sheet.querySelector<HTMLButtonElement>('button[data-tint="sand"]')!.click());
    view.teamBoard.mockResolvedValue({ ...board, supportsColumnSettings: true, columns: [{ ...column, tint: 'blue', revision: 4 }] });
    const save = sheet.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await act(async () => save.click());
    expect(changeTeamColumn).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, columnId, expectedRevision: 3,
      expectedMemberId: uuid('000000000097'), tint: 'sand' });
    expect(sheet.querySelector('[role="alert"]')?.textContent).toContain('This column has changed');
    expect(sheet.querySelector('[data-tint="sand"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(save.disabled).toBe(true);
    await act(async () => sheet.querySelector<HTMLButtonElement>('.secondary-button')!.click());
    expect(sheet.querySelector('[data-tint="blue"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(save.disabled).toBe(true);
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it.each(['owner', 'admin without acceptance', 'expired', 'viewer', 'paused', 'queue', 'unavailable', 'missing profile'])(
  'allows a private request from the board only for a configured manager and an opted-in run (%s)', async mode => {
    const role = mode === 'viewer' ? 'viewer' : mode === 'admin without acceptance' ? 'admin' : 'owner';
    const view = setup(true, true, false, role, { canAcceptPlan: true });
    const memberId = uuid('000000000097');
    const run = { runId: uuid('000000000098'), actorId: uuid('000000000099'), actorName: 'Alex',
      updatedAt: board.observedAt, stopRequestedAt: null, state: 'running' };
    const snapshot = { ...board, supportsRunSupplements: true, queueState: mode === 'queue' ? 'running' : 'off',
      projectPauseState: mode === 'paused' ? 'paused' : 'active',
      cards: [{ ...board.cards[0], memberRun: run,
        ...(mode !== 'unavailable' && { supplement: { runId: run.runId, state: 'available' } }) }] };
    view.teamBoard.mockResolvedValue(snapshot);
    const read = vi.fn(async () => ({ workspaceId, projectId, memberId, agentId: 'agent', revision: 1, attempts: 5, limit: 5,
      profiles: mode === 'missing profile' ? [] : [{ id: 'agent', name: 'Lou' }], ...(role === 'admin' || mode === 'expired' ?
        { deputy: { id: 'temporary', deputyId: memberId, active: true, expiresAt: Date.now() + (mode === 'expired' ? -1 : 60_000) },
          assignmentRevision: 2 } : {}) }));
    const send = vi.fn();
    Object.assign(window.studio, { deviceManagerSettings: read, supportsDeviceManager: () => true, teamRunSupplement: send });
    try {
      await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
        projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />));
      await act(async () => view.host.querySelector<HTMLButtonElement>('.task-card')!.click());
      const request = view.host.querySelector<HTMLButtonElement>('.team-run-write');
      if (mode === 'owner') {
        expect(request?.textContent).toContain('Nachtrag direkt schreiben');
        expect(read).toHaveBeenCalledWith({ workspaceId, projectId, memberId });
        await act(async () => request!.click());
        expect(view.host.querySelector('.team-run-supplement.manual')?.textContent).toContain('Alex');
      } else expect(request).toBeNull();
      expect(send).not.toHaveBeenCalled();
    } finally { await view.cleanup(); }
  });

it('pans empty space on the shared board without capturing cards or the native scrollbar', async () => {
  const view = setup(false);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    const scroll = view.host.querySelector<HTMLDivElement>('.board-scroll')!;
    const columns = scroll.querySelector<HTMLElement>(':scope > .board-columns')!;
    const card = columns.querySelector<HTMLButtonElement>('.task-card')!;
    Object.defineProperties(scroll, { scrollWidth: { value: 1200 }, clientWidth: { value: 500 },
      offsetWidth: { value: 500 }, clientHeight: { value: 390 }, offsetHeight: { value: 400 } });
    scroll.getBoundingClientRect = () => new DOMRect(0, 0, 500, 400);
    scroll.setPointerCapture = vi.fn();
    scroll.hasPointerCapture = () => true;
    scroll.releasePointerCapture = vi.fn();
    scroll.scrollLeft = 25;
    const pointer = (target: HTMLElement, type: string, clientX: number, clientY = 250) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
      Object.defineProperties(event, { pointerType: { value: 'mouse' }, pointerId: { value: 3 } });
      target.dispatchEvent(event);
    };
    pointer(card, 'pointerdown', 320);
    pointer(scroll, 'pointerdown', 320, 395);
    pointer(scroll, 'pointermove', 220);
    expect(scroll.setPointerCapture).not.toHaveBeenCalled();
    expect(scroll.scrollLeft).toBe(25);
    pointer(columns, 'pointerdown', 320);
    pointer(scroll, 'pointermove', 318);
    expect(scroll.scrollLeft).toBe(25);
    pointer(scroll, 'pointermove', 220);
    expect(scroll.scrollLeft).toBe(125);
    expect(scroll.classList.contains('is-panning')).toBe(true);
    pointer(scroll, 'pointerup', 220);
    expect(scroll.releasePointerCapture).toHaveBeenCalledWith(3);
    expect(scroll.classList.contains('is-panning')).toBe(false);
    await act(async () => { card.click(); });
    expect(view.host.querySelector('.remote-team-card-detail')?.textContent).toContain('Build sign-in');
  } finally { await view.cleanup(); }
});

it('opens a directly linked shared plan box from the member board card', async () => {
  const view = setup(false);
  const nodeId = uuid('000000000022');
  const onTeam = vi.fn();
  view.teamWhiteboard.mockResolvedValue({ projectId, revision: 1, edges: [], nodes: [
    { id: nodeId, planState: 'accepted', reference: { kind: 'card', cardId } },
    { id: uuid('000000000023'), planState: 'draft', reference: { kind: 'card', cardId: uuid('000000000099') } },
  ] });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={onTeam} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    const link = view.host.querySelector<HTMLButtonElement>('.team-card-plan-links button');
    expect(link?.textContent).toContain('Planbox öffnen');
    expect(view.host.querySelector('.team-card-plan-links')?.textContent).toContain('Übernommen');
    await act(async () => { link!.click(); });
    expect(onTeam).toHaveBeenCalledWith(nodeId);
    expect(view.teamWhiteboard).toHaveBeenCalledWith({ workspaceId, projectId, levels: true });
  } finally { await view.cleanup(); }
});

it('opens the canonical remote board but does not expose task controls to a read-only member', async () => {
  const view = setup(false);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    expect(view.teamBoard).toHaveBeenCalledWith({ workspaceId, projectId });
    expect(view.host.textContent).toContain('Build sign-in');
    expect(view.host.querySelector('.team-card-create-area, .team-card-create-proposal, .board-view-tabs')).toBeNull();
    expect(view.pendingTeamCardCreate).not.toHaveBeenCalled();
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.host.textContent).toContain('Read-only shared draft');
    expect(view.host.textContent).not.toContain('wartet auf Bestätigung');
    expect(view.host.querySelector('select[aria-label="Teamkarten-Priorität"]')).toBeNull();
    expect(view.host.querySelector('select[aria-label="Teamkarten-Spalte"]')).toBeNull();
  } finally { await view.cleanup(); }
});

it('routes editor proposals and team management separately without reading or creating pending cards', async () => {
  const view = setup(true, false, false, 'editor', { canProposePlan: true, canAcceptPlan: true });
  const onTeam = vi.fn();
  const onOpenWhiteboard = vi.fn();
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={onTeam} onOpenWhiteboard={onOpenWhiteboard} />));
    expect(view.host.querySelector('.team-card-create-trigger')).toBeNull();
    expect(view.host.querySelector('.board-project-identity')?.textContent).toContain('1 Karte · 1 Spalte');
    expect(view.host.querySelector('.task-card .task-card-footer')).toBeNull();
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-card-create-proposal button')!.click());
    expect(onOpenWhiteboard).toHaveBeenCalledOnce();
    expect(onTeam).not.toHaveBeenCalled();
    await act(async () => view.host.querySelector<HTMLButtonElement>('.board-project-masthead button')!.click());
    expect(onTeam).toHaveBeenCalledExactlyOnceWith();
    expect(view.pendingTeamCardCreate).not.toHaveBeenCalled();
    expect(view.createTeamCard).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it.each(['owner', 'admin'])('opens a newly created %s card outside the first page before acknowledging it', async (role) => {
  const view = setup(true, false, false, role, { canAcceptPlan: true });
  const createdId = uuid('000000000221');
  const createdCard = { ...board.cards[0]!, id: createdId, title: 'Verify search' };
  const page = { ...board, truncated: true };
  view.teamBoard.mockImplementation(async ({ focusCardId }) => focusCardId === createdId
    ? { ...page, cards: [...page.cards, createdCard] } : page);
  view.createTeamCard.mockResolvedValue({ cardId: createdId, repeated: false });
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />));
    await act(async () => view.host.querySelector<HTMLButtonElement>('.board-project-masthead .team-card-create-trigger')!.click());
    const input = document.querySelector<HTMLInputElement>('.task-composer input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, createdCard.title);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => document.querySelector<HTMLButtonElement>('.task-composer button[type="submit"]')!.click());
    expect(view.createTeamCard).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, expectedMemberId: uuid('000000000097'),
      columnId, title: createdCard.title, mutationId: expect.any(String) });
    expect(view.teamBoard).toHaveBeenLastCalledWith({ workspaceId, projectId, focusCardId: createdId, expectedMemberId: uuid('000000000097') });
    expect(view.host.querySelector('[aria-label="Karte Verify search"]')).not.toBeNull();
    expect(view.acknowledgeTeamCardCreate).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId,
      expectedMemberId: uuid('000000000097'), cardId: createdId, mutationId: view.createTeamCard.mock.calls[0]![0].mutationId });
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
    await act(async () => view.host.querySelector<HTMLButtonElement>('.board-filters .text-button')!.click());
    expect(view.host.querySelector('[aria-label="Karte Verify search"]')).not.toBeNull();
    await act(async () => view.host.querySelector<HTMLButtonElement>('[aria-label="Karte schließen"]')!.click());
    await act(async () => view.host.querySelector<HTMLButtonElement>('.board-filters .text-button')!.click());
    expect(view.teamBoard.mock.calls.at(-1)?.[0].focusCardId).toBeUndefined();
  } finally { await view.cleanup(); }
});

it('keeps a confirmed card pending if the host does not return it even with an explicit focus', async () => {
  const view = setup(true, false, false, 'admin', { canAcceptPlan: true });
  const createdId = uuid('000000000262');
  view.pendingTeamCardCreate.mockResolvedValue({ workspaceId, projectId, memberId: uuid('000000000097'),
    cardId: createdId, columnId, title: 'Outside page', mutationId: uuid('000000000263') });
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />));
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-card-create-pending button')!.click());
    expect(view.teamBoard).toHaveBeenLastCalledWith({ workspaceId, projectId, focusCardId: createdId, expectedMemberId: uuid('000000000097') });
    expect(view.createTeamCard).not.toHaveBeenCalled();
    expect(view.acknowledgeTeamCardCreate).not.toHaveBeenCalled();
    expect(view.host.querySelector('.team-card-create-error')?.textContent).toContain('noch nicht sichtbar');
  } finally { await view.cleanup(); }
});

it('offers a team workflow return only for the bound card opened from that workflow', async () => {
  const view = setup(false);
  const back = vi.fn(), memberId = uuid('000000000097');
  const workspace = await view.teamWorkspace();
  view.teamWorkspace.mockResolvedValue({ ...workspace, member: { ...workspace.member, workspaceId } });
  view.teamBoard.mockResolvedValue({ ...board, cards: board.cards.map(card => ({ ...card, workflowBound: true })) });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} expectedMemberId={memberId}
      focusCardId={cardId} focusToken={1} onReturnToWorkflow={back} />); });
    expect(view.host.querySelector('.remote-team-card-detail')).not.toBeNull();
    const target = '.remote-team-card-detail .return-to-workflow';
    const link = view.host.querySelector<HTMLButtonElement>(target)!;
    expect(link?.textContent).toContain('Zurück zum Workflow');
    await act(async () => link.click());
    expect(back).toHaveBeenCalledExactlyOnceWith(cardId);
    await act(async () => view.host.querySelector<HTMLButtonElement>('[aria-label="Karte schließen"]')!.click());
    await act(async () => view.host.querySelector<HTMLElement>('.task-card')!.click());
    expect(view.host.querySelector('.remote-team-card-detail')).not.toBeNull();
    expect(view.host.querySelector(target)).toBeNull();
  } finally { await view.cleanup(); }
});

it('opens an explicitly focused card from a rechecked team reminder', async () => {
  const view = setup(false);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined}
      focusCardId={cardId} focusToken={1} />); });
    expect(view.teamBoard).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, focusCardId: cardId });
    expect(view.host.querySelector('[aria-label="Karte Build sign-in"]')).not.toBeNull();
  } finally { await view.cleanup(); }
});

it('switches the same authorized cards between Kanban and a member-specific planning table', async () => {
  const memberId = uuid('000000000097');
  const preference = `team:${workspaceId}:${projectId}:${memberId}`;
  const layoutKey = `branchloom:board-layout:v1:${encodeURIComponent(preference)}`;
  const groupingKey = `branchloom:board-grouping:v1:${encodeURIComponent(preference)}`;
  localStorage.removeItem(layoutKey); localStorage.removeItem(groupingKey);
  const view = setup(false);
  view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0],
    planningArea: 'Interface', nextStep: 'Review spacing', plannedDueDate: null, memberRun: null }] });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    expect(view.host.querySelector('.task-card')).not.toBeNull();
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-layout-switch button:last-child')!.click(); });
    expect(view.host.querySelector('.task-card')).toBeNull();
    expect(view.host.querySelector('.team-planner-table')?.textContent).toContain('Review spacing');
    expect(view.host.querySelector('.team-planner-table')?.textContent).toContain('Interface');
    expect(localStorage.getItem(layoutKey)).toBe('table');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-group-switch button:last-child')!.click(); });
    expect(view.host.querySelector('.team-planner-table-group h3')?.textContent).toContain('To Do');
    expect(localStorage.getItem(groupingKey)).toBe('stage');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-planner-table-task button')!.click(); });
    expect(view.host.querySelector('[aria-label="Karte Build sign-in"]')).not.toBeNull();
    expect(view.host.querySelector('[aria-label="Team-Agentenläufe"]')).not.toBeNull();
  } finally { await view.cleanup(); localStorage.removeItem(layoutKey); localStorage.removeItem(groupingKey); }
});

it('keeps table due sorting per member and project without mutating canonical cards or invoking writes', async () => {
  const memberId = uuid('000000000097');
  const preference = `team:${workspaceId}:${projectId}:${memberId}`;
  const layoutKey = `branchloom:board-layout:v1:${encodeURIComponent(preference)}`;
  const sortKey = `branchloom:board-table-sort:v1:${encodeURIComponent(preference)}`;
  const cards = [
    { ...board.cards[0]!, id: uuid('000000000011'), title: 'Undated', planningArea: 'Interface', nextStep: null, plannedDueDate: null, completedAt: null, memberRun: null },
    { ...board.cards[0]!, id: uuid('000000000012'), title: 'Later', planningArea: 'Interface', nextStep: null, plannedDueDate: '2026-12-10', completedAt: null, memberRun: null },
    { ...board.cards[0]!, id: uuid('000000000013'), title: 'Soon', planningArea: 'Interface', nextStep: null, plannedDueDate: '2026-12-09', completedAt: null, memberRun: null },
  ];
  localStorage.removeItem(layoutKey); localStorage.removeItem(sortKey);
  let view = setup(false);
  view.teamBoard.mockResolvedValue({ ...board, cards });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-layout-switch button:last-child')!.click(); });
    const rows = () => [...view.host.querySelectorAll<HTMLTableRowElement>('.team-planner-table tr[data-card-id]')].map((row) => row.dataset.cardId);
    expect(rows()).toEqual(cards.map((card) => card.id));
    const select = view.host.querySelector<HTMLSelectElement>('select[aria-label="Teamaufgaben sortieren"]')!;
    await act(async () => { select.value = 'due'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(rows()).toEqual([cards[2]!.id, cards[1]!.id, cards[0]!.id]);
    expect(localStorage.getItem(sortKey)).toBe('due');
    expect(view.host.textContent).toContain('Board- und Agentenreihenfolge bleiben unverändert');
    expect(view.setTeamCardPriority).not.toHaveBeenCalled();
    expect(view.teamBoard).toHaveBeenCalledWith({ workspaceId, projectId });
    expect(cards.map((card) => card.title)).toEqual(['Undated', 'Later', 'Soon']);
    await view.cleanup();
    view = setup(false);
    view.teamBoard.mockResolvedValue({ ...board, cards });
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    expect(view.host.querySelector<HTMLSelectElement>('select[aria-label="Teamaufgaben sortieren"]')?.value).toBe('due');
    expect([...view.host.querySelectorAll<HTMLTableRowElement>('.team-planner-table tr[data-card-id]')].map((row) => row.dataset.cardId))
      .toEqual([cards[2]!.id, cards[1]!.id, cards[0]!.id]);
    const otherMember = `team:${workspaceId}:${projectId}:${uuid('000000000098')}`;
    expect(localStorage.getItem(`branchloom:board-table-sort:v1:${encodeURIComponent(otherMember)}`)).toBeNull();
  } finally { await view.cleanup(); localStorage.removeItem(layoutKey); localStorage.removeItem(sortKey); }
});

it('uses one personal assignee filter for Kanban, table, search and due sorting without writing cards', async () => {
  const memberId = uuid('000000000097');
  const colleagueId = uuid('000000000098');
  const scope = `team:${workspaceId}:${projectId}:${memberId}`;
  const filterKey = `branchloom:team-board-assignee:v1:${encodeURIComponent(scope)}`;
  const layoutKey = `branchloom:board-layout:v1:${encodeURIComponent(scope)}`;
  const sortKey = `branchloom:board-table-sort:v1:${encodeURIComponent(scope)}`;
  localStorage.removeItem(filterKey); localStorage.removeItem(layoutKey); localStorage.removeItem(sortKey);
  let view = setup(false);
  const cards = [
    { ...board.cards[0]!, id: uuid('000000000011'), title: 'Mine later', planningArea: 'Interface', nextStep: null, plannedDueDate: '2026-12-10', completedAt: null, assigneeMemberId: memberId, memberRun: null },
    { ...board.cards[0]!, id: uuid('000000000012'), title: 'Unassigned', planningArea: 'Interface', nextStep: null, plannedDueDate: null, completedAt: null, assigneeMemberId: null, memberRun: null },
    { ...board.cards[0]!, id: uuid('000000000013'), title: 'Colleague', planningArea: 'Interface', nextStep: null, plannedDueDate: '2026-12-08', completedAt: null, assigneeMemberId: colleagueId, memberRun: null },
    { ...board.cards[0]!, id: uuid('000000000014'), title: 'Mine soon', planningArea: 'Interface', nextStep: null, plannedDueDate: '2026-12-09', completedAt: null, assigneeMemberId: memberId, memberRun: null },
  ];
  const renderView = async () => {
    view.teamBoard.mockResolvedValue({ ...board, cards });
    view.teamProjectMembers.mockResolvedValue([{ id: memberId, displayName: 'Ada', role: 'developer', roleRevision: 0,
      projectAccess: 'edit', canEditDraft: true, canManageTask: false, canStartAgent: true },
    { id: colleagueId, displayName: 'Kai', role: 'editor', roleRevision: 0,
      projectAccess: 'edit', canEditDraft: true, canManageTask: false, canStartAgent: false }]);
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
  };
  try {
    await renderView();
    expect(view.host.querySelector('.board-filters > .board-layout-switch + .board-search')).not.toBeNull();
    expect(view.host.querySelector('.board-toolbar .board-layout-switch')).toBeNull();
    expect(view.host.querySelector('.task-card')?.textContent).not.toContain('Gemeinsamer Entwurf');
    const filter = () => view.host.querySelector<HTMLSelectElement>('select[aria-label="Teamkarten nach Verantwortung filtern"]')!;
    const choose = async (value: string) => { await act(async () => { filter().value = value; filter().dispatchEvent(new Event('change', { bubbles: true })); }); };
    expect(view.host.querySelectorAll('.task-card')).toHaveLength(4);
    await choose(`member:${memberId}`);
    expect([...view.host.querySelectorAll('.task-card')].map((item) => item.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Mine later'), expect.stringContaining('Mine soon')]));
    expect(view.host.querySelectorAll('.task-card')).toHaveLength(2);
    expect(localStorage.getItem(filterKey)).toBe(`member:${memberId}`);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-layout-switch button:last-child')!.click(); });
    const rows = () => [...view.host.querySelectorAll<HTMLTableRowElement>('.team-planner-table tr[data-card-id]')].map((row) => row.dataset.cardId);
    expect(rows()).toEqual([cards[0]!.id, cards[3]!.id]);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-group-switch button:last-child')!.click(); });
    const sort = view.host.querySelector<HTMLSelectElement>('select[aria-label="Teamaufgaben sortieren"]')!;
    await act(async () => { sort.value = 'due'; sort.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(rows()).toEqual([cards[3]!.id, cards[0]!.id]);
    const search = view.host.querySelector<HTMLInputElement>('input[aria-label="Karten suchen"]')!;
    const setInputValue = (value: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, value);
      search.dispatchEvent(new Event('input', { bubbles: true }));
    };
    await act(async () => { setInputValue('later'); });
    expect(rows()).toEqual([cards[0]!.id]);
    await act(async () => { setInputValue(''); });
    await choose('unassigned');
    expect(rows()).toEqual([cards[1]!.id]);
    await choose(`member:${colleagueId}`);
    expect(rows()).toEqual([cards[2]!.id]);
    expect(view.assignTeamCard).not.toHaveBeenCalled();
    expect(view.setTeamCardPriority).not.toHaveBeenCalled();
    await view.cleanup();
    view = setup(false);
    await renderView();
    expect(filter().value).toBe(`member:${colleagueId}`);
    expect(rows()).toEqual([cards[2]!.id]);
  } finally { await view.cleanup(); localStorage.removeItem(filterKey); localStorage.removeItem(layoutKey); localStorage.removeItem(sortKey); }
});

it('opens the canonical proposal form from a member table row without a direct card write', async () => {
  const layoutKey = `branchloom:board-layout:v1:${encodeURIComponent(`team:${workspaceId}:${projectId}:${uuid('000000000097')}`)}`;
  localStorage.removeItem(layoutKey);
  const view = setup(false, false, false, 'editor', { canProposePlan: true });
  view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0],
    planningArea: 'Review', nextStep: 'Check the plan', plannedDueDate: '2026-12-09', memberRun: null }] });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-layout-switch button:last-child')!.click(); });
    const action = [...view.host.querySelectorAll<HTMLButtonElement>('.team-planner-table-action button')]
      .find((button) => button.textContent?.includes('Änderung vorschlagen'))!;
    await act(async () => { action.click(); });
    expect(view.host.querySelector('.remote-team-card-detail .team-planning-requests form')).not.toBeNull();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Vorgeschlagener Planungsbereich');
    expect(view.host.querySelector<HTMLInputElement>('input[aria-label="Vorgeschlagener Termin"]')?.value)
      .toBe('2026-12-09');
    expect(view.setTeamCardPriority).not.toHaveBeenCalled();
  } finally { await view.cleanup(); localStorage.removeItem(layoutKey); }
});

it('routes an admin table indicator to the exact pending request in canonical review', async () => {
  const layoutKey = `branchloom:board-layout:v1:${encodeURIComponent(`team:${workspaceId}:${projectId}:${uuid('000000000097')}`)}`;
  localStorage.removeItem(layoutKey);
  const view = setup(true, false, false, 'admin', { canProposePlan: true, canAcceptPlan: true });
  const requestId = uuid('000000000075');
  view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0],
    planningArea: 'Review', nextStep: null, plannedDueDate: null, memberRun: null }] });
  view.pendingCardPlanningDecisions.mockResolvedValue({ items: [{ requestId, cardId,
    cardTitle: 'Build sign-in', authorName: 'Alex', createdAt: '2026-12-05T05:00:00Z',
    hasSource: false }], truncated: false });
  view.teamCardPlanningRequests.mockResolvedValue([{ id: requestId, projectId, cardId,
    authorId: uuid('000000000076'), authorName: 'Alex', planningArea: 'Access',
    nextStep: 'Review scope', plannedDueDate: null, updatesPlannedDueDate: false,
    rationale: 'The plan needs an owner.', baseRevision: 0, sourceMessageId: null,
    sourceManagerReplyId: null, status: 'pending', createdAt: '2026-12-05T05:00:00Z',
    decidedAt: null, decidedBy: null, decisionReason: null, committedRevision: null }]);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-layout-switch button:last-child')!.click(); });
    expect(view.pendingCardPlanningDecisions).toHaveBeenCalledWith({ workspaceId, projectId });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-planner-table-action button')!.click(); });
    expect(view.host.querySelector(`#team-planning-request-${requestId}`)?.getAttribute('data-focused')).toBe('true');
    expect(view.host.querySelector(`#team-planning-request-${requestId}`)?.textContent).toContain('Review scope');
  } finally { await view.cleanup(); localStorage.removeItem(layoutKey); }
});

it.each(['truncated', 'error'] as const)('opens per-card review when the project request index is %s', async (coverage) => {
  const layoutKey = `branchloom:board-layout:v1:${encodeURIComponent(`team:${workspaceId}:${projectId}:${uuid('000000000097')}`)}`;
  localStorage.removeItem(layoutKey);
  const otherCardId = uuid('000000000005');
  const missingRequestId = uuid('000000000076');
  const view = setup(true, false, false, 'admin', { canProposePlan: true, canAcceptPlan: true });
  view.teamBoard.mockResolvedValue({ ...board, cards: [board.cards[0], { ...board.cards[0], id: otherCardId,
    title: 'Review missing request' }] });
  view.teamCardPlanningRequests.mockResolvedValue([{ id: missingRequestId, projectId, cardId: otherCardId,
    authorId: uuid('000000000077'), authorName: 'Alex', planningArea: 'Review', nextStep: 'Check the scope',
    plannedDueDate: null, updatesPlannedDueDate: false, rationale: 'Needs review.', baseRevision: 0,
    sourceMessageId: null, sourceManagerReplyId: null, status: 'pending', createdAt: '2026-12-05T05:00:00Z',
    decidedAt: null, decidedBy: null, decisionReason: null, committedRevision: null }]);
  if (coverage === 'truncated') view.pendingCardPlanningDecisions.mockResolvedValue({
    items: [{ requestId: uuid('000000000075'), cardId, cardTitle: 'Build sign-in',
      authorName: 'Alex', createdAt: '2026-12-05T05:00:00Z', hasSource: false }], truncated: true });
  else view.pendingCardPlanningDecisions.mockRejectedValue(new Error('Request index unavailable.'));
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-layout-switch button:last-child')!.click(); });
    await act(async () => { await Promise.resolve(); });
    const row = view.host.querySelector<HTMLElement>(`[data-card-id="${otherCardId}"] .team-planner-table-action`)!;
    expect(row.textContent).toContain('Anträge in Karte prüfen');
    expect(row.textContent).not.toContain('—');
    expect(view.host.querySelector('.team-planner-table-note[role="status"]')?.textContent)
      .toContain(coverage === 'truncated' ? 'Mehr als 100 Anträge' : 'Antragsübersicht nicht erreichbar');
    await act(async () => { row.querySelector('button')!.click(); });
    expect(view.host.querySelector('[aria-label="Karte Review missing request"]')).not.toBeNull();
    expect(view.teamCardPlanningRequests).toHaveBeenCalledWith({ workspaceId, projectId, cardId: otherCardId });
    expect(view.host.querySelector(`#team-planning-request-${missingRequestId}`)?.textContent).toContain('Check the scope');
  } finally { await view.cleanup(); localStorage.removeItem(layoutKey); }
});

it('reports an opened member card and clears the location on close or unmount', async () => {
  const view = setup(false);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    expect(boardCardLocation(projectId)).toBeNull();
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(boardCardLocation(projectId)).toBe(cardId);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('button[aria-label="Karte schließen"]')!.click(); });
    expect(boardCardLocation(projectId)).toBeNull();
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(boardCardLocation(projectId)).toBe(cardId);
  } finally {
    await view.cleanup();
    expect(boardCardLocation(projectId)).toBeNull();
  }
});

it('refreshes earlier group receipts in one scheduled poll without overlap or repeated snapshots', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const view = setup(false);
  const first = { sequence: 1, projectId, cardId, cardTitle: 'Sign-in form',
    runId: uuid('000000000098'), actorId: uuid('000000000096'), actorName: 'Alex',
    kind: 'succeeded', occurredAt: '2026-11-29T10:30:00.000Z' };
  const second = { ...first, sequence: 2, cardId: uuid('000000000077'), runId: uuid('000000000099'),
    cardTitle: 'Sign-in tests', occurredAt: '2026-11-29T10:31:00.000Z' };
  const reviewMove = { movedAt: '2026-11-29T10:31:01.000Z', committedRevision: 7, afterGroupCheck: true };
  const cursors = () => view.teamMemberRunEvents.mock.calls.map(([input]) => input.afterSequence);
  const tick = (ms = 3_000) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  view.teamMemberRunEvents
    .mockResolvedValueOnce({ events: [first], hasMore: false })
    .mockResolvedValueOnce({ events: [{ ...second, reviewMove }], hasMore: false })
    .mockImplementationOnce(async () => {
      await pending;
      return { events: [{ ...first, reviewMove }, { ...second, reviewMove }], hasMore: false };
    });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    const toggle = view.host.querySelector<HTMLButtonElement>('.team-member-activity-dock .board-session-toggle')!;
    expect(cursors()).toEqual([0]);
    await tick();
    expect(cursors()).toEqual([0, 1]);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await act(async () => { toggle.click(); });
    expect(view.host.querySelectorAll('.team-member-review-receipt')).toHaveLength(1);
    await tick(12_000);
    expect(cursors()).toEqual([0, 1, 0]);
    await act(async () => { release(); });
    expect(view.host.querySelectorAll('.team-member-event')).toHaveLength(2);
    expect(view.host.querySelectorAll('.team-member-review-receipt')).toHaveLength(2);
    expect(view.host.querySelector<HTMLTimeElement>('.team-member-review-receipt time')?.dateTime).toBe(reviewMove.movedAt);
    expect(view.host.querySelector('.team-member-event')?.hasAttribute('disabled')).toBe(true);
    await tick(9_000);
    expect(cursors()).toEqual([0, 1, 0, 2, 2, 2]);
    view.teamMemberRunEvents.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
    await tick();
    expect(toggle.textContent).toContain('Letzter Stand');
    expect(view.host.querySelectorAll('.team-member-review-receipt')).toHaveLength(2);
    view.teamMemberRunEvents.mockRejectedValueOnce(new Error('Access revoked.'));
    await tick();
    expect(view.host.querySelector('.team-member-event')).toBeNull();
    expect(view.host.textContent).not.toContain('Sign-in tests');
    await tick();
    expect(cursors().at(-1)).toBe(0);
  } finally { release(); await view.cleanup(); vi.useRealTimers(); }
});

it('checks the own agents again on its own when the connection is back', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const view = setup(false, true);
  const worker = () => view.host.querySelector('.remote-member-worker')?.textContent;
  const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    view.teamMemberRunForCard.mockRejectedValue(new Error("Error invoking remote method 'studio:teamMemberRunForCard': Error: Coordinator is unavailable."));
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(worker()).toContain('Agentenstart konnte nicht geprüft werden.');
    expect(worker()).toContain('Der Teamserver ist gerade nicht erreichbar.');
    await tick();
    expect(worker()).toContain('Agentenstart konnte nicht geprüft werden.');
    view.teamMemberRunForCard.mockResolvedValue(null);
    await tick();
    expect(worker()).not.toContain('Agentenstart konnte nicht geprüft werden.');
    expect(worker()).not.toContain('nicht erreichbar');
    expect(view.host.querySelector('.remote-member-worker-agent select')?.textContent).toContain('Local Codex');
    // What was chosen stays, because nothing is read again after that.
    const read = vi.mocked(window.studio.agents).mock.calls.length;
    await tick();
    expect(window.studio.agents).toHaveBeenCalledTimes(read);
  } finally { await view.cleanup(); vi.useRealTimers(); }
});

it('shows authenticated member transitions with their card source in the shared activity dock', async () => {
  const view = setup(false);
  view.teamMemberRunEvents.mockResolvedValue({ events: [{ sequence: 1, projectId, cardId,
    cardTitle: 'Build sign-in', runId: uuid('000000000098'), actorId: uuid('000000000096'),
    actorName: 'Alex', kind: 'dispatching', occurredAt: '2026-11-29T10:30:00.000Z' }], hasMore: false });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    expect(view.teamMemberRunEvents).toHaveBeenCalledWith({ workspaceId, projectId, afterSequence: 0 });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-member-activity-dock .board-session-toggle')!.click(); });
    expect(view.host.querySelector('[aria-label="Bestätigte Agentenereignisse"]')?.textContent)
      .toContain('Agentenstart');
    const event = view.host.querySelector<HTMLButtonElement>('.team-member-event')!;
    expect(event.textContent).toContain('Build sign-in');
    await act(async () => { event.click(); });
    expect(view.host.querySelector('[aria-label="Karte Build sign-in"]')).not.toBeNull();
  } finally { await view.cleanup(); }
});

it('does not offer a member-run stop request to a developer even with task-management capability', async () => {
  const view = setup(true, false, false, 'developer');
  const run = { id: uuid('000000000099'), workspaceId, projectId, cardId,
    actorId: uuid('000000000096'), deviceId: uuid('000000000095'), mutationId: uuid('000000000094'),
    cardRevision: 0, baseCommit: 'a'.repeat(40), cardTitle: 'Build sign-in', state: 'running',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), expiresAt: new Date().toISOString(),
    stopRequestedAt: null, exitCode: null, changedPaths: [] };
  view.teamMemberRunForCard.mockResolvedValue(run);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.host.querySelector('.team-member-run-summary-line')!.textContent).toBe('LäuftTeammitglied');
    expect(view.host.textContent).not.toContain('Stopp anfordern');
    expect(view.requestTeamMemberRunStop).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('lets a project admin request a stop but shows it as pending rather than finished', async () => {
  const view = setup(true, false, false, 'admin');
  const run = { id: uuid('000000000099'), workspaceId, projectId, cardId,
    actorId: uuid('000000000096'), deviceId: uuid('000000000095'), mutationId: uuid('000000000094'),
    cardRevision: 0, baseCommit: 'a'.repeat(40), cardTitle: 'Build sign-in', state: 'running',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), expiresAt: new Date().toISOString(),
    stopRequestedAt: null, exitCode: null, changedPaths: [] };
  view.teamMemberRunForCard.mockResolvedValue(run);
  view.requestTeamMemberRunStop.mockResolvedValue({ run: { ...run, stopRequestedAt: new Date().toISOString() }, repeated: false });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    await act(async () => { [...view.host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === 'Stopp anfordern')!.click(); });
    expect(view.requestTeamMemberRunStop).toHaveBeenCalledWith({ workspaceId, projectId, runId: run.id, mutationId: expect.any(String) });
    expect(view.host.textContent).toContain('Stopp angefragt');
    expect(view.host.textContent).toContain('bleibt die Karte belegt');
    expect(view.host.textContent).not.toContain('Der Agent ist ohne Fehler fertig geworden.');
  } finally { confirm.mockRestore(); await view.cleanup(); }
});

it('says why a run on this device was cut off and offers to start it again', async () => {
  const run = { id: uuid('000000000099'), workspaceId, projectId, cardId, actorId: uuid('000000000097'), deviceId: uuid('000000000095'), mutationId: uuid('000000000094'),
    cardRevision: 0, baseCommit: 'a'.repeat(40), cardTitle: 'Build sign-in', state: 'failed', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), expiresAt: new Date().toISOString(),
    stopRequestedAt: null, exitCode: null, changedPaths: [] };
  const show = async (state: string, interrupted: string, more: { stopRequestedAt?: string; runId?: string } = {}) => {
    const view = setup(true, true);
    view.teamMemberRunForCard.mockResolvedValue({ ...run, state, stopRequestedAt: more.stopRequestedAt ?? null });
    view.pendingTeamMemberReportForCard.mockResolvedValue({ runId: more.runId ?? run.id, interrupted });
    try {
      await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
      await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
      return { text: view.host.textContent!, start: view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!.textContent };
    } finally { await view.cleanup(); }
  };
  const freed = await show('failed', 'freed');
  expect(freed.text).toContain('Branchloom wurde geschlossen, während der Agent gearbeitet hat. Die Karte ist wieder frei.Zur Ausführung');
  expect(freed.start).toBe('Noch einmal starten');
  const working = await show('running', 'working');
  expect(working.text).toContain('Der Agent arbeitet noch, obwohl Branchloom geschlossen wurde.');
  expect(working.start).toBe('Agent starten');
  expect((await show('running', 'working', { stopRequestedAt: new Date().toISOString() })).text).toContain('Branchloom beendet den Agenten gerade.');
  expect((await show('running', 'waiting')).text).toContain('Die Karte wird frei, sobald das Team erreichbar ist.');
  // Somebody else has started the card since then.
  expect((await show('failed', 'freed', { runId: uuid('000000000093') })).text).not.toContain('Branchloom wurde geschlossen');
});

it('keeps a late stop receipt on its original card when the admin opens another card', async () => {
  const view = setup(true, false, false, 'admin');
  const secondCardId = uuid('000000000005');
  const secondCard = { ...board.cards[0], id: secondCardId, title: 'Build profile' };
  view.teamBoard.mockResolvedValue({ ...board, cards: [...board.cards, secondCard] });
  const runA = { id: uuid('000000000099'), workspaceId, projectId, cardId,
    actorId: uuid('000000000096'), deviceId: uuid('000000000095'), mutationId: uuid('000000000094'),
    cardRevision: 0, baseCommit: 'a'.repeat(40), cardTitle: 'Build sign-in', state: 'running',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), expiresAt: new Date().toISOString(),
    stopRequestedAt: null, exitCode: null, changedPaths: [] };
  const runB = { ...runA, id: uuid('000000000098'), cardId: secondCardId,
    cardTitle: 'Build profile', actorId: uuid('000000000097') };
  view.teamMemberRunForCard.mockImplementation(({ cardId: requestedCard }: { cardId: string }) =>
    Promise.resolve(requestedCard === cardId ? runA : runB));
  type StopReceipt = { run: Omit<typeof runA, 'stopRequestedAt'> & { stopRequestedAt: string }; repeated: boolean };
  let resolveA!: (value: StopReceipt) => void;
  const pendingA = new Promise<StopReceipt>((resolve) => { resolveA = resolve; });
  view.requestTeamMemberRunStop.mockImplementation(({ runId }: { runId: string }) =>
    runId === runA.id ? pendingA : Promise.resolve({ run: { ...runB, stopRequestedAt: new Date().toISOString() }, repeated: false }));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>(`[aria-label="Karte „Build sign-in“ in „To Do“ öffnen"]`)!.click(); });
    await act(async () => { [...view.host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === 'Stopp anfordern')!.click(); });
    expect(view.requestTeamMemberRunStop).toHaveBeenCalledWith({ workspaceId, projectId, runId: runA.id, mutationId: expect.any(String) });

    await act(async () => { view.host.querySelector<HTMLButtonElement>(`[aria-label="Karte „Build profile“ in „To Do“ öffnen"]`)!.click(); });
    expect(view.host.querySelector('.team-member-run-summary')?.textContent).toContain('Ada');
    expect([...view.host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === 'Stopp anfordern')?.disabled).toBe(false);

    await act(async () => { resolveA({ run: { ...runA, stopRequestedAt: new Date().toISOString() }, repeated: false }); });
    expect(view.host.querySelector('.team-member-run-summary')?.textContent).toContain('Ada');
    expect(view.host.querySelector('.team-member-run-summary')?.textContent).not.toContain('Stopp angefordert');
    await act(async () => { [...view.host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === 'Stopp anfordern')!.click(); });
    expect(view.requestTeamMemberRunStop).toHaveBeenLastCalledWith({ workspaceId, projectId, runId: runB.id, mutationId: expect.any(String) });
  } finally { confirm.mockRestore(); resolveA({ run: runA, repeated: false }); await view.cleanup(); }
});

it('asks before a typed proposal is lost with the card, and no more once it is sent', async () => {
  const view = setup(false, false, false, 'editor', { canProposePlan: true });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const propose = vi.fn(async () => ({}));
  Object.assign(window.studio, { proposeTeamCardPlanning: propose });
  const type = (selector: string, text: string) => act(async () => {
    const field = view.host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const click = (selector: string) => act(async () => { view.host.querySelector<HTMLElement>(selector)!.click(); });
  const step = '[aria-label="Vorgeschlagener nächster Schritt"]';
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await click('.task-card');
    await type(step, 'Set the pillars first');
    await click('[aria-label="Karte schließen"]');
    expect(confirm).toHaveBeenCalledOnce();
    expect(view.host.querySelector<HTMLInputElement>(step)!.value).toBe('Set the pillars first');
    await type('.team-planning-requests form textarea', 'The bank is firm.');
    await click('.team-planning-requests form button[type="submit"]');
    expect(propose).toHaveBeenCalledOnce();
    expect(view.host.querySelector<HTMLInputElement>(step)!.value).toBe('Set the pillars first');
    await click('[aria-label="Karte schließen"]');
    expect(confirm).toHaveBeenCalledOnce();
    expect(view.host.querySelector('.remote-team-card-detail')).toBeNull();
  } finally { confirm.mockRestore(); await view.cleanup(); }
});

it('shows a local terminal report awaiting coordinator confirmation without offering a second start', async () => {
  const view = setup(false);
  const runId = uuid('000000000099');
  view.pendingTeamMemberReportForCard.mockResolvedValue({ runId, state: 'succeeded' });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.pendingTeamMemberReportForCard).toHaveBeenCalledWith({ workspaceId, projectId, cardId });
    expect(view.host.textContent).toContain('Der lokale Agentenlauf ist beendet.');
    expect(view.host.textContent).toContain('wartet auf Bestätigung');
    expect(view.host.textContent).toContain('nur dieser Bericht erneut gesendet');
    expect(view.host.querySelector('[aria-label="Eigener Agent"]')).toBeNull();
    expect(view.host.querySelector('button.primary-button')).toBeNull();
  } finally { await view.cleanup(); }
});

it('retains the unsaved team agreement on Escape, backdrop and close until discard is confirmed', async () => {
  const view = setup(false, true, false, 'admin', { canAcceptPlan: true });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const save = vi.fn();
  Object.assign(window.studio, { teamCoordination: vi.fn().mockResolvedValue({
    workspaceId, projectId, cardId, canManage: true, group: null,
  }), saveTeamCoordination: save });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    const click = (selector: string) => act(async () => { view.host.querySelector<HTMLElement>(selector)!.click(); });
    await click('.task-card');
    await click('.team-coordination summary');
    expect(window.studio.teamCoordination).toHaveBeenCalledWith({ workspaceId, projectId, cardId, expectedMemberId: uuid('000000000097') });
    await click('.team-coordination-actions .secondary-button');
    const editor = view.host.querySelector<HTMLTextAreaElement>('.team-coordination-editor textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(editor, 'Keep this draft');
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { editor.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })); });
    await act(async () => { view.host.querySelector('.remote-team-card-backdrop')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    await click('[aria-label="Karte schließen"]');
    expect(confirm).toHaveBeenCalledTimes(3);
    expect(view.host.querySelector<HTMLTextAreaElement>('.team-coordination-editor textarea')?.value).toBe('Keep this draft');
    confirm.mockReturnValue(true);
    await click('[aria-label="Karte schließen"]');
    expect(view.host.querySelector('.remote-team-card-detail')).toBeNull();
    expect(save).not.toHaveBeenCalled();
  } finally { confirm.mockRestore(); await view.cleanup(); }
});

it('keeps the failed team context check visible when a worker never started', async () => {
  const view = setup(false, true);
  const startError = 'Start abgebrochen. Prüfe die Absprache im Team-Memory.';
  view.startTeamMemberAgent.mockResolvedValue({ runId: uuid('000000000099'), state: 'failed',
    exitCode: null, reportConfirmed: true, startError });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    await selectLocalProfile(view.host);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!.click(); });
    expect(view.host.textContent).toContain(startError);
    expect(view.host.textContent).not.toContain('Ergebnis im Worktree prüfen');
  } finally { await view.cleanup(); }
});

it('lets a member select a Codex model for a single card without changing the saved agent', async () => {
  const view = setup(false, true);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    await selectLocalProfile(view.host);
    const field = view.host.querySelector<HTMLInputElement>('.remote-worker-model input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'test-model');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!.click(); });
    expect(view.startTeamMemberAgent).toHaveBeenCalledWith({ workspaceId, projectId, cardId, expectedMemberId: uuid('000000000097'),
      expectedRevision: 0, agentId: uuid('000000000098'), model: 'test-model' });
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.host.querySelector<HTMLInputElement>('.remote-worker-model input')!.value).toBe('');
  } finally { await view.cleanup(); }
});

it('adds the limited request channel only to the explicitly selected manual run and resets consent', async () => {
  const view = setup(false, true, false, 'developer');
  view.teamBoard.mockResolvedValue({ ...board, supportsRunSupplements: true });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => view.host.querySelector<HTMLButtonElement>('.task-card')!.click());
    await selectLocalProfile(view.host);
    const option = () => view.host.querySelector<HTMLInputElement>('.run-supplement-choice input')!;
    expect(option().checked).toBe(false);
    await act(async () => option().click());
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
    await act(async () => view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!.click());
    expect(view.startTeamMemberAgent).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, cardId,
      expectedMemberId: uuid('000000000097'), expectedRevision: 0, agentId: uuid('000000000098'), allowSupplements: true });
    expect(option().checked).toBe(false);
  } finally { await view.cleanup(); }
});

it('lets Claude Code run commands only after a choice on this computer, and shows the task it then gets', async () => {
  const view = setup(false, true, false, 'developer');
  const profile = { id: uuid('000000000098'), name: 'Own profile', command: 'claude', args: [] as string[], model: null, enabled: true };
  const claudeCommands = vi.fn(async (project: string) => ({ projectId: project, shared: true, allowed: false }));
  const setClaudeCommands = vi.fn(async (input: object) => input);
  const previewTeamMemberStart = vi.fn(async (_input: object) => ({ text: 'Task', characters: 4, surplus: 0, attachments: 0, left: [], missingCode: [], parts: [{ id: 'title', characters: 4 }] }));
  Object.assign(window.studio, { claudeCommands, setClaudeCommands, previewTeamMemberStart, agents: vi.fn(async () => [{ ...profile, kind: 'claude' }]) });
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 450)); });
  const option = () => view.host.querySelector<HTMLInputElement>('.claude-command-choice input');
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => view.host.querySelector<HTMLButtonElement>('.task-card')!.click());
    await selectLocalProfile(view.host);
    await settle();
    expect(claudeCommands).toHaveBeenCalledWith(projectId);
    expect(option()!.checked).toBe(false);
    const asked = previewTeamMemberStart.mock.calls.length;
    await act(async () => option()!.click());
    await settle();
    expect(setClaudeCommands).toHaveBeenCalledExactlyOnceWith({ projectId, shared: true, allowed: true });
    expect(option()!.checked).toBe(true);
    expect(previewTeamMemberStart.mock.calls.length).toBeGreaterThan(asked);
    // The choice belongs to this computer, so the start does not carry it to the team server.
    await act(async () => view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!.click());
    expect(view.startTeamMemberAgent.mock.calls[0]![0]).not.toHaveProperty('commands');
  } finally { await view.cleanup(); }
});

it.each([['codex', []], ['claude', ['--permission-mode', 'plan']]] as const)('offers no such choice for %s with %j', async (kind, args) => {
  const view = setup(false, true, false, 'developer');
  const claudeCommands = vi.fn(async (project: string) => ({ projectId: project, shared: true, allowed: false }));
  Object.assign(window.studio, { claudeCommands, agents: vi.fn(async () => [{ id: uuid('000000000098'), name: 'Own profile', command: kind, args: [...args], model: null, enabled: true, kind }]) });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => view.host.querySelector<HTMLButtonElement>('.task-card')!.click());
    await selectLocalProfile(view.host);
    expect(view.host.querySelector('.remote-member-worker-agent')).not.toBeNull();
    expect(view.host.querySelector('.claude-command-choice')).toBeNull();
    expect(claudeCommands).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('shows what the agent gets before the start and starts with exactly that choice', async () => {
  const view = setup(false, true, false, 'developer');
  const preview = { text: 'Task: Preis anzeigen', characters: 420, surplus: 0, attachments: 0, left: [], missingCode: [],
    memberTask: 'checked-member-task', parts: [{ id: 'title', characters: 20, version: 'v1' }, { id: 'criteria', characters: 200, count: 2 }, { id: 'split', characters: 90 }] };
  const previewTeamMemberStart = vi.fn(async (_input: object) => preview);
  Object.assign(window.studio, { previewTeamMemberStart });
  view.teamBoard.mockResolvedValue({ ...board, supportsRunSupplements: true });
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 450)); });
  const start = { workspaceId, projectId, cardId, expectedMemberId: uuid('000000000097'), expectedRevision: 0, agentId: uuid('000000000098') };
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => view.host.querySelector<HTMLButtonElement>('.task-card')!.click());
    expect(view.host.querySelector('.remote-card-receives')).not.toBeNull();
    await selectLocalProfile(view.host);
    await settle();
    expect(previewTeamMemberStart).toHaveBeenLastCalledWith(start);
    const shown = () => view.host.querySelector('.remote-member-worker .card-start-preview')!;
    expect(shown().querySelector('summary')!.textContent).toBe('Der Agent bekommt: Auftrag, 2 Kriterien und 1 weiterer Teil · 420 Zeichen');
    expect(view.host.querySelector('.remote-card-receives')).toBeNull();
    // Whatever changes the text asks for it again.
    await act(async () => view.host.querySelector<HTMLInputElement>('.run-supplement-choice input')!.click());
    await settle();
    expect(previewTeamMemberStart).toHaveBeenLastCalledWith({ ...start, allowSupplements: true });
    await act(async () => shown().querySelector<HTMLInputElement>('li input')!.click());
    await settle();
    expect(previewTeamMemberStart).toHaveBeenLastCalledWith({ ...start, allowSupplements: true, leaveOut: ['split'] });
    await act(async () => view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!.click());
    expect(view.startTeamMemberAgent).toHaveBeenCalledExactlyOnceWith({ ...start, allowSupplements: true, leaveOut: ['split'], expectedRules: '[]', expectedMemberTask: 'checked-member-task' });
  } finally { await view.cleanup(); }
});

it('requires a separate decision on the worker card and distinguishes that decision from a tool read', async () => {
  const view = setup(false, true, false, 'developer');
  const runId = uuid('000000000088'), actorId = uuid('000000000097');
  const requestId = uuid('000000000051');
  const teamRunSupplement = vi.fn(async (input: { action: string }) => ({ ...input, requestId, actorId,
    createdAt: board.observedAt, state: input.action === 'release' ? 'released' : 'offered',
    canRelease: input.action === 'status', text: 'Leere Felder rot markieren' }));
  Object.assign(window.studio, { teamRunSupplement });
  view.teamBoard.mockResolvedValue({ ...board, supportsRunSupplements: true, cards: [{
    ...board.cards[0], supplement: { runId, state: 'offered' }, memberRun: { runId, actorId, actorName: 'Jo',
      state: 'running', updatedAt: board.observedAt, stopRequestedAt: null } }] });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => view.host.querySelector<HTMLButtonElement>('.task-card')!.click());
    expect(teamRunSupplement).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, cardId, runId,
      expectedMemberId: actorId, action: 'status' });
    const panel = view.host.querySelector('.team-run-supplement')!;
    expect(panel.textContent).toContain('Leere Felder rot markieren');
    await act(async () => panel.querySelector<HTMLButtonElement>('.secondary-button')!.click());
    expect(teamRunSupplement).toHaveBeenLastCalledWith({ workspaceId, projectId, cardId, runId,
      expectedMemberId: actorId, action: 'release', confirmed: true, requestId });
    expect(panel.textContent).toContain('Freigegeben · Abruf offen');
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('retains the chosen device profile when its CLI is missing and rechecks only local IDs before allowing a start', async () => {
  const view = setup(false, true);
  const id = uuid('000000000098');
  const key = memberAgentPreferenceKey(workspaceId, projectId, uuid('000000000097'));
  window.localStorage.setItem(key, id);
  const row = { profileId: id, command: 'codex', kind: 'codex', version: null };
  const locateAgents = vi.fn().mockResolvedValueOnce([{ ...row, available: false, status: 'missing' }])
    .mockResolvedValue([{ ...row, available: true, status: 'found' }]);
  const detectAgents = vi.fn();
  const agentProgramAction = vi.fn();
  Object.assign(window.studio, { locateAgents, detectAgents, agentProgramAction });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />); });
    expect(locateAgents).not.toHaveBeenCalled();
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(locateAgents).toHaveBeenCalledExactlyOnceWith({ profileIds: [id], refresh: false });
    const start = view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!;
    expect(start.disabled).toBe(true);
    expect(view.host.querySelector('.agent-availability')?.textContent).toContain('Programm fehlt');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.agent-availability button:last-of-type')!.click(); });
    expect(locateAgents).toHaveBeenLastCalledWith({ profileIds: [id], refresh: true });
    expect(start.disabled).toBe(false);
    expect(view.host.querySelector<HTMLSelectElement>('.remote-member-worker-agent select')?.value).toBe(id);
    expect(window.localStorage.getItem(key)).toBe(id);
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
    expect(detectAgents).not.toHaveBeenCalled();
    expect(agentProgramAction).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('explains a card-only run until a workflow step is selected again without changing start permissions', async () => {
  const view = setup(false, true, false, 'developer');
  const card = { ...board.cards[0]!, id: 'c801c16b-35b7-46d4-b2b7-018d052721a8' };
  const assigned = { ...card, workflowBound: true, assigneeMemberId: uuid('000000000097'), revision: 1 };
  const step = { planId: '5b6eb211-29bb-443f-ba75-12cfae7b5af7', planRevision: 4, step: 1, stepRevision: 3 };
  const teamWorkflowPlans = vi.fn().mockResolvedValue({
    workspaceId, projectId, memberId: assigned.assigneeMemberId, supportsConfirmedSteps: true,
    selected: { id: step.planId, active: true, revision: step.planRevision,
      plan: { tasks: [{ steps: [{ role: 'coding', instruction: 'Show the timetable', columnId }] }] },
      cards: [{ cardId: card.id, step: 1, progress: { columnId, state: 'selected', revision: step.stepRevision, cardRevision: 1 } }] },
  });
  Object.assign(window.studio, { teamWorkflowPlans });
  const refresh = () => act(async () => { view.host.querySelector<HTMLButtonElement>('.board-filters > .text-button')!.click(); });
  const agent = () => view.host.querySelector<HTMLSelectElement>('.remote-member-worker-agent select')!;
  const start = () => view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!;
  const hint = 'Dieser Lauf zählt nicht für den Workflow.';
  view.teamBoard.mockResolvedValue({ ...board, cards: [card] });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.host.textContent).not.toContain(hint);
    view.teamBoard.mockResolvedValue({ ...board, cards: [assigned] });
    await refresh();
    const note = document.getElementById(agent().getAttribute('aria-describedby')!)!;
    expect(note.textContent).toContain(hint);
    expect(note.textContent).toContain('unter „Workflows“');
    expect(note.textContent).toContain('Teamleitung');
    await selectLocalProfile(view.host);
    expect(start().disabled).toBe(false);
    expect(view.host.textContent).toContain(hint);
    expect(teamWorkflowPlans).not.toHaveBeenCalled();

    view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...assigned, workflowStep: step }] });
    await refresh();
    expect(view.host.textContent).not.toContain(hint);
    expect(agent().hasAttribute('aria-describedby')).toBe(false);
    expect(start().disabled).toBe(true);
    await act(async () => { view.host.querySelector<HTMLInputElement>('.team-step-start input[type=checkbox]')!.click(); });
    expect(start().disabled).toBe(false);
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('offers the member-owned agent only with the project capability and uses the local profile', async () => {
  const view = setup(false, true);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.host.textContent).toContain('Auf meinem Gerät ausführen');
    expect(view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!.disabled).toBe(true);
    await selectLocalProfile(view.host);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!.click(); });
    expect(view.startTeamMemberAgent).toHaveBeenCalledWith({ workspaceId, projectId, cardId, expectedMemberId: uuid('000000000097'),
      expectedRevision: 0, agentId: uuid('000000000098') });
  } finally { await view.cleanup(); }
});

it('shows the owner pause on the shared board and disables member starts until resume', async () => {
  const view = setup(false, true);
  view.teamBoard.mockResolvedValue({ ...board, projectPauseState: 'requested' });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    await selectLocalProfile(view.host);
    const start = view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!;
    expect(view.host.querySelector('.remote-team-board-pause')?.textContent).toContain('Projektpause angefordert');
    expect(start.disabled).toBe(true);
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();

    view.teamBoard.mockResolvedValue({ ...board, projectPauseState: 'paused' });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-filters .text-button')!.click(); });
    expect(view.host.querySelector('.remote-team-board-pause')?.textContent).toContain('Projekt sicher angehalten');
    expect(start.disabled).toBe(true);

    view.teamBoard.mockResolvedValue(board);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-filters .text-button')!.click(); });
    expect(view.host.querySelector('.remote-team-board-pause')).toBeNull();
    expect(start.disabled).toBe(false);
  } finally { await view.cleanup(); }
});

it('remembers the chosen local CLI and requires a new selection if it is disabled', async () => {
  const view = setup(false, true);
  const memberId = uuid('000000000097');
  const firstId = uuid('000000000098');
  const secondId = uuid('000000000093');
  const storageKey = memberAgentPreferenceKey(workspaceId, projectId, memberId);
  const profiles = [
    { id: firstId, name: 'Local Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true },
    { id: secondId, name: 'Local Gemini', kind: 'custom', command: 'gemini', args: [], model: null, enabled: true },
  ];
  vi.mocked(window.studio.agents).mockResolvedValue(profiles as Awaited<ReturnType<typeof window.studio.agents>>);
  try {
    window.localStorage.removeItem(storageKey);
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    const select = view.host.querySelector<HTMLSelectElement>('.remote-member-worker-agent select')!;
    expect(select.value).toBe('');
    expect(view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!.disabled).toBe(true);
    await act(async () => { select.value = secondId; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(window.localStorage.getItem(storageKey)).toBe(secondId);
    await act(async () => { view.root.render(<></>); });
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.host.querySelector<HTMLSelectElement>('.remote-member-worker-agent select')?.value).toBe(secondId);

    await act(async () => { view.root.render(<></>); });
    vi.mocked(window.studio.agents).mockResolvedValue([{ ...profiles[0], enabled: true }, { ...profiles[1], enabled: false }] as Awaited<ReturnType<typeof window.studio.agents>>);
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    const replacement = view.host.querySelector<HTMLSelectElement>('.remote-member-worker-agent select')!;
    const start = view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!;
    expect(replacement.value).toBe('');
    expect(replacement.selectedOptions[0]?.disabled).toBe(true);
    expect(view.host.textContent).toContain('Das bisherige Profil ist nicht verfügbar');
    expect(start.disabled).toBe(true);
    expect(window.localStorage.getItem(storageKey)).toBe(secondId);
    await act(async () => { start.click(); });
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
    await act(async () => { replacement.value = firstId; replacement.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(start.disabled).toBe(false);
    expect(window.localStorage.getItem(storageKey)).toBe(firstId);
    await act(async () => { start.click(); });
    expect(view.startTeamMemberAgent).toHaveBeenCalledWith(expect.objectContaining({ agentId: firstId, expectedMemberId: memberId }));

    const otherMemberId = uuid('000000000092');
    const otherStorageKey = memberAgentPreferenceKey(workspaceId, projectId, otherMemberId);
    window.localStorage.setItem(otherStorageKey, secondId);
    vi.mocked(window.studio.agents).mockResolvedValue(profiles as Awaited<ReturnType<typeof window.studio.agents>>);
    view.teamWorkspace.mockResolvedValue({ member: { id: otherMemberId, displayName: 'Kim', role: 'developer' },
      projects: [{ id: projectId, name: 'Synthetic app', canEditDraft: false, canManageTask: false,
        canStartAgent: true, canShareResult: false }] });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-filters .text-button')!.click(); });
    expect(view.host.querySelector<HTMLSelectElement>('.remote-member-worker-agent select')?.value).toBe(secondId);
    expect(window.localStorage.getItem(storageKey)).toBe(firstId);
    window.localStorage.removeItem(otherStorageKey);
  } finally { window.localStorage.removeItem(storageKey); await view.cleanup(); }
});

it('never substitutes a different agent for a deleted choice and keeps project preferences separate', async () => {
  const view = setup(false, true);
  const otherProject = uuid('000000000075');
  const memberId = uuid('000000000097');
  const key = memberAgentPreferenceKey(workspaceId, projectId, memberId);
  const otherKey = memberAgentPreferenceKey(workspaceId, otherProject, memberId);
  const missing = uuid('000000000078');
  const enabled = uuid('000000000098');
  const open = async (id: string) => {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={id} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
  };
  const selection = () => view.host.querySelector<HTMLSelectElement>('.remote-member-worker-agent select')?.value;
  view.teamWorkspace.mockResolvedValue({ member: { id: memberId, role: 'developer' },
    projects: [projectId, otherProject].map((id) => ({ id, canStartAgent: true })) });
  try {
    window.localStorage.setItem(key, missing);
    window.localStorage.setItem(otherKey, enabled);
    await open(projectId);
    expect(selection()).toBe('');
    expect(view.host.querySelector('.remote-worker-model')).toBeNull();
    await open(otherProject);
    expect(selection()).toBe(enabled);
    await open(projectId);
    expect(selection()).toBe('');
    expect(window.localStorage.getItem(key)).toBe(missing);
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { window.localStorage.removeItem(key); window.localStorage.removeItem(otherKey); await view.cleanup(); }
});

it('shows a real setup path instead of an empty agent picker and does not confuse lookup failures with an empty list', async () => {
  const view = setup(false, true);
  const lookup = vi.mocked(window.studio.agents);
  lookup.mockRejectedValueOnce(new Error('Read failed')).mockResolvedValueOnce([]);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    const start = () => view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!;
    expect(view.host.querySelector('.remote-member-worker-agent select')).toBeNull();
    expect(start().disabled).toBe(true);
    expect(view.host.textContent).not.toContain('Kein aktives Agentenprofil');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.remote-member-worker .inline-error button')!.click(); });
    expect(view.host.querySelector('.remote-member-worker-agent select')).toBeNull();
    expect(view.host.textContent).toContain('Kein aktives Agentenprofil');
    expect(view.host.textContent).not.toContain('Codeordner hinzufügen');
    expect(view.host.querySelector('.member-profile-add')?.textContent).toBe('Agent anlegen');
    expect(start().disabled).toBe(true);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-filters .text-button')!.click(); });
    expect(view.host.querySelector<HTMLSelectElement>('.remote-member-worker-agent select')?.value).toBe('');
    expect(start().disabled).toBe(true);
    await selectLocalProfile(view.host);
    expect(view.host.querySelector<HTMLSelectElement>('.remote-member-worker-agent select')?.value).toBe(uuid('000000000098'));
    expect(start().disabled).toBe(false);
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

const profileId = uuid('000000000033');
const profileKey = memberAgentPreferenceKey(workspaceId, projectId, uuid('000000000097'));
const submitProfile = '.member-profile-dialog button[type=submit]';
const startWorker = '.remote-member-worker-actions .primary-button';

function localProfiles(canStart = true) {
  const view = setup(false, canStart);
  const { host } = view;
  const saveAgent = vi.fn(async (input: Omit<AgentPreset, 'id'>) => ({ ...input, id: profileId }));
  const detectAgents = vi.fn();
  const createProject = vi.fn();
  Object.assign(window.studio, { saveAgent, detectAgents, createProject });
  const missing = !HTMLDialogElement.prototype.showModal;
  if (missing) {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  }
  const show = (focusCardId = cardId) => act(async () => view.root.render(<RemoteTeamBoardView
    workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" focusCardId={focusCardId}
    onTeam={() => undefined} />));
  const button = (selector: string) => host.querySelector<HTMLButtonElement>(selector)!;
  const click = (selector: string) => act(async () => { button(selector).click(); });
  const field = (name: string) => host.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
    'dialog.member-profile-dialog [name="' + name + '"]');
  const fill = (name: string, value: string) => act(async () => {
    const node = field(name)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event(node instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
  const selected = () => host.querySelector<HTMLSelectElement>('.remote-member-worker-agent select')?.value;
  const cleanup = async () => {
    await view.cleanup();
    window.localStorage.removeItem(profileKey);
    if (missing) {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
    }
  };
  return { ...view, saveAgent, detectAgents, createProject, button, click, field, fill, selected, show, cleanup };
}

it.each([['codex', 'codex'], ['claude', 'claude'], ['gemini', 'gemini'], ['antigravity', 'agy']])(
  'creates and selects a local %s profile without a project, detection, or automatic start', async (kind, command) => {
    const v = localProfiles();
    vi.mocked(window.studio.agents).mockResolvedValue([{ id: uuid('000000000089'), name: 'Disabled',
      kind: 'custom', model: null, enabled: false, command: 'untouched-cli', args: ['--token', 'synthetic-only'] }]);
    try {
      await v.show();
      const card = v.host.querySelector('.remote-team-card-detail');
      const checkout = v.host.querySelector('.team-agent-setup');
      const draft = [...v.host.querySelectorAll('p')].find(item => item.textContent === 'Read-only shared draft');
      expect(draft).toBeDefined();
      expect(v.button(startWorker).disabled).toBe(true);
      await v.click('.member-profile-add');
      expect(v.host.querySelector('dialog.member-profile-dialog')?.textContent).toContain('auf diesem Gerät in allen Projekten');
      await v.fill('kind', kind);
      expect(v.host.querySelector('dialog.member-profile-dialog code')?.textContent).toBe(command);
      expect(v.field('command')).toBeNull();
      expect(v.field('arguments')).toBeNull();
      await v.fill('name', '  My CLI  ');
      await v.fill('role', 'testing');
      await v.fill('model', ' model-one ');
      expect(v.saveAgent).not.toHaveBeenCalled();
      await v.click(submitProfile);
      expect(v.saveAgent).toHaveBeenCalledExactlyOnceWith({ name: 'My CLI', role: 'testing', kind,
        command, args: [], model: 'model-one', enabled: true });
      expect(v.detectAgents).not.toHaveBeenCalled();
      expect(v.createProject).not.toHaveBeenCalled();
      expect(v.startTeamMemberAgent).not.toHaveBeenCalled();
      expect(v.host.querySelector('dialog.member-profile-dialog')).toBeNull();
      expect(v.host.querySelector('.remote-team-card-detail')).toBe(card);
      expect(v.host.querySelector('.team-agent-setup')).toBe(checkout);
      expect(draft!.isConnected).toBe(true);
      expect(v.selected()).toBe(profileId);
      expect(window.localStorage.getItem(profileKey)).toBe(profileId);
      expect(v.button(startWorker).disabled).toBe(false);
      await v.click(startWorker);
      expect(v.startTeamMemberAgent).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, cardId,
        expectedMemberId: uuid('000000000097'), expectedRevision: 0, agentId: profileId });
    } finally { await v.cleanup(); }
  });

it('requires explicit local custom settings, keeps the prior selection on failure and drops arguments on type change', async () => {
  const v = localProfiles();
  try {
    await v.show();
    const previous = v.selected();
    await v.click('.member-profile-add');
    await v.fill('name', 'New tool');
    await v.fill('kind', 'custom');
    expect(v.field('arguments')?.value).toBe('');
    expect(v.field('command')?.value).toBe('');
    await v.fill('command', 'my-test-cli');
    await v.fill('arguments', '--one');
    await v.click(submitProfile);
    expect(v.host.querySelector('dialog.member-profile-dialog [role=alert]')?.textContent).toContain('{prompt}');
    await v.fill('arguments', '--api-key\nsynthetic-only\n{prompt}');
    await v.click(submitProfile);
    expect(v.host.querySelector('dialog.member-profile-dialog [role=alert]')?.textContent).toContain('Zugangsdaten');
    expect(v.saveAgent).not.toHaveBeenCalled();
    await v.fill('arguments', ' --one \n\n {prompt} ');
    v.saveAgent.mockRejectedValueOnce(new Error('synthetic private detail'));
    await v.click(submitProfile);
    expect(v.saveAgent).toHaveBeenCalledExactlyOnceWith({ name: 'New tool', role: null, kind: 'custom',
      command: 'my-test-cli', args: ['--one', '{prompt}'], model: null, enabled: true });
    expect(v.field('command')?.value).toBe('my-test-cli');
    expect(v.host.textContent).not.toContain('synthetic private detail');
    expect(v.selected()).toBe(previous);
    expect(window.localStorage.getItem(profileKey)).toBeNull();
    await v.fill('kind', 'gemini');
    expect(v.field('command')?.value).toBe('my-test-cli');
    expect(v.field('kind')?.checkValidity()).toBe(false);
    await v.click('.agent-kind-change .secondary-button');
    await v.click(submitProfile);
    expect(v.saveAgent).toHaveBeenLastCalledWith({ name: 'New tool', role: null, kind: 'gemini',
      command: 'gemini', args: [], model: null, enabled: true });
    expect(v.selected()).toBe(profileId);
    expect(v.detectAgents).not.toHaveBeenCalled();
    expect(v.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await v.cleanup(); }
});

it('does not open the profile editor or read local profiles without the start grant', async () => {
  const v = localProfiles(false);
  try {
    await v.show();
    expect(v.host.querySelector('.member-profile-add')).toBeNull();
    expect(window.studio.agents).not.toHaveBeenCalled();
    expect(v.saveAgent).not.toHaveBeenCalled();
  } finally { await v.cleanup(); }
});

it('cancels the local editor with Escape without closing the shared card or replacing the chosen profile', async () => {
  const v = localProfiles();
  try {
    await v.show();
    const previous = v.selected();
    await v.click('.member-profile-add');
    await v.fill('name', 'Discard');
    const dialog = v.host.querySelector('dialog.member-profile-dialog')!;
    await act(async () => {
      v.field('name')!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    });
    expect(v.host.querySelector('dialog.member-profile-dialog')).toBeNull();
    expect(v.host.querySelector('dialog.remote-team-card-backdrop[open]')).not.toBeNull();
    expect(v.selected()).toBe(previous);
    expect(v.saveAgent).not.toHaveBeenCalled();
    expect(v.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await v.cleanup(); }
});

it('ignores a mismatched save result and requires another explicit submit to select a custom program', async () => {
  const v = localProfiles();
  try {
    await v.show();
    const previous = v.selected();
    await v.click('.member-profile-add');
    await v.fill('name', 'My adapter');
    await v.fill('kind', 'custom');
    await v.fill('command', 'my-cli');
    await v.fill('arguments', '--task\n{prompt}');
    v.saveAgent.mockImplementationOnce(async input => ({ ...input, command: 'other-cli', id: profileId }));
    await v.click(submitProfile);
    expect(v.host.querySelector('dialog.member-profile-dialog [role=alert]')?.textContent).toContain('Speichern nicht bestätigt');
    expect(v.selected()).toBe(previous);
    expect(window.localStorage.getItem(profileKey)).toBeNull();
    await v.click(submitProfile);
    expect(v.saveAgent).toHaveBeenLastCalledWith({ name: 'My adapter', role: null, kind: 'custom',
      command: 'my-cli', model: null, args: ['--task', '{prompt}'], enabled: true });
    expect(v.selected()).toBe(profileId);
    expect(v.detectAgents).not.toHaveBeenCalled();
    expect(v.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await v.cleanup(); }
});

it.each(['card', 'member', 'grant'])('drops a delayed profile selection when the %s changes', async change => {
  const v = localProfiles();
  const nextId = uuid('000000000072');
  v.teamBoard.mockResolvedValue({ ...board, cards: [...board.cards, { ...board.cards[0], id: nextId }] });
  let release!: () => void;
  v.saveAgent.mockImplementationOnce(input => new Promise(resolve => {
    release = () => resolve({ ...input, id: profileId });
  }));
  try {
    await v.show();
    await v.click('.member-profile-add');
    await v.fill('name', 'Pending');
    await v.click(submitProfile);
    expect(v.button(submitProfile).disabled).toBe(true);
    await v.click(submitProfile);
    expect(v.saveAgent).toHaveBeenCalledTimes(1);
    if (change === 'card') await v.show(nextId);
    else {
      v.teamWorkspace.mockResolvedValue({ member: { id: change === 'member' ? nextId : uuid('000000000097'), role: 'developer' },
        projects: [{ id: projectId, canStartAgent: change !== 'grant' }] });
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    }
    expect(v.host.querySelector('dialog.member-profile-dialog')).toBeNull();
    await act(async () => release());
    expect(v.selected()).not.toBe(profileId);
    expect(window.localStorage.getItem(profileKey)).toBeNull();
    if (change === 'grant') expect(v.host.querySelector('.remote-member-worker')).toBeNull();
    expect(v.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await v.cleanup(); }
});

it('keeps start blocked while paused and blocks profile submission during an outage', async () => {
  const v = localProfiles();
  v.teamBoard.mockResolvedValue({ ...board, projectPauseState: 'paused' });
  try {
    await v.show();
    await v.click('.member-profile-add');
    await v.fill('name', 'Unsent');
    v.teamBoard.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(v.button(submitProfile).disabled).toBe(true);
    await v.click(submitProfile);
    expect(v.saveAgent).not.toHaveBeenCalled();
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(v.field('name')?.value).toBe('Unsent');
    await v.click(submitProfile);
    expect(v.selected()).toBe(profileId);
    expect(v.button(startWorker).disabled).toBe(true);
    expect(v.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await v.cleanup(); }
});

it('keeps worker controls and pending reports scoped to each card while two local agents run', async () => {
  const view = setup(false, true);
  const secondCardId = uuid('000000000005');
  view.teamBoard.mockResolvedValue({ ...board, cards: [...board.cards,
    { ...board.cards[0], id: secondCardId, title: 'Build profile' }] });
  view.pendingTeamMemberReportForCard.mockImplementation(({ cardId: requested }: { cardId: string }) =>
    Promise.resolve(requested === cardId ? { runId: uuid('000000000099'), state: 'succeeded' } : null));
  const finish: Record<string, (value: unknown) => void> = {};
  view.startTeamMemberAgent.mockImplementation(({ cardId: requested }: { cardId: string }) =>
    new Promise((resolve) => { finish[requested] = resolve; }));
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('[aria-label="Karte „Build sign-in“ in „To Do“ öffnen"]')!.click(); });
    await selectLocalProfile(view.host);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!.click(); });
    expect(view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')?.disabled).toBe(true);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('[aria-label="Karte „Build profile“ in „To Do“ öffnen"]')!.click(); });
    expect(view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')?.disabled).toBe(false);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!.click(); });
    expect(view.startTeamMemberAgent).toHaveBeenCalledTimes(2);
    expect(view.startTeamMemberAgent).toHaveBeenCalledWith(expect.objectContaining({ cardId: secondCardId }));
    await act(async () => { finish[cardId]!({ runId: uuid('000000000099'), state: 'succeeded', reportConfirmed: false }); });
    // The first card stays visible in the shared activity dock. Its result
    // must not leak into the second card's detail or controls.
    expect(view.host.querySelector('.remote-team-card-detail')?.textContent).not.toContain('Host-Bestätigung steht aus');
    expect(view.host.querySelector('.remote-team-card-detail')?.textContent).not.toContain('wartet auf Bestätigung');
    await act(async () => { finish[secondCardId]!({ runId: uuid('000000000100'), state: 'succeeded', reportConfirmed: true }); });
    expect(view.host.textContent).toContain('Lokaler Agent beendet. Ergebnis im Worktree prüfen.');
  } finally { await view.cleanup(); }
});

it('distinguishes card viewers, draft editors, the assignee and the reported agent on the board and in the drawer', async () => {
  // Only presence changes should trigger renders in this test, regardless of wall-clock time.
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const view = setup(false);
  const attendee = (id: string, name: string): TeamPresenceMember => ({
    memberId: uuid(id), displayName: name, view: 'board', cardId, observedAt: board.observedAt,
  });
  const owner = attendee('000000000097', 'Self');
  const reader = attendee('000000000096', 'Jan Lorenz');
  const editor = attendee('000000000095', 'Mira');
  const elsewhere = attendee('000000000094', 'Robin');
  const run = { runId: uuid('000000000099'), actorId: uuid('000000000091'), actorName: 'Noor',
    state: 'running', updatedAt: board.observedAt, stopRequestedAt: null };
  view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0], assigneeMemberId: reader.memberId, memberRun: run }] });
  view.teamProjectMembers.mockResolvedValue([
    { id: reader.memberId, displayName: reader.displayName, colorKey: 'amber' },
    { id: editor.memberId, displayName: editor.displayName, colorKey: 'green' },
    { id: run.actorId, displayName: run.actorName, colorKey: 'rose' },
  ]);
  const render = (teamPresence: TeamPresenceMember[]) => act(async () => {
    view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} teamPresence={teamPresence} />);
  });
  try {
    await render([owner, reader, { ...editor, editing: true }, { ...elsewhere, view: 'chat', cardId: undefined },
      { ...attendee('000000000093', 'Elsewhere'), cardId: uuid('000000000092') }]);
    const card = view.host.querySelector<HTMLButtonElement>('.task-card')!;
    const row = card.querySelector('.remote-card-presence')!;
    expect(row.textContent).toContain('Jan Lorenz hat die Karte offen');
    expect(row.textContent).toContain('Mira bearbeitet den Entwurf');
    expect(row.textContent).not.toMatch(/Self|Robin|Elsewhere|Noor/);
    expect(row.querySelector('[data-editing="true"] .remote-card-face')?.getAttribute('data-color')).toBe('green');
    expect(row.querySelector('[data-editing="false"] .remote-card-face')?.getAttribute('data-color')).toBe('amber');
    expect(card.getAttribute('aria-describedby')).toBe('team-card-assignee-' + cardId + ' team-card-presence-' + cardId);
    expect(card.querySelector('.team-card-assignee-identity')?.textContent).toContain('Jan Lorenz');
    expect(card.querySelector('.task-card-agent-state')?.textContent).toBe('Agent von Noor · Läuft');
    expect(card.querySelector('.remote-card-bot')?.getAttribute('data-color')).toBe('rose');
    await act(async () => { card.click(); });
    const drawer = view.host.querySelector('.remote-team-card-detail')!;
    const visitors = () => drawer.querySelector('header .remote-card-visitors');
    expect(visitors()!.textContent).toContain('Jan Lorenz hat die Karte offen');
    expect(drawer.textContent).toContain('Mira bearbeitet den Entwurf');
    expect(drawer.textContent).toContain('Agent von Noor · Läuft');
    expect(drawer.querySelector('.remote-card-bot')?.getAttribute('data-color')).toBe('rose');
    await render([editor]);
    expect(visitors()!.textContent).toContain('Mira hat die Karte offen');
    expect(visitors()!.textContent).not.toMatch(/Jan Lorenz|bearbeitet/);
    await render([]);
    expect(card.querySelector('.remote-card-presence')).toBeNull();
    expect(drawer.querySelector('.remote-card-people')).toBeNull();
    expect(drawer.textContent).toContain('Agent von Noor');
    expect(view.teamBoard).toHaveBeenCalledTimes(1);
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await view.cleanup(); vi.useRealTimers(); }
});

it('jumps to a colleague from the table while keeping both personal filters and the original board intact', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const view = setup(false);
  const ownId = uuid('000000000097');
  const scope = encodeURIComponent(`team:${workspaceId}:${projectId}:${ownId}`);
  const keys = ['branchloom:team-board-assignee:v1:', 'branchloom:board-layout:v1:'].map((key) => key + scope);
  keys.forEach((key) => localStorage.removeItem(key));
  const otherId = uuid('000000000085');
  const editor: TeamPresenceMember = { memberId: uuid('000000000086'), displayName: 'Noor', view: 'board',
    cardId, observedAt: board.observedAt, editing: true };
  const second = { ...editor, memberId: uuid('000000000087'), displayName: 'Mila' };
  const reader = { ...editor, memberId: uuid('000000000088'), displayName: 'Jan', editing: undefined };
  const render = (teamPresence: TeamPresenceMember[]) => act(async () => view.root.render(<RemoteTeamBoardView
    workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} teamPresence={teamPresence} />));
  const click = (selector: string) => act(async () => view.host.querySelector<HTMLButtonElement>(selector)!.click());
  view.teamBoard.mockResolvedValue({ ...board, cards: [...board.cards,
    { ...board.cards[0], id: otherId, title: 'Review menu', assigneeMemberId: ownId }] });
  view.teamProjectMembers.mockResolvedValue([{ id: editor.memberId, displayName: editor.displayName, colorKey: 'green' }]);
  try {
    await render([editor, editor, { ...second, cardId: otherId }, reader, { ...editor, memberId: ownId }]);
    const peers = view.host.querySelector<HTMLButtonElement>('.remote-board-peers-toggle')!;
    expect(peers.textContent).toContain('3 Personen auf 2 Karten');
    expect(peers.textContent).not.toContain('Gemeinsame Bearbeitung');
    await render([editor, second, reader]);
    expect(peers.textContent).toContain('Gemeinsame Bearbeitung');
    await click('.board-layout-switch button:last-child');
    const row = view.host.querySelector(`.team-planner-table [data-card-id="${cardId}"] .team-planner-table-task`)!;
    expect(row.querySelector('button')?.getAttribute('aria-describedby')).toBe('team-card-presence-' + cardId);
    expect(row.querySelector('[data-editing="true"] .remote-card-face')?.getAttribute('data-color')).toBe('green');
    expect(row.textContent).toContain('Jan hat die Karte offen');
    const search = view.host.querySelector<HTMLInputElement>('input[aria-label="Karten suchen"]')!;
    const filter = view.host.querySelector<HTMLSelectElement>('.remote-team-assignee-filter select')!;
    await act(async () => {
      filter.value = 'member:' + ownId;
      filter.dispatchEvent(new Event('change', { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'menu');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(view.host.querySelector('.team-planner-table')?.textContent).not.toContain('Build sign-in');
    await click('.remote-board-peers-toggle');
    const target = `.remote-board-peers-list button[data-card-id="${cardId}"]`;
    const entry = view.host.querySelector<HTMLButtonElement>(target)!;
    expect(entry.textContent).toContain('Build sign-in');
    expect(entry.textContent).toContain('bearbeiten gemeinsam den Entwurf');
    expect(entry.textContent).toContain('Jan hat die Karte offen');
    await act(async () => entry.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(document.activeElement).toBe(peers);
    expect(peers.getAttribute('aria-expanded')).toBe('false');
    await click('.remote-board-peers-toggle');
    await click(target);
    expect(view.host.querySelector('[aria-label="Karte Build sign-in"]')?.textContent).toContain('Außerhalb deiner Filter');
    expect(view.teamBoard).toHaveBeenCalledTimes(1);
    expect(view.host.querySelector('.remote-board-peers-list')).toBeNull();
    await click('[aria-label="Karte schließen"]');
    expect(filter.value).toBe('member:' + ownId);
    expect(search.value).toBe('menu');
    await render([]);
    expect(view.host.querySelector('.remote-board-peers-toggle')).toBeNull();
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
    expect(view.assignTeamCard).not.toHaveBeenCalled();
  } finally { await view.cleanup(); vi.useRealTimers(); keys.forEach((key) => localStorage.removeItem(key)); }
});

it('requests a fresh authorized card only on a jump outside the truncated board and handles disappearance', async () => {
  const view = setup(false);
  const targetId = uuid('000000000076');
  const viewer: TeamPresenceMember = { memberId: uuid('000000000077'), displayName: 'Alex', view: 'board',
    cardId: targetId, observedAt: board.observedAt };
  const partial = { ...board, truncated: true };
  view.teamBoard.mockResolvedValueOnce(partial).mockResolvedValueOnce({ ...partial,
    cards: [...board.cards, { ...board.cards[0], id: targetId, title: 'Review menu' }] }).mockResolvedValue(partial);
  const click = (selector: string) => act(async () => view.host.querySelector<HTMLButtonElement>(selector)!.click());
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} teamPresence={[viewer]} />));
    await click('.remote-board-peers-toggle');
    expect(view.teamBoard).toHaveBeenCalledTimes(1);
    await click('.remote-board-peers-list button');
    expect(view.teamBoard).toHaveBeenLastCalledWith({ workspaceId, projectId, focusCardId: targetId, expectedMemberId: uuid('000000000097') });
    expect(view.host.querySelector('[aria-label="Karte Review menu"]')).not.toBeNull();
    expect(view.host.textContent).not.toContain('Karte wird geladen');
    await click('[aria-label="Karte schließen"]');
    await click('.board-filters > .text-button');
    await click('.remote-board-peers-toggle');
    await click('.remote-board-peers-list button');
    expect(view.host.querySelector('.remote-team-card-detail')).toBeNull();
    expect(view.host.textContent).toContain('Diese Karte ist nicht mehr auf dem Board. Sie wurde archiviert oder gelöscht.');
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('says that an open card left the board and lets the message be closed', async () => {
  const view = setup(false);
  const click = (selector: string) => act(async () => view.host.querySelector<HTMLButtonElement>(selector)!.click());
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />));
    await click('.task-card');
    expect(view.host.querySelector('.remote-team-card-detail')).not.toBeNull();
    view.teamBoard.mockResolvedValue({ ...board, cards: [] });
    await click('.board-refresh');
    expect(view.host.querySelector('.remote-team-card-detail')).toBeNull();
    const messages = () => view.host.querySelector('.board-messages')!.textContent;
    expect(messages()).toBe('Die Karte, die du offen hattest, wurde archiviert oder gelöscht.');
    await click('[aria-label="Meldung schließen"]');
    expect(messages()).toBe('');
  } finally { await view.cleanup(); }
});

it('keeps large groups compact, includes their names in search and clears presence during an outage', async () => {
  const view = setup(false);
  const people: TeamPresenceMember[] = ['Alex', 'Sam', 'Frieda', 'Robin'].map((displayName, index) => ({
    displayName, memberId: uuid('00000000008' + index), view: 'board', cardId, observedAt: board.observedAt,
  }));
  view.teamBoard.mockResolvedValue({ ...board, cards: [...board.cards,
    { ...board.cards[0], id: uuid('000000000076'), title: 'Review menu' }] });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} teamPresence={people} />); });
    const row = view.host.querySelector('.remote-card-presence')!;
    expect(row.querySelectorAll('.remote-card-face')).toHaveLength(2);
    expect(row.querySelector('[data-color]')).toBeNull();
    expect(row.textContent).toContain('+3 haben die Karte offen');
    expect(row.querySelector('.remote-card-people')?.getAttribute('title')).toContain('Robin');
    const search = view.host.querySelector<HTMLInputElement>('input[aria-label="Karten suchen"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'ROBIN');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(view.host.querySelectorAll('.task-card')).toHaveLength(1);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    const visitors = view.host.querySelector('.remote-team-card-detail .remote-card-visitors')!;
    expect(visitors.textContent).toContain('+3 haben die Karte offen');
    expect(visitors.firstElementChild!.getAttribute('aria-label')).toBe('Alex, Sam, Frieda, Robin haben die Karte offen');
    view.teamBoard.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-filters > .text-button')!.click(); });
    expect(view.host.querySelector('.remote-card-visitors')).toBeNull();
    expect(view.host.querySelector('.remote-card-headline')).not.toBeNull();
    expect(view.host.querySelector('.remote-card-presence')).toBeNull();
    expect(view.host.querySelector('.remote-board-peers-toggle')).toBeNull();
    expect(view.host.querySelector('[role="dialog"]')?.textContent).toContain('Read-only shared draft');
    expect(view.host.querySelectorAll('.task-card')).toHaveLength(0);
  } finally { await view.cleanup(); }
});

it('finds current agent owners by name and keeps host runs separate from member plans and old reports', async () => {
  const view = setup(false);
  const run = { runId: uuid('000000000033'), actorId: uuid('000000000046'), actorName: 'Noor',
    state: 'running', updatedAt: board.observedAt, stopRequestedAt: null };
  view.teamBoard.mockResolvedValue({ ...board, cards: [
    { ...board.cards[0], memberRun: run },
    { ...board.cards[0], id: uuid('000000000034'), title: 'Review menu', runningSince: board.observedAt },
    { ...board.cards[0], id: uuid('000000000035'), title: 'Next', memberRun: { ...run, state: 'reserved' } },
    { ...board.cards[0], id: uuid('000000000036'), title: 'Older task',
      memberRun: { ...run, updatedAt: '2026-11-29T10:28:00.000Z' } },
  ] });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />); });
    expect(view.host.querySelector('.board-live-summary')?.textContent).toBe('2 Agenten laufen');
    expect([...view.host.querySelectorAll('.board-live-strip button')].map((item) => item.textContent))
      .toEqual(['Noor · Build sign-in', 'Host · Review menu']);
    const search = view.host.querySelector<HTMLInputElement>('input[aria-label="Karten suchen"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'noor');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(view.host.querySelectorAll('.task-card')).toHaveLength(1);
    expect(view.host.querySelector('.task-card')?.textContent).toContain('Build sign-in');
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it.each([
  ['reserved', null, 'Start reserviert', 'pending'],
  ['dispatching', null, 'Start wird gemeldet', 'pending'],
  ['running', board.observedAt, 'Stopp angefordert', 'stopping'],
] as const)('does not count %s with stop %s as a confirmed active agent', async (state, stopRequestedAt, label, expected) => {
  const view = setup(false);
  view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0], memberRun: {
    runId: uuid('000000000099'), actorId: uuid('000000000097'), actorName: 'Ada', state,
    updatedAt: board.observedAt, stopRequestedAt,
  } }] });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />); });
    const card = view.host.querySelector<HTMLButtonElement>('.task-card')!;
    expect(card.dataset.runState).toBe(expected);
    expect(card.classList.contains('is-running')).toBe(false);
    expect(view.host.querySelector('.board-live-strip')).toBeNull();
    expect(card.textContent).toContain(label);
    await act(async () => { card.click(); });
    expect(view.host.querySelector('.remote-open-card-run')?.textContent).toContain(label);
  } finally { await view.cleanup(); }
});

it('labels an active member-owned run on the shared board without inventing progress', async () => {
  const view = setup(false);
  view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0],
    memberRun: { runId: uuid('000000000099'), actorId: uuid('000000000097'), actorName: 'Ada',
      state: 'running', updatedAt: '2026-11-29T10:30:00.000Z' } }] });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    expect(view.host.textContent).toContain('Agent von Ada · Läuft');
    expect(view.host.textContent).toContain('1 Agent läuft');
    expect(view.host.textContent).toContain('Agentenläufe im Team');
    expect(view.host.textContent).toContain('Läuft');
  } finally { await view.cleanup(); }
});

it('keeps a stale team run visible but removes the active card animation', async () => {
  const view = setup(false);
  view.teamBoard.mockResolvedValue({ ...board, observedAt: '2026-11-29T10:31:00.000Z', cards: [{ ...board.cards[0],
    memberRun: { runId: uuid('000000000099'), actorId: uuid('000000000097'), actorName: 'Ada',
      state: 'running', updatedAt: '2026-11-29T10:30:00.000Z' } }] });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    const card = view.host.querySelector('.task-card');
    expect(card?.textContent).toContain('Ada · Zustand ungewiss · keine aktuelle Meldung');
    expect(card?.classList.contains('is-running')).toBe(false);
    expect(card?.getAttribute('data-run-state')).toBe('uncertain');
    expect(view.host.querySelector('.board-live-strip')).toBeNull();
    expect(view.host.querySelector('.team-member-activity-dock .board-session-toggle')?.textContent).toContain('Zustand ungewiss');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-member-activity-dock .board-session-toggle')!.click(); });
    expect(view.host.querySelector('.team-member-activity-dock')?.textContent).toContain('Zustand ungewiss');
  } finally { await view.cleanup(); }
});

it('shows the saved human assignee on a collapsed card separately from the reported agent runner', async () => {
  const view = setup(false);
  view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0], assigneeMemberId: uuid('000000000096'),
    memberRun: { runId: uuid('000000000099'), actorId: uuid('000000000097'), actorName: 'Ada',
      state: 'running', updatedAt: '2026-11-29T10:30:00.000Z' } }] });
  view.teamProjectMembers.mockResolvedValue([
    { id: uuid('000000000097'), displayName: 'Ada', role: 'developer', roleRevision: 0, projectAccess: 'edit', canEditDraft: true,
      canManageTask: false, canStartAgent: true },
    { id: uuid('000000000096'), displayName: 'Bert Novak', role: 'developer', roleRevision: 0, projectAccess: 'edit', canEditDraft: true,
      canManageTask: false, canStartAgent: true, colorKey: 'green', colorRevision: 1 },
  ]);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    const card = view.host.querySelector<HTMLButtonElement>('.task-card')!;
    expect(card.querySelector('.team-card-assignee-identity')?.getAttribute('aria-label')).toBe('Zuständig: Bert Novak');
    expect(card.getAttribute('aria-describedby')).toBe(`team-card-assignee-${cardId}`);
    expect(view.host.querySelector(`#team-card-assignee-${cardId}`)?.textContent).toContain('Bert Novak');
    expect(card.querySelector('.team-card-assignee-monogram')?.getAttribute('data-color')).toBe('green');
    expect(card.textContent).toContain('Agent von Ada · Läuft');
    expect(card.textContent).toContain('Bert Novak');
    expect(view.teamProjectMembers).toHaveBeenCalledWith({ workspaceId, projectId, expectedMemberId: uuid('000000000097') });
  } finally { await view.cleanup(); }
});

it('keeps the names during an outage and removes them once access is refused', async () => {
  const view = setup(true);
  const board1 = { ...board, cards: [{ ...board.cards[0], assigneeMemberId: uuid('000000000097') }] };
  view.teamBoard.mockResolvedValue(board1);
  const outage = new Error("Error invoking remote method 'studio:teamProjectMembers': Error: Coordinator is unavailable.");
  const again = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    const shown = () => view.host.querySelector('.task-card .team-card-assignee-identity')!.textContent!;
    const name = shown();
    expect(name).not.toMatch(/auflösbar|verfügbar/);
    // The member list can notice the outage before the board does.
    view.teamProjectMembers.mockRejectedValue(outage);
    await again();
    expect(shown()).toBe(name);
    expect(view.host.textContent).not.toContain('Mitgliederliste nicht verfügbar');
    view.teamBoard.mockRejectedValue(outage);
    await again();
    expect(shown()).toBe(name);
    expect(view.host.textContent).not.toContain('nicht auflösbar');
    expect(view.host.querySelector('select[aria-label="Zuständige Person"]')).toBeNull();
    view.teamBoard.mockResolvedValue(board1);
    view.teamProjectMembers.mockRejectedValue(new Error('Team action is not permitted.'));
    await again();
    expect(shown()).toContain('Zuständigkeit derzeit nicht auflösbar');
  } finally { await view.cleanup(); }
});

it('keeps a collapsed assignment honest when the member list fails or access is removed', async () => {
  const view = setup(false);
  view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0], assigneeMemberId: uuid('000000000097') }] });
  view.teamProjectMembers.mockRejectedValue(new Error('Roster unavailable'));
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    const card = view.host.querySelector<HTMLButtonElement>('.task-card')!;
    expect(card.querySelector('.team-card-assignee-identity')?.textContent).toContain('Zuständigkeit derzeit nicht auflösbar');
    expect(card.querySelector('.team-card-assignee-monogram')).toBeNull();
    view.teamProjectMembers.mockResolvedValue([]);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(card.querySelector('.team-card-assignee-identity')?.textContent).toContain('Mitglied nicht mehr verfügbar');
  } finally { await view.cleanup(); }
});

it('shows the handoff of the last run only to members who may start agents and lets only its author or an admin delete it', async () => {
  const left = { runId: uuid('000000000099'), startedAt: '2026-12-23T09:00:00Z', endedAt: '2026-12-23T09:20:00Z', finished: true, edited: false,
    notes: { new: 'Anmeldung steht', use: '', checked: '', open: '' }, git: null };
  const run = { id: left.runId, workspaceId, projectId, cardId, actorId: uuid('000000000097'), deviceId: uuid('000000000096'), mutationId: uuid('000000000095'),
    cardRevision: 0, baseCommit: 'a'.repeat(40), cardTitle: 'Build sign-in', state: 'succeeded', createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(), expiresAt: new Date().toISOString(), exitCode: 0, changedPaths: [] };
  const open = async (memberId: string, canStartAgent: boolean, shown: object | null = run) => {
    const view = setup(false, canStartAgent, false, 'developer');
    const teamRunHandoff = vi.fn(async (_input: object) => left);
    Object.assign(window.studio, { teamRunHandoff });
    view.teamWorkspace.mockResolvedValue({ member: { id: memberId, displayName: 'Sam', role: 'developer' },
      projects: [{ id: projectId, name: 'Synthetic app', canEditDraft: false, canManageTask: false, canStartAgent, canShareResult: false }] });
    view.teamMemberRunForCard.mockResolvedValue(shown);
    try {
      await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
      await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
      const box = view.host.querySelector('.run-handoff');
      return { asked: teamRunHandoff.mock.calls, text: box?.textContent ?? null, deletes: [...box?.querySelectorAll('button') ?? []].some((item) => item.textContent === 'Löschen') };
    } finally { await view.cleanup(); }
  };
  const own = await open(run.actorId, true);
  expect(own).toEqual({ asked: [[{ workspaceId, projectId, expectedMemberId: run.actorId, cardId, expectedRevision: 0 }]], text: expect.stringContaining('Anmeldung steht'), deletes: true });
  expect(await open(uuid('000000000092'), true)).toMatchObject({ text: expect.stringContaining('Anmeldung steht'), deletes: false });
  expect(await open(run.actorId, false)).toEqual({ asked: [], text: null, deletes: false });
  expect(await open(run.actorId, true, { ...run, state: 'running' })).toEqual({ asked: [], text: null, deletes: false });
  // The last run may have been one on the device with the project, of which the member runs say nothing.
  expect(await open(run.actorId, true, null)).toEqual({ asked: own.asked, text: expect.stringContaining('Anmeldung steht'), deletes: false });
});

it('leads whoever comes for a run to it, also when the board is still being read, and opens what the agent left', async () => {
  const view = setup(false, true, false, 'developer'), seen: Element[] = [], answers = [Promise.withResolvers<typeof board>()], native = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function () { seen.push(this); };
  view.teamBoard.mockImplementation(() => answers[0]!.promise);
  const left = { runId: uuid('000000000099'), startedAt: '2026-12-23T09:00:00Z', endedAt: '2026-12-23T09:20:00Z', finished: true, edited: false, notes: { new: 'Anmeldung steht', use: '', checked: '', open: '' }, git: null };
  Object.assign(window.studio, { teamRunHandoff: vi.fn(async () => left) });
  const show = (focusStart: boolean, focusToken: number) => act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined}
    focusCardId={cardId} focusStart={focusStart} focusToken={focusToken} />); });
  const handoff = () => view.host.querySelector<HTMLDetailsElement>('.run-handoff');
  try {
    // The chat fills the window, so the board only appears with this click.
    await show(true, 1);
    expect(seen).toEqual([]);
    await act(async () => answers[0]!.resolve(board));
    await vi.waitFor(() => expect(handoff()?.open).toBe(true));
    expect(seen.some(item => item.textContent === 'Auf meinem Gerät ausführen')).toBe(true);
    expect(document.activeElement?.textContent).toBe('Auf meinem Gerät ausführen');
    // A card that somebody opens for itself starts at its top.
    seen.length = 0;
    await show(false, 2);
    expect(seen).toEqual([]);
    expect(handoff()?.open).toBe(false);
  } finally { Element.prototype.scrollIntoView = native; await view.cleanup(); }
});

it('lists the files and folders of a card where a hosted project keeps them, and only for people who may start agents', async () => {
  const open = async (canStartAgent: boolean, supported: boolean, archived = false) => {
    const view = setup(false, canStartAgent, false, 'developer');
    const board = await window.studio.teamBoard({ workspaceId, projectId });
    const workspace = await window.studio.teamWorkspace(workspaceId);
    window.studio.teamWorkspace = vi.fn(async () => ({ ...workspace, projects: workspace.projects.map((project) => ({ ...project, archived })) }));
    window.studio.teamBoard = vi.fn(async () => ({ ...board, ...(supported && { supportsAgentContext: true }) }));
    window.studio.teamCardBrief = vi.fn(async (request) => ({ ...request, memberId: request.expectedMemberId, revision: request.expectedRevision, description: '',
      ...(request.withTask && { task: { references: { entries: ['docs/karte.md'], total: 1 } } as never }) }));
    try {
      await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
      await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
      return view.host.querySelector('.team-card-paths')?.textContent ?? null;
    } finally { await view.cleanup(); }
  };
  expect(await open(true, true)).toContain('docs/karte.md');
  expect(await open(false, true)).toBeNull();
  expect(await open(true, false)).toBeNull();
  expect(await open(true, true, true)).toBeNull();
});

it('shows reported member-run state and changed files to a read-only teammate without exposing local controls', async () => {
  const view = setup(false);
  view.teamWorkspace.mockResolvedValue({ member: { id: uuid('000000000092'), displayName: 'Sam', role: 'viewer' },
    projects: [{ id: projectId, name: 'Synthetic app', canEditDraft: false, canManageTask: false,
      canStartAgent: false, canShareResult: false }] });
  const run = { id: uuid('000000000099'), workspaceId, projectId, cardId,
    actorId: uuid('000000000097'), deviceId: uuid('000000000096'), mutationId: uuid('000000000095'),
    cardRevision: 0, baseCommit: 'a'.repeat(40), cardTitle: 'Build sign-in', state: 'succeeded',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), expiresAt: new Date().toISOString(),
    exitCode: 0, changedPaths: ['src/sign-in.tsx', 'src/sign-in.test.tsx'] };
  view.teamMemberRunForCard.mockResolvedValue(run);
  view.teamMemberRunCollisions.mockResolvedValue({ runId: run.id, source: 'member-reported-paths',
    state: 'reported', comparedRuns: 1, incomplete: false,
    matches: [{ runId: uuid('000000000094'), cardId: uuid('000000000093'), paths: ['src/sign-in.tsx'] }] });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.host.textContent).toContain('Der Agent ist ohne Fehler fertig geworden.');
    expect(view.host.querySelector('.team-member-run-summary-line')!.textContent).toBe('FertigAda');
    expect(view.host.textContent).toContain('2 geänderte Dateien');
    expect(view.host.textContent).toContain('Dieselben Dateien wie bei einer anderen Karte');
    expect(view.teamMemberRunCollisions).toHaveBeenCalledWith({ workspaceId, projectId, runId: run.id });
    expect(view.host.querySelector('[aria-label="Eigener Agent"]')).toBeNull();
    expect(view.host.querySelector('.own-result, .own-result-notice')).toBeNull();
    expect([...view.host.querySelectorAll('.remote-team-card-detail [role="tab"]')].map(item => item.textContent)).not.toContain('Änderungen');
    expect(view.previewTeamMemberResult).not.toHaveBeenCalled();
    expect(view.host.querySelector('[aria-label="Lokale Agentenausgabe"]')).toBeNull();
    expect(view.host.querySelector('button.primary-button')).toBeNull();
    const paths = view.host.querySelector<HTMLDetailsElement>('.team-member-run-paths')!;
    await act(async () => { paths.open = true; paths.dispatchEvent(new Event('toggle')); });
    expect(paths.textContent).toContain('src/sign-in.tsx');
    expect(paths.textContent).toContain('src/sign-in.test.tsx');
  } finally { await view.cleanup(); }
});

it('leads from the head of the card to an own result and sends it to the owner by name', async () => {
  const view = setup(false, false, true);
  const runId = uuid('000000000099'), at = new Date().toISOString(), base = 'a'.repeat(40), head = 'b'.repeat(40);
  view.teamProjectMembers.mockResolvedValue([['000000000097', 'Ada', 'developer'], ['000000000090', 'Mara', 'owner']].map(([end, displayName, role]) => ({ id: uuid(end!), displayName, role,
    roleRevision: 0, projectAccess: 'edit', canEditDraft: true, canManageTask: false, canStartAgent: true })));
  view.teamMemberRunForCard.mockResolvedValue({ id: runId, workspaceId, projectId, cardId,
    actorId: uuid('000000000097'), deviceId: uuid('000000000096'), mutationId: uuid('000000000095'),
    cardRevision: 0, baseCommit: base, cardTitle: 'Build sign-in', state: 'succeeded',
    createdAt: at, updatedAt: at, expiresAt: at, exitCode: 0, changedPaths: ['src/sign-in.tsx'] });
  view.previewTeamMemberResult.mockResolvedValue({ runId, cardId, baseCommit: base, headCommit: head, branch: `branchloom/member-${runId}`, commitCount: 1,
    commits: [{ hash: head, subject: 'Add sign-in view' }], commitsTruncated: false,
    changedPaths: ['src/sign-in.tsx'], pathsTruncated: false, blockers: [], eligibleForContentReview: true });
  const read = vi.fn().mockResolvedValue({ scope: 'base', ignoreWhitespace: false, runId, cardId, baseCommit: base, headCommit: head, open: null, from: base, head: { commit: head, subject: 'Add sign-in view', at }, fingerprint: 'one',
    files: [{ path: 'src/sign-in.tsx', lines: [], status: 'added', added: 1, removed: 0, binary: false, hidden: 0 }] });
  Object.assign(window.studio, { previewOwnResultDiff: read });
  const manifest = { protocolVersion: 1, transferId: uuid('000000000091'), workspaceId, projectId, cardId,
    runId, memberId: uuid('000000000097'), deviceId: uuid('000000000096'), baseCommit: base,
    headCommit: head, bundleBytes: 2048, bundleSha256: 'c'.repeat(64), changedPaths: ['src/sign-in.tsx'], createdAt: at };
  view.prepareTeamMemberResultShare.mockResolvedValue(manifest);
  view.sendTeamMemberResultShare.mockResolvedValue({ manifest, state: 'quarantined', receivedAt: at });
  const button = (text: string) => [...view.host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes(text));
  const notice = () => view.host.querySelector('.own-result-notice')?.textContent;
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(notice()).toContain('schick es an Mara');
    // Nobody has asked to see it so far.
    expect(view.previewTeamMemberResult).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    const tab = (name: string) => [...view.host.querySelectorAll<HTMLButtonElement>('.remote-team-card-detail [role="tab"]')].find(item => item.textContent === name);
    expect(tab('Änderungen')?.getAttribute('aria-selected')).toBe('false');
    await act(async () => { button('Ergebnis ansehen')!.click(); });
    expect(tab('Änderungen')?.getAttribute('aria-selected')).toBe('true');
    // The bar below already says what to do.
    expect(notice()).toBe('Dein Agent ist fertig.');
    expect(view.previewTeamMemberResult).toHaveBeenCalledWith({ workspaceId, projectId, cardId, runId });
    expect(view.host.textContent).toContain('src/sign-in.tsx');
    expect(view.prepareTeamMemberResultShare).not.toHaveBeenCalled();
    await act(async () => { button('An Mara senden')!.click(); });
    expect(view.prepareTeamMemberResultShare).toHaveBeenCalledWith({ workspaceId, projectId, cardId, runId, confirmedHeadCommit: head });
    expect(view.sendTeamMemberResultShare).toHaveBeenCalledWith({ workspaceId, projectId, cardId, runId, transferId: manifest.transferId });
    expect(view.host.querySelector('.own-result .adoption-bar')?.textContent).toContain('Ergebnis an Mara gesendet');
    await act(async () => { tab('Details')!.click(); });
    expect(notice()).toContain('Ergebnis an Mara gesendet');
  } finally { localStorage.removeItem('branchloom.team.sent-results'); await view.cleanup(); }
});

it('does not offer to send a result in a cloud that cannot hand it over', async () => {
  const view = setup(false, false, true), at = new Date().toISOString();
  const { member, projects } = await view.teamWorkspace();
  view.teamWorkspace.mockResolvedValue({ member, projects, noResultPickup: true });
  view.teamMemberRunForCard.mockResolvedValue({ id: uuid('000000000099'), workspaceId, projectId, cardId, actorId: uuid('000000000097'), deviceId: uuid('000000000096'), mutationId: uuid('000000000095'),
    cardRevision: 0, baseCommit: 'a'.repeat(40), cardTitle: 'Build sign-in', state: 'succeeded', createdAt: at, updatedAt: at, expiresAt: at, exitCode: 0, changedPaths: [] });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.host.querySelector('.own-result-notice')?.textContent).toBe('Dein Agent ist fertig. Sieh dir an, was er geändert hat.Ergebnis ansehen');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.own-result-notice button')!.click(); });
    expect(view.host.querySelector('.own-result .adoption-bar')?.textContent).toContain('kann noch niemand Ergebnisse abholen');
    expect(view.host.querySelector('.own-result .primary-button')).toBeNull();
  } finally { await view.cleanup(); }
});

/** A cloud project with Mara as its owner and the result of Nino at the card. */
async function cloudResult({ self, result, own = false, listed = false, pickup = true, focus, cloud = true, others = [] }: { others?: typeof board.cards; self: 'mara' | 'nino' | 'lea'; own?: boolean; /** The board names the own run as the latest. */ listed?: boolean; pickup?: boolean; focus?: string; cloud?: boolean;
  result?: { runId?: string; decision?: 'adopted' | 'declined' | null; receivedAt?: string } }) {
  const ids = { mara: uuid('000000000090'), nino: uuid('000000000097'), lea: uuid('000000000089') }, at = new Date().toISOString(), role = self === 'mara' ? 'owner' : 'developer';
  const view = setup(false, true, true, role), transferId = uuid('000000000091'), runId = uuid('000000000099');
  const lastResult = result && { transferId, runId: uuid('000000000088'), memberId: ids.nino, receivedAt: at, decision: null, ...result };
  const recentMemberRuns = listed ? [{ runId, cardId, actorId: ids[self], actorName: self, state: 'succeeded' as const, updatedAt: at, exitCode: 0 }] : board.recentMemberRuns;
  const answer = (change: object = {}) => ({ ...board, recentMemberRuns, cards: [{ ...board.cards[0]!, ...(lastResult && { lastResult: { ...lastResult, ...change } }) }, ...others] });
  view.teamBoard.mockResolvedValue(answer());
  const { projects } = await view.teamWorkspace();
  view.teamWorkspace.mockResolvedValue({ member: { id: ids[self], displayName: self, role }, projects, ...(cloud && (pickup ? { resultPickup: true } : { noResultPickup: true })) });
  view.teamProjectMembers.mockResolvedValue(([['mara', 'Mara', 'owner'], ['nino', 'Nino', 'developer'], ['lea', 'Lea', 'developer']] as const).map(([key, displayName, role]) => ({ id: ids[key], displayName, role,
    roleRevision: 0, projectAccess: 'edit', canEditDraft: true, canManageTask: false, canStartAgent: true })));
  if (own) view.teamMemberRunForCard.mockResolvedValue({ id: runId, workspaceId, projectId, cardId, actorId: ids[self], deviceId: uuid('000000000096'), mutationId: uuid('000000000095'),
    cardRevision: 0, baseCommit: 'a'.repeat(40), cardTitle: 'Build sign-in', state: 'succeeded', createdAt: at, updatedAt: at, expiresAt: at, exitCode: 0, changedPaths: ['src/sign-in.tsx'] });
  const look = { scope: 'base', ignoreWhitespace: false, from: 'a'.repeat(40), head: { commit: 'b'.repeat(40), subject: 'work', at }, fingerprint: 'f', token: 'one', adopted: false, branch: 'main', joined: false, conflicts: [], blocker: null,
    files: [{ path: 'src/sign-in.tsx', lines: [], status: 'added', added: 1, removed: 0, binary: false, hidden: 0 }], test: { script: 'test', changed: null, state: 'passed', output: '' } };
  const studio = { openTeamResult: vi.fn(async () => look), adoptTeamResult: vi.fn(async () => { view.teamBoard.mockResolvedValue(answer({ decision: 'adopted' })); return { branch: 'main', commit: 'c'.repeat(40), told: true }; }), teamAgentSetup: vi.fn(async () => ({ canManage: false })) };
  Object.assign(window.studio, studio);
  await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined}
    teamReviewFocus={focus ? { cardId, requestId: focus, token: 1 } : null} />); });
  const tabs = () => [...view.host.querySelectorAll<HTMLButtonElement>('.remote-team-card-detail [role="tab"]')], target = { workspaceId, projectId, cardId, expectedMemberId: ids[self] };
  return { view, studio, transferId, runId, target, tab: (name: string) => tabs().find(item => item.textContent === name), tile: () => view.host.querySelector('.task-card .task-card-agent-state')?.textContent,
    notice: () => view.host.querySelector('.own-result-notice')?.textContent, bar: () => view.host.querySelector('.own-result .adoption-bar')?.textContent,
    open: () => act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); }),
    press: async (text: string) => { const found = () => [...view.host.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent === text); await vi.waitFor(() => expect(found()?.disabled).toBe(false)); await act(async () => found()!.click()); },
    close: async () => { for (const key of ['sent-results', 'adopted-runs']) localStorage.removeItem('branchloom.team.' + key); await view.cleanup(); } };
}

it('brings the result of a colleague to the owner of a cloud project: at the board, in the card and into the project', async () => {
  const { studio, transferId, target, close, ...at } = await cloudResult({ self: 'mara', result: {} });
  try {
    expect(at.tile()).toBe('Ergebnis von Nino wartet auf dich');
    await at.open();
    expect(at.notice()).toBe('Nino ist fertig. Sieh dir das Ergebnis an und übernimm es.Ergebnis von Nino');
    // Nothing is fetched before somebody looks.
    expect(at.tab('Änderungen')?.getAttribute('aria-selected')).toBe('false'); expect(studio.openTeamResult).not.toHaveBeenCalled();
    await at.press('Ergebnis von Nino');
    expect(at.tab('Änderungen')?.getAttribute('aria-selected')).toBe('true');
    expect(studio.openTeamResult).toHaveBeenCalledWith(expect.objectContaining({ ...target, transferId }));
    await at.press('Übernehmen'); await at.press('Geprüft, jetzt übernehmen');
    expect(at.bar()).toContain('Ins Projekt übernommen');
    await vi.waitFor(() => expect(at.tile()).toBe('Ergebnis von Nino übernommen'));
    expect(at.bar()).toContain('Ins Projekt übernommen'); expect(at.notice()).toBe('Ergebnis von Nino übernommen');
  } finally { await close(); }
});

it('leads the owner from a start that lacks released code to the result it belongs to', async () => {
  const { studio, transferId, target, close, view, ...at } = await cloudResult({ self: 'mara', result: { decision: 'adopted' },
    others: [{ ...board.cards[0]!, id: uuid('000000000077'), title: 'Build sign-out' }] });
  Object.assign(window.studio, { previewTeamMemberStart: vi.fn(async () => ({ text: 'Task', characters: 4, surplus: 0, attachments: 0, left: [], parts: [],
    missingCode: [{ cardId, title: 'Build sign-in', reason: 'held', accepted: false }] })) });
  const cards = () => [...view.host.querySelectorAll<HTMLButtonElement>('.task-card')], sheet = () => view.host.querySelector('.remote-team-card-detail');
  try {
    await act(async () => cards()[1]!.click());
    expect(sheet()?.querySelector('h3')?.textContent).toBe('Build sign-out');
    await selectLocalProfile(view.host);
    // Updates inside `act` show once it is over, so every look has its own.
    await vi.waitFor(async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); }); expect(sheet()?.querySelector('.missing-code')).not.toBeNull(); });
    expect(sheet()!.querySelector('.missing-code')!.textContent).toContain('„Build sign-in“ ist übernommen, aber noch nicht für alle freigegeben.');
    expect(studio.openTeamResult).not.toHaveBeenCalled();
    await at.press('Karte öffnen');
    expect(sheet()?.querySelector('h3')?.textContent).toBe('Build sign-in');
    expect(at.tab('Änderungen')?.getAttribute('aria-selected')).toBe('true');
    await vi.waitFor(() => expect(studio.openTeamResult).toHaveBeenCalledWith(expect.objectContaining({ ...target, transferId })));
  } finally { await close(); }
});

it('opens a waiting result directly when somebody comes for it', async () => {
  const { studio, close, ...at } = await cloudResult({ self: 'mara', result: {}, focus: uuid('000000000091') });
  try {
    await vi.waitFor(() => expect(at.tab('Änderungen')?.getAttribute('aria-selected')).toBe('true'));
    expect(studio.openTeamResult).toHaveBeenCalledOnce();
  } finally { await close(); }
});

it('opens the changes of an own run directly when somebody comes for them', async () => {
  const { studio, runId, target, close, ...at } = await cloudResult({ self: 'mara', own: true, listed: true, focus: uuid('000000000099') });
  try {
    await vi.waitFor(() => expect(at.tab('Änderungen')?.getAttribute('aria-selected')).toBe('true'));
    await vi.waitFor(() => expect(studio.openTeamResult).toHaveBeenCalledWith(expect.objectContaining({ ...target, runId })));
  } finally { await close(); }
});

it.each([true, false])('lets the owner of a cloud project adopt an own run without the team server (it hands results over: %s)', async pickup => {
  const { studio, runId, target, close, ...at } = await cloudResult({ self: 'mara', own: true, pickup });
  try {
    await at.open();
    expect(at.notice()).toBe('Dein Agent ist fertig. Sieh dir das Ergebnis an und übernimm es.Ergebnis ansehen');
    await at.press('Ergebnis ansehen');
    expect(studio.openTeamResult).toHaveBeenCalledWith(expect.objectContaining({ ...target, runId }));
    expect(at.bar()).not.toMatch(/bereitlegen|niemand/);
    await at.press('Übernehmen'); await at.press('Geprüft, jetzt übernehmen');
    expect(at.bar()).toContain('Ins Projekt übernommen'); expect(at.notice()).toBe('Übernommen');
  } finally { await close(); }
});

it('puts the result that waits before an own run, and the newer one otherwise', async () => {
  const waiting = await cloudResult({ self: 'mara', own: true, result: { receivedAt: '2026-11-01T10:00:00.000Z' } });
  try { await waiting.open(); expect(waiting.notice()).toContain('Nino ist fertig.'); } finally { await waiting.close(); }
  const decided = await cloudResult({ self: 'mara', own: true, result: { receivedAt: '2026-11-01T10:00:00.000Z', decision: 'adopted' } });
  try { await decided.open(); expect(decided.notice()).toContain('Dein Agent ist fertig.'); } finally { await decided.close(); }
});

it('tells the sender what became of the result, even on a device that forgot sending it', async () => {
  const own = uuid('000000000099');
  for (const [decision, text] of [[null, 'Ergebnis an Mara gesendet'], ['adopted', 'Mara hat dein Ergebnis übernommen.'], ['declined', 'Mara hat dein Ergebnis nicht übernommen.']] as const) {
    const { studio, close, view, ...at } = await cloudResult({ self: 'nino', own: true, result: { runId: own, decision } });
    try {
      await at.open(); expect(at.notice()).toBe(text + 'Ergebnis ansehen');
      await at.press('Ergebnis ansehen');
      expect(at.bar()).toContain(text); expect(view.host.querySelector('.own-result .primary-button')).toBeNull(); expect(studio.openTeamResult).not.toHaveBeenCalled();
    } finally { await close(); }
  }
});

it('shows everybody else only where a result is', async () => {
  for (const [decision, text] of [[null, 'Ergebnis von Nino wartet auf Mara'], ['adopted', 'Ergebnis von Nino übernommen'], ['declined', 'Ergebnis von Nino nicht übernommen']] as const) {
    const { studio, close, view, ...at } = await cloudResult({ self: 'lea', result: { decision }, focus: uuid('000000000091') });
    try {
      expect(at.tile()).toBe(text); await vi.waitFor(() => expect(view.host.querySelector('.remote-open-card-run')?.textContent).toContain(text));
      expect(at.notice()).toBeUndefined(); expect(at.tab('Änderungen')).toBeUndefined(); expect(studio.openTeamResult).not.toHaveBeenCalled();
    } finally { await close(); }
  }
});

it('keeps the way over the decisions where the team runs on the device of its owner', async () => {
  const { studio, close, ...at } = await cloudResult({ self: 'mara', own: true, cloud: false });
  try { await at.open(); await at.press('Ergebnis ansehen'); expect(studio.openTeamResult).not.toHaveBeenCalled(); } finally { await close(); }
});

it('does not offer a local result preview for another member', async () => {
  const view = setup(false, true);
  const run = { id: uuid('000000000099'), workspaceId, projectId, cardId,
    actorId: uuid('000000000092'), deviceId: uuid('000000000096'), mutationId: uuid('000000000095'),
    cardRevision: 0, baseCommit: 'a'.repeat(40), cardTitle: 'Build sign-in', state: 'succeeded',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), expiresAt: new Date().toISOString(),
    exitCode: 0, changedPaths: [] };
  view.teamMemberRunForCard.mockResolvedValue(run);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.host.querySelector('.own-result, .own-result-notice')).toBeNull();
    expect([...view.host.querySelectorAll('.remote-team-card-detail [role="tab"]')].map(item => item.textContent)).not.toContain('Änderungen');
    expect(view.previewTeamMemberResult).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('keeps a device-level preview rejection visible without showing result details', async () => {
  const view = setup(false, true);
  const runId = uuid('000000000099');
  view.teamMemberRunForCard.mockResolvedValue({ id: runId, workspaceId, projectId, cardId,
    actorId: uuid('000000000097'), deviceId: uuid('000000000096'), mutationId: uuid('000000000095'),
    cardRevision: 0, baseCommit: 'a'.repeat(40), cardTitle: 'Build sign-in', state: 'succeeded',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), expiresAt: new Date().toISOString(),
    exitCode: 0, changedPaths: [] });
  view.previewTeamMemberResult.mockRejectedValue(new Error('The member run belongs to another device.'));
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.own-result-notice button')!.click(); });
    expect(view.host.querySelector('.own-result [role="alert"]')?.textContent)
      .toContain('Öffne den Ordner auf dem Gerät, auf dem der Agent gearbeitet hat.');
    expect(view.host.textContent).not.toContain('The member run belongs to another device.');
    expect(view.host.querySelector('.own-result .review-diff')).toBeNull();
  } finally { await view.cleanup(); }
});

it('drops a cached board when the coordinator rejects a later access check', async () => {
  const view = setup(false);
  view.teamProjectMembers.mockResolvedValue([{ id: uuid('000000000097'), displayName: 'Ada',
    role: 'developer', roleRevision: 0, projectAccess: 'edit', canEditDraft: true,
    canManageTask: false, canStartAgent: true },
  { id: uuid('000000000098'), displayName: 'Kai', role: 'editor', roleRevision: 0,
    projectAccess: 'edit', canEditDraft: true, canManageTask: false, canStartAgent: false }]);
  view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0], memberRun: {
    runId: uuid('000000000099'), actorId: uuid('000000000097'), actorName: 'Ada',
    state: 'running', updatedAt: '2026-11-29T10:30:00.000Z',
  } }] });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    expect(view.host.textContent).toContain('Build sign-in');
    expect(view.host.querySelector('[aria-label="Team-Agentenläufe"]')).not.toBeNull();
    expect(view.host.querySelector('select[aria-label="Teamkarten nach Verantwortung filtern"]')?.textContent).toContain('Kai');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.host.querySelector('[role="dialog"]')).not.toBeNull();
    view.teamBoard.mockRejectedValueOnce(new Error('Access revoked.'));
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-filters > .text-button')!.click(); });
    expect(view.host.textContent).not.toContain('Build sign-in');
    expect(view.host.querySelector('[aria-label="Team-Agentenläufe"]')).toBeNull();
    expect(view.host.querySelector('[role="dialog"]')).toBeNull();
    expect(view.host.textContent).toContain('Access revoked.');
    expect(view.host.querySelector('select[aria-label="Teamkarten nach Verantwortung filtern"]')).toBeNull();
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(view.host.querySelector('select[aria-label="Teamkarten nach Verantwortung filtern"]')).toBeNull();
  } finally { await view.cleanup(); }
});

it.each(['teamBoard', 'teamWorkspace'] as const)('honors a delayed %s rejection after the parallel read went offline', async (denied) => {
  const view = setup(false, false, false, 'developer');
  view.teamWorkspace.mockResolvedValueOnce({ member: { id: uuid('000000000097'), role: 'developer' },
    projects: [{ id: projectId, canEditDraft: true }] });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    let rejectAccess!: (reason: Error) => void;
    view[denied].mockReturnValueOnce(new Promise<never>((_, reject) => { rejectAccess = reject; }));
    view[denied === 'teamBoard' ? 'teamWorkspace' : 'teamBoard'].mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(view.host.textContent).toContain('Verbindung unterbrochen');
    expect(view.host.textContent).toContain('Editable shared draft');

    await act(async () => { rejectAccess(new Error('Team access was revoked or is unavailable.')); });
    expect(view.host.textContent).toContain('Dein Teamzugang ist nicht mehr gültig.');
    expect(view.host.textContent).not.toContain('Build sign-in');
    expect(view.host.querySelector('[role="dialog"]')).toBeNull();
    expect(boardCardLocation(projectId)).toBeNull();
  } finally { await view.cleanup(); }
});

it('clears a removed project while the board read is pending and ignores its later outage', async () => {
  const view = setup(false);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    let rejectBoard!: (reason: Error) => void;
    view.teamBoard.mockReturnValueOnce(new Promise<never>((_, reject) => { rejectBoard = reject; }));
    view.teamWorkspace.mockResolvedValueOnce({ projects: [] });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(view.host.querySelector('[role="dialog"]')).toBeNull();
    expect(view.host.textContent).toContain('Du hast gerade keinen Zugriff auf dieses Projekt.');
    await act(async () => { rejectBoard(new Error('Coordinator is unavailable.')); });
    expect(view.host.textContent).toContain('Du hast gerade keinen Zugriff auf dieses Projekt.');
    expect(view.host.textContent).not.toContain('Build sign-in');
  } finally { await view.cleanup(); }
});

function editBoardInput(host: HTMLElement, label: string, value: string) {
  const field = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

it('reverts to the confirmed plan immediately when an admin loses permission before the board responds', async () => {
  const view = setup(true, false, false, 'admin', { canAcceptPlan: true });
  const current = { ...board, cards: [{ ...board.cards[0]!, planningArea: 'Access', nextStep: 'Check roles' }] };
  view.teamBoard.mockResolvedValue(current);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    await act(async () => {
      editBoardInput(view.host, 'Gemeinsamer Planungsbereich', 'Private area');
      editBoardInput(view.host, 'Gemeinsamer nächster Schritt', 'Private step');
    });
    const plan = () => [...view.host.querySelectorAll<HTMLInputElement>('.team-card-planning input')].map((field) => field.value);
    expect(plan()).toEqual(['Private area', 'Private step']);
    let finish!: (value: typeof current) => void;
    view.teamBoard.mockReturnValueOnce(new Promise<typeof current>((resolve) => { finish = resolve; }));
    view.teamWorkspace.mockResolvedValueOnce({ member: { id: uuid('000000000097'), role: 'editor' },
      projects: [{ id: projectId, canManageTask: true, canAcceptPlan: true }] });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(view.host.querySelector('.team-card-title-control')).toBeNull();
    expect(view.host.querySelector('.team-card-planning button')).toBeNull();
    expect(plan()).toEqual([]);
    await act(async () => { finish(current); });
    expect(plan()).toEqual([]);
  } finally { await view.cleanup(); }
});

it.each(['admin', 'editor'])('discards unsent %s edits and stale responses on a member switch within the same project', async (role) => {
  const admin = role === 'admin';
  const view = setup(admin, false, false, role, { canAcceptPlan: admin, canProposePlan: true });
  const label = admin ? 'Gemeinsamer Planungsbereich' : 'Vorgeschlagener Planungsbereich';
  const value = (name: string) => view.host.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)?.value;
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    await act(async () => {
      editBoardInput(view.host, label, 'Private plan');
      if (admin) editBoardInput(view.host, 'Kartentitel', 'Private title');
      editBoardInput(view.host, 'Karten suchen', 'Private search');
    });
    expect(value(label)).toBe('Private plan');
    if (admin) expect(value('Kartentitel')).toBe('Private title');
    let stale!: (value: typeof board) => void;
    let fresh!: (value: typeof board) => void;
    view.teamBoard.mockReturnValueOnce(new Promise<typeof board>((resolve) => { stale = resolve; }))
      .mockReturnValueOnce(new Promise<typeof board>((resolve) => { fresh = resolve; }));
    view.teamWorkspace.mockResolvedValue({ member: { id: uuid('000000000092'), role },
      projects: [{ id: projectId, canManageTask: admin, canAcceptPlan: admin, canProposePlan: true }] });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(view.host.querySelector('[role="dialog"]')).toBeNull();
    expect(value('Karten suchen')).toBe('');
    await act(async () => { fresh(board); });
    expect(value(label)).toBe('');
    if (admin) expect(value('Kartentitel')).toBe('Build sign-in');
    await act(async () => { stale({ ...board, cards: [{ ...board.cards[0]!, title: 'Old response' }] }); });
    expect(view.host.textContent).not.toContain('Old response');
    expect(value(label)).toBe('');
  } finally { await view.cleanup(); }
});

it('restricts a cached draft before the board responds and waits for both reads before restoring permissions', async () => {
  // Manual refreshes below drive the exact order of the permission and board responses.
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const view = setup(false);
  const access = (allowed: boolean) => ({ member: { id: uuid('000000000097'), role: 'developer' },
    projects: [{ id: projectId, canEditDraft: allowed, canStartAgent: allowed, canManageTask: false,
      canShareResult: false, canProposePlan: allowed, canAcceptPlan: false }] });
  view.teamWorkspace.mockResolvedValue(access(true));
  const refresh = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.host.textContent).toContain('Editable shared draft');
    expect(view.host.querySelector('.remote-member-worker')).not.toBeNull();

    let rejectBoard!: (reason: Error) => void;
    view.teamBoard.mockReturnValueOnce(new Promise<never>((_, reject) => { rejectBoard = reject; }));
    view.teamWorkspace.mockResolvedValueOnce(access(false));
    await refresh();
    expect(view.host.textContent).toContain('Read-only shared draft');
    expect(view.host.querySelector('.remote-member-worker')).toBeNull();
    await act(async () => { rejectBoard(new Error('Coordinator is unavailable.')); });
    expect(view.host.textContent).toContain('Verbindung unterbrochen');
    expect(view.host.textContent).toContain('Read-only shared draft');

    view.teamBoard.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
    await refresh();
    expect(view.host.textContent).toContain('Read-only shared draft');
    expect(view.host.querySelector('.remote-member-worker')).toBeNull();
    await refresh();
    expect(view.host.textContent).toContain('Editable shared draft');
    expect(view.host.querySelector('.remote-member-worker')).not.toBeNull();
  } finally { await view.cleanup(); vi.useRealTimers(); }
});

it('restores only this member’s local worker transcript after returning to the board', async () => {
  const view = setup(false);
  view.localTeamMemberActivity.mockResolvedValue({ [cardId]: {
    actorId: uuid('000000000097'), runId: uuid('000000000099'), output: 'Edited src/view.ts\n', raw: '', state: 'finished',
  } });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    expect(view.localTeamMemberActivity).toHaveBeenCalledWith({ workspaceId, projectId });
    expect(view.host.textContent).toContain('1 Lauf · 0 Ereignisse');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-member-activity-dock .board-session-toggle')!.click(); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-member-activity-open-log')!.click(); });
    expect(view.host.querySelector('[aria-label="Lokale Agentenausgabe"]')?.textContent).toContain('Edited src/view.ts');
    view.localTeamMemberActivity.mockResolvedValue({ [cardId]: {
      actorId: uuid('000000000096'), runId: uuid('000000000099'), output: 'Other member secret', raw: '', state: 'finished',
    } });
    await act(async () => { view.root.render(<p>Another view</p>); });
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-member-activity-dock .board-session-toggle')!.click(); });
    expect(view.host.querySelector('[aria-label="Lokale Agentenausgabe"]')).toBeNull();
    expect(view.host.textContent).not.toContain('Other member secret');
  } finally { await view.cleanup(); }
});

it.each([
  ['https://team.example.org/cloud', 'Prüfe deine Internetverbindung.'],
  ['https://team.example.org', 'Prüfe deine Verbindung zum Teamserver.'],
  ['http://100.64.0.1:1234', 'Prüfe Tailscale und den aktivierten Team-Zugang'],
  [null, 'Branchloom versucht es automatisch erneut.'],
] as const)('uses only the saved workspace connection for offline help (%s)', async (coordinatorUrl, message) => {
  const view = setup(false);
  view.teamBoard.mockRejectedValue(new Error('Coordinator is unavailable.'));
  if (coordinatorUrl) view.teamConnections.mockResolvedValue([
    { workspaceId: 'other', coordinatorUrl: 'http://100.64.0.2:1234' },
    { workspaceId, coordinatorUrl },
  ]);
  else view.teamConnections.mockRejectedValue(new Error('Synthetic private error'));
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    const text = view.host.querySelector('.remote-team-board-error')?.textContent;
    expect(text).toContain(message);
    expect(text).not.toContain('letzten bestätigten Stand');
    expect(text).not.toContain('Synthetic private error');
    if (coordinatorUrl) expect(text).not.toContain(coordinatorUrl);
    if (!coordinatorUrl?.startsWith('http:')) expect(text).not.toMatch(/Tailscale|Host/);
  } finally { await view.cleanup(); }
});

it.each([
  ['Coordinator is unavailable.', true], ['Coordinator request failed (HTTP 502).', false], ['Coordinator request failed (HTTP 429).', false],
] as const)('retains the last authenticated draft while the team server does not answer (%s) but blocks new agent starts', async (silence, unreachable) => {
  const view = setup(false, true), onRefused = vi.fn();
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} onRefused={onRefused} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    await selectLocalProfile(view.host);
    view.teamBoard.mockRejectedValueOnce(new Error("Error invoking remote method 'studio:teamBoard': Error: " + silence));
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-filters > .text-button')!.click(); });
    expect(onRefused).not.toHaveBeenCalled();
    expect(view.host.textContent).toContain('Build sign-in');
    expect(view.host.querySelector('[role="dialog"]')).not.toBeNull();
    expect(view.host.textContent).toContain('Verbindung unterbrochen');
    // An error from the server came over a working connection, so there is nothing to check on this side.
    expect(view.host.textContent!.includes('ob der lokale Teamserver läuft')).toBe(unreachable);
    const card = view.host.querySelector('.remote-team-card-detail')!;
    expect([...card.querySelectorAll('[role=alert]')]).toHaveLength(0);
    expect(card.querySelector('.remote-card-notice')!.textContent).toBe('Verbindung unterbrochen. Lass die Karte offen, dann wird dein Text gesendet, sobald sie wieder da ist.');
    expect(view.host.textContent).toContain('letzten bestätigten Stand');
    expect(view.host.textContent).not.toContain('Tailscale');
    expect(view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')?.disabled).toBe(true);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-filters > .text-button')!.click(); });
    expect(view.host.textContent).toContain('Build sign-in');
    expect(view.host.querySelector('[role="dialog"]')).not.toBeNull();
    expect(view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')?.disabled).toBe(false);
  } finally { await view.cleanup(); }
});

it('keeps what was typed for a running agent while the team server does not answer', async () => {
  const view = setup(true, true, false, 'owner', { canAcceptPlan: true });
  const memberId = uuid('000000000097'), run = { runId: uuid('000000000098'), actorId: uuid('000000000099'), actorName: 'Alex',
    updatedAt: board.observedAt, stopRequestedAt: null, state: 'running' };
  view.teamBoard.mockResolvedValue({ ...board, supportsRunSupplements: true,
    cards: [{ ...board.cards[0], memberRun: run, supplement: { runId: run.runId, state: 'available' } }] });
  Object.assign(window.studio, { supportsDeviceManager: () => true, teamRunSupplement: vi.fn(),
    deviceManagerSettings: async () => ({ workspaceId, projectId, memberId, agentId: 'agent', revision: 1, attempts: 5, limit: 5, profiles: [{ id: 'agent', name: 'Lou' }] }) });
  const field = () => view.host.querySelector<HTMLInputElement>('.team-run-supplement.manual input');
  const review = () => [...view.host.querySelectorAll<HTMLButtonElement>('.team-run-supplement.manual button')].find(item => item.textContent === 'Änderung prüfen')!;
  const type = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field()!, value);
    field()!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const refresh = () => act(async () => { view.host.querySelector<HTMLButtonElement>('.board-filters > .text-button')!.click(); });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-run-write')!.click(); });
    await type('Bitte auch die Fehlertexte');
    expect(review().disabled).toBe(false);
    view.teamBoard.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
    await refresh();
    expect(field()?.value).toBe('Bitte auch die Fehlertexte');
    expect(review().disabled).toBe(true);
    // Nobody has to stop writing in the middle of a sentence.
    expect(field()!.disabled).toBe(false);
    await type('Bitte auch die Fehlertexte prüfen');
    await refresh();
    expect(field()!.value).toBe('Bitte auch die Fehlertexte prüfen');
    expect(review().disabled).toBe(false);
    view.teamBoard.mockRejectedValueOnce(new Error('Coordinator request failed (HTTP 403).'));
    await refresh();
    expect(field()).toBeNull();
  } finally { await view.cleanup(); }
});

it('keeps a path that was being added to a card while the team server does not answer', async () => {
  const view = setup(true, true, false, 'owner', { canAcceptPlan: true });
  view.teamBoard.mockResolvedValue({ ...board, supportsAgentContext: true });
  Object.assign(window.studio, { checkTeamProjectPath: async ({ path }: { path: string }) => ({ checked: true, path }), setTeamCardPaths: vi.fn(),
    teamCardBrief: async (request: object) => ({ ...request, revision: 0, description: '', base: 'a'.repeat(40), task: {} }) });
  const area = () => view.host.querySelector('.team-card-paths')!;
  const button = (label: string) => [...area().querySelectorAll('button')].find(item => item.textContent === label)!;
  const type = (value: string) => act(async () => {
    const input = area().querySelector('input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const refresh = () => act(async () => { view.host.querySelector<HTMLButtonElement>('.board-filters > .text-button')!.click(); });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    await act(async () => { button('Datei oder Ordner hinzufügen').click(); });
    await type('docs/plan.md');
    await act(async () => { button('Hinzufügen').click(); });
    await act(async () => { button('Datei oder Ordner hinzufügen').click(); });
    await type('src/halb');
    view.teamBoard.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
    await refresh();
    expect(area()?.querySelector('code')?.textContent).toBe('docs/plan.md');
    expect(area().querySelector('input')!.value).toBe('src/halb');
    expect(button('Hinzufügen').disabled).toBe(true);
    expect(button('Für alle speichern').disabled).toBe(true);
    await refresh();
    expect(area().querySelector('input')!.value).toBe('src/halb');
    expect(button('Hinzufügen').disabled).toBe(false);
    expect(button('Für alle speichern').disabled).toBe(false);
  } finally { await view.cleanup(); }
});

it.each(['board', 'card'] as const)('keeps the shared results opened from the %s while the team server does not answer', async place => {
  const view = setup(true, false, false, 'admin', { canAcceptPlan: true });
  const groupId = uuid('000000000023'), peer = uuid('000000000022');
  const group = { groupId, revision: 1, state: 'blocked', locked: true, cardIds: [cardId, peer], expectedCards: { [cardId]: 0, [peer]: 0 },
    runs: [cardId, peer].map((id, index) => ({ cardId: id, runId: uuid(`00000000002${index + 5}`), state: 'finished' })) };
  view.teamBoard.mockResolvedValue({ ...board, recentMemberRuns: [],
    cards: [cardId, peer].map(id => ({ ...board.cards[0], id, coordination: { id: groupId, openQuestions: 0 } })) });
  Object.assign(window.studio, { teamJointOverview: vi.fn(),
    teamManagerCoordination: vi.fn().mockResolvedValue({ workspaceId, projectId, groups: [group], proposals: [] }) });
  const proto = HTMLDialogElement.prototype, polyfill = !proto.showModal;
  if (polyfill) {
    proto.showModal = function () { this.open = true; };
    proto.close = function () { this.open = false; };
  }
  const click = (selector: string) => act(async () => document.querySelector<HTMLElement>(selector)!.click());
  const refresh = () => click('.board-filters > .text-button');
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    if (place === 'card') {
      await click('.task-card');
      await click('.remote-team-card-detail [role="tab"][id$="review"]');
    }
    await click(place === 'card' ? '.remote-team-card-detail .joint-trigger' : '.joint-trigger');
    const sheet = document.querySelector('.joint-sheet');
    expect(sheet?.querySelectorAll('.joint-rows li')).toHaveLength(2);
    view.teamBoard.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
    await refresh();
    expect(document.querySelector('.joint-sheet')).toBe(sheet);
    await refresh();
    expect(document.querySelector('.joint-sheet')).toBe(sheet);
    view.teamBoard.mockRejectedValueOnce(new Error('Coordinator request failed (HTTP 403).'));
    await refresh();
    expect(document.querySelector('.joint-sheet')).toBeNull();
  } finally {
    await view.cleanup();
    if (polyfill) { Reflect.deleteProperty(proto, 'showModal'); Reflect.deleteProperty(proto, 'close'); }
  }
});

it('uses the authorized, revisioned coordinator command for a priority change', async () => {
  const view = setup(true);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    const select = view.host.querySelector<HTMLSelectElement>('select[aria-label="Teamkarten-Priorität"]')!;
    await act(async () => { select.value = 'high'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(view.setTeamCardPriority).toHaveBeenCalledWith(expect.objectContaining({ workspaceId, projectId, cardId, priority: 'high', expectedRevision: 0 }));
  } finally { await view.cleanup(); }
});

it('shows direct title editing to an admin but not an editor with extra technical rights', async () => {
  for (const role of ['editor', 'admin']) {
    const view = setup(true, false, false, role, { canProposePlan: true, canAcceptPlan: true });
    try {
      await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
        projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
      await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
      expect(Boolean(view.host.querySelector('.team-card-title-control'))).toBe(role === 'admin');
    } finally { await view.cleanup(); }
  }
});

it('assigns and clears a human member through revisioned coordinator commands', async () => {
  const view = setup(true);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    const select = view.host.querySelector<HTMLSelectElement>('select[aria-label="Zuständige Person"]')!;
    expect(select).not.toBeNull();
    view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0], revision: 1, assigneeMemberId: uuid('000000000097') }] });
    await act(async () => { select.value = uuid('000000000097'); select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(view.assignTeamCard).toHaveBeenCalledWith({ workspaceId, projectId, cardId, expectedMemberId: uuid('000000000097'),
      assigneeMemberId: uuid('000000000097'), expectedRevision: 0, mutationId: expect.any(String) });
    const unassign = view.host.querySelector<HTMLSelectElement>('select[aria-label="Zuständige Person"]')!;
    expect(unassign.selectedOptions[0]!.textContent).toBe('Ada');
    await act(async () => { unassign.value = ''; unassign.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(view.assignTeamCard).toHaveBeenLastCalledWith({ workspaceId, projectId, cardId, expectedMemberId: uuid('000000000097'),
      assigneeMemberId: null, expectedRevision: 1, mutationId: expect.any(String) });
  } finally { await view.cleanup(); }
});

it('shows revoked assignees to viewers without offering assignment controls', async () => {
  const view = setup(false);
  view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0], assigneeMemberId: uuid('000000000096') }] });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.host.textContent).toContain('Zugewiesenes Mitglied nicht mehr verfügbar');
    expect(view.host.querySelector('select[aria-label="Zuständige Person"]')).toBeNull();
    expect(view.assignTeamCard).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('does not mistake a failed roster read for a revoked assignee or enable edits', async () => {
  const view = setup(true);
  view.teamProjectMembers.mockRejectedValue(new Error('Roster unavailable'));
  view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0], assigneeMemberId: uuid('000000000097') }] });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.host.textContent).toContain('Zugewiesenes Mitglied derzeit nicht auflösbar');
    expect(view.host.textContent).toContain('Mitgliederliste nicht verfügbar: Roster unavailable');
    expect(view.host.querySelector('select[aria-label="Zuständige Person"]')).toBeNull();
  } finally { await view.cleanup(); }
});

it('refreshes the roster while the same team card stays open', async () => {
  const view = setup(true);
  view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0], assigneeMemberId: uuid('000000000097') }] });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    const person = () => view.host.querySelector<HTMLSelectElement>('select[aria-label="Zuständige Person"]')!.selectedOptions[0]?.textContent;
    expect(person()).toBe('Ada');
    view.teamProjectMembers.mockResolvedValue([]);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(view.teamProjectMembers.mock.calls.length).toBeGreaterThan(1);
    expect(person()).toContain('nicht mehr verfügbar');
    expect(view.host.querySelector<HTMLSelectElement>('option[value="' + uuid('000000000097') + '"]')?.disabled).toBe(true);
  } finally { await view.cleanup(); }
});

const secondLane = { id: uuid('000000000311'), name: 'Research', startsAgent: false };
const sharedLanes = { ...board, columns: [...board.columns, secondLane] };

function cardGesture(view: ReturnType<typeof setup>) {
  const button = () => view.host.querySelector<HTMLButtonElement>('.board-column .task-card')!;
  const lane = (id: string) => view.host.querySelector<HTMLElement>('[data-column-id="' + id + '"]')!;
  const transfer = { types: ['text/card-id'], setData: vi.fn(), getData: vi.fn(() => cardId), setDragImage: vi.fn() };
  const drag = (target: HTMLElement, type: string) => act(async () => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 120, clientY: 210 });
    Object.defineProperty(event, 'dataTransfer', { value: transfer });
    target.dispatchEvent(event);
  });
  return { button, lane, drag, transfer };
}

it('opens one form with the exact selected shared column from both plus buttons', async () => {
  const view = setup(true, false, false, 'owner', { canAcceptPlan: true });
  const auto = { id: uuid('000000000312'), name: 'Auto', startsAgent: true };
  view.teamBoard.mockResolvedValue({ ...sharedLanes, columns: [...sharedLanes.columns, auto] });
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />));
    const { lane } = cardGesture(view);
    expect(lane(auto.id).querySelector('.column-header-add, .column-add-task')).toBeNull();
    await act(async () => lane(secondLane.id).querySelector<HTMLButtonElement>('.column-header-add')!.click());
    const select = document.querySelector<HTMLSelectElement>('.task-composer select')!;
    const title = document.querySelector<HTMLInputElement>('.task-composer input')!;
    expect(select.value).toBe(secondLane.id);
    expect(document.activeElement).toBe(title);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'Another bridge');
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => lane(columnId).querySelector<HTMLButtonElement>('.column-add-task')!.click());
    expect(document.querySelectorAll('.task-composer')).toHaveLength(1);
    expect(title.value).toBe('Another bridge');
    expect(select.value).toBe(columnId);
    expect(view.createTeamCard).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it.each([true, false])('workflow card warning at the assignee field matches the binding: %s', async workflowBound => {
  const view = setup(true);
  view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0], workflowBound }] });
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />));
    await act(async () => cardGesture(view).button().click());
    const field = view.host.querySelector<HTMLSelectElement>('select[aria-label="Zuständige Person"]')!;
    const section = field.closest('.team-card-assignee')!;
    const warning = 'Änderst du die Zuständigkeit';
    if (workflowBound) {
      const notice = document.getElementById(field.getAttribute('aria-describedby')!);
      expect(section.contains(notice)).toBe(true);
      expect(notice?.textContent).toContain(warning);
    } else {
      expect(section.textContent).not.toContain(warning);
    }
    expect(view.assignTeamCard).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it.each([true, false])('workflow card warning precedes a move only for a new target on a bound card: %s', async workflowBound => {
  const view = setup(true);
  view.teamBoard.mockResolvedValue({ ...sharedLanes, cards: [{ ...board.cards[0], workflowBound }] });
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />));
    await act(async () => cardGesture(view).button().click());
    const field = view.host.querySelector<HTMLSelectElement>('select[aria-label="Teamkarten-Spalte"]')!;
    const section = field.closest('.team-card-priority')!;
    const warning = 'Beim Verschieben verlierst du';
    const choose = (id: string) => act(async () => {
      field.value = id;
      field.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(section.textContent).not.toContain(warning);
    await choose(secondLane.id);
    expect(section.querySelector('button')?.textContent).toBe('Verschieben');
    if (workflowBound) {
      expect(section.textContent).toContain(warning);
      expect(section.textContent!.indexOf(warning) + warning.length).toBeLessThan(section.textContent!.lastIndexOf('Verschieben'));
    } else {
      expect(section.textContent).not.toContain(warning);
    }
    await choose(columnId);
    expect(section.textContent).not.toContain(warning);
  } finally { await view.cleanup(); }
});

it('workflow card warning lets a member cancel a drop into a normal column or confirm it once', async () => {
  const view = setup(true);
  const card = { ...board.cards[0], workflowBound: true };
  view.teamBoard.mockResolvedValue({ ...sharedLanes, cards: [card] });
  const move = vi.fn().mockResolvedValue({ cardId, columnId: secondLane.id, revision: 1, agentLaunch: null });
  window.studio.moveTeamCard = move;
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />));
    const { button, lane, drag } = cardGesture(view);
    const drop = async () => {
      await drag(button(), 'dragstart');
      await drag(lane(secondLane.id), 'drop');
      const dialog = view.host.querySelector('.team-move-choice')!;
      expect(dialog?.textContent).toContain('Beim Verschieben verlierst du');
      expect(dialog.querySelector('select')?.value).toBe(secondLane.id);
      expect(move).not.toHaveBeenCalled();
      return dialog;
    };
    const first = await drop();
    await act(async () => first.querySelector<HTMLButtonElement>('button[type=button]')!.click());
    expect(view.host.querySelector('.team-move-choice')).toBeNull();
    expect(move).not.toHaveBeenCalled();
    expect(lane(columnId).querySelector('.task-card')).toBe(button());
    const second = await drop();
    view.teamBoard.mockResolvedValue({ ...sharedLanes, cards: [{ ...card, columnId: secondLane.id, revision: 1 }] });
    await act(async () => second.querySelector<HTMLButtonElement>('button[type=submit]')!.click());
    expect(move).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId, columnId: secondLane.id,
      expectedAutoStart: false, expectedRevision: 0 }));
    expect(lane(secondLane.id).querySelector('.task-card')).toBe(button());
  } finally { await view.cleanup(); }
});

it('moves the lifted team card once, updates from the server and ignores drops from outside the board', async () => {
  const view = setup(true);
  view.teamBoard.mockResolvedValue(sharedLanes);
  const move = vi.fn().mockResolvedValue({ cardId, columnId: secondLane.id, revision: 1, agentLaunch: null });
  window.studio.moveTeamCard = move;
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />));
    const { button, lane, drag } = cardGesture(view);
    expect(button().draggable).toBe(true);
    await drag(lane(secondLane.id), 'drop');
    await drag(button(), 'dragstart');
    await drag(lane(columnId), 'drop');
    expect(move).not.toHaveBeenCalled();
    await drag(button(), 'dragstart');
    await drag(lane(secondLane.id), 'dragover');
    expect(lane(secondLane.id).classList.contains('is-drop-target')).toBe(true);
    view.teamBoard.mockResolvedValue({ ...sharedLanes, cards: [{ ...board.cards[0], columnId: secondLane.id, revision: 1 }] });
    await drag(lane(secondLane.id), 'drop');
    expect(move).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, expectedMemberId: uuid('000000000097'), cardId, columnId: secondLane.id,
      expectedAutoStart: false, expectedRevision: 0, mutationId: expect.any(String) });
    expect(lane(secondLane.id).querySelector('.task-card')).toBe(button());
    expect(document.querySelector('.board-drag-preview')).toBeNull();
    expect(view.host.querySelector('.remote-team-card-detail')).toBeNull();
  } finally { await view.cleanup(); }
});

it.each([false, true])('moves cards while the queue runs, into To Do only with the right to start agents: %s', async canStart => {
  const view = setup(true, canStart), todo = { id: uuid('000000000312'), name: 'To Do', startsAgent: false };
  view.teamBoard.mockResolvedValue({ ...sharedLanes, columns: [...sharedLanes.columns, todo], queueState: 'running' });
  const move = vi.fn(async (input: { columnId: string }) => ({ cardId, columnId: input.columnId, revision: 1, agentLaunch: null }));
  window.studio.moveTeamCard = move as never;
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />));
    const { button, lane, drag } = cardGesture(view);
    expect(button().draggable).toBe(true);
    await drag(button(), 'dragstart');
    await drag(lane(todo.id), 'drop');
    expect(move).toHaveBeenCalledTimes(canStart ? 1 : 0);
    if (canStart) return;
    await drag(button(), 'dragstart');
    await drag(lane(secondLane.id), 'drop');
    expect(move).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ columnId: secondLane.id }));
  } finally { await view.cleanup(); }
});

it.each(['viewer','archived','active-card','offline'] as const)('rejects shared drag when %s', async mode => {
  const view = setup(mode !== 'viewer');
  view.teamBoard.mockResolvedValue({ ...sharedLanes, queueState: 'off',
    cards: [{ ...board.cards[0], runningSince: mode === 'active-card' ? board.observedAt : null }] });
  if (mode === 'archived') view.teamWorkspace.mockResolvedValue({ member: { id: uuid('000000000097'), role: 'owner' },
    projects: [{ id: projectId, archived: true, canManageTask: true, canAcceptPlan: true }] });
  const move = vi.fn();
  window.studio.moveTeamCard = move;
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />));
    const { button, lane, drag } = cardGesture(view);
    if (mode === 'offline') {
      await drag(button(), 'dragstart');
      view.teamBoard.mockRejectedValue(new Error('Coordinator is unavailable.'));
      await act(async () => view.host.querySelector<HTMLButtonElement>('.board-filters .text-button')!.click());
    }
    expect(view.host.querySelector('.column-header-add')).toBeNull();
    expect(button().draggable).toBe(false);
    await drag(button(), 'dragstart');
    await drag(lane(secondLane.id), 'drop');
    expect(move).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('keeps the chosen column of an open card when somebody else changes its title', async () => {
  const view = setup(true);
  view.teamBoard.mockResolvedValue(sharedLanes);
  const move = vi.fn().mockResolvedValue({ cardId, columnId: secondLane.id, revision: 4, agentLaunch: null });
  window.studio.moveTeamCard = move;
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />));
    await act(async () => view.host.querySelector<HTMLButtonElement>('.task-card')!.click());
    const select = () => view.host.querySelector<HTMLSelectElement>('select[aria-label="Teamkarten-Spalte"]')!;
    const chosen = select();
    await act(async () => { chosen.value = secondLane.id; chosen.dispatchEvent(new Event('change', { bubbles: true })); });
    view.teamBoard.mockResolvedValue({ ...sharedLanes, cards: [{ ...board.cards[0], title: 'Build sign-in again', revision: 3 }] });
    await act(async () => view.host.querySelector<HTMLButtonElement>('.board-filters .text-button')!.click());
    expect(view.host.querySelector('.remote-team-card-detail')?.textContent).toContain('Build sign-in again');
    expect(select()).toBe(chosen);
    expect(select().value).toBe(secondLane.id);
    await act(async () => [...select().closest('.team-card-priority')!.querySelectorAll('button')].find(button => button.textContent === 'Verschieben')!.click());
    expect(move).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ columnId: secondLane.id, expectedRevision: 3 }));
  } finally { await view.cleanup(); }
});

it('does not use a newer revision when a shared update arrives during a drag', async () => {
  const view = setup(true);
  view.teamBoard.mockResolvedValue(sharedLanes);
  const move = vi.fn();
  window.studio.moveTeamCard = move;
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />));
    const { button, lane, drag } = cardGesture(view);
    await drag(button(), 'dragstart');
    view.teamBoard.mockResolvedValue({ ...sharedLanes, cards: [{ ...board.cards[0], revision: 3 }] });
    await act(async () => view.host.querySelector<HTMLButtonElement>('.board-filters .text-button')!.click());
    await drag(lane(secondLane.id), 'drop');
    expect(move).not.toHaveBeenCalled();
    expect(view.host.textContent).toContain('Die Karte hat sich geändert');
  } finally { await view.cleanup(); }
});

it('shows a failed move with its own card only and lets the person close it', async () => {
  const view = setup(true);
  const other = { ...board.cards[0]!, id: uuid('000000000323'), title: 'Review drafts' };
  view.teamBoard.mockResolvedValue({ ...sharedLanes, cards: [board.cards[0], other] });
  const move = vi.fn().mockRejectedValue(new Error('Card changed. Reload before applying this team action.'));
  window.studio.moveTeamCard = move;
  const notice = () => [...view.host.querySelectorAll('[role=alert]')].find(item => item.textContent!.includes('Die Karte hat sich geändert.'));
  const press = (button?: HTMLButtonElement | null) => act(async () => button!.click());
  const open = (title: string) => press([...view.host.querySelectorAll<HTMLButtonElement>('.task-card')].find(item => item.textContent!.includes(title)));
  const close = () => press(view.host.querySelector<HTMLButtonElement>('.remote-card-head-actions > .icon-button'));
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />));
    const { button, lane, drag } = cardGesture(view);
    const fail = async () => { await drag(button(), 'dragstart'); await drag(lane(secondLane.id), 'drop'); expect(notice()).toBeDefined(); };
    await fail();
    await open('Build sign-in');
    expect(view.host.querySelector('.remote-card-notice')?.contains(notice()!)).toBe(true);
    await close();
    expect(notice()).toBeUndefined();

    await fail();
    await open('Review drafts');
    expect(notice()).toBeUndefined();
    await close();
    expect(notice()).toBeUndefined();

    await fail();
    await press(notice()!.querySelector('button'));
    expect(notice()).toBeUndefined();
  } finally { await view.cleanup(); }
});

it('drops the open question about a move once the card arrived in its column', async () => {
  const view = setup(true);
  view.teamBoard.mockResolvedValue(sharedLanes);
  window.studio.moveTeamCard = vi.fn().mockRejectedValue(new Error("Error invoking remote method 'studio:moveTeamCard': Error: Coordinator is unavailable."));
  const refresh = () => act(async () => view.host.querySelector<HTMLButtonElement>('.board-filters .text-button')!.click());
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />));
    const { button, lane, drag } = cardGesture(view);
    await drag(button(), 'dragstart');
    await drag(lane(secondLane.id), 'drop');
    expect(view.host.textContent).toContain('Der Spaltenwechsel ist noch unbestätigt.');
    await refresh();
    expect(view.host.textContent).toContain('Der Spaltenwechsel ist noch unbestätigt.');
    view.teamBoard.mockResolvedValue({ ...sharedLanes, cards: [{ ...board.cards[0], columnId: secondLane.id, revision: 1 }] });
    await refresh();
    expect(view.host.textContent).not.toContain('unbestätigt');
  } finally { await view.cleanup(); }
});

it.each(['drag', 'dialog'] as const)('moves a card again by %s after an older team state put it into another column under the same revision', async (way) => {
  const view = setup(true);
  const start = board.columns[0]!.id, target = { id: uuid('000000000313'), name: 'Review', startsAgent: false };
  const at = (columnId: string) => ({ ...sharedLanes, columns: [...sharedLanes.columns, target], cards: [{ ...board.cards[0]!, columnId, revision: 2 }] });
  view.teamBoard.mockResolvedValue(at(secondLane.id));
  const move = vi.fn().mockImplementationOnce(async () => {
    // The first answer after the restore refuses the move and brings the older board.
    view.teamBoard.mockResolvedValue(at(start));
    throw new Error("Error invoking remote method 'studio:moveTeamCard': Error: Team data changed. Reload before retrying.");
  }).mockResolvedValue({ cardId, columnId: target.id, revision: 3 });
  window.studio.moveTeamCard = move;
  const stale = () => view.host.textContent!.includes('Die Karte hat sich geändert.');
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />));
    const { button, lane, drag } = cardGesture(view);
    await drag(button(), 'dragstart');
    await drag(lane(target.id), 'drop');
    expect(stale()).toBe(true);
    expect(lane(start).querySelector('.task-card')).not.toBeNull();
    if (way === 'drag') {
      await drag(button(), 'dragstart');
      await drag(lane(target.id), 'drop');
    } else {
      await act(async () => button().dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true })));
      const select = view.host.querySelector<HTMLSelectElement>('.team-move-choice select')!;
      await act(async () => { select.value = target.id; select.dispatchEvent(new Event('change', { bubbles: true })); });
      await act(async () => view.host.querySelector<HTMLButtonElement>('.team-move-choice button[type=submit]')!.click());
    }
    expect(move).toHaveBeenCalledTimes(2);
    const [first, second] = move.mock.calls.map(([input]) => input);
    expect(second).toEqual({ ...first, mutationId: expect.any(String) });
    expect(second.mutationId).not.toBe(first.mutationId);
    expect(stale()).toBe(false);
  } finally { await view.cleanup(); }
});

it('explicitly confirms an agent start on drop and keeps the same id when its reply is lost', async () => {
  const view = setup(true, true);
  view.teamBoard.mockResolvedValue({ ...sharedLanes, columns: [...board.columns, { ...secondLane, startsAgent: true }] });
  const move = vi.fn().mockRejectedValueOnce(Error('Coordinator is unavailable.'))
    .mockResolvedValue({ cardId, columnId: secondLane.id, revision: 1, agentLaunch: { state: 'started' } });
  window.studio.moveTeamCard = move;
  const proto = HTMLDialogElement.prototype;
  const saved = Object.getOwnPropertyDescriptors(proto);
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />));
    const { button, lane, drag } = cardGesture(view);
    for (let i = 0; i < 2; i++) {
      await drag(button(), 'dragstart');
      await drag(lane(secondLane.id), 'drop');
      expect(move).toHaveBeenCalledTimes(i);
      expect(view.host.querySelector('.team-card-start-warning')).not.toBeNull();
      await act(async () => view.host.querySelector<HTMLButtonElement>('.team-move-choice button[type=submit]')!.click());
    }
    expect(move).toHaveBeenCalledTimes(2);
    expect(move.mock.calls[0]).toEqual(move.mock.calls[1]);
  } finally {
    await view.cleanup();
    for (const name of ['showModal', 'close'] as const) {
      if (saved[name]) Object.defineProperty(proto, name, saved[name]!);
      else Reflect.deleteProperty(proto, name);
    }
  }
});

const positionsLayout = 'branchloom:board-layout:v1:' + encodeURIComponent(`team:${workspaceId}:${projectId}:${uuid('000000000097')}`);
const boardWithPositions = {
  ...sharedLanes, supportsBoardChanges: true,
  cards: [{ ...board.cards[0]!, priority: 'high', labels: ['Access'] },
    { ...board.cards[0]!, id: uuid('000000000323'), title: 'Review drafts', revision: 3 }],
};

it('uses the exact neighboring cards and revisions for a quick reorder and refreshes the same IDs in the table', async () => {
  const view = setup(true);
  view.teamBoard.mockResolvedValue(boardWithPositions);
  const change = vi.fn().mockResolvedValue({});
  window.studio.changeTeamBoard = change;
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Board" onTeam={() => undefined} />));
    const query = (sel: string) => view.host.querySelector<HTMLButtonElement>(sel)!;
    await act(async () => query('.card-quick-trigger').click());
    const down = [...document.querySelectorAll<HTMLButtonElement>('.card-quick-actions button')]
      .find(button => button.textContent?.includes('Hinter „Review drafts“'));
    expect(down).toBeTruthy();
    view.teamBoard.mockResolvedValue({ ...boardWithPositions, cards: [...boardWithPositions.cards].reverse() });
    await act(async () => down!.click());
    expect(change).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, expectedMemberId: uuid('000000000097'),
      action: 'down', columnId, mutationId: expect.any(String),
      cards: boardWithPositions.cards.map(c => ({ cardId: c.id, from: c.columnId, revision: c.revision })) });
    expect(query('.task-card').textContent).toContain('Review drafts');
    await act(async () => query('.board-layout-switch button:last-child').click());
    expect(query('.team-planner-table-task').textContent).toContain('Review drafts');
    expect(document.querySelector('.card-quick-actions')).toBeNull();
  } finally { await view.cleanup(); localStorage.removeItem(positionsLayout); }
});

it('limits bulk moves to the visible cards across both layouts and clears a draft on filter changes', async () => {
  const view = setup(true);
  const change = vi.fn().mockResolvedValue({});
  window.studio.changeTeamBoard = change;
  view.teamBoard.mockResolvedValue(boardWithPositions);
  const proto = HTMLDialogElement.prototype;
  const show = proto.showModal, close = proto.close;
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Board" onTeam={() => undefined} />));
    const button = (sel: string) => view.host.querySelector<HTMLButtonElement>(sel)!;
    // A search without a hit leaves the button where it is, only without anything to select.
    const search = view.host.querySelector<HTMLInputElement>('.board-search input')!;
    const typeSearch = (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, value);
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await typeSearch('Nothing has this name');
    expect(view.host.querySelectorAll('.task-card')).toHaveLength(0);
    expect(button('.board-selection-toggle').disabled).toBe(true);
    await typeSearch('');
    await act(async () => button('.board-selection-toggle').click());
    await act(async () => button('.team-selection-tools input').click());
    expect(view.host.querySelectorAll('.team-selection-card input:checked')).toHaveLength(2);
    expect(button('.task-card').draggable).toBe(false);
    await filterChoice(view.host, 'Priorität filtern').choose('Hoch');
    expect(view.host.querySelector('.team-selection-tools')).toBeNull();
    await filterChoice(view.host, 'Label filtern').choose('Access');
    expect(view.host.querySelectorAll('.task-card')).toHaveLength(1);
    await act(async () => button('.board-selection-toggle').click());
    await act(async () => button('.team-selection-card input').click());
    await act(async () => button('.board-layout-switch button:last-child').click());
    expect(view.host.querySelectorAll('.team-planner-table-task .team-selection-card input:checked')).toHaveLength(1);
    await act(async () => button('.team-selection-tools button[aria-haspopup]').click());
    const target = view.host.querySelector<HTMLSelectElement>('.team-selection-preview select')!;
    await act(async () => { target.value = secondLane.id; target.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(change).not.toHaveBeenCalled();
    await act(async () => button('.team-selection-preview button.primary-button').click());
    expect(change).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, expectedMemberId: uuid('000000000097'),
      action: 'move', columnId: secondLane.id, mutationId: expect.any(String), cards: [{ cardId, from: columnId, revision: 0 }] });
  } finally { proto.showModal = show; proto.close = close; await view.cleanup(); localStorage.removeItem(positionsLayout); }
});

function dialogs() {
  const proto = HTMLDialogElement.prototype, show = proto.showModal, close = proto.close;
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  onTestFinished(() => { proto.showModal = show; proto.close = close; });
}
/** The three-dot menu of the board, the table and the open card. */
async function cardMenu(scope: ParentNode, label: string) {
  await act(async () => scope.querySelector<HTMLButtonElement>('.card-quick-trigger')!.click());
  return [...document.querySelectorAll<HTMLButtonElement>('.card-quick-actions button')].find(item => item.textContent?.includes(label));
}

const archivePreview = { archiveStamp: 'a'.repeat(32), plannedDueDate: '2028-04-04', completedAt: null };
const archiveBoard = { ...board, supportsCardArchive: true, cards: [{ ...board.cards[0]!, ...archivePreview }] };

it.each(['board', 'table', 'stale', 'running', 'denied', 'cancel'])('previews archiving from shared quick actions without opening a draft: %s', async mode => {
  vi.useFakeTimers();
  localStorage.removeItem(positionsLayout);
  const view = setup(true, false, false, mode === 'denied' ? 'editor' : 'owner',
    { canAcceptPlan: mode !== 'denied', canProposePlan: true });
  const archive = vi.fn().mockResolvedValue({});
  Object.assign(window.studio, { changeTeamCardArchive: archive, teamCardArchive: vi.fn() });
  const proto = HTMLDialogElement.prototype, show = proto.showModal, close = proto.close;
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  try {
    view.teamBoard.mockResolvedValue(mode === 'running'
      ? { ...archiveBoard, cards: [{ ...archiveBoard.cards[0]!, runningSince: board.observedAt }] } : archiveBoard);
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Board" onTeam={() => undefined} />); });
    if (mode === 'table') await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-layout-switch button:last-child')!.click(); });
    const trigger = view.host.querySelector<HTMLButtonElement>(mode === 'table' ? '.team-planner-table .card-quick-trigger' : '.card-quick-trigger');
    if (mode === 'denied') {
      expect(trigger).toBeNull();
      return;
    }
    await act(async () => trigger!.click());
    const option = [...document.querySelectorAll<HTMLButtonElement>('.card-quick-actions button[aria-haspopup="dialog"]')].find(item => item.textContent!.includes('archivieren'))!;
    if (mode === 'running') {
      expect(option.disabled).toBe(true);
      expect(document.querySelector('.local-archive-lock')?.textContent).toContain('aktiven Lauf');
      return;
    }
    await act(async () => option.click());
    const preview = view.host.querySelector<HTMLDialogElement>('.team-quick-archive')!;
    expect(preview.textContent).toContain('Build sign-in');
    expect(preview.textContent).toContain('To Do');
    expect(view.host.querySelector('.remote-team-card-detail')).toBeNull();
    expect(archive).not.toHaveBeenCalled();
    const confirm = preview.querySelector<HTMLButtonElement>('footer button:last-child')!;
    if (mode === 'stale') {
      view.teamBoard.mockResolvedValue({ ...archiveBoard, cards: [{ ...archiveBoard.cards[0]!, revision: 1 }] });
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      await act(async () => { await vi.advanceTimersByTimeAsync(250); });
      expect(confirm.disabled).toBe(true);
      expect(preview.querySelector('[role="alert"]')).not.toBeNull();
      expect(archive).not.toHaveBeenCalled();
      return;
    }
    if (mode === 'cancel') {
      await act(async () => { preview.querySelector<HTMLButtonElement>('footer button')!.click(); });
      expect(archive).not.toHaveBeenCalled();
    } else {
      await act(async () => confirm.click());
      expect(archive).toHaveBeenCalledTimes(1);
      expect(archive).toHaveBeenCalledWith(expect.objectContaining({ action: 'archive', workspaceId, projectId, cardId,
        expectedMemberId: uuid('000000000097'), expectedRevision: 0, expectedArchiveStamp: archivePreview.archiveStamp,
        expectedArchivedAt: null, confirmed: true }));
    }
    expect(view.host.querySelector('.team-quick-archive')).toBeNull();
  } finally {
    await view.cleanup(); vi.useRealTimers(); localStorage.removeItem(positionsLayout);
    proto.showModal = show; proto.close = close;
  }
});

it.each([false, true])('keeps one archive action across work area, presence and title updates (joint results: %s)', async joint => {
  vi.useFakeTimers();
  const view = setup(true, false, false, 'owner', { canAcceptPlan: true, canProposePlan: true });
  const memberId = uuid('000000000097');
  const archive = vi.fn();
  Object.assign(window.studio, {
    changeTeamCardArchive: archive, teamCardArchive: vi.fn(), teamJointOverview: vi.fn(), changeTeamWorkArea: vi.fn(),
    teamManagerCoordination: vi.fn(async () => ({
      workspaceId, projectId, canManage: true, canAnalyze: false, truncated: false, groups: [], proposals: [],
      workAreas: { workspaceId, projectId, memberId, observedAt: Date.now(), canRequest: true, canManage: true,
        lists: ['dependencies', 'schema', 'navigation'].map(area => ({ area, muted: false, revision: 0, requests: [] })) },
    })),
  });
  const snapshot = (revision: number) => ({ ...archiveBoard, cards: [{ ...archiveBoard.cards[0]!, revision,
    title: 'Task ' + revision, archiveStamp: String(revision).repeat(32),
    ...(joint && { coordination: { id: uuid('000000000023'), openQuestions: 0 } }) }] });
  const render = (teamPresence: TeamPresenceMember[]) => act(async () => {
    view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Board" onTeam={() => undefined} teamPresence={teamPresence} />);
  });
  const refresh = async () => {
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  };
  const check = async (title: string, allowed = true) => {
    const drawer = view.host.querySelector('.remote-team-card-detail')!;
    expect(drawer.querySelector('h3')?.textContent).toBe(title);
    expect(drawer.querySelectorAll('.team-work-areas')).toHaveLength(1);
    expect(drawer.querySelectorAll('.joint-trigger')).toHaveLength(joint ? 1 : 0);
    expect(drawer.querySelectorAll('.card-quick-trigger')).toHaveLength(allowed ? 1 : 0);
    if (!allowed) return;
    expect(await cardMenu(drawer, 'Karte archivieren')).toBeTruthy();
    await act(async () => drawer.querySelector<HTMLButtonElement>('.card-quick-trigger')!.click());
  };
  try {
    view.teamBoard.mockResolvedValue(snapshot(0));
    await render([]);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    await check('Task 0');
    for (let revision = 1; revision <= 4; revision++) {
      await render(revision % 2 ? [{ memberId: uuid('000000000096'), displayName: 'Jo', view: 'board', cardId,
        observedAt: board.observedAt }] : []);
      await check('Task ' + (revision - 1));
      view.teamBoard.mockResolvedValue(snapshot(revision));
      await refresh();
      await check('Task ' + revision);
    }
    view.teamWorkspace.mockResolvedValue({ member: { id: memberId, role: 'editor' },
      projects: [{ id: projectId, canProposePlan: true, canManageTask: false, canAcceptPlan: false }] });
    await refresh();
    await check('Task 4', false);
    expect(archive).not.toHaveBeenCalled();
  } finally { await view.cleanup(); vi.useRealTimers(); }
});

it('archives only on explicit review and restores the same card from the authorized team archive', async () => {
  const view = setup(true, false, false, 'owner', { canAcceptPlan: true });
  const scope = { workspaceId, projectId, expectedMemberId: uuid('000000000097') };
  const live = archiveBoard;
  view.teamBoard.mockResolvedValue(live);
  const archived = { id: cardId, title: board.cards[0]!.title, columnName: 'To Do', revision: 1,
    ...archivePreview, archiveStamp: 'b'.repeat(32), archivedAt: '2028-04-04T00:00:00.000Z' };
  const read = vi.fn().mockResolvedValueOnce({ ...scope, cards: [archived], next: null, requests: [] })
    .mockResolvedValue({ ...scope, cards: [], next: null, requests: [] });
  const write = vi.fn().mockImplementationOnce(async () => { view.teamBoard.mockResolvedValue({ ...live, cards: [] }); })
    .mockImplementationOnce(async () => { view.teamBoard.mockResolvedValue(live); });
  window.studio.changeTeamCardArchive = write;
  window.studio.teamCardArchive = read;
  dialogs();
  const click = async (selector: string) => act(async () => document.querySelector<HTMLButtonElement>(selector)!.click());
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Board" onTeam={() => undefined} />));
    expect(read).not.toHaveBeenCalled();
    await click('.task-card');
    const option = await cardMenu(view.host.querySelector('.remote-team-card-detail')!, 'Karte archivieren');
    expect(view.host.querySelector('.remote-team-card-backdrop .card-quick-actions')).not.toBeNull();
    await act(async () => option!.click());
    expect(write).not.toHaveBeenCalled();
    await click('.team-quick-archive .secondary-button');
    expect(write).toHaveBeenCalledExactlyOnceWith({ ...scope, action: 'archive', cardId, expectedRevision: 0,
      expectedArchiveStamp: archivePreview.archiveStamp, expectedArchivedAt: null, confirmed: true, mutationId: expect.any(String) });
    expect(view.host.querySelector('.task-card')).toBeNull();
    await click('.team-archive-open');
    expect(read).toHaveBeenCalledExactlyOnceWith(scope);
    await click('.team-card-archive li .team-card-archive-action button');
    expect(write).toHaveBeenCalledTimes(1);
    await click('.team-card-archive li .team-card-archive-action .secondary-button');
    expect(write).toHaveBeenLastCalledWith({ ...scope, action: 'restore', cardId, expectedRevision: 1,
      expectedArchiveStamp: archived.archiveStamp, expectedArchivedAt: archived.archivedAt, confirmed: true, mutationId: expect.any(String) });
    expect(document.querySelector('.team-card-archive li')).toBeNull();
    expect(view.host.querySelector('.task-card')).toBeTruthy();
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('invalidates an archive confirmation on a new stamp despite unchanged revision and date', async () => {
  const view = setup(true, false, false, 'owner', { canAcceptPlan: true });
  view.teamBoard.mockResolvedValue(archiveBoard);
  const write = vi.fn().mockResolvedValue({});
  window.studio.changeTeamCardArchive = write; window.studio.teamCardArchive = vi.fn();
  dialogs();
  const query = (selector: string) => view.host.querySelector<HTMLButtonElement>(selector)!;
  const click = async (selector: string) => act(async () => query(selector).click());
  const action = '.team-quick-archive';
  const open = async () => { const option = await cardMenu(query('.remote-team-card-detail'), 'archivieren'); await act(async () => option!.click()); };
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Board" onTeam={() => undefined} />));
    await click('.task-card');
    await open();
    expect(query(action + ' time').getAttribute('datetime')).toBe(archivePreview.plannedDueDate);
    expect(query(action + ' time').textContent).toMatch(/^04\. Apr\.? 2028$/);
    expect(query(action).textContent).toContain('To Do');
    const archiveStamp = 'c'.repeat(32);
    view.teamBoard.mockResolvedValue({ ...archiveBoard, cards: [{ ...archiveBoard.cards[0], archiveStamp }] });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(query(action + ' .secondary-button').disabled).toBe(true);
    expect(query(action + ' [role=alert]')).toBeTruthy();
    await click(action + ' .secondary-button');
    expect(write).not.toHaveBeenCalled();
    await click(action + ' .text-button');
    await open();
    await click(action + ' .secondary-button');
    expect(write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ expectedArchiveStamp: archiveStamp }));
  } finally { await view.cleanup(); }
});

it.each(['legacy', 'editor', 'archive', 'viewer'])('keeps archive history and direct changes hidden for %s', async mode => {
  const view = setup(mode !== 'viewer', false, false, mode === 'legacy' ? 'owner' : mode,
    { canAcceptPlan: true, canProposePlan: mode === 'legacy' });
  view.teamBoard.mockResolvedValue({ ...archiveBoard, supportsCardArchive: mode !== 'legacy' });
  if (mode === 'archive') view.teamWorkspace.mockResolvedValue({ member: { id: uuid('000000000097'), role: 'owner' },
    projects: [{ id: projectId, canManageTask: true, canAcceptPlan: true, archived: true }] });
  const read = vi.fn(), write = vi.fn();
  window.studio.teamCardArchive = read; window.studio.changeTeamCardArchive = write;
  window.studio.reviewTeamCardArchive = vi.fn();
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Board" onTeam={() => undefined} />));
    await act(async () => view.host.querySelector<HTMLButtonElement>('.task-card')!.click());
    expect(view.host.querySelector('.team-archive-open')).toBeNull();
    // An older team server still saves what a card waits for.
    const trigger = view.host.querySelector<HTMLButtonElement>('.card-quick-trigger');
    if (mode !== 'legacy') expect(trigger).toBeNull();
    else {
      await act(async () => trigger!.click());
      expect([...document.querySelectorAll('.card-quick-popover button')].map(item => item.textContent)).toEqual(['Wartet auf …']);
    }
    expect(read).not.toHaveBeenCalled(); expect(write).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('sends an archive suggestion from the same menu and binds retries to the reviewed revision', async () => {
  const view = setup(false, false, false, 'editor', { canProposePlan: true });
  const live = archiveBoard;
  view.teamBoard.mockResolvedValue(live);
  const review = vi.fn().mockRejectedValueOnce(new Error('Network lost')).mockResolvedValue({});
  window.studio.reviewTeamCardArchive = review;
  window.studio.changeTeamCardArchive = vi.fn();
  window.studio.teamCardArchive = vi.fn();
  dialogs();
  const query = <T extends HTMLElement = HTMLButtonElement,>(selector: string) => view.host.querySelector<T>(selector)!;
  const click = async (selector: string) => act(async () => query(selector).click());
  const poll = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  const reason = 'Already on the next board', dialog = '.team-quick-archive';
  const open = async (scope: ParentNode) => {
    expect(await cardMenu(scope, 'Karte archivieren')).toBeUndefined();
    const option = [...document.querySelectorAll<HTMLButtonElement>('.card-quick-actions button')].find(item => item.textContent?.includes('vorschlagen'))!;
    await act(async () => option.click());
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(query<HTMLInputElement>(dialog + ' input'), reason);
      query(dialog + ' input').dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Board" onTeam={() => undefined} />));
    await open(query('.board-card-wrap'));
    expect(query('.team-archive-open')).toBeNull();
    const archiveStamp = 'd'.repeat(32);
    view.teamBoard.mockResolvedValue({ ...live, cards: [{ ...live.cards[0], archiveStamp }] });
    await poll();
    expect(query(dialog + ' .secondary-button').disabled).toBe(true);
    await click(dialog + ' .text-button');
    expect(review).not.toHaveBeenCalled();
    await click('.task-card');
    await open(query('.remote-team-card-detail'));
    await click(dialog + ' .secondary-button');
    expect(review).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, expectedMemberId: uuid('000000000097'),
      cardId, expectedRevision: 0, expectedArchiveStamp: archiveStamp, action: 'propose', reason, confirmed: true,
      mutationId: expect.any(String) });
    expect(query<HTMLInputElement>(dialog + ' input').disabled).toBe(true);
    await click(dialog + ' .secondary-button');
    expect(review.mock.calls[1]).toEqual(review.mock.calls[0]);
    expect(query(dialog)).toBeNull();
    expect(query('.remote-team-card-detail [role=status]').closest('aside')!.textContent).toContain('Vorschlag gesendet');
    view.teamWorkspace.mockResolvedValue({ member: { id: uuid('000000000097'), role: 'editor' },
      projects: [{ id: projectId, canProposePlan: false }] });
    await poll();
    expect(query('.card-quick-trigger')).toBeNull();
    expect(query('.task-card')).toBeTruthy();
    expect(window.studio.teamCardArchive).not.toHaveBeenCalled();
    expect(window.studio.changeTeamCardArchive).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

const trashEffects = { revision: 0, archiveStamp: archivePreview.archiveStamp, archivedAt: null, deletedAt: null, locked: false,
  trello: 'none', discussions: 2, drafts: 0, dependencies: 0, proofs: 0, other: false };
function trashStudio() {
  const scope = { workspaceId, projectId, expectedMemberId: uuid('000000000097') };
  const effects = vi.fn(async () => ({ ...scope, cardId, ...trashEffects }));
  const read = vi.fn().mockResolvedValue({ ...scope, cards: [], next: null, requests: [] });
  const write = vi.fn().mockResolvedValue({});
  Object.assign(window.studio, { teamCardTrash: read, teamCardTrashEffects: effects, changeTeamCardTrash: write,
    changeTeamCardArchive: vi.fn(), teamCardArchive: vi.fn(), reviewTeamCardArchive: vi.fn() });
  dialogs();
  const step = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('dialog.card-trash-change button')]
    .find(button => button.textContent?.trim() === label)!;
  const shown = () => document.querySelector('dialog.card-trash-change');
  const click = (button?: HTMLElement | null) => act(async () => button!.click());
  return { scope, effects, read, write, step, shown, click };
}
const trashBoard = { ...archiveBoard, supportsCardTrash: true };

it.each(['board', 'table', 'detail'] as const)('moves a shared card to the trash from the %s after showing what hangs on it', async place => {
  localStorage.removeItem(positionsLayout);
  const view = setup(true, false, false, 'owner', { canAcceptPlan: true, canProposePlan: true });
  view.teamBoard.mockResolvedValue(trashBoard);
  const { scope, effects, write, step, shown, click } = trashStudio();
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Board" onTeam={() => undefined} />));
    if (place === 'table') await click(view.host.querySelector<HTMLElement>('.board-layout-switch button:last-child'));
    if (place === 'detail') await click(view.host.querySelector<HTMLElement>('.task-card'));
    const option = await cardMenu(view.host.querySelector(place === 'detail' ? '.remote-team-card-detail' :
      place === 'table' ? '.team-planner-table' : '.board-card-wrap')!, 'In den Papierkorb');
    effects.mockResolvedValueOnce({ ...await effects(), revision: 1 });
    await click(option);
    expect(shown()?.querySelector('[role=alert]')?.textContent).toContain('geändert');
    expect(step('In den Papierkorb').disabled).toBe(true);
    await click(step('Abbrechen'));
    await click(await cardMenu(view.host.querySelector(place === 'detail' ? '.remote-team-card-detail' :
      place === 'table' ? '.team-planner-table' : '.board-card-wrap')!, 'In den Papierkorb'));
    expect(shown()?.textContent).toMatch(/für alle.*Beiträge in Gesprächen2.*bleibt erhalten/);
    expect(write).not.toHaveBeenCalled();
    write.mockRejectedValueOnce(new Error('Coordinator is unavailable'));
    await click(step('In den Papierkorb'));
    expect(step('In den Papierkorb')).toBeUndefined();
    await click(shown()!.querySelector<HTMLElement>('footer button:last-child'));
    expect(write.mock.calls[1]).toEqual(write.mock.calls[0]);
    expect(write).toHaveBeenLastCalledWith({ ...scope, cardId, action: 'trash', confirmed: true, expectedRevision: 0,
      expectedArchiveStamp: archivePreview.archiveStamp, expectedArchivedAt: null, mutationId: expect.any(String) });
    expect(shown()).toBeNull();
    expect(view.host.querySelector('.remote-team-card-detail')).toBeNull();
    expect(view.host.textContent).toContain('Karte in den Papierkorb verschoben');
  } finally { await view.cleanup(); localStorage.removeItem(positionsLayout); }
});

it('lets a member suggest deleting a card and never offers the trash itself', async () => {
  const view = setup(false, false, false, 'editor', { canProposePlan: true });
  view.teamBoard.mockResolvedValue(trashBoard);
  const { scope, read, write, step, click } = trashStudio();
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Board" onTeam={() => undefined} />));
    expect(view.host.textContent).not.toContain('Papierkorb');
    await click(await cardMenu(view.host.querySelector('.board-card-wrap')!, 'Löschen vorschlagen'));
    expect(step('Vorschlag senden').disabled).toBe(true);
    await act(async () => {
      const input = document.querySelector<HTMLInputElement>('dialog.card-trash-change input')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, ' Duplicate ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(step('Vorschlag senden'));
    expect(write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...scope, cardId, action: 'propose', reason: 'Duplicate' }));
    expect(view.host.textContent).toContain('Vorschlag gesendet');
    expect(read).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it.each(['reader', 'old server'])('offers no trash to a %s', async mode => {
  const view = setup(mode !== 'reader', false, false, mode === 'reader' ? 'viewer' : 'owner', { canAcceptPlan: mode !== 'reader' });
  view.teamBoard.mockResolvedValue(mode === 'reader' ? trashBoard : archiveBoard);
  trashStudio();
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Board" onTeam={() => undefined} />));
    expect(view.host.textContent).not.toContain('Papierkorb');
    if (mode === 'reader') expect(view.host.querySelector('.card-quick-trigger')).toBeNull();
    else expect(await cardMenu(view.host.querySelector('.board-card-wrap')!, 'In den Papierkorb')).toBeUndefined();
  } finally { await view.cleanup(); }
});

it('decides a deletion request, restores a card and deletes it for good from the shared trash', async () => {
  const view = setup(true, false, false, 'admin', { canAcceptPlan: true });
  view.teamBoard.mockResolvedValue({ ...trashBoard, pendingTrashRequests: true });
  const { scope, effects, read, write, step, shown, click } = trashStudio();
  const deletedAt = '2028-04-05T00:00:00.000Z';
  const card = { id: uuid('000000000031'), title: 'Old lighthouse', columnName: 'To Do', revision: 4, ...archivePreview, deletedAt, archived: true };
  const request = { id: uuid('000000000091'), cardId, revision: 0, authorName: 'Ada', reason: 'Duplicate',
    ...archivePreview, columnName: 'To Do', title: board.cards[0]!.title, createdAt: '2028-04-04T00:00:00.000Z' };
  read.mockResolvedValue({ ...scope, cards: [card], next: card.id, requests: [request] });
  const list = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('dialog.card-trash:not(.card-trash-change) button')]
    .find(button => button.textContent?.trim() === label);
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Board" onTeam={() => undefined} />));
    expect(view.host.querySelector('.board-archive-pending')?.textContent).toContain('Papierkorb');
    await click([...view.host.querySelectorAll<HTMLButtonElement>('.board-more-tools button')].find(button => button.textContent?.includes('Papierkorb')));
    expect(document.querySelector('dialog.card-trash')?.textContent).toMatch(/Ada.*Duplicate.*Old lighthouse.*Archiv · To Do/);

    await click(list('Annehmen und in den Papierkorb'));
    expect(effects).toHaveBeenLastCalledWith({ ...scope, cardId });
    await click(step('Annehmen und in den Papierkorb'));
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'accept', cardId, requestId: request.id }));
    await click(list('Ablehnen'));
    await click(step('Ablehnen'));
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'reject', cardId, requestId: request.id }));

    await click(list('Wiederherstellen'));
    expect(shown()?.textContent).toContain('Archiv · To Do');
    await click(step('Wiederherstellen'));
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'restore', cardId: card.id, expectedRevision: 4, expectedDeletedAt: deletedAt }));

    effects.mockResolvedValue({ ...scope, cardId: card.id, ...trashEffects, revision: 4, archivedAt: deletedAt, deletedAt } as never);
    await click(list('Endgültig löschen'));
    expect(step('Endgültig löschen')).toBeUndefined();
    await click(step('Abbrechen'));
    effects.mockResolvedValue({ ...scope, cardId: card.id, ...trashEffects, discussions: 0, revision: 4, archivedAt: deletedAt, deletedAt } as never);
    await click(list('Endgültig löschen'));
    await click(step('Endgültig löschen'));
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'purge', permanent: true, cardId: card.id, expectedDeletedAt: deletedAt }));
    await click(list('Ältere Karten'));
    expect(read).toHaveBeenLastCalledWith({ ...scope, before: card.id });
  } finally { await view.cleanup(); }
});

it.each(['accept', 'reject', 'revoked'])('confirms the precise archive request and clears protected data on %s', async mode => {
  const view = setup(true, false, false, 'admin', { canAcceptPlan: true });
  view.teamBoard.mockResolvedValue({ ...archiveBoard, pendingArchiveRequests: true });
  const scope = { projectId, workspaceId, expectedMemberId: uuid('000000000097') };
  const request = { id: uuid('000000000091'), cardId, revision: 0, authorName: 'Ada', reason: 'Moved to next edition',
    ...archivePreview, columnName: 'To Do', title: board.cards[0]!.title, createdAt: '2028-04-04T00:00:00.000Z' };
  const read = vi.fn().mockResolvedValueOnce({ ...scope, cards: [], next: null, requests: [request] })
    .mockResolvedValue({ ...scope, cards: [], next: null, requests: [] });
  const review = mode === 'revoked' ? vi.fn().mockRejectedValue(new Error('Team action is not permitted for this project.')) :
    vi.fn().mockResolvedValue({});
  window.studio.reviewTeamCardArchive = review;
  window.studio.changeTeamCardArchive = vi.fn();
  window.studio.teamCardArchive = read;
  const proto = HTMLDialogElement.prototype, show = proto.showModal, close = proto.close;
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  const click = async (selector: string) => act(async () => document.querySelector<HTMLButtonElement>(selector)!.click());
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Board" onTeam={() => undefined} />));
    expect(document.body.textContent).not.toContain(request.reason);
    await click('.team-archive-open');
    expect(document.body.textContent).toContain(request.reason);
    await click('.team-archive-requests .team-card-archive-action button:' + (mode === 'reject' ? 'last-child' : 'first-child'));
    expect(review).not.toHaveBeenCalled();
    await click('.team-archive-requests .secondary-button');
    expect(review).toHaveBeenCalledExactlyOnceWith({ ...scope, cardId, requestId: request.id, expectedRevision: 0,
      expectedArchiveStamp: request.archiveStamp,
      action: mode === 'reject' ? 'reject' : 'accept', confirmed: true, mutationId: expect.any(String) });
    expect(document.body.textContent).not.toContain(request.reason);
    expect(document.querySelector('.team-card-archive [role=alert]') !== null).toBe(mode === 'revoked');
    expect(window.studio.changeTeamCardArchive).not.toHaveBeenCalled();
  } finally { await view.cleanup(); proto.showModal = show; proto.close = close; }
});

it('binds table edits to the active board member and clears them when the project becomes read-only', async () => {
  const view = setup(true, false, false, 'admin', { canAcceptPlan: true });
  const card = { ...board.cards[0]!, plannedDueDate: null, planningArea: null, nextStep: null };
  view.teamBoard.mockResolvedValue({ ...board, cards: [card], supportsTableEdits: true });
  let complete!: () => void;
  const inFlight = new Promise<void>(resolve => { complete = resolve; });
  const save = vi.fn(async () => { await inFlight; return { cardId, plannedDueDate: '2028-02-29', revision: 1 }; });
  window.studio.setTeamCardPlanning = save;
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const query = <T extends HTMLElement = HTMLButtonElement,>(selector: string) => view.host.querySelector<T>(selector)!;
  const edit = async () => {
    await act(async () => query('.planner-table-date-cell button').click());
    await act(async () => {
      const input = query<HTMLInputElement>('.planner-table-edit-row input[type=date]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '2028-02-29');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  try {
    let leave = () => true;
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Board" onTeam={() => undefined} registerLeaveGuard={guard => { leave = guard; return () => {}; }} />));
    await act(async () => query('.board-layout-switch button:last-child').click());
    await edit();
    expect(leave()).toBe(false);
    await act(async () => query('.board-layout-switch button:first-of-type').click());
    expect(confirm).toHaveBeenCalledTimes(2);
    await act(async () => query('.planner-table-edit-row button[type=submit]').click());
    expect(save).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, expectedMemberId: uuid('000000000097'),
      cardId, expectedRevision: 0, expectedPlannedDueDate: null, plannedDueDate: '2028-02-29', planningArea: null,
      nextStep: null, mutationId: expect.any(String) });
    expect(leave()).toBe(false);
    expect(query('.board-layout-switch').getAttribute('aria-busy')).toBe('true');
    expect(query('.board-layout-switch button:first-of-type').disabled).toBe(true);
    await act(async () => { complete(); await inFlight; });
    expect(query('.board-layout-switch button:first-of-type').disabled).toBe(false);
    expect(leave()).toBe(true);
    await edit();
    view.teamWorkspace.mockResolvedValue({ member: { id: uuid('000000000097'), role: 'admin' },
      projects: [{ id: projectId, name: 'Board', canManageTask: false, canAcceptPlan: false }] });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(query('.planner-table-edit-row, .planner-table-edit-trigger, .planner-table-priority-select')).toBeNull();
    expect(leave()).toBe(true);
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(1);
  } finally { confirm.mockRestore(); await view.cleanup(); localStorage.removeItem(positionsLayout); }
});

it.each(['legacy', 'viewer', 'queue', 'archive'])('does not expose new write controls to %s', async mode => {
  const view = setup(mode !== 'viewer');
  view.teamBoard.mockResolvedValue({ ...boardWithPositions,
    supportsBoardChanges: mode === 'legacy' ? undefined : true, supportsTableEdits: mode !== 'legacy',
    queueState: mode === 'queue' ? 'running' : 'off' });
  if (mode === 'archive') view.teamWorkspace.mockResolvedValue({ member: { id: uuid('000000000097'), role: 'owner' },
    projects: [{ id: projectId, name: 'Board', canManageTask: true, archived: true }] });
  window.studio.changeTeamBoard = vi.fn();
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Board" onTeam={() => undefined} />));
    expect(view.host.querySelector('.board-selection-toggle')).toBeNull();
    if (mode === 'legacy' || mode === 'queue') {
      await act(async () => view.host.querySelector<HTMLButtonElement>('.card-quick-trigger')!.click());
      expect(document.querySelectorAll('.card-quick-actions button')).toHaveLength(1);
      expect(document.querySelector('.card-quick-actions')?.textContent).toContain('Verschieben');
    } else expect(view.host.querySelector('.card-quick-trigger')).toBeNull();
    await act(async () => view.host.querySelector<HTMLButtonElement>('.board-layout-switch button:last-child')!.click());
    expect(view.host.querySelector('.planner-table-edit-trigger:enabled, .planner-table-priority-select:enabled')).toBeNull();
    expect(window.studio.changeTeamBoard).not.toHaveBeenCalled();
  } finally { await view.cleanup(); localStorage.removeItem(positionsLayout); }
});

it('locks and preserves new card, title and planning drafts during a transport outage, and detects a competing edit', async () => {
  const view = setup(true, false, false, 'admin', { canAcceptPlan: true });
  const live = { ...sharedLanes, cards: [{ ...board.cards[0]!, planningArea: 'Access', nextStep: 'Check roles' }] };
  view.teamBoard.mockResolvedValue(live);
  const poll = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  const create = '.task-composer input', title = '.team-card-title-control input', area = '.team-card-planning input';
  const field = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
  const inputs = [[create, 'Next card'], [title, 'New title'], [area, 'Roles']] as const;
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Board" onTeam={() => undefined} />));
    await act(async () => cardGesture(view).lane(secondLane.id).querySelector<HTMLButtonElement>('.column-header-add')!.click());
    await act(async () => field('.task-card').click());
    await act(async () => {
      for (const [selector, value] of inputs) {
        const input = field(selector);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    view.teamBoard.mockRejectedValue(new Error('Coordinator is unavailable.'));
    await poll();
    for (const [selector, value] of inputs) expect(field(selector)).toMatchObject({ value, disabled: true });
    expect(field('.task-composer select').value).toBe(secondLane.id);
    view.teamBoard.mockResolvedValue(live);
    await poll();
    for (const [selector, value] of inputs) expect(field(selector)).toMatchObject({ value, disabled: false });
    view.teamBoard.mockResolvedValue({ ...live, cards: [{ ...live.cards[0], priority: 'high', revision: 1 }] });
    await poll();
    // Another priority leaves the planning as it was read. Only a competing planning change needs a decision.
    expect(field(area).value).toBe('Roles');
    expect(field('.team-card-planning button[type=submit]').disabled).toBe(false);
    view.teamBoard.mockResolvedValue({ ...live, cards: [{ ...live.cards[0], priority: 'high', planningArea: 'Shop', revision: 2 }] });
    await poll();
    expect(field(area).value).toBe('Roles');
    expect(view.host.querySelector('.team-card-planning [role=status]')?.textContent).toContain('geändert');
    expect(field('.team-card-planning button[type=submit]').disabled).toBe(true);
    expect(view.createTeamCard).not.toHaveBeenCalled();
  } finally { await view.cleanup(); localStorage.removeItem(positionsLayout); }
});

it('navigates from the card result to the exact blocked peer and guards drafts on both result and capture navigation', async () => {
  const view = setup(true, false, false, 'admin', { canAcceptPlan: true });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const peer = uuid('000000000022');
  const groupId = uuid('000000000023');
  const cards = [cardId, peer].map(id => ({ ...board.cards[0], id, coordination: { id: groupId, openQuestions: 0 } }));
  view.teamBoard.mockResolvedValue({ ...board, cards, recentMemberRuns: [] });
  const group = { groupId, revision: 2, state: 'blocked', locked: true, cardIds: [cardId, peer],
    expectedCards: { [cardId]: 0, [peer]: 0 }, runs: [
      { cardId, runId: uuid('000000000025'), state: 'finished' },
      { cardId: peer, runId: uuid('000000000026'), state: 'uncertain' }] };
  const overview = vi.fn();
  Object.assign(window.studio, { teamJointOverview: overview,
    teamManagerCoordination: vi.fn().mockResolvedValue({ workspaceId, projectId, groups: [group], proposals: [] }) });
  const proto = HTMLDialogElement.prototype;
  const polyfill = !proto.showModal;
  if (polyfill) {
    proto.showModal = function () { this.open = true; };
    proto.close = function () { this.open = false; };
  }
  const captures = vi.fn();
  let leave = () => true;
  const click = (selector: string) => act(async () => document.querySelector<HTMLElement>(selector)!.click());
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Board" onTeam={() => undefined}
      registerLeaveGuard={guard => { leave = guard; return () => {}; }}
      onOpenDesignProofs={(id, reader) => { if (leave()) captures(id, reader); }} />));
    await click('.task-card');
    const title = view.host.querySelector<HTMLInputElement>('.team-card-title-control input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'Unsent title');
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const review = () => click('.remote-team-card-detail [role="tab"][id$="review"]');
    await review();
    await click('.remote-card-proofs');
    expect(captures).not.toHaveBeenCalled();
    await click('.remote-team-card-detail .joint-trigger');
    const links = [...document.querySelectorAll('.joint-sheet .joint-link')];
    expect(links).toHaveLength(2);
    expect(links[0]!.getAttribute('aria-label')).not.toBe(links[1]!.getAttribute('aria-label'));
    await click('.joint-sheet .manager-next-step button');
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(title.isConnected && title.value).toBe('Unsent title');
    expect(document.querySelector('.joint-sheet')).toBeNull();
    confirm.mockReturnValue(true);
    await click('.remote-team-card-detail .joint-trigger');
    await click('.joint-sheet .joint-rows li:nth-child(2) .joint-link');
    expect(confirm).toHaveBeenCalledTimes(3);
    expect(document.activeElement).toBe(view.host.querySelector('.remote-team-card-detail h3'));
    expect(view.teamMemberRunForCard).toHaveBeenLastCalledWith({ workspaceId, projectId, cardId: peer });
    await review();
    await click('.remote-card-proofs');
    expect(captures).toHaveBeenCalledExactlyOnceWith(peer, uuid('000000000097'));
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
    expect(overview).not.toHaveBeenCalled();
    expect(view.prepareTeamMemberResultShare).not.toHaveBeenCalled();
  } finally {
    confirm.mockRestore();
    await view.cleanup();
    if (polyfill) { Reflect.deleteProperty(proto, 'showModal'); Reflect.deleteProperty(proto, 'close'); }
  }
});

it('asks before losing unsaved title or planning changes when closing the shared card', async () => {
  const view = setup(true, false, false, 'admin', { canAcceptPlan: true });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Board" onTeam={() => undefined} />));
    const click = (selector: string) => act(async () => view.host.querySelector<HTMLButtonElement>(selector)!.click());
    await click('.task-card');
    const title = view.host.querySelector<HTMLInputElement>('.team-card-title-control input')!;
    const set = (value: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, value);
      title.dispatchEvent(new Event('input', { bubbles: true }));
    };
    await act(async () => set('Edited title'));
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(title.isConnected).toBe(true);
    await act(async () => {
      editBoardInput(view.host, 'Gemeinsamer nächster Schritt', 'Write test');
      set(board.cards[0]!.title);
    });
    await click('.remote-team-card-detail > header .icon-button');
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(title.isConnected).toBe(true);
    confirm.mockReturnValue(true);
    await click('.remote-team-card-detail > header .icon-button');
    expect(title.isConnected).toBe(false);
    await click('.task-card');
    await click('.remote-team-card-detail > header .icon-button');
    expect(confirm).toHaveBeenCalledTimes(3);
  } finally { confirm.mockRestore(); await view.cleanup(); }
});

it('opens one modal over the toolbar and keeps its focus and labels stable on refresh', async () => {
  const view = setup(true);
  const proto = HTMLDialogElement.prototype;
  const before = proto.showModal, close = proto.close;
  const show = vi.fn(function (this: HTMLDialogElement) { this.open = true; });
  proto.showModal = show;
  proto.close = function () { this.open = false; };
  const labels = ['Planning', 'Review', 'QA', 'Release'];
  const live = { ...boardWithPositions, cards: [{ ...boardWithPositions.cards[0], labels }] };
  view.teamBoard.mockResolvedValue(live);
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Board" onTeam={() => undefined} />));
    const task = view.host.querySelector<HTMLButtonElement>('.task-card')!;
    expect(task.querySelector('.card-label:last-child')?.textContent).toBe('+1');
    expect(task.getAttribute('aria-describedby')).toContain('team-labels-' + cardId);
    await act(async () => task.click());
    const modal = view.host.querySelector<HTMLDialogElement>('dialog.remote-team-card-backdrop[open]')!;
    expect(modal.getAttribute('aria-modal')).toBe('true');
    const text = () => [...modal.querySelectorAll('.card-label')].map(e => e.textContent);
    expect(text()).toEqual(labels);
    const button = modal.querySelector<HTMLButtonElement>('header button.icon-button')!;
    button.focus();
    view.teamBoard.mockResolvedValue({ ...live, cards: [{ ...live.cards[0], labels: undefined }] });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(show).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(button);
    expect(text()).toEqual([]);
    await act(async () => { modal.dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(view.host.querySelector('.remote-team-card-detail')).toBeNull();
  } finally { proto.showModal = before; proto.close = close; await view.cleanup(); }
});

it('uses a scoped member opt-in and reports a shared area before start without blocking or launching the agent', async () => {
  vi.useFakeTimers();
  const view = setup(false, true, false, 'developer', { canProposePlan: true });
  const memberId = uuid('000000000097'), other = uuid('000000000012');
  const now = Date.now();
  const active = { id: uuid('000000000038'), cardId: other, cardRevision: 0, mine: false, requestedAt: now,
    startsAt: now, expiresAt: now + 3_600_000, state: 'coordinating', reason: 'change' };
  const requested = { ...active, mine: true, cardId, id: uuid('000000000039'), startsAt: null, expiresAt: now + 86_400_000,
    state: 'requested', reason: 'add' };
  const current = (both: boolean) => ({ workspaceId, projectId, memberId, observedAt: now, canRequest: true, canManage: false,
    lists: ['dependencies', 'schema', 'navigation'].map(area => ({ area, muted: false, revision: area === 'schema' ? both ? 3 : 2 : 0,
      requests: area === 'schema' ? both ? [active, requested] : [active] : [] })) });
  const report = (both: boolean) => ({ workspaceId, projectId, canManage: false, canAnalyze: false, truncated: false, groups: [],
    proposals: [], workAreas: current(both) });
  const read = vi.fn().mockResolvedValue(report(false));
  const update = vi.fn().mockResolvedValue(current(true));
  Object.assign(window.studio, { teamManagerCoordination: read, changeTeamWorkArea: update });
  view.teamBoard.mockResolvedValue({ ...board, cards: [board.cards[0], { ...board.cards[0], title: 'Catalog', id: other }] });
  const click = (selector: string) => act(async () => view.host.querySelector<HTMLButtonElement>(selector)!.click());
  const advance = () => act(async () => { await vi.advanceTimersByTimeAsync(250); });
  try {
    await act(async () => view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
      projectName="Synthetic app" onTeam={() => undefined} />));
    await advance();
    expect(read).toHaveBeenCalledWith({ workspaceId, projectId, expectedMemberId: memberId, includeWorkAreas: true });
    await click('.task-card');
    await click('.team-work-areas summary');
    const form = view.host.querySelector('.team-work-areas')!;
    expect(form.textContent).not.toContain('Zuständigkeit festlegen');
    expect(form.textContent).toContain('Catalog');
    expect(view.host.querySelector('.team-area-notice')).toBeNull();
    const [area, reason] = form.querySelectorAll('select');
    await act(async () => {
      area!.value = 'schema'; area!.dispatchEvent(new Event('change', { bubbles: true }));
      reason!.value = 'add'; reason!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await click('.team-work-areas .secondary-button');
    expect(form.textContent).toContain('Das Team sieht');
    expect(update).not.toHaveBeenCalled();
    read.mockResolvedValue(report(true));
    await click('.team-work-areas .primary-button');
    await advance();
    expect(update).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, expectedMemberId: memberId, cardId,
      cardRevision: 0, area: 'schema', reason: 'add', expectedRevision: 2, action: 'request', confirmed: true });
    expect(view.host.querySelector('.team-area-notice')?.textContent).toContain('Datenschema');
    expect(view.host.querySelector('.team-area-notice')?.textContent).toContain('sperrt weder Dateien noch Starts');
    expect(view.host.querySelector('.manager-signal-summary')?.textContent).toContain('Datenschema');
    await selectLocalProfile(view.host);
    expect(view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions button')?.disabled).toBe(false);
    expect(view.startTeamMemberAgent).not.toHaveBeenCalled();
  } finally { await view.cleanup(); vi.useRealTimers(); }
});

it('takes a second team reader to the exact source even after the original review revision changes', async () => {
  const ui = setup(false);
  const reviewSource = { cardId: uuid('000000000033'), runId: uuid('000000000034'), revision: 3,
    sequence: 44, grouped: false, occurredAt: board.observedAt };
  ui.teamBoard.mockResolvedValue({ ...board, supportsReviewTasks: true,
    cards: [{ ...board.cards[0], reviewSource, nextStep: 'Check the tab order' },
      { ...board.cards[0], id: reviewSource.cardId, title: 'Source review', revision: 4 }] });
  try {
    await act(async () => ui.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} focusCardId={cardId} />));
    const summary = ui.host.querySelector('.review-task-source')!;
    expect(summary.textContent).toContain('Check the tab order');
    expect(summary.textContent).toContain('Stand 3');
    expect(summary.textContent).toContain('#44');
    expect(summary.textContent).toContain(reviewSource.runId);
    expect(summary.textContent).toContain('seit der Übergabe geändert');
    await act(async () => summary.querySelector('button')!.click());
    expect(ui.host.querySelector('.review-task-source')).toBeNull();
    expect(ui.host.querySelector('[role=dialog]')?.textContent).toContain('Source review');
    expect(ui.startTeamMemberAgent).not.toHaveBeenCalled();
    expect(ui.createTeamCard).not.toHaveBeenCalled();
  } finally { await ui.cleanup(); }
});

it.each([['planning', 'Code-Belege sind bei „Nur Planung“ gesperrt'], ['paused', 'bis du ein GitHub-Konto bestätigst']])(
  'names withheld code evidence on a card once and asks for none of it: %s', async (limit, reason) => {
  const view = setup(false);
  const sharedProofs = vi.fn(), teamDesignProofs = vi.fn(), teamJointOverview = vi.fn();
  Object.assign(window.studio, { sharedProofs, teamDesignProofs, teamJointOverview });
  view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0]!, coordination: { id: uuid('000000000023'), openQuestions: 0 } }] });
  const member = { id: uuid('000000000092'), displayName: 'Sam', role: 'developer', ...(limit === 'planning' ? { planningOnly: true } : { codePaused: true }) };
  const project = { id: projectId, name: 'Synthetic app', canEditDraft: true, canManageTask: false, canStartAgent: false, canShareResult: false, canReadCode: false };
  view.teamWorkspace.mockResolvedValue({ member, projects: [project] });
  view.teamMemberRunForCard.mockResolvedValue({ id: uuid('000000000099'), workspaceId, projectId, cardId,
    actorId: uuid('000000000097'), deviceId: uuid('000000000096'), mutationId: uuid('000000000095'),
    cardRevision: 0, baseCommit: 'a'.repeat(40), cardTitle: 'Build sign-in', state: 'succeeded',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), expiresAt: new Date().toISOString(),
    exitCode: 0, changedPaths: [], codeHidden: true });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app"
      onTeam={() => undefined} onOpenDesignProofs={() => undefined} />); });
    expect(view.host.querySelector('.joint-trigger')).toBeNull();
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.host.textContent).toContain('Der Agent ist ohne Fehler fertig geworden.');
    expect(view.host.textContent).not.toContain('Keine geänderten Dateien gemeldet');
    expect(view.host.textContent!.split(reason).length).toBe(2);
    expect(view.host.querySelector('.joint-trigger, .remote-card-proofs')).toBeNull();
    for (const call of [view.teamMemberRunCollisions, sharedProofs, teamDesignProofs, teamJointOverview]) expect(call).not.toHaveBeenCalled();
    // The same card shows everything again as soon as the coordinator confirms the right.
    view.teamWorkspace.mockResolvedValue({ member: { id: member.id, displayName: 'Sam', role: 'developer' }, projects: [{ ...project, canReadCode: true }] });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(view.host.textContent).not.toContain('Code-Belege sind');
    expect(view.host.querySelectorAll('.joint-trigger').length).toBeGreaterThan(0);
  } finally { await view.cleanup(); }
});

const fixedAgent = { kind: 'claude' as const, model: 'opus', effort: 'low' as const, by: uuid('000000000097'), at: '2028-01-01T00:00:00.000Z' };
const claudeId = uuid('000000000091'), codexId = uuid('000000000098');
async function openFixed(more: object = {}) {
  const view = setup(true, true, false, 'developer');
  const key = memberAgentPreferenceKey(workspaceId, projectId, uuid('000000000097'));
  window.localStorage.setItem(key, codexId);
  vi.mocked(window.studio.agents).mockResolvedValue([
    { id: codexId, name: 'Local Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true },
    { id: claudeId, name: 'Mein Claude', kind: 'claude', command: 'claude', args: [], model: 'sonnet', enabled: true }]);
  Object.assign(window.studio, { codexModels: vi.fn().mockResolvedValue([]), setTeamCardAgent: vi.fn() });
  view.teamBoard.mockResolvedValue({ ...board, supportsCardAgents: true, columns: board.columns.map(item => ({ ...item, agent: { kind: 'codex', model: null, effort: 'high' } })),
    cards: board.cards.map(item => ({ ...item, agent: fixedAgent })), ...more });
  await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
  return { ...view, key, open: () => act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); }),
    picker: () => view.host.querySelector<HTMLSelectElement>('.remote-member-worker-agent select')!,
    start: () => act(async () => { view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!.click(); }) };
}

it('starts a fixed team card with the own profile that fits, its model and its level, and leaves the habit alone', async () => {
  const view = await openFixed();
  try {
    expect(view.host.querySelector('.task-card')!.textContent).toContain('Claude Code · fest');
    await view.open();
    expect(view.picker().value).toBe(claudeId);
    await view.start();
    expect(view.startTeamMemberAgent).toHaveBeenCalledWith({ workspaceId, projectId, cardId, expectedMemberId: uuid('000000000097'),
      expectedRevision: 0, agentId: claudeId, model: 'opus', effort: 'low' });
    expect(window.localStorage.getItem(view.key)).toBe(codexId);
  } finally { await view.cleanup(); }
});

it('starts another agent on a fixed team card only after a deliberate choice for this card', async () => {
  const view = await openFixed();
  try {
    vi.mocked(window.studio.agents).mockResolvedValue([{ id: codexId, name: 'Local Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }]);
    await view.open();
    expect(view.picker().value).toBe('');
    expect(view.host.textContent).toContain('Für Claude Code ist auf diesem Gerät kein Profil eingeschaltet');
    expect(view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!.disabled).toBe(true);
    await selectLocalProfile(view.host);
    expect(view.host.textContent).toContain('weicht von der festen Wahl ab: Claude Code · opus · Low');
    await view.start();
    expect(view.startTeamMemberAgent).toHaveBeenCalledWith({ workspaceId, projectId, cardId, expectedMemberId: uuid('000000000097'), expectedRevision: 0, agentId: codexId });
  } finally { await view.cleanup(); }
});

it('takes the level of the column for the matching profile and names the program that really runs', async () => {
  const view = await openFixed({ cards: [{ ...board.cards[0]!, agent: undefined }] });
  try {
    expect(view.host.querySelector('.task-card')!.textContent).not.toContain('fest');
    await view.open();
    expect(view.picker().value).toBe(codexId);
    expect(view.host.querySelector('.remote-worker-model summary')!.textContent).toContain('High');
    await view.start();
    expect(view.startTeamMemberAgent).toHaveBeenCalledWith(expect.objectContaining({ agentId: codexId, effort: 'high' }));
  } finally { await view.cleanup(); }
});

it('shows no agent choice of the team while the server does not support it', async () => {
  const view = await openFixed({ supportsCardAgents: undefined, columns: board.columns, cards: board.cards });
  try {
    await view.open();
    expect(view.host.querySelector('.team-card-agent-control')).toBeNull();
  } finally { await view.cleanup(); }
});

it('offers the branches of the own project folder as the base of a team card, if the server supports it', async () => {
  const commit = 'b'.repeat(40), more = { supportsCardBases: true, cards: [{ ...board.cards[0]!, base: { branch: 'release/2', commit, by: uuid('000000000097'), at: '2028-01-01T00:00:00.000Z' } }] };
  const view = await openFixed(more);
  try {
    const teamBaseBranches = vi.fn().mockResolvedValue({ checkout: true, known: true, moved: null, branches: [{ ref: 'refs/heads/main', name: 'main', remote: false, commit: 'a'.repeat(40) }] });
    Object.assign(window.studio, { teamBaseBranches });
    await view.open();
    expect(teamBaseBranches).toHaveBeenCalledWith({ workspaceId, projectId, expectedMemberId: uuid('000000000097'), base: { branch: 'release/2', commit } });
    const select = view.host.querySelector<HTMLSelectElement>('.card-workspace select')!;
    expect([...select.options].map(item => item.textContent)).toEqual(['Stand des Projekts', 'release/2 · bbbbbbb', 'main · aaaaaaa']);
    view.teamBoard.mockResolvedValue({ ...board });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(view.host.querySelector('.card-workspace')).toBeNull();
  } finally { await view.cleanup(); }
});

it('says on the board and in the card how the last run of a member ended', async () => {
  const view = setup(false);
  const noor = uuid('000000000091'), events: object[] = [];
  const tell = (kind: string, runId: string, at: string, actorName = 'Noor') => events.push({ sequence: events.length + 1, projectId, cardId, cardTitle: 'Build sign-in',
    runId: uuid(runId), actorId: noor, actorName, kind, occurredAt: at });
  const before = new Date(Date.parse(board.observedAt) - 60_000).toISOString(), later = new Date(Date.parse(board.observedAt) - 30_000).toISOString();
  tell('succeeded', '000000000099', before);
  view.teamMemberRunEvents.mockImplementation(async ({ afterSequence }) => ({ events: events.slice(afterSequence), hasMore: false }));
  const render = () => act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
  const tile = () => view.host.querySelector<HTMLButtonElement>('.task-card')!;
  try {
    await render();
    expect(tile().querySelector('.task-card-agent-state')?.textContent).toBe('Agent von Noor · Fertig');
    await act(async () => { tile().click(); });
    expect(view.host.querySelector('.remote-open-card-activity')?.textContent).toContain('Agent von Noor · Fertig');
    tell('stop_requested', '000000000098', before, 'Mara'); tell('failed', '000000000098', later);
    await vi.waitFor(() => expect(tile().querySelector('.task-card-agent-state')?.textContent).toBe('Agent von Noor · Lauf gestoppt'));
    // A run that goes on is more important than the one before it, and a finished card needs no run at all.
    const memberRun = { runId: uuid('000000000097'), actorId: noor, actorName: 'Noor', state: 'running', updatedAt: board.observedAt, stopRequestedAt: null };
    view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0], memberRun }] });
    await vi.waitFor(() => expect(tile().querySelector('.task-card-agent-state')?.textContent).toBe('Agent von Noor · Läuft'));
    view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0], completedAt: board.observedAt }] });
    await vi.waitFor(() => expect(tile().querySelector('.task-card-agent-state')?.textContent).toBe('Abgeschlossen'));
  } finally { await view.cleanup(); }
});
