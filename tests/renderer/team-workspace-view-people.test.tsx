// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamWorkspaceView } from '../../src/renderer/components/TeamWorkspaceView';

vi.mock('../../src/renderer/components/TeamProjectDiscussion', () => ({ TeamProjectDiscussion: () => null }));

const scope = { workspaceId: 'team', projectId: 'project' };
const observedAt = '2026-01-08T11:24:00.000Z';
const owner = { id: 'a', displayName: 'Ada', role: 'owner', roleRevision: 0, projectAccess: 'edit',
  canStartAgent: true, canEditDraft: true, canManageTask: true, lastCardChangeAt: null, colorRevision: 0 };
const teammate = { ...owner, id: 'b', role: 'developer', displayName: 'Bea', canManageTask: false,
  lastCardChangeAt: observedAt, lastCardChangeCard: { id: 'design', title: 'Review design' } };
const project = { id: scope.projectId, name: 'Shared work', canStartAgent: true, canEditDraft: true, canManageTask: true };
const workspace = { workspaceName: 'Sample team', member: { ...owner, workspaceId: scope.workspaceId }, projects: [project] };
const board = { observedAt, cards: [{ id: 'design', title: 'Review design', assigneeMemberId: owner.id,
  memberRun: { runId: 'run', actorId: teammate.id, actorName: teammate.displayName,
    updatedAt: observedAt, state: 'running', stopRequestedAt: null } }], recentMemberRuns: [] };
const presence = [{ memberId: teammate.id, displayName: teammate.displayName, observedAt,
  view: 'board', cardId: 'design', editing: true }];

let cleanup: () => Promise<void>;
let mounted: ReturnType<typeof createRoot>;
afterEach(async () => { await cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

async function setup() {
  const api = {
    teamWorkspace: vi.fn().mockResolvedValue(workspace),
    teamBoard: vi.fn().mockResolvedValue(board),
    teamProjectMembers: vi.fn().mockResolvedValue([owner, teammate]),
    teamProjectPresence: vi.fn().mockResolvedValue(presence),
    teamManagerSettings: vi.fn().mockResolvedValue({ workspaceId: scope.workspaceId, revision: 1, initiative: 'attentive' }),
    teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [], hasMore: false }),
    teamActiveMemberRuns: vi.fn().mockResolvedValue({ observedAt, runs: [], truncated: false }),
    teamAgentSetup: vi.fn().mockResolvedValue({ kind: 'unset', canManage: true, revision: 0, ready: false }),
    pendingTeamJoin: vi.fn().mockResolvedValue(null),
    ownedTeamWorkspaces: vi.fn().mockResolvedValue([]),
    cloudAccountOrigin: vi.fn().mockResolvedValue('https://service.example.org'),
    teamConnections: vi.fn().mockResolvedValue([]),
    teamInvitations: vi.fn().mockResolvedValue([]),
    inviteHostedMember: vi.fn(),
    connectCloudAccount: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = mounted = createRoot(host);
  const missing = !HTMLDialogElement.prototype.showModal;
  if (missing) {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  }
  cleanup = async () => {
    await act(async () => root.unmount()); host.remove();
    if (missing) {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
    }
  };
  const open = vi.fn();
  const render = (extra: object = {}) => act(async () => root.render(<TeamWorkspaceView {...scope} onOpenCard={open} {...extra} />));
  await render();
  const click = (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
  const refresh = () => click('.team-members-controls [aria-label="Mitglieder aktualisieren"]');
  return { api, host, click, refresh, open, render };
}

const poll = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });

it('rechecks the selected project and member in the direct team invitation dialog', async () => {
  const { click, host, api } = await setup();
  await click('.team-workspace-header-actions .primary-button');
  const create = 'dialog .team-workspace-invite button.primary-button';
  expect(host.querySelector<HTMLButtonElement>(create)?.disabled).toBe(false);
  api.teamWorkspace.mockResolvedValueOnce({ ...workspace, member: { ...workspace.member, id: 'other' } });
  await click(create);
  expect(api.inviteHostedMember).not.toHaveBeenCalled();
  expect(host.querySelector('.team-workspace-invitation')).toBeNull();
  expect(host.querySelector('dialog [role=alert]')).not.toBeNull();
});

