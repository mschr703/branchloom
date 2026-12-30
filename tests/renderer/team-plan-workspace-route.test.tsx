// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';
import { linkedTeamReview } from '../../src/renderer/team-card-focus';
import { TeamWorkspaceView } from '../../src/renderer/components/TeamWorkspaceView';
import { AccountActions } from '../../src/renderer/components/AccountEntry';

vi.mock('../../src/renderer/components/TeamWorkspaceSettings', () => ({ TeamWorkspaceSettings: () => null }));
vi.mock('../../src/renderer/components/TeamPlanBundleInbox', () => ({ TeamPlanBundleInbox: () => null }));
vi.mock('../../src/renderer/components/TeamSharedWhiteboard', () => ({ TeamSharedWhiteboard: ({ openNodeId, canEdit, onOpenCard }: {
  openNodeId: string | null; canEdit: boolean; onOpenCard: (cardId: string) => void;
}) => <button data-testid="whiteboard" data-node={openNodeId ?? ''} data-edit={canEdit} onClick={() => onOpenCard('card')}>Open linked card</button> }));
vi.mock('../../src/renderer/components/TeamManagerSettingsPanel', () => ({
  TeamManagerSettingsPanel: ({ onQuestion }: { onQuestion?: () => void }) =>
    onQuestion ? <button data-testid="member-question" onClick={onQuestion}>Ask the team</button> : null,
}));
vi.mock('../../src/renderer/components/TeamManagerActivity', () => ({ TeamManagerActivity: ({ onOpenRun, onOpenCalendar, onOpenCalendarEvent }: {
  onOpenRun: (cardId: string, runId: string) => void;
  onOpenCalendar: () => void;
  onOpenCalendarEvent: (event: { id: string; startsAt: string }) => void;
}) => <><button type="button" data-testid="open-manager-run" onClick={() => onOpenRun('card', 'run-source')}>Open sourced run</button>
  <button type="button" data-testid="open-manager-calendar" onClick={onOpenCalendar}>Open calendar</button>
  <button type="button" data-testid="open-manager-event" onClick={() => onOpenCalendarEvent({ id: 'meeting',
    startsAt: '2026-12-10T18:00:00.000Z' })}>Open cited event</button></> }));
vi.mock('../../src/renderer/components/TeamProjectDiscussion', () => ({ TeamProjectDiscussion: ({ focusTopic }: {
  focusTopic?: { cardId: string | null; runId?: string | null } | null;
}) => <div data-testid="focused-run" data-card={focusTopic?.cardId ?? ''} data-run={focusTopic?.runId ?? ''} /> }));
vi.mock('../../src/renderer/components/TeamCalendarView', () => ({ TeamCalendarView: ({ focusEvent, canManage }: {
  canManage: boolean;
  focusEvent?: { id: string; startsAt: string; token: string | number } | null;
}) => <section aria-label="Teamkalender" data-manage={canManage} data-event={focusEvent?.id ?? ''}
  data-start={focusEvent?.startsAt ?? ''} data-token={focusEvent?.token ?? ''} /> }));
vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({ TeamCardDraftEditor: ({ onCardChanged }: { onCardChanged?: () => void }) =>
  <button type="button" data-testid="draft-card-event" onClick={onCardChanged}>Synthetic card event</button> }));
vi.mock('../../src/renderer/components/TeamCardPlanLinks', () => ({ TeamCardPlanLinks: () => null }));
vi.mock('../../src/renderer/components/TeamCardCreateControl', () => ({ TeamCardCreateControl: () => null }));
vi.mock('../../src/renderer/components/TeamCardAssigneeControl', () => ({ TeamCardAssigneeControl: () => null }));
vi.mock('../../src/renderer/components/TeamCardPlanningRequests', () => ({ TeamCardPlanningRequests: ({ focusRequestId, focusToken }: {
  focusRequestId?: string | null; focusToken?: number;
}) => <div data-testid="focused-card-request" data-request={focusRequestId ?? ''} data-token={focusToken ?? 0} /> }));
vi.mock('../../src/renderer/components/TeamManagerDecisionOverview', () => ({ TeamManagerDecisionOverview: ({ onOpenCard }: {
  onOpenCard: (cardId: string, requestId: string) => boolean;
}) => <button type="button" data-testid="open-card-request" onClick={() => onOpenCard('card', 'proposal')}>Open card proposal</button> }));
vi.mock('../../src/renderer/components/TeamPlanRequestInbox', () => ({ TeamPlanRequestInbox: ({ workspaceId, projectId, focusRequestId, onOpenNode }: {
  onOpenNode: (id: string) => void;
  workspaceId: string; projectId: string; focusRequestId: string | null;
}) => <div data-testid="target" data-workspace={workspaceId} data-project={projectId} data-request={focusRequestId}><button onClick={() => onOpenNode('node')}>Plan öffnen</button></div> }));

