// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';
import { memberAgentPreferenceKey } from '../../src/renderer/member-agent-preference';
import { boardCardLocation } from '../../src/renderer/team-presence-location';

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

afterEach(() => {
  if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
  if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
  else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function setup(canManageTask: boolean, canStartAgent = false, canShareResult = false, role = 'viewer',
  planningRights: { canProposePlan?: boolean; canAcceptPlan?: boolean } = {}) {
  const teamBoard = vi.fn().mockResolvedValue(board);
  const pendingTeamCardCreate = vi.fn().mockResolvedValue(null);
  const createTeamCard = vi.fn();
  const acknowledgeTeamCardCreate = vi.fn().mockResolvedValue(undefined);
  const teamMemberRunEvents = vi.fn().mockResolvedValue({ events: [], hasMore: false });
  const teamWorkspace = vi.fn().mockResolvedValue({ member: { id: uuid('000000000097'), displayName: 'Sam', role },
    projects: [{ id: projectId, name: 'Synthetic app', canEditDraft: false, canManageTask,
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
    async cleanup() { await act(async () => { root.unmount(); }); host.remove(); } };
}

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
    expect(view.teamWhiteboard).toHaveBeenCalledWith({ workspaceId, projectId });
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
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-card-create-trigger')!.click());
    const input = view.host.querySelector<HTMLInputElement>('.team-card-create-form input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, createdCard.title);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-card-create-form button[type="submit"]')!.click());
    expect(view.createTeamCard).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, columnId, title: createdCard.title, mutationId: expect.any(String) });
    expect(view.teamBoard).toHaveBeenLastCalledWith({ workspaceId, projectId, focusCardId: createdId });
    expect(view.host.querySelector('[aria-label="Karte Verify search"]')).not.toBeNull();
    expect(view.acknowledgeTeamCardCreate).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId,
      cardId: createdId, mutationId: view.createTeamCard.mock.calls[0]![0].mutationId });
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
    expect(view.teamBoard).toHaveBeenLastCalledWith({ workspaceId, projectId, focusCardId: createdId });
    expect(view.createTeamCard).not.toHaveBeenCalled();
    expect(view.acknowledgeTeamCardCreate).not.toHaveBeenCalled();
    expect(view.host.querySelector('.team-card-create-error')?.textContent).toContain('noch nicht sichtbar');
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

it('shows authenticated member transitions with their card source in the shared activity dock', async () => {
  const view = setup(false);
  view.teamMemberRunEvents.mockResolvedValue({ events: [{ sequence: 1, projectId, cardId,
    cardTitle: 'Build sign-in', runId: uuid('000000000098'), actorId: uuid('000000000096'),
    actorName: 'Alex', kind: 'dispatching', occurredAt: '2026-11-29T10:30:00.000Z' }], hasMore: false });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId}
      projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    expect(view.teamMemberRunEvents).toHaveBeenCalledWith({ workspaceId, projectId, afterSequence: 0 });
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
    expect(view.host.textContent).toContain('Laufend gemeldet');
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
    expect(view.host.textContent).toContain('Stopp angefordert · wartet auf Mitglied');
    expect(view.host.textContent).toContain('Karte bleibt belegt');
    expect(view.host.textContent).not.toContain('Lauf beendet');
  } finally { confirm.mockRestore(); await view.cleanup(); }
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
  let resolveA!: (value: { run: typeof runA; repeated: boolean }) => void;
  const pendingA = new Promise<{ run: typeof runA; repeated: boolean }>((resolve) => { resolveA = resolve; });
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
  const view = setup(false, true);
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
    const field = view.host.querySelector<HTMLInputElement>('.remote-worker-model input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'test-model');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!.click(); });
    expect(view.startTeamMemberAgent).toHaveBeenCalledWith({ workspaceId, projectId, cardId,
      expectedRevision: 0, agentId: uuid('000000000098'), model: 'test-model' });
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.host.querySelector<HTMLInputElement>('.remote-worker-model input')!.value).toBe('');
  } finally { await view.cleanup(); }
});

it('offers the member-owned agent only with the project capability and uses the local profile', async () => {
  const view = setup(false, true);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.host.textContent).toContain('Auf meinem Gerät ausführen');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!.click(); });
    expect(view.startTeamMemberAgent).toHaveBeenCalledWith({ workspaceId, projectId, cardId,
      expectedRevision: 0, agentId: uuid('000000000098') });
  } finally { await view.cleanup(); }
});