it('reads the members again after the invitation window closes, since people can get access there', async () => {
  const { click, api } = await setup();
  await click('.team-workspace-header-actions .primary-button');
  const reads = api.teamProjectMembers.mock.calls.length;
  await click('dialog [aria-label="Schließen"]');
  expect(api.teamProjectMembers.mock.calls.length).toBe(reads + 1);
});

it('keeps only the independent join form through repeated denied reads and clears it on a membership switch', async () => {
  const { host, api, click } = await setup();
  await click('.team-add-access');
  await click('[aria-label="Mit Konto anmelden"]');
  const username = host.querySelector<HTMLInputElement>('dialog input[name=username]')!;
  const password = host.querySelector<HTMLInputElement>('dialog input[type=password]')!;
  username.value = 'ReturningMember';
  password.value = crypto.randomUUID();
  api.teamWorkspace.mockRejectedValue(new Error('Team access was revoked or is unavailable.'));
  await poll();
  await poll();
  expect(host.querySelector('dialog input[name=username]')).toBe(username);
  expect(username.value).toBe('ReturningMember');
  expect(host.textContent).not.toContain('Bea');
  expect(host.textContent).not.toContain('Shared work');
  expect(host.querySelector('.team-work-area-switch, .team-manage-access, .team-agent-setup')).toBeNull();
  api.teamWorkspace.mockResolvedValueOnce({ ...workspace, projects: [] });
  await poll();
  expect(host.querySelector('dialog input[name=username]')).toBe(username);
  expect(api.connectCloudAccount).not.toHaveBeenCalled();
  api.teamWorkspace.mockResolvedValueOnce({ ...workspace, member: teammate, projects: [] });
  await poll();
  expect(host.querySelector('dialog')).toBeNull();
  expect(password.value).toBe('');
});

it('dismisses the owner controls on denial and never reopens them on a later successful read', async () => {
  const { api, host, click } = await setup();
  expect(host.querySelector('.team-manage-access')?.textContent).toBe('Zugriff verwalten');
  await click('.team-manage-access');
  expect(host.querySelector('dialog h2')?.textContent).toBe('Zugriff verwalten');
  api.teamWorkspace.mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
  await poll();
  expect(host.querySelector('dialog, .team-manage-access, .team-member-actions')).toBeNull();
  expect(host.textContent).not.toContain('Bea');
  await poll();
  expect(host.querySelector('.team-manage-access')).not.toBeNull();
  expect(host.querySelector('dialog')).toBeNull();
});