const scope = { workspaceId: 'workspace', projectId: 'project' };
const card = { id: 'card', title: 'Current shared task', columnId: 'todo', priority: 'none',
  runningSince: null, revision: 1, assigneeMemberId: null, memberRun: null };
const farCard = { ...card, id: 'card-201', title: 'The exact target' };
const board = { projectName: 'Target', projectId: scope.projectId,
  columns: [{ id: 'todo', name: 'To Do', startsAgent: false }], cards: [card], queueState: 'off',
  projectPauseState: 'active', observedAt: '2026-12-10T00:00:00.000Z', truncated: true };
const focused = { ...board, cards: [card, farCard] };
const teammate = { id: 'guest', displayName: 'Noa', role: 'editor', roleRevision: 0, projectAccess: 'edit',
  canEditDraft: true, canManageTask: false, canStartAgent: false, extraCapabilities: [],
  lastCardChangeAt: board.observedAt, lastCardChangeCard: { id: farCard.id, title: farCard.title } };

function setup(role: 'viewer' | 'owner' | 'admin' = 'viewer') {
  // Drive background reads explicitly, even when a render takes longer than one polling interval.
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const admin = role === 'owner' || role === 'admin';
  const project = { id: scope.projectId, name: 'Target', canEditDraft: admin, canManageTask: admin,
    canProposePlan: admin, canAcceptPlan: admin, canStartAgent: false, canShareResult: false };
  const workspace = { workspaceName: 'Studio', member: { id: 'member', workspaceId: scope.workspaceId, displayName: 'Sam', role },
    projects: [{ ...project, id: 'other', name: 'Other project' }, project] };
  const api = {
    teamConnections: vi.fn(),
    teamWorkspace: vi.fn().mockResolvedValue(workspace),
    teamBoard: vi.fn().mockImplementation(async ({ focusCardId }) => focusCardId === farCard.id ? focused : board),
    teamProjectMembers: vi.fn().mockResolvedValue([teammate]),
    teamProjectPresence: vi.fn().mockResolvedValue([{ memberId: teammate.id, displayName: teammate.displayName,
      view: 'board', cardId: farCard.id, observedAt: board.observedAt }]),
    hostedTeamProject: vi.fn().mockResolvedValue({ ...scope, members: [teammate], defaultMemberAccess: 'edit' }),
    onTeamMemberWorkerEvent: vi.fn(() => () => undefined), localTeamMemberActivity: vi.fn().mockResolvedValue({}),
    teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [], hasMore: false }),
    teamMemberCheckout: vi.fn().mockResolvedValue(null), agents: vi.fn().mockResolvedValue([]),
    teamMemberRunForCard: vi.fn().mockResolvedValue(null), pendingTeamMemberReportForCard: vi.fn().mockResolvedValue(null),
    pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ items: [], truncated: false }),
  };
  vi.stubGlobal('studio', api);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const render = async (element: ReactElement) => act(async () => root.render(element));
  const click = async (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
  const remote = (focusCardId?: string, focusToken = 1) => render(<RemoteTeamBoardView {...scope}
    projectName={board.projectName} onTeam={() => undefined} focusCardId={focusCardId} focusToken={focusToken} />);
  const cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  cleanups.push(cleanup);
  return { ...api, host, render, click, remote, workspace, root };
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const refresh = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });

it('routes member activity to the shared board, preserving a card beyond the first page until it disappears', async () => {
  const v = setup();
  const open = vi.fn();
  await v.render(<TeamWorkspaceView {...scope} onOpenCard={open} />);
  expect(v.host.querySelector('.team-workspace-board, .team-workspace-detail, .team-workspace-switches select')).toBeNull();
  expect([...v.host.querySelectorAll('[data-area]')].map((item) => item.getAttribute('data-area')))
    .toEqual(['members', 'discussion', 'manager']);
  expect(v.host.querySelector('[data-area="members"]')?.getAttribute('aria-current')).toBe('page');
  await v.click('[aria-label="Zuletzt geänderte Karte The exact target öffnen"]');
  await v.click('[aria-label="Geöffnete Karte laden"]');
  expect(open.mock.calls).toEqual([[farCard.id], [farCard.id]]);
  expect(v.teamBoard).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: 'member' });
  await v.remote(open.mock.calls[0]![0]);
  expect(v.teamBoard).toHaveBeenLastCalledWith({ ...scope, focusCardId: farCard.id });
  expect(v.host.querySelector('[role="dialog"]')?.textContent).toContain(farCard.title);
  await refresh();
  expect(v.teamBoard).toHaveBeenLastCalledWith({ ...scope, focusCardId: farCard.id, expectedMemberId: 'member' });
  expect(v.host.querySelector('[role="dialog"]')?.textContent).toContain(farCard.title);
  v.teamBoard.mockResolvedValueOnce(board);
  await refresh();
  expect(v.host.querySelector('[role="dialog"]')).toBeNull();
  expect(v.host.textContent).toContain('Die Karte, die du offen hattest, wurde archiviert oder gelöscht.');
  expect(v.host.textContent).not.toContain(farCard.title);
});

it('does not reopen an old focused card after selecting a visible card while the older response is in flight', async () => {
  const v = setup();
  await v.remote(farCard.id);
  await v.click('[aria-label="Karte schließen"]');
  await v.click('.task-card');
  await refresh();
  expect(v.teamBoard).toHaveBeenLastCalledWith({ ...scope, focusCardId: card.id, expectedMemberId: 'member' });
  expect(v.host.textContent).not.toContain(farCard.title);
  let release!: (value: typeof board) => void;
  v.teamBoard.mockReturnValueOnce(new Promise<typeof board>((resolve) => { release = resolve; }));
  await v.remote(farCard.id, 2);
  await v.click('.task-card');
  await act(async () => release(focused));
  expect(v.host.querySelector('[role="dialog"]')?.textContent).toContain(card.title);
  await refresh();
  expect(v.teamBoard).toHaveBeenLastCalledWith({ ...scope, focusCardId: card.id, expectedMemberId: 'member' });
  expect(v.host.textContent).not.toContain(farCard.title);
});

it('drops roster and presence synchronously when the selected project changes before the new data arrives', async () => {
  const v = setup();
  await v.render(<TeamWorkspaceView {...scope} />);
  expect(v.host.textContent).toContain('Noa');
  expect(v.host.textContent).toContain('Online · Board');
  v.teamProjectMembers.mockReturnValueOnce(new Promise(() => undefined));
  await act(async () => {
    flushSync(() => v.root.render(<TeamWorkspaceView {...scope} projectId="other" />));
    expect(v.host.textContent).not.toContain('Noa');
    expect(v.host.textContent).not.toContain('Online · Board');
  });
  expect(v.teamBoard).toHaveBeenLastCalledWith({ ...scope, projectId: 'other', expectedMemberId: 'member' });
  expect(v.host.textContent).not.toContain('Noa');
});

it.each([false, true])('lists for the owner which results wait, and opens the card at the result, with the team on this device: %s', async (localOwner) => {
  const result = (transferId: string, decision: string | null = null) => ({ transferId, runId: 'run', memberId: teammate.id, receivedAt: board.observedAt, decision });
  const withResults = { ...board, cards: [{ ...card, lastResult: result('t1') }, { ...farCard, lastResult: result('t2', 'adopted') }, { ...farCard, id: 'card-3', title: 'Own work', lastResult: { ...result('t3'), memberId: 'member' } }] };
  const v = setup('owner'), open = vi.fn();
  v.teamBoard.mockResolvedValue(withResults); if (!localOwner) v.hostedTeamProject.mockResolvedValue(null);
  await v.render(<TeamWorkspaceView {...scope} localOwner={localOwner} area="reviews" onOpenCard={open} />);
  const list = () => v.host.querySelector('.team-waiting-results');
  expect(list()?.querySelector('h3')?.textContent).toBe('Fertige Ergebnisse');
  expect([...list()!.querySelectorAll('li')].map(item => [...item.querySelectorAll('strong, .team-waiting-from, button')].map(part => part.textContent).join('|'))).toEqual([card.title + '|Ergebnis von Noa|Ansehen']);
  await v.click('.team-waiting-results button');
  expect(open).toHaveBeenCalledExactlyOnceWith(card.id, 't1');
});