it('shows the owner pause on the shared board and disables member starts until resume', async () => {
  const view = setup(false, true);
  view.teamBoard.mockResolvedValue({ ...board, projectPauseState: 'requested' });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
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

it('remembers the chosen local CLI after leaving the shared board and ignores a disabled choice', async () => {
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
    expect(select.value).toBe(firstId);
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
    expect(view.host.querySelector<HTMLSelectElement>('.remote-member-worker-agent select')?.value).toBe(firstId);

    const otherMemberId = uuid('000000000092');
    const otherStorageKey = memberAgentPreferenceKey(workspaceId, projectId, otherMemberId);
    window.localStorage.setItem(otherStorageKey, secondId);
    vi.mocked(window.studio.agents).mockResolvedValue(profiles as Awaited<ReturnType<typeof window.studio.agents>>);
    view.teamWorkspace.mockResolvedValue({ member: { id: otherMemberId, displayName: 'Kim', role: 'developer' },
      projects: [{ id: projectId, name: 'Synthetic app', canEditDraft: false, canManageTask: false,
        canStartAgent: true, canShareResult: false }] });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-filters .text-button')!.click(); });
    expect(view.host.querySelector<HTMLSelectElement>('.remote-member-worker-agent select')?.value).toBe(secondId);
    window.localStorage.removeItem(otherStorageKey);
  } finally { window.localStorage.removeItem(storageKey); await view.cleanup(); }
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

it('labels an active member-owned run on the shared board without inventing progress', async () => {
  const view = setup(false);
  view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0],
    memberRun: { runId: uuid('000000000099'), actorId: uuid('000000000097'), actorName: 'Ada',
      state: 'running', updatedAt: '2026-11-29T10:30:00.000Z' } }] });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    expect(view.host.textContent).toContain('Ada · Laufend gemeldet');
    expect(view.host.textContent).toContain('1 Agentenlauf gemeldet');
    expect(view.host.textContent).toContain('Agentenläufe im Team');
    expect(view.host.textContent).toContain('Laufend gemeldet');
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
    expect(card.textContent).toContain('Ada · Laufend gemeldet');
    expect(card.textContent).toContain('Bert Novak');
    expect(view.teamProjectMembers).toHaveBeenCalledWith({ workspaceId, projectId });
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
    expect(view.host.textContent).toContain('Lauf beendet');
    expect(view.host.textContent).toContain('Ada · Gerät');
    expect(view.host.textContent).toContain('2 gemeldete Dateien ansehen');
    expect(view.host.textContent).toContain('nicht übernommen oder geprüft');
    expect(view.host.textContent).toContain('Mögliche Dateikollision');
    expect(view.teamMemberRunCollisions).toHaveBeenCalledWith({ workspaceId, projectId, runId: run.id });
    expect(view.host.querySelector('[aria-label="Eigener Agent"]')).toBeNull();
    expect(view.host.querySelector('[aria-label="Lokale Ergebnisvorschau"]')).toBeNull();
    expect(view.previewTeamMemberResult).not.toHaveBeenCalled();
    expect(view.host.querySelector('[aria-label="Lokale Agentenausgabe"]')).toBeNull();
    expect(view.host.querySelector('button.primary-button')).toBeNull();
    const paths = view.host.querySelector<HTMLDetailsElement>('.team-member-run-paths')!;
    await act(async () => { paths.open = true; paths.dispatchEvent(new Event('toggle')); });
    expect(paths.textContent).toContain('src/sign-in.tsx');
    expect(paths.textContent).toContain('src/sign-in.test.tsx');
  } finally { await view.cleanup(); }
});

it('inspects a completed own run only after an explicit click and labels the local-only boundary', async () => {
  const view = setup(false, true);
  const runId = uuid('000000000099');
  view.teamMemberRunForCard.mockResolvedValue({ id: runId, workspaceId, projectId, cardId,
    actorId: uuid('000000000097'), deviceId: uuid('000000000096'), mutationId: uuid('000000000095'),
    cardRevision: 0, baseCommit: 'a'.repeat(40), cardTitle: 'Build sign-in', state: 'succeeded',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), expiresAt: new Date().toISOString(),
    exitCode: 0, changedPaths: ['src/sign-in.tsx'] });
  view.previewTeamMemberResult.mockResolvedValue({ runId, cardId, baseCommit: 'a'.repeat(40),
    headCommit: 'b'.repeat(40), branch: `branchloom/member-${runId}`, commitCount: 1,
    commits: [{ hash: 'b'.repeat(40), subject: 'Add sign-in view' }], commitsTruncated: false,
    changedPaths: ['src/sign-in.tsx'], pathsTruncated: false, blockers: [], eligibleForContentReview: true });
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.previewTeamMemberResult).not.toHaveBeenCalled();
    await act(async () => { view.host.querySelector<HTMLButtonElement>('[aria-label="Lokale Ergebnisvorschau"] button')!.click(); });
    expect(view.previewTeamMemberResult).toHaveBeenCalledWith({ workspaceId, projectId, cardId, runId });
    expect(view.host.textContent).toContain('aaaaaaaa → bbbbbbbb');
    expect(view.host.textContent).toContain('Add sign-in view');
    expect(view.host.textContent).toContain('src/sign-in.tsx');
    expect(view.host.textContent).toContain('weder Review noch Merge');
    expect(view.host.textContent).toContain('Inhalte und Diff sind nicht geprüft');
  } finally { await view.cleanup(); }
});