it('keeps the existing project navigation and links a member report to the canonical card', async () => {
  const { host, click, open } = await setup();
  expect(host.querySelector('.team-workspace-header-actions .primary-button')?.textContent).toBe('Einladen');
  expect(host.querySelector('.team-workspace-switches select')).toBeNull();
  expect([...host.querySelectorAll('.team-work-area-switch button')].map((tab) => tab.getAttribute('data-area')))
    .toEqual(['members', 'discussion', 'manager']);
  const member = host.querySelector('.team-members-list > li:last-child')!;
  expect(member.querySelector('.team-member-evidence')?.textContent).toContain('Online · Board');
  expect(member.textContent).toContain('Entwurf gerade bearbeitet');
  expect(member.textContent).toContain('Letzte Kartenänderung:');
  expect(member.querySelector('.team-member-last-change-link')).toBeNull();
  expect(member.querySelector('.team-people-report')?.textContent).toContain('Läuft');
  await click('.team-people-report .team-member-card-link');
  expect(open).toHaveBeenCalledExactlyOnceWith('design');
  // The people come first. What is set up once stands below them.
  const below = host.querySelector('.team-people-setup')!;
  expect(below.textContent).toContain('Git-Ordner wählen');
  expect(member.compareDocumentPosition(below) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('polls presence only on Members and keeps a single roster interval across Manager and Discussion', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    const { host, api, click } = await setup();
    const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(api.teamProjectPresence).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: owner.id });
    await click('[data-area="manager"]');
    await tick();
    await tick();
    await click('[data-area="discussion"]');
    await tick();
    expect(api.teamProjectPresence).toHaveBeenCalledTimes(1);
    expect(api.teamProjectMembers).toHaveBeenCalledTimes(4);
    expect(api.teamWorkspace).toHaveBeenCalledTimes(4);
    expect(api.teamBoard).toHaveBeenCalledTimes(4);
    await click('[data-area="members"]');
    expect(api.teamProjectPresence).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('Online · Board');
    await tick();
    await tick();
    expect(api.teamProjectPresence).toHaveBeenCalledTimes(4);
    expect(api.teamProjectMembers).toHaveBeenCalledTimes(7);
  } finally { vi.useRealTimers(); }
});

it('ignores a delayed presence answer from the previous visit until a fresh snapshot is available', async () => {
  const { host, api, click } = await setup();
  let releasePrevious!: () => void;
  let releaseCurrent!: () => void;
  api.teamProjectPresence
    .mockReturnValueOnce(new Promise(resolve => { releasePrevious = () => resolve(presence); }))
    .mockReturnValueOnce(new Promise(resolve => { releaseCurrent = () => resolve([]); }));
  await poll();
  await click('[data-area="discussion"]');
  await click('[data-area="members"]');
  expect(host.textContent).toContain('Live-Status wird geladen');
  expect(host.textContent).not.toContain('Online · Board');
  await act(async () => { releasePrevious(); });
  expect(host.querySelector('.team-online-count')).toBeNull();
  expect(host.textContent).not.toContain('Entwurf gerade bearbeitet');
  await act(async () => { releaseCurrent(); });
  expect(host.querySelector('.team-online-count')?.textContent).toBe('0 online');
  expect(api.teamProjectPresence).toHaveBeenCalledTimes(3);
});

it('immediately clears people and controls if the authenticated viewer changes before a delayed roster read', async () => {
  const { host, api, refresh } = await setup();
  expect(host.querySelector('.team-agent-start')).not.toBeNull();
  const viewer = { ...owner, id: 'other', displayName: 'Noa', role: 'viewer', projectAccess: 'read',
    canStartAgent: false, canManageTask: false, canEditDraft: false };
  api.teamWorkspace.mockResolvedValue({ ...workspace, member: viewer, projects: [{ ...project, canStartAgent: false }] });
  let release!: () => void;
  api.teamProjectMembers.mockReturnValue(new Promise((resolve) => { release = () => resolve([viewer]); }));
  await refresh();
  expect(host.textContent).not.toContain('Bea');
  expect(host.querySelector('.team-agent-start, .team-member-actions, .team-agent-setup, .team-people-report')).toBeNull();
  expect(host.querySelector('.team-workspace-header-actions .primary-button')).toBeNull();
  await act(async () => release());
  expect(host.textContent).toContain('Noa');
  expect(host.textContent).not.toContain('Review design');
  expect(host.querySelector('.team-online-count')?.textContent).toBe('0 online');
});