it('asks for what waits in the collection here at the device of the team, and at the team server elsewhere', async () => {
  const waits = { id: 'a', name: 'Tor', kind: 'sound', roblox: '9112854440', cards: [card.id], mine: false, waits: true }, creations = vi.fn(async (_: object) => ({ projectId: scope.projectId, may: true, paused: false, rounds: [], needs: [], collection: [waits], checks: { kinds: ['sound'], may: true } }));
  const v = setup('owner'), open = vi.fn(), member = setup();
  vi.stubGlobal('studio', { ...window.studio, creations });
  await v.render(<TeamWorkspaceView {...scope} localOwner area="reviews" onOpenCard={open} />);
  expect(creations.mock.calls).toEqual([[{ projectId: scope.projectId, action: 'read' }]]);
  expect(v.host.querySelector('.creation-decision .decision-context')!.textContent).toContain(card.title);
  creations.mockClear();
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  await member.render(<TeamWorkspaceView {...scope} area="reviews" onOpenCard={open} />);
  expect(creations.mock.calls).toEqual([[{ projectId: scope.projectId, team: { workspaceId: scope.workspaceId, expectedMemberId: 'member' }, action: 'read' }]]);
  await member.click('.creation-decision .decision-subaction');
  await member.click('.creation-cards .text-button');
  expect(open).toHaveBeenCalledExactlyOnceWith(card.id);
});

it('shows waiting results to nobody but the owner', async () => {
  const withResult = { ...board, cards: [{ ...card, lastResult: { transferId: 't1', runId: 'run', memberId: teammate.id, receivedAt: board.observedAt, decision: null } }] };
  const other = setup('admin');
  other.teamBoard.mockResolvedValue(withResult); other.hostedTeamProject.mockResolvedValue(null);
  await other.render(<TeamWorkspaceView {...scope} area="reviews" />);
  expect(other.host.querySelector('[data-testid="target"]')).not.toBeNull(); expect(other.host.querySelector('.team-waiting-results')).toBeNull();
});

it('puts the wish to start own agents before the owner alone, also where a member reads their own', async () => {
  const asking = [{ ...teammate, agentRequest: { askedAt: board.observedAt } }];
  for (const role of ['owner', 'viewer'] as const) {
    const v = setup(role); v.hostedTeamProject.mockResolvedValue(null); v.teamProjectMembers.mockResolvedValue(asking);
    await v.render(<TeamWorkspaceView {...scope} area="reviews" />);
    expect(v.host.querySelector('[data-testid="target"]')).not.toBeNull();
    expect(v.host.textContent!.includes('Noa möchte eigene Agenten starten')).toBe(role === 'owner');
  }
});

it('puts rules that rest on a correction in the team chat before the owner alone', async () => {
  const suggested = [{ id: 's1', projectId: scope.projectId, cardId: null, cardTitle: null, source: 'manager', body: 'Prices are in euros.', words: 'prices in euros please', author: 'Noa', answer: 'a1', createdAt: board.observedAt }];
  for (const role of ['owner', 'admin'] as const) {
    const v = setup(role), teamRuleSuggestions = vi.fn(async () => suggested);
    v.hostedTeamProject.mockResolvedValue(null);
    vi.stubGlobal('studio', { ...window.studio, teamRuleSuggestions });
    await v.render(<TeamWorkspaceView {...scope} area="reviews" />);
    expect(v.host.querySelector('[data-testid="target"]')).not.toBeNull();
    expect(v.host.querySelector('.rule-suggestions')?.textContent?.includes('Prices are in euros.') ?? false).toBe(role === 'owner');
    expect(teamRuleSuggestions.mock.calls).toEqual(role === 'owner' ? [[{ ...scope, memberId: 'member' }]] : []);
  }
});

it('shows what the team decided to everybody and lets only owner and admins decide', async () => {
  const decided = { current: [{ id: 'd1', what: 'Prices are in euros.', why: '', cards: [], by: 'Noa', byId: 'noa', at: board.observedAt }], replaced: [], drafts: [] };
  for (const role of ['owner', 'admin', 'viewer'] as const) {
    const v = setup(role), teamDecisions = vi.fn(async () => decided);
    v.hostedTeamProject.mockResolvedValue(null);
    vi.stubGlobal('studio', { ...window.studio, teamDecisions });
    await v.render(<TeamWorkspaceView {...scope} area="reviews" />);
    expect(teamDecisions).toHaveBeenCalledWith({ ...scope, memberId: 'member' });
    const section = v.host.querySelector('.team-decisions')!;
    expect(section.textContent).toContain('Prices are in euros.');
    expect([...section.querySelectorAll('button')].map(button => button.textContent)).toEqual(role === 'viewer' ? [] : ['Entscheidung festhalten', 'Gilt nicht mehr']);
  }
});