it('prepares and sends a member result only after separate clicks and a diff confirmation', async () => {
  const view = setup(false, false, true);
  const runId = uuid('000000000099');
  view.teamMemberRunForCard.mockResolvedValue({ id: runId, workspaceId, projectId, cardId,
    actorId: uuid('000000000097'), deviceId: uuid('000000000096'), mutationId: uuid('000000000095'),
    cardRevision: 0, baseCommit: 'a'.repeat(40), cardTitle: 'Build sign-in', state: 'succeeded',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), expiresAt: new Date().toISOString(),
    exitCode: 0, changedPaths: ['src/sign-in.tsx'] });
  view.previewTeamMemberResult.mockResolvedValue({ runId, cardId, baseCommit: 'a'.repeat(40),
    headCommit: 'b'.repeat(40), branch: `branchloom/member-${runId}`, commitCount: 1,
    commits: [{ hash: 'b'.repeat(40), subject: 'Add sign-in view' }], commitsTruncated: false,
    changedPaths: ['src/sign-in.tsx'], pathsTruncated: false, blockers: [], eligibleForContentReview: true });
  const manifest = { protocolVersion: 1, transferId: uuid('000000000091'), workspaceId, projectId, cardId,
    runId, memberId: uuid('000000000097'), deviceId: uuid('000000000096'), baseCommit: 'a'.repeat(40),
    headCommit: 'b'.repeat(40), bundleBytes: 2048, bundleSha256: 'c'.repeat(64),
    changedPaths: ['src/sign-in.tsx'], createdAt: new Date().toISOString() };
  view.prepareTeamMemberResultShare.mockResolvedValue(manifest);
  view.sendTeamMemberResultShare.mockResolvedValue({ manifest, state: 'quarantined', receivedAt: new Date().toISOString() });
  const button = (text: string) => [...view.host.querySelectorAll<HTMLButtonElement>('button')]
    .find((item) => item.textContent?.includes(text));
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    expect(view.pendingTeamMemberResultShare).toHaveBeenCalledWith({ workspaceId, projectId, cardId, runId });
    expect(view.prepareTeamMemberResultShare).not.toHaveBeenCalled();
    await act(async () => { button('Ergebnis ansehen')!.click(); });
    expect(button('Weitergabe vorbereiten')).toBeTruthy();
    expect(view.sendTeamMemberResultShare).not.toHaveBeenCalled();
    await act(async () => { button('Weitergabe vorbereiten')!.click(); });
    expect(view.prepareTeamMemberResultShare).toHaveBeenCalledWith({ workspaceId, projectId, cardId,
      runId, confirmedHeadCommit: manifest.headCommit });
    expect(button('Dieses Paket senden')?.disabled).toBe(true);
    await act(async () => { view.host.querySelector<HTMLInputElement>('.team-member-result-share-check input')!.click(); });
    expect(button('Dieses Paket senden')?.disabled).toBe(false);
    await act(async () => { button('Dieses Paket senden')!.click(); });
    expect(view.sendTeamMemberResultShare).toHaveBeenCalledWith({ workspaceId, projectId, cardId,
      runId, transferId: manifest.transferId });
    expect(view.host.textContent).toContain('beim Team-Host eingegangen');
    expect(view.host.textContent).toContain('kein Merge wurde gestartet');
  } finally { await view.cleanup(); }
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
    expect(view.host.querySelector('[aria-label="Lokale Ergebnisvorschau"]')).toBeNull();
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
    await act(async () => { view.host.querySelector<HTMLButtonElement>('[aria-label="Lokale Ergebnisvorschau"] button')!.click(); });
    expect(view.host.querySelector('[aria-label="Lokale Ergebnisvorschau"] [role="alert"]')?.textContent)
      .toContain('another device');
    expect(view.host.querySelector('[aria-label="Git-Ergebnis"]')).toBeNull();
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
    expect(view.host.querySelector('select[aria-label="Teamkarten nach Verantwortung filtern"]')?.textContent).not.toContain('Kai');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(view.host.querySelector('select[aria-label="Teamkarten nach Verantwortung filtern"]')?.textContent).not.toContain('Kai');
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
    expect(view.host.textContent).toContain('Team access was revoked');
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
    expect(view.host.textContent).toContain('Kein Zugriff auf dieses Projekt.');
    await act(async () => { rejectBoard(new Error('Coordinator is unavailable.')); });
    expect(view.host.textContent).toContain('Kein Zugriff auf dieses Projekt.');
    expect(view.host.textContent).not.toContain('Build sign-in');
  } finally { await view.cleanup(); }
});