it('passes what the service can enforce to the role change and tells planners and paused members apart', async () => {
  const { host, api, refresh } = await setup();
  const roles = () => [...host.querySelectorAll<HTMLOptionElement>('.team-member-role-control option')].map(item => item.value);
  expect(roles()).not.toContain('planner');
  api.teamWorkspace.mockResolvedValue({ ...workspace, planningRole: true, githubInvites: true });
  await refresh();
  expect(roles()).toContain('planner');
  const select = host.querySelector<HTMLSelectElement>('.team-member-role-control select')!;
  await act(async () => { select.value = 'editor'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(host.querySelector('.team-member-role-control')?.textContent).toContain('Bea hat noch kein GitHub-Konto bestätigt');
  const own = { ...teammate, canStartAgent: false };
  const closed = { ...project, canStartAgent: false, canManageTask: false };
  api.teamWorkspace.mockResolvedValue({ ...workspace, member: { ...own, workspaceId: scope.workspaceId }, projects: [closed] });
  for (const [state, text] of [[{ planningOnly: true }, 'Du kannst mitplanen'], [{ codePaused: true }, 'Deine Codeaktionen pausieren'],
    [{}, 'Um hier eigene Agenten zu starten, brauchst du eine Freigabe.']] as const) {
    api.teamProjectMembers.mockResolvedValue([owner, { ...own, ...state }]);
    await refresh();
    expect(host.querySelector('.team-agent-request')?.textContent).toContain(text);
    expect(host.querySelector('.team-people-setup')).toBeNull();
  }
});

it('asks the owner, and prepares a chat message where the team server cannot take the request', async () => {
  const { host, api, render, click } = await setup();
  const own = { ...teammate, canStartAgent: false };
  api.teamWorkspace.mockResolvedValue({ ...workspace, member: { ...own, workspaceId: scope.workspaceId }, projects: [{ ...project, canStartAgent: false, canManageTask: false }] });
  api.teamProjectMembers.mockResolvedValue([owner, own]);
  const discuss = vi.fn(), changeAgentRequest = vi.fn().mockResolvedValueOnce({ request: null }).mockRejectedValue(new Error('Bitte den Teamserver aktualisieren.'));
  Object.assign(window.studio, { changeAgentRequest });
  await render({ onOpenDiscussion: discuss });
  await poll();
  await click('.team-agent-request button');
  expect(changeAgentRequest).toHaveBeenCalledExactlyOnceWith({ ...scope, action: 'ask', memberId: own.id });
  expect(discuss).not.toHaveBeenCalled();
  await click('.team-agent-request button');
  expect(discuss).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...scope, topicCardId: null, draft: expect.stringMatching(/^@Ada Gibst du mir bitte frei/) }));
  expect(host.querySelector('.team-agent-request button')!.textContent).toBe('Freigabe anfragen');
});

it('lets a failed roster refresh recover without retaining removed members or inventing offline status', async () => {
  const { host, api, refresh } = await setup();
  api.teamProjectMembers.mockRejectedValueOnce(new Error('Coordinator is unavailable.')).mockResolvedValue([owner]);
  await refresh();
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Mitgliederliste nicht erreichbar');
  expect(host.textContent).not.toContain('Bea');
  expect(host.querySelector('.team-online-count, .team-agent-start, .team-member-evidence')).toBeNull();
  await refresh();
  expect(host.querySelector('[role=alert]')).toBeNull();
  expect([...host.querySelectorAll('.team-member-identity strong')].map((name) => name.textContent)).toEqual(['Ada']);
  expect(host.textContent).not.toMatch(/offline/i);
});

it('distinguishes a presence outage from a board outage and restores reports after reconnecting', async () => {
  const { host, api, refresh, render } = await setup();
  const onRefused = vi.fn();
  await render({ onRefused });
  api.teamProjectPresence.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await refresh();
  expect(host.textContent).toContain('Live-Status nicht erreichbar');
  expect(host.textContent).toContain('Agent · Läuft');
  expect(host.textContent).not.toContain('Entwurf gerade bearbeitet');
  for (const silence of ['Coordinator is unavailable.', 'Coordinator request failed (HTTP 502).', 'Coordinator request failed (HTTP 429).']) {
    api.teamBoard.mockRejectedValueOnce(new Error(silence));
    await refresh();
    expect(host.textContent, silence).toContain('Zustand ungewiss');
    expect(host.textContent).not.toContain('Agent · Läuft');
    await refresh();
    expect(host.textContent).toContain('Agent · Läuft');
  }
  expect(host.textContent).toContain('Entwurf gerade bearbeitet');
  // Only a refusal makes the app look whether the whole access is gone.
  expect(onRefused).not.toHaveBeenCalled();
  api.teamWorkspace.mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
  await refresh();
  expect(onRefused).toHaveBeenCalledOnce();
});