it('binds plan reviews to the selected workspace and project, ignoring a stale link to another team', async () => {
  const v = setup();
  const open = vi.fn();
  const show = (workspaceId: string) => v.render(<TeamWorkspaceView {...scope} area="reviews"
    onOpenWhiteboard={open} focusPlanRequest={{ workspaceId, projectId: scope.projectId, requestId: 'r2' }} />);
  await show(scope.workspaceId);
  expect(v.teamConnections).not.toHaveBeenCalled();
  expect(v.teamWorkspace).toHaveBeenCalledExactlyOnceWith(scope.workspaceId);
  expect(v.host.querySelector<HTMLElement>('[data-testid="target"]')?.dataset)
    .toMatchObject({ workspace: scope.workspaceId, project: scope.projectId, request: 'r2' });
  expect(v.host.querySelector('.team-work-area-switch, .team-workspace-switches, [data-testid="open-card-request"]')).toBeNull();
  await v.click('[data-testid="target"] button');
  expect(open).toHaveBeenCalledExactlyOnceWith('node');
  await show('other-workspace');
  expect(v.host.querySelector('[data-testid="target"]')?.hasAttribute('data-request')).toBe(false);
  expect(v.teamWorkspace).toHaveBeenCalledTimes(1);
});

it('routes an admin decision to the exact board proposal, including repeat visits', async () => {
  const v = setup('admin');
  const open = vi.fn();
  for (const token of [1, 2]) {
    await v.render(<TeamWorkspaceView {...scope} area="reviews" onOpenCard={open} />);
    await v.click('[data-testid="open-card-request"]');
    expect(open).toHaveBeenCalledTimes(token);
    expect(open).toHaveBeenLastCalledWith(card.id, { proposalId: 'proposal' });
    const [cardId, request] = open.mock.calls.at(-1)!;
    await v.render(<RemoteTeamBoardView {...scope} projectName={board.projectName} onTeam={() => undefined}
      teamReviewFocus={linkedTeamReview(cardId, request, token)} />);
    expect(v.teamBoard).toHaveBeenLastCalledWith({ ...scope, focusCardId: card.id });
    expect(v.host.querySelector<HTMLElement>('[data-testid="focused-card-request"]')?.dataset)
      .toMatchObject({ request: 'proposal', token: String(token) });
  }
});

it('opens an exact manager run in the discussion and delegates calendar navigation to the project', async () => {
  const v = setup('owner');
  const calendar = vi.fn();
  await v.render(<TeamWorkspaceView {...scope} onOpenCalendar={calendar} />);
  expect(v.host.querySelector('[data-testid="open-manager-run"]')).toBeNull();
  expect(v.host.querySelector('.team-manage-access')).not.toBeNull();
  await v.click('[data-area="manager"]');
  await v.click('[data-testid="open-manager-event"]');
  expect(calendar).toHaveBeenCalledWith({ id: 'meeting', startsAt: '2026-12-10T18:00:00.000Z' });
  await v.click('[data-testid="open-manager-calendar"]');
  expect(calendar).toHaveBeenLastCalledWith();
  await v.click('[data-testid="open-manager-run"]');
  expect(v.host.querySelector('[data-area="discussion"]')?.getAttribute('aria-current')).toBe('page');
  expect(v.host.querySelector<HTMLElement>('[data-testid="focused-run"]')?.dataset)
    .toMatchObject({ card: 'card', run: 'run-source' });
  expect(v.host.querySelector('[aria-label="Teamkalender"]')).toBeNull();
});