it('restricts a cached draft before the board responds and waits for both reads before restoring permissions', async () => {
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
  } finally { await view.cleanup(); }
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
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-member-activity-open-log')!.click(); });
    expect(view.host.querySelector('[aria-label="Lokale Agentenausgabe"]')?.textContent).toContain('Edited src/view.ts');
    view.localTeamMemberActivity.mockResolvedValue({ [cardId]: {
      actorId: uuid('000000000096'), runId: uuid('000000000099'), output: 'Other member secret', raw: '', state: 'finished',
    } });
    await act(async () => { view.root.render(<p>Another view</p>); });
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    expect(view.host.querySelector('[aria-label="Lokale Agentenausgabe"]')).toBeNull();
    expect(view.host.textContent).not.toContain('Other member secret');
  } finally { await view.cleanup(); }
});

it('retains the last authenticated draft during a transport outage but blocks new agent starts', async () => {
  const view = setup(false, true);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    view.teamBoard.mockRejectedValueOnce(new Error("Error invoking remote method 'studio:teamBoard': Error: Coordinator is unavailable."));
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-filters > .text-button')!.click(); });
    expect(view.host.textContent).toContain('Build sign-in');
    expect(view.host.querySelector('[role="dialog"]')).not.toBeNull();
    expect(view.host.textContent).toContain('Verbindung unterbrochen');
    expect(view.host.textContent).toContain('Tailscale und den aktivierten Team-Zugang');
    expect(view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')?.disabled).toBe(true);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.board-filters > .text-button')!.click(); });
    expect(view.host.textContent).toContain('Build sign-in');
    expect(view.host.querySelector('[role="dialog"]')).not.toBeNull();
    expect(view.host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')?.disabled).toBe(false);
  } finally { await view.cleanup(); }
});

it('uses the authorized, revisioned coordinator command for a priority change', async () => {
  const view = setup(true);
  try {
    await act(async () => { view.root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} />); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.task-card')!.click(); });
    const select = view.host.querySelector<HTMLSelectElement>('select[aria-label="Teamkarten-Priorität"]')!;
    await act(async () => { select.value = 'high'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-card-priority button')!.click(); });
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
    await act(async () => { select.value = uuid('000000000097'); select.dispatchEvent(new Event('change', { bubbles: true })); });
    view.teamBoard.mockResolvedValue({ ...board, cards: [{ ...board.cards[0], revision: 1, assigneeMemberId: uuid('000000000097') }] });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-card-assignee-edit button')!.click(); });
    expect(view.assignTeamCard).toHaveBeenCalledWith({ workspaceId, projectId, cardId,
      assigneeMemberId: uuid('000000000097'), expectedRevision: 0, mutationId: expect.any(String) });
    expect(view.host.querySelector('.team-card-assignee-current')?.textContent).toContain('Ada');
    const unassign = view.host.querySelector<HTMLSelectElement>('select[aria-label="Zuständige Person"]')!;
    await act(async () => { unassign.value = ''; unassign.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-card-assignee-edit button')!.click(); });
    expect(view.assignTeamCard).toHaveBeenLastCalledWith({ workspaceId, projectId, cardId,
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
    expect(view.host.querySelector('.team-card-assignee-current')?.textContent).toContain('Ada');
    view.teamProjectMembers.mockResolvedValue([]);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(view.teamProjectMembers.mock.calls.length).toBeGreaterThan(1);
    expect(view.host.querySelector('.team-card-assignee-current')?.textContent)
      .toContain('Zugewiesenes Mitglied nicht mehr verfügbar');
    expect(view.host.querySelector<HTMLSelectElement>('option[value="' + uuid('000000000097') + '"]')?.disabled).toBe(true);
  } finally { await view.cleanup(); }
});