/** Mounts the page again, because some parts look only once whether the app offers their call. */
async function mountWith(offers: object, extra: object = {}) {
  const view = await setup();
  await act(async () => mounted.render(null));
  Object.assign(view.api, offers);
  await view.render(extra);
  return view;
}
const type = (field: Element | null, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
  field!.dispatchEvent(new Event('input', { bubbles: true }));
});

it.each(['teamWorkspace', 'teamBoard', 'teamProjectMembers'] as const)('keeps open editors and what was typed there while %s gets no answer', async read => {
  const profile = { projectId: scope.projectId, name: 'Shared work', picture: null, revision: 3 };
  const { api, host, click } = await mountWith({ teamProjectProfile: vi.fn().mockResolvedValue(profile),
    projectRepositories: vi.fn().mockResolvedValue({ owner: true, grants: [], repositories: [], local: {} }),
    teamGithubDeadlines: vi.fn().mockResolvedValue([{ memberId: teammate.id, displayName: 'Bea', role: 'developer', state: 'open' }]) });
  api.teamWorkspace.mockResolvedValue({ ...workspace, githubDeadlines: true });
  await poll();
  const about = () => document.querySelector<HTMLTextAreaElement>('.team-project-editor textarea[name=description]');
  const repository = () => host.querySelector<HTMLInputElement>('.repo-form input');
  await click('.project-repositories .repo-head .text-button');
  await type(repository(), 'team/code');
  await click('.github-deadlines-title');
  await click('.github-deadlines fieldset label:last-child input');
  await click('.team-project-profile .text-button');
  await type(about(), 'Half a description');
  const period = () => host.querySelector<HTMLInputElement>('.github-deadlines fieldset label:last-child input');
  const kept = () => {
    expect(about()?.value).toBe('Half a description');
    expect(repository()?.value).toBe('team/code');
    expect(period()?.checked).toBe(true);
  };
  kept();
  api[read].mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await poll();
  kept();
  await poll();
  kept();
  // Any other answer than silence hides it all, also one about the members that nobody can use.
  api[read].mockRejectedValueOnce(new Error(read === 'teamProjectMembers' ? 'Invalid team data' : 'Team access was revoked or is unavailable.'));
  await poll();
  expect(about()).toBeNull();
  expect(repository()).toBeNull();
  expect(host.querySelector('.github-deadlines')).toBeNull();
});

it('keeps the open planning of the project while the team server does not answer', async () => {
  // The planning stands here for an administrator whose team manager answers on the device of the owner.
  const idle = { status: 'idle', digest: 'first', cards: [{ id: 'design', title: 'Review design', column: 'To do', columnId: 'todo', priority: 'none', after: [] }],
    completed: 0, covered: 0, batches: 1, total: 2, excluded: { archived: 0, completed: 0, locked: 0 }, canApply: true, canPlan: true,
    agents: [{ id: 'planner', name: 'Planner', kind: 'claude', model: null }], preferredAgentId: 'planner', suggestions: [], unclassified: [] };
  const { api, click } = await mountWith({ projectPlanning: vi.fn().mockResolvedValue(idle),
    teamManagerSettings: vi.fn().mockResolvedValue({ workspaceId: scope.workspaceId, repliesSupported: false }),
    teamWorkspace: vi.fn().mockResolvedValue({ ...workspace, member: { ...workspace.member, role: 'admin' },
      projects: [{ ...project, canProposePlan: true, canAcceptPlan: true }] }) });
  await click('[data-area=manager]');
  await click('.pp-open');
  const goal = () => document.querySelector<HTMLTextAreaElement>('dialog textarea');
  await type(goal(), 'A quiet start screen');
  api.teamBoard.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await poll();
  expect(goal()?.value).toBe('A quiet start screen');
  await poll();
  expect(goal()?.value).toBe('A quiet start screen');
});