it.each(['owner', 'admin', 'viewer'] as const)('opens one scoped team dialog for %s and restores the underlying tab', async role => {
  const v = setup(role);
  const open = vi.fn();
  const show = (overlay = false) => v.render(<TeamWorkspaceView {...scope} onOpenDiscussion={open} expectedMemberId="member"
    chatOverlayProjectId={overlay ? scope.projectId : null} />);
  await show();
  expect(v.host.querySelector('[data-testid=focused-run]')).toBeNull();
  await v.click('[data-area=discussion][aria-haspopup=dialog]');
  const target = { ...scope, memberId: 'member', topicCardId: null };
  expect(open).toHaveBeenCalledExactlyOnceWith(target);
  expect(v.host.querySelector('[data-area=members][aria-current=page]')).toBeTruthy();
  await v.click('[data-area=manager]');
  if (role === 'admin') {
    await v.click('[data-testid=member-question]');
    expect(open).toHaveBeenNthCalledWith(2, { ...target, draft: '@Manager ' });
  } else expect(v.host.querySelector('[data-testid=member-question]')).toBeNull();
  await v.click('[data-testid=open-manager-run]');
  expect(open).toHaveBeenLastCalledWith({ ...target, topicCardId: 'card', runId: 'run-source' });
  await show(true);
  expect(v.host.querySelector('[data-area=discussion][aria-expanded=true]')).toBeTruthy();
  expect(v.host.querySelector('[data-testid=open-manager-run], [data-testid=focused-run]')).toBeNull();
  expect(v.host.textContent).toContain('sobald du den Teamchat schließt');
  await show();
  expect(v.host.querySelector('[data-area=manager][aria-current=page]')).toBeTruthy();
  expect(v.host.querySelector('[data-testid=open-manager-run]')).toBeTruthy();
  expect(open).toHaveBeenCalledTimes(role === 'admin' ? 3 : 2);
});

it('waits for the selected membership and forwards each discussion notification just once, including a general topic', async () => {
  const v = setup();
  const open = vi.fn();
  let release!: (workspace: typeof v.workspace) => void;
  v.teamWorkspace.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  const target = { ...scope, topicCardId: farCard.id, runId: 'run', token: 1 };
  const show = (focusDiscussion: Omit<typeof target, 'topicCardId'> & { topicCardId: string | null }) =>
    v.render(<TeamWorkspaceView {...scope} expectedMemberId="member" onOpenDiscussion={action => open(action)}
      focusDiscussion={focusDiscussion} />);
  await show(target);
  expect(open).not.toHaveBeenCalled();
  await act(async () => release(v.workspace));
  await refresh();
  await show({ ...target });
  await show({ ...target, workspaceId: 'another', token: 2 });
  await show({ ...target, projectId: 'other', token: 3 });
  expect(open).toHaveBeenCalledExactlyOnceWith({ ...scope, memberId: 'member', topicCardId: farCard.id, runId: 'run' });
  await show({ ...target, topicCardId: null, token: 4 });
  expect(open).toHaveBeenNthCalledWith(2, { ...scope, memberId: 'member', topicCardId: null });
});

it.each(['revoked', 'different account', 'missing project'])('drops a team discussion link on %s', async mode => {
  const v = setup();
  const open = vi.fn();
  if (mode === 'revoked') Object.assign(v.workspace.member, { revokedAt: board.observedAt });
  if (mode === 'different account') v.workspace.member.id = 'another';
  if (mode === 'missing project') v.workspace.projects.pop();
  await v.render(<TeamWorkspaceView {...scope} expectedMemberId="member" onOpenDiscussion={open}
    focusDiscussion={{ ...scope, topicCardId: farCard.id, token: 1 }} />);
  expect(open).not.toHaveBeenCalled();
  expect(v.host.querySelector('[data-area=discussion], [data-testid=focused-run]')).toBeNull();
});

it('keeps an open embedded channel mounted if a host appears after the user entered the discussion', async () => {
  const v = setup();
  const open = vi.fn();
  await v.render(<TeamWorkspaceView {...scope} />);
  await v.click('[data-area=discussion]');
  const channel = v.host.querySelector('[data-testid=focused-run]');
  expect(channel).toBeTruthy();
  await v.render(<TeamWorkspaceView {...scope} onOpenDiscussion={open} />);
  expect(v.host.querySelector('[data-testid=focused-run]')).toBe(channel);
  expect(v.host.querySelector('[data-area=discussion][aria-current=page]')).toBeTruthy();
  expect(open).not.toHaveBeenCalled();
});

it('refreshes owner grants on join without restarting a stopped host after a failed roster poll', async () => {
  const v = setup('owner');
  v.teamProjectMembers.mockResolvedValueOnce([]).mockResolvedValueOnce([teammate])
    .mockRejectedValue(new Error('Coordinator is unavailable.'));
  v.hostedTeamProject.mockResolvedValueOnce({ ...scope, members: [] });
  await v.render(<TeamWorkspaceView {...scope} localOwner />);
  expect(v.host.querySelector('h2')?.textContent).toBe('Studio');
  expect(v.host.querySelector('.team-members-list')?.textContent).not.toContain('Noa');
  await refresh();
  expect(v.host.querySelector('.team-members-list')?.textContent).toContain('Noa');
  expect(v.hostedTeamProject).toHaveBeenCalledTimes(2);
  await refresh();
  expect(v.teamProjectMembers).toHaveBeenCalledTimes(3);
  expect(v.hostedTeamProject).toHaveBeenCalledTimes(2);
  expect(v.host.textContent).not.toContain('Noa');
  expect(v.host.querySelector('[role="alert"]')?.textContent).toContain('Mitgliederliste nicht erreichbar');
});