it.each(['activity', 'manager'] as const)('keeps the shared results open in the %s view while the team server does not answer', async place => {
  const pair = [board.cards[0]!, { ...board.cards[0]!, id: 'api', title: 'Build API' }].map(card => ({ ...card, memberRun: null, coordination: { id: 'pair', openQuestions: 0 } }));
  const group = { groupId: 'pair', revision: 1, state: 'blocked', locked: true, cardIds: ['design', 'api'], expectedCards: { design: 1, api: 1 },
    runs: ['design', 'api'].map(cardId => ({ cardId, runId: 'run-' + cardId, state: 'finished' })) };
  const { api, click } = await mountWith({ teamJointOverview: vi.fn(), teamBoard: vi.fn().mockResolvedValue({ ...board, columns: [], cards: pair }),
    teamManagerCoordination: vi.fn().mockResolvedValue({ ...scope, canManage: true, canAnalyze: false, groups: [group], proposals: [], truncated: false }) },
  place === 'activity' ? { area: 'activity' } : {});
  if (place === 'manager') await click('[data-area=manager]');
  await click('.joint-trigger');
  const sheet = document.querySelector('.joint-sheet');
  expect(sheet?.querySelectorAll('.joint-rows li')).toHaveLength(2);
  for (const read of ['teamWorkspace', 'teamBoard'] as const) {
    api[read].mockRejectedValueOnce(new Error('Coordinator request failed (HTTP 502).'));
    await poll();
    expect(document.querySelector('.joint-sheet'), read).toBe(sheet);
    await poll();
    expect(document.querySelector('.joint-sheet'), read).toBe(sheet);
  }
  api.teamWorkspace.mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
  await poll();
  expect(document.querySelector('.joint-sheet')).toBeNull();
});

it('keeps an agreement prepared from a hint in the activity view while only the list of members gets no answer', async () => {
  vi.useFakeTimers({ now: Date.parse(observedAt) });
  const cards = [board.cards[0]!, { ...board.cards[0]!, id: 'api', title: 'Build API' }].map(card => ({ ...card, revision: 1, memberRun: null }));
  const hint = { cardIds: ['design', 'api'], expectedCards: { design: 1, api: 1 }, agreement: 'Use the same list.', reason: 'Gemeinsame Schnittstelle im Plan', source: 'evidence' };
  const { api, click } = await mountWith({ saveTeamCoordination: vi.fn(), teamBoard: vi.fn().mockResolvedValue({ ...board, columns: [], cards }),
    teamWorkspace: vi.fn().mockResolvedValue({ ...workspace, projects: [{ ...project, canAcceptPlan: true }] }),
    teamManagerCoordination: vi.fn().mockResolvedValue({ ...scope, canManage: true, canAnalyze: false, groups: [], proposals: [hint], truncated: false }) }, { area: 'activity' });
  const text = () => document.querySelector<HTMLTextAreaElement>('.manager-agreement textarea');
  await click('.manager-signal-summary');
  await act(async () => document.querySelector<HTMLButtonElement>('.manager-signal-review')!.click());
  await type(text(), 'Both keep to the shared list.');
  for (const members of [undefined, [{ ...owner, roleRevision: 1 }, teammate]]) {
    const asked = api.teamProjectMembers.mock.calls.length;
    if (members) api.teamProjectMembers.mockResolvedValue(members);
    else api.teamProjectMembers.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(api.teamProjectMembers.mock.calls.length).toBeGreaterThan(asked);
    // A changed role still starts over.
    expect(text()?.value).toBe(members ? undefined : 'Both keep to the shared list.');
  }
});

it('gives a planning-only member an open activity view and no way into results they cannot see', async () => {
  const planner = { ...teammate, workspaceId: scope.workspaceId, canStartAgent: false, planningOnly: true };
  const linked = { ...board, columns: [], cards: [board.cards[0]!, { ...board.cards[0]!, id: 'api', title: 'Build API', memberRun: null }]
    .map(card => ({ ...card, coordination: { id: 'pair', openQuestions: 0 } })) };
  const { api, host, click } = await setup();
  const guarded = { teamJointOverview: vi.fn(),
    reviewBaseHistory: vi.fn().mockRejectedValue(new Error('Team action is not permitted for this project.')),
    teamManagerCoordination: vi.fn().mockResolvedValue({ ...scope, canManage: false, canAnalyze: false, groups: [], proposals: [], truncated: false }) };
  Object.assign(api, guarded);
  api.teamWorkspace.mockResolvedValue({ ...workspace, member: planner, projects: [{ ...project, canStartAgent: false, canManageTask: false, canReadCode: false }] });
  api.teamProjectMembers.mockResolvedValue([owner, { ...teammate, canStartAgent: false, planningOnly: true }]);
  api.teamBoard.mockResolvedValue(linked);
  await poll();
  await click('[data-area=manager]');
  expect(host.querySelector('.joint-trigger')).toBeNull();
  await act(async () => mounted.render(<TeamWorkspaceView {...scope} area="activity" onOpenCard={vi.fn()} />));
  await poll();
  expect(host.querySelector('.team-project-activity')).not.toBeNull();
  expect(host.textContent).not.toContain('Projektzugriff nicht bestätigt');
  expect(host.querySelector('.joint-trigger')).toBeNull();
  for (const call of [guarded.teamJointOverview, guarded.reviewBaseHistory]) expect(call).not.toHaveBeenCalled();
});

it('offers dates for GitHub only to an owner whose service enforces them', async () => {
  const { api, host } = await setup();
  const teamGithubDeadlines = vi.fn().mockResolvedValue([{ memberId: teammate.id, displayName: 'Bea', role: 'developer', state: 'open' }]);
  Object.assign(api, { teamGithubDeadlines });
  await poll();
  expect(host.querySelector('.github-deadlines')).toBeNull();
  api.teamWorkspace.mockResolvedValue({ ...workspace, githubDeadlines: true });
  await poll();
  expect(host.querySelector('.github-deadlines')!.textContent).toContain('1 ohne Frist');
  expect(teamGithubDeadlines).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'team', expectedMemberId: 'a' });
  api.teamWorkspace.mockResolvedValue({ ...workspace, githubDeadlines: true, member: { ...teammate, workspaceId: scope.workspaceId } });
  await poll();
  await poll();
  expect(host.querySelector('.github-deadlines')).toBeNull();
  expect(teamGithubDeadlines).toHaveBeenCalledOnce();
});

it('shows the providers of everybody but lets a person decide only about the own ones', async () => {
  const { api, host, refresh } = await setup();
  // An older team server sends no providers. Then nobody is asked to decide anything.
  expect(host.querySelector('.team-providers')).toBeNull();
  const set = { kind: 'codex', setUpAt: observedAt, usedAt: null };
  api.teamProjectMembers.mockResolvedValue([{ ...owner, providers: [set] }, { ...teammate, providers: [] }]);
  await refresh();
  const [own, other] = [...host.querySelectorAll('.team-members-list > li')];
  expect(own!.querySelector('.team-providers')!.textContent).toContain('Codexeingerichtet');
  expect(own!.querySelector('.team-providers button')).not.toBeNull();
  expect(other!.querySelector('.team-providers')!.textContent).toBe('Anbieter nicht bekannt');
  expect(other!.querySelector('.team-providers button')).toBeNull();
});