it('opens only calendar events belonging to the selected project, with role-bound editing', async () => {
  const v = setup('admin');
  const show = (projectId: string, token: number) => v.render(<TeamWorkspaceView {...scope} area="calendar"
    focusCalendar={{ ...scope, projectId, token, eventId: 'meeting', startsAt: '2026-12-10T18:00:00.000Z' }} />);
  await show(scope.projectId, 1);
  const event = () => v.host.querySelector<HTMLElement>('[aria-label="Teamkalender"]')?.dataset;
  expect(event()).toMatchObject({ event: 'meeting', start: '2026-12-10T18:00:00.000Z', token: '1', manage: 'true' });
  await show(scope.projectId, 2);
  expect(event()?.token).toBe('2');
  await show('other', 3);
  expect(event()?.event).toBe('');
  v.teamWorkspace.mockResolvedValue({ ...v.workspace, member: { ...v.workspace.member, role: 'editor' } });
  await refresh();
  expect(event()?.manage).toBe('false');
  expect(v.teamProjectPresence).not.toHaveBeenCalled();
});

it('gives a read-only Whiteboard the matching node and routes linked cards to the project', async () => {
  const v = setup();
  const open = vi.fn();
  const show = (workspaceId: string) => v.render(<TeamWorkspaceView {...scope} area="whiteboard" onOpenCard={open}
    focusWhiteboard={{ ...scope, workspaceId, nodeId: 'node', token: 1 }} />);
  await show(scope.workspaceId);
  expect(v.host.querySelector<HTMLElement>('[data-testid="whiteboard"]')?.dataset).toMatchObject({ node: 'node', edit: 'false' });
  await v.click('[data-testid="whiteboard"]');
  expect(open).toHaveBeenCalledExactlyOnceWith(card.id);
  await show('different');
  expect(v.host.querySelector<HTMLElement>('[data-testid="whiteboard"]')?.dataset.node).toBe('');
});

it('does not silently substitute another project after project access is revoked', async () => {
  const v = setup();
  await v.render(<TeamWorkspaceView {...scope} />);
  expect(v.host.textContent).toContain('Noa');
  v.teamWorkspace.mockResolvedValue({ ...v.workspace, projects: [v.workspace.projects[0]] });
  await refresh();
  expect(v.host.querySelector('[role="alert"]')?.textContent).toContain('nicht mehr für dich freigegeben');
  expect(v.host.textContent).not.toContain('Noa');
  expect(v.host.querySelector('.team-work-area-switch, [aria-label="Zugriff verwalten"]')).toBeNull();
  expect(v.teamBoard).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: 'member' });
  expect(v.teamProjectMembers).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: 'member' });
});

it.each(['board', 'team'] as const)('reports a refusal at once and shows the way back on the %s page', async page => {
  const v = setup(), onRefused = vi.fn(), open = vi.fn();
  await v.render(<AccountActions.Provider value={{ open, personal: null }}>{page === 'team'
    ? <TeamWorkspaceView {...scope} onRefused={onRefused} />
    : <RemoteTeamBoardView {...scope} onTeam={vi.fn()} onRefused={onRefused} />}</AccountActions.Provider>);
  const back = () => [...v.host.querySelectorAll('button')].find(button => button.textContent === 'Einladung einlösen' && button.className === 'secondary-button');
  expect(back()).toBeUndefined();
  // An outage is no refusal. The page waits and nobody loses anything.
  v.teamWorkspace.mockRejectedValue(new Error('Coordinator is unavailable.'));
  await refresh();
  expect(onRefused).not.toHaveBeenCalled();
  expect(back()).toBeUndefined();
  v.teamWorkspace.mockRejectedValue(new Error('Team access was revoked or is unavailable.'));
  await refresh();
  expect(onRefused).toHaveBeenCalled();
  expect(v.host.querySelector('[role=alert]')?.textContent).toContain('neuen Einladung');
  await act(async () => back()!.click());
  expect(open).toHaveBeenCalledExactlyOnceWith({ page: 'join' });
});

it('recovers under the verified new identity when the pinned board rejects before the workspace reply', async () => {
  const v = setup();
  await v.remote();
  await v.click('.task-card');
  expect(v.teamBoard).toHaveBeenCalledExactlyOnceWith({ ...scope, focusCardId: undefined });
  expect(v.teamProjectMembers).toHaveBeenCalledWith({ ...scope, expectedMemberId: 'member' });
  const next = { ...v.workspace, member: { ...v.workspace.member, id: 'next-member' } };
  let release!: (value: typeof next) => void;
  v.teamWorkspace.mockResolvedValue(next).mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  v.teamBoard.mockRejectedValueOnce(new Error('Team action is not permitted for this project.'));
  await refresh();
  expect(v.teamBoard).toHaveBeenLastCalledWith({ ...scope, focusCardId: card.id, expectedMemberId: 'member' });
  expect(v.host.querySelector('.task-card, [role="dialog"]')).toBeNull();
  await act(async () => release(next));
  expect(v.host.querySelector('.task-card')).not.toBeNull();
  expect(v.host.querySelector('[role="dialog"]')).toBeNull();
  await refresh();
  expect(v.teamBoard).toHaveBeenLastCalledWith({ ...scope, focusCardId: undefined, expectedMemberId: 'next-member' });
  expect(v.teamProjectMembers).toHaveBeenLastCalledWith({ ...scope, expectedMemberId: 'next-member' });
});

it('rechecks the selected card on each background tick without losing it on a temporary outage', async () => {
  const v = setup();
  await v.remote(card.id);
  v.teamBoard.mockRejectedValueOnce(new Error('Coordinator is unavailable.'))
    .mockRejectedValueOnce(new Error('No longer authorized for this project.'));
  await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
  expect(v.teamBoard).toHaveBeenCalledTimes(2);
  expect(v.teamBoard).toHaveBeenLastCalledWith({ ...scope, focusCardId: card.id, expectedMemberId: 'member' });
  expect(v.host.querySelector('[role="dialog"]')?.textContent).toContain(card.title);
  await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
  expect(v.teamBoard).toHaveBeenCalledTimes(3);
  expect(v.host.querySelector('[role="dialog"], .task-card')).toBeNull();
});

it('keeps the card during a transport outage and clears it after an authorization failure', async () => {
  const v = setup();
  await v.remote(card.id);
  expect(v.host.textContent).toContain(card.title);
  v.teamBoard.mockRejectedValueOnce(new Error('Coordinator is unavailable.'))
    .mockRejectedValueOnce(new Error('No longer authorized for this project.'));
  await refresh();
  expect(v.host.textContent).toContain(card.title);
  expect(v.host.querySelector('[role="dialog"]')).not.toBeNull();
  await refresh();
  expect(v.teamBoard).toHaveBeenCalledTimes(3);
  expect(v.host.textContent).not.toContain(card.title);
  expect(v.host.querySelector('[role="dialog"], .task-card')).toBeNull();
});

it('does not restore revoked card content from a delayed live card event', async () => {
  const v = setup();
  let release!: (value: typeof board) => void;
  await v.remote(card.id);
  v.teamBoard.mockReturnValueOnce(new Promise<typeof board>((resolve) => { release = resolve; }))
    .mockRejectedValueOnce(new Error('No longer authorized for this project.'));
  await v.click('[data-testid="draft-card-event"]');
  expect(v.teamBoard).toHaveBeenCalledTimes(2);
  await refresh();
  expect(v.teamBoard).toHaveBeenCalledTimes(3);
  expect(v.host.textContent).not.toContain(card.title);
  await act(async () => release(board));
  expect(v.host.textContent).not.toContain(card.title);
  expect(v.host.querySelector('[role="dialog"], .task-card')).toBeNull();
});

it('keeps a newer authorized board when an older card refresh fails later', async () => {
  const v = setup();
  let reject!: (reason: Error) => void;
  await v.remote(card.id);
  v.teamBoard.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
  await v.click('[data-testid="draft-card-event"]');
  await v.click('[data-testid="draft-card-event"]');
  expect(v.teamBoard).toHaveBeenCalledTimes(3);
  await act(async () => reject(new Error('No longer authorized for this project.')));
  expect(v.host.querySelector('[role="dialog"]')?.textContent).toContain(card.title);
  expect(v.host.querySelector('.remote-team-board-error')).toBeNull();
});
