// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamWorkspaceView } from '../../src/renderer/components/TeamWorkspaceView';

vi.mock('../../src/renderer/components/TeamManagerActivity', () => ({ TeamManagerActivity: () => null }));
vi.mock('../../src/renderer/components/RemoteTeamBoardView', () => ({ RemoteTeamBoardView: () => null }));

async function load(mode: 'owner' | 'server' | 'restricted' | 'unsupported' | 'deputy', viaAgents = false) {
  const scope = { workspaceId: 'ws', projectId: 'game' };
  const origin = 'https://service.example.org';
  const owner = {id: 'owner', workspaceId:scope.workspaceId, revokedAt:null, displayName: 'Ada', role: mode === 'deputy' ? 'admin' : 'owner', projectAccess: 'edit', roleRevision: 1,
    canStartAgent: mode !== 'restricted', canManageTask: true, canEditDraft: true, lastCardChangeAt: null, colorRevision: 0 };
  const project = {id: 'game', name: 'Spiel', canAcceptPlan: true, canStartAgent: true, canManageTask: true, canEditDraft: true};
  const cards = ['Shop','Inventar'].map(id => ({ id, title:id, revision:1, columnId:'a', memberRun:null }));
  const desk = { ...scope, memberId:owner.id, revision:1, agentId: null, profiles:[], attempts:0, limit:5 };
  const assignment = { id: 'key', ownerId: 'original', ownerName: 'Jana', deputyId: owner.id, deputyName: 'Ada',
    expiresAt: Date.now() + 86_400_000, active: false };
  let contract = { ...scope, memberId: owner.id, revision: 1, assignment, acceptedHere: false };
  const service = {
    teamManagerDeputy: vi.fn(async () => mode === 'deputy' ? contract : { ...contract, revision: 0, assignment: null }),
    changeTeamManagerDeputy: vi.fn(async () => {
      contract = { ...contract, revision: 2, assignment: { ...assignment, active: true }, acceptedHere: true };
      return contract;
    }),
    listTeamProjectMessages: vi.fn().mockResolvedValue([{ id: 'm', projectId: scope.projectId, topicCardId: null,
      mutationId: 'original', body: 'Wie planen wir den Hafen?', authorId: 'mate', authorName: 'Jo', createdAt: '2026-03-01T10:00:00Z' }]),
    listTeamTopicMutes: vi.fn().mockResolvedValue([]), listTeamManagerReplies: vi.fn().mockResolvedValue([]),
    pendingTeamProjectMessages: vi.fn().mockResolvedValue([]), postTeamProjectMessage: vi.fn(),
    teamWorkspace: vi.fn().mockResolvedValue({ workspaceName:'Atelier', member:owner, projects:[project] }),
    teamProjectMembers: vi.fn().mockResolvedValue([owner]),
    teamBoard: vi.fn().mockResolvedValue({observedAt:'2026-03-01T10:00:00Z',cards,columns:[],projectPauseState:'active',recentMemberRuns:[]}),
    teamAgentSetup: vi.fn().mockResolvedValue({kind:'unset',canManage:true,revision:0,ready:false}),
    teamProjectPresence: vi.fn().mockResolvedValue([]),
    cloudAccountOrigin: vi.fn().mockResolvedValue(origin),
    teamConnections: vi.fn().mockResolvedValue([{...scope,role:owner.role,memberId:owner.id,coordinatorUrl:origin+'/cloud'}]),
    supportsDeviceManager: () => mode !== 'unsupported',
    teamManagerSettings: vi.fn().mockResolvedValue({...scope,repliesSupported:mode==='server'}),
    deviceManagerSettings: vi.fn().mockResolvedValue({ ...desk, ...(mode === 'deputy'
      ? { deputy: { ...assignment, active: true }, assignmentRevision: 2 } : {}), agentId: 'planner',
      profiles: [{ id: 'planner', name: 'Lou', kind: 'codex', role: 'design' }, { id: 'layout', name: 'Layout', kind: 'codex', role: 'design' },
        { id: 'layout-b', name: 'Layout B', kind: 'codex', role: 'design' },
        { id: 'review', name: 'Review', kind: 'codex', role: 'review' }] }),
    reviewSkills: vi.fn().mockResolvedValue({ revision: 0, active: [] }),
    teamCoordination: vi.fn().mockResolvedValue({ ...scope, cardId: 'Shop', canManage: true, group: {
      id: 'group', revision: 1, cards: cards.map(c => ({ ...c, active: true })), agreement: 'Private agreement',
      messages: [
        { id: 'q', cardId: 'Shop', runId: 'requester', kind: 'question', text: 'Welche Menge?', createdAt: '2026-03-01T10:00:00Z' },
        { id: 'a', cardId: 'Inventar', runId: 'provider', kind: 'answer', replyTo: 'q', text: 'Sieben',
          createdAt: '2026-03-01T10:01:00Z', fetchedAt: '2026-03-01T10:02:00Z' },
        { id: 'q2', cardId: 'Inventar', runId: 'provider', kind: 'question', text: 'Offene Frage aus dem Lauf', createdAt: '2026-03-01T10:03:00Z' },
      ],
    } }),
    previewDeviceManager: vi.fn().mockRejectedValue(new Error('DEVICE_MANAGER_CHANGED')),
    teamManagerCoordination: vi.fn().mockResolvedValue({...scope,canManage:true,canAnalyze:false,groups:[],proposals:[{
      cardIds: ['Shop','Inventar'], expectedCards: {Shop:1,Inventar:1}, agreement:'Beide Karten verwenden die Artikel-ID.',
      reason:'Gleiche Schnittstelle', source:'evidence',
    }]}),
    saveTeamCoordination: vi.fn(),
  };
  vi.stubGlobal('studio',service);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const confirm = vi.fn(() => false);
  vi.stubGlobal('confirm',confirm);
  let guard: (() => boolean) | null = null;
  const register = (fn: () => boolean) => { guard = fn; return () => { guard = null; }; };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.unstubAllGlobals();
  });
  const click = (sel: string) => act(async () => host.querySelector<HTMLButtonElement>(sel)!.click());
  const openCard = vi.fn();
  if (viaAgents) {
    Object.assign(service, {
      projects: async () => [], agents: async () => [], pendingTeamJoin: async () => null,
      projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
      ownedTeamWorkspaces: async () => [], teamMemberRunEvents: async () => ({ events: [], hasMore: false }),
      personalAccount: async () => null, setTeamProjectPresence: async () => [], agentQuestionDecisionCount: async () => 0,
      reviewInboxItems: async () => ({ items: [], hasMore: false }),
      onSessionEvent: () => () => undefined, onBrowserSearchShortcut: () => () => undefined,
    });
    const { App } = await import('../../src/renderer/App');
    await act(async () => root.render(<App />));
    await click('.header-tools summary');
    await click('.header-tools-list button[aria-label="Agenten"]');
    await act(async () => { await import('../../src/renderer/components/SharedAgentView'); });
  } else {
    await act(async () => root.render(<TeamWorkspaceView {...scope} onSignedOut={vi.fn()} onOpenCard={openCard} registerLeaveGuard={register}/>));
    await click('[data-area=manager]');
  }
  return { host, service, click, confirm, openCard, leave: () => guard?.() ?? true };
}

it.each(['restricted','server','unsupported'] as const)('leaves the existing manager available for %s', async mode => {
  const {host,service} = await load(mode);
  expect(host.querySelector('.device-manager')).toBeNull();
  expect(service.deviceManagerSettings).not.toHaveBeenCalled();
  expect(host.querySelector('.team-manager-settings')).not.toBeNull();
});

it('opens the same team manager directly from Agents and waits for separate acceptance on this device', async () => {
  const { host, service, click } = await load('deputy', true);
  const entry = [...host.querySelectorAll<HTMLButtonElement>('.agent-overview button')]
    .find(button => button.textContent?.trim() === 'Zum Team-Manager');
  expect(entry).toBeTruthy();
  await act(async () => { entry!.click(); await vi.dynamicImportSettled(); });
  expect(host.querySelector('[data-area=manager]')?.getAttribute('aria-current')).toBe('page');
  expect(host.querySelector('.manager-deputy')?.textContent).toContain('Ada als Vertretung für Jana');
  expect(service.deviceManagerSettings).not.toHaveBeenCalled();
  expect(service.changeTeamManagerDeputy).not.toHaveBeenCalled();
  expect(service.reviewSkills).not.toHaveBeenCalled();
  await click('.manager-deputy .secondary-button');
  expect(service.changeTeamManagerDeputy).toHaveBeenCalledExactlyOnceWith({ memberId: 'owner', projectId: 'game',
    workspaceId: 'ws', expectedRevision: 1, action: 'accept', assignmentId: 'key' });
  expect(host.querySelector('.device-manager-card')?.textContent).toContain('Ada vertritt Jana');
  await click('.header-tools summary');
  await click('.header-tools-list button[aria-label="Agenten"]');
  expect(service.reviewSkills).toHaveBeenCalledExactlyOnceWith({ action: 'list', assignmentId: 'key', assignmentRevision: 2,
    projectId: 'game', team: { workspaceId: 'ws', expectedMemberId: 'owner' } });
  expect(host.querySelector('.review-skills')?.textContent).toContain('während dieser Vertretung');
  await click('.review-skills h3 button');
  expect(host.querySelectorAll('.review-skill-roles button')).toHaveLength(2);
  const activeRole = () => host.querySelector<HTMLSelectElement>('.review-skill-profile select')!;
  expect([...activeRole().options].map(option => option.value)).toEqual(['', 'layout', 'layout-b']);
  expect(activeRole().value).toBe('');
  expect(service.reviewSkills).toHaveBeenCalledTimes(1);
  service.reviewSkills.mockResolvedValueOnce({ revision: 1, active: [], reviewers: { design: 'layout-b' } });
  await act(async () => {
    activeRole().value = 'layout-b';
    activeRole().dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(activeRole().value).toBe('layout-b');
  expect(service.reviewSkills).toHaveBeenLastCalledWith({ action: 'reviewer', role: 'design', agentId: 'layout-b',
    assignmentId: 'key', assignmentRevision: 2, projectId: 'game', team: { workspaceId: 'ws', expectedMemberId: 'owner' },
    revision: 0, managerId: 'planner', managerRevision: 1 });
  await click('.review-skill-roles button:nth-child(2)');
  expect(activeRole().value).toBe('review');
  expect(service.reviewSkills).toHaveBeenCalledTimes(2);
  const pin = host.querySelector<HTMLButtonElement>('.review-skill-profile button')!;
  expect(pin.textContent).toBe('Dieses Profil fest auswählen');
  service.reviewSkills.mockResolvedValueOnce({ revision: 2, active: [], reviewers: { design: 'layout-b', disclosure: 'review' } });
  await act(async () => pin.click());
  expect(service.reviewSkills).toHaveBeenLastCalledWith({ action: 'reviewer', role: 'disclosure', agentId: 'review',
    assignmentId: 'key', assignmentRevision: 2, projectId: 'game', team: { workspaceId: 'ws', expectedMemberId: 'owner' },
    revision: 1, managerId: 'planner', managerRevision: 1 });
  expect(host.querySelector('.review-skill-profile button')).toBeNull();
  expect(service.previewDeviceManager).not.toHaveBeenCalled();
  service.teamManagerDeputy.mockRejectedValue(new Error('withdrawn'));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.querySelector('.review-skills, .device-manager')).toBeNull();
});

it('opens the exact run from the manager follow-up and discards the question view without a team post', async () => {
  const { host, service, click } = await load('owner');
  const read = vi.fn(async () => ({ events: [], hasMore: false }));
  const followup = vi.fn(async (cmd: import('../../src/shared/manager-followup').FollowupRequest) =>
    cmd.action === 'inspect' ? { ...cmd, managerId: 'planner', managerRevision: 1, attempts: 0, limit: 5, automaticAttempts: 0,
      profiles: [{ role: 'design', name: 'Layout B', kind: 'codex', criteria: [] }], opinions: [],
      offers: [{ role: 'design', cardId: 'Shop', title: 'Shop', revision: 1, sequence: 14, focus: 'legibility',
        trigger: 'label', occurredAt: '2026-03-01T10:00:00Z', runId: 'exact-run', approval: 'one' }] } : null);
  Object.assign(service, { teamMemberRunEvents: read, teamCardRunEvents: read, deviceManagerFollowup: followup });
  await click('[data-area=members]');
  await click('[data-area=manager]');
  await click('.manager-followups button');
  await click('.manager-followups article .text-button');
  expect(host.querySelector('[data-area=discussion]')?.getAttribute('aria-current')).toBe('page');
  expect(read).toHaveBeenCalledWith({ workspaceId: 'ws', projectId: 'game', expectedMemberId: 'owner',
    cardId: 'Shop', runId: 'exact-run' });
  expect(followup.mock.calls.map(([input]) => input.action)).toEqual(['inspect', 'stop']);
  expect(host.querySelector('.manager-followups')).toBeNull();
  expect(service.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('shows who represents whom in the project and private chat and clears access on withdrawal', async () => {
  const { host, service, click } = await load('deputy');
  expect(host.querySelector('.manager-deputy')?.textContent).toContain('Ada als Vertretung für Jana');
  expect(host.querySelector('.device-manager')).toBeNull();
  expect(service.deviceManagerSettings).not.toHaveBeenCalled();
  await click('.manager-deputy .secondary-button');
  expect(service.changeTeamManagerDeputy).toHaveBeenCalledExactlyOnceWith({ memberId: 'owner', projectId: 'game',
    workspaceId: 'ws', expectedRevision: 1, action: 'accept', assignmentId: 'key' });
  expect(host.querySelector('.device-manager')?.textContent).toContain('Ada vertritt Jana');
  await click('[data-area=discussion]');
  expect(host.querySelector('.team-discussion-manager')?.textContent).toContain('Ada vertritt Jana');
  await click('.team-manager-ask-link');
  expect(host.querySelector('.manager-in-chat')?.textContent).toContain('Ada vertritt Jana');
  expect(service.postTeamProjectMessage).not.toHaveBeenCalled();
  service.teamManagerDeputy.mockRejectedValueOnce(new Error('withdrawn'));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.querySelector('.manager-in-chat')).toBeNull();
  expect(host.querySelector('.team-manager-ask-link')).toBeNull();
});

it('guards an unsaved agreement during navigation and keeps its text while offline until access actually ends', async () => {
  const {host,service,click,leave,confirm} = await load('owner');
  expect(host.querySelector('.device-manager')).not.toBeNull();
  await click('.manager-items .secondary-button');
  const input = host.querySelector<HTMLTextAreaElement>('.manager-agreement textarea')!;
  expect(input.value).toContain('Artikel-ID');
  expect(leave()).toBe(false);
  await click('[data-area=members]');
  expect(confirm).toHaveBeenCalledTimes(2);
  for (const read of ['teamBoard', 'teamWorkspace', 'teamProjectMembers'] as const) {
    service[read].mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(host.querySelector('.manager-agreement textarea') === input, read).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('.manager-agreement [type=submit]')?.disabled, read).toBe(true);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(host.querySelector('.manager-agreement textarea') === input, read).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('.manager-agreement [type=submit]')?.disabled, read).toBe(false);
  }
  service.teamWorkspace.mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.querySelector('.manager-agreement')).toBeNull();
  expect(leave()).toBe(true);
  expect(service.saveTeamCoordination).not.toHaveBeenCalled();
});

it('starts the manager over when the own role changed', async () => {
  const {host,service,click} = await load('owner');
  await click('.manager-items .secondary-button');
  const [self] = await service.teamProjectMembers();
  service.teamProjectMembers.mockResolvedValue([{ ...self, roleRevision: 2 }]);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.querySelector('.device-manager')).not.toBeNull();
  expect(host.querySelector('.manager-agreement')).toBeNull();
});

it('opens help from the current card without forwarding coordination messages or generating an answer-fetch receipt', async () => {
  const { host, service, click } = await load('owner');
  await click('[data-area=discussion]');
  await click('.team-discussion-start');
  await click('.team-discussion-picker button[title=Shop]');
  expect(service.teamCoordination).toHaveBeenCalledWith({ workspaceId: 'ws', projectId: 'game', cardId: 'Shop', expectedMemberId: 'owner' });
  expect(host.textContent).toContain('Vom fragenden Lauf abgerufen');
  expect(host.textContent).toContain('Offene Frage aus dem Lauf');
  expect(host.querySelector('.team-discussion-coordination .team-coordination-actions')).toBeNull();
  const help = [...host.querySelectorAll<HTMLButtonElement>('.team-discussion-coordination button')].find(item =>
    item.textContent?.includes('Blockade privat'))!;
  await act(async () => help.click());
  expect(host.querySelector('textarea')?.value).not.toContain('Offene Frage aus dem Lauf');
  const preview = [...host.querySelectorAll<HTMLButtonElement>('.device-manager button')].find(item => item.textContent === 'Vorschau ansehen')!;
  await act(async () => preview.click());
  expect(service.previewDeviceManager).toHaveBeenCalledWith({ workspaceId: 'ws', projectId: 'game', memberId: 'owner',
    focus: { cardId: 'Shop', revision: 1 }, question: 'Was blockiert diese Karte und welche Klärung hilft als Nächstes?', descriptions: true });
  expect(service.postTeamProjectMessage).not.toHaveBeenCalled();
  expect(service.saveTeamCoordination).not.toHaveBeenCalled();
});

it('uses the same private profile and message action inside the team tab as in the project conversation', async () => {
  const { host, service, click } = await load('owner');
  await click('[data-area=discussion]');
  expect(host.querySelector('.team-discussion-manager')?.textContent).toContain('Lou');
  expect(host.querySelector('.team-discussion-manager button')?.textContent).toBe('Privat fragen');
  await click('.team-manager-ask-link');
  expect(host.querySelector<HTMLTextAreaElement>('.manager-in-chat textarea')?.value).toBe('Wie planen wir den Hafen?');
  await click('.manager-in-chat nav button');
  expect(host.querySelector('.manager-in-chat')).toBeNull();
  expect(host.querySelector<HTMLTextAreaElement>('#team-discussion-body')?.value).toBe('');
  expect(service.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('guards the paid private specialist answer before opening a run or leaving Team', async () => {
  const { host, service, click, confirm, leave } = await load('owner');
  const source = { role: 'design', cardId: 'Shop', title: 'Shop', revision: 1, sequence: 14, focus: 'legibility',
    trigger: 'label', occurredAt: '2026-03-01T10:00:00Z', runId: 'exact-run', approval: 'one' };
  const followup = vi.fn(async (cmd: import('../../src/shared/manager-followup').FollowupRequest) =>
    cmd.action === 'stop' ? null : { ...cmd, managerId: 'planner', managerRevision: 1, attempts: 1, limit: 5, automaticAttempts: 0,
      profiles: [{ role: 'design', name: 'Layout B', kind: 'codex', criteria: [] }],
      opinions: cmd.action === 'ask' ? [{ ...source, observation: 'Private observation', question: 'Private question', finishedAt: source.occurredAt }] : [],
      offers: cmd.action === 'inspect' ? [source] : [] });
  const read = vi.fn(async () => ({ events: [], hasMore: false }));
  Object.assign(service, { teamMemberRunEvents: read, teamCardRunEvents: read, deviceManagerFollowup: followup });
  await click('[data-area=members]');
  await click('[data-area=manager]');
  await click('.manager-followups button');
  await click('.manager-followups article .secondary-button');
  expect(leave()).toBe(false);
  expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('private Fachantworten'));
  await click('.manager-followups article .text-button');
  expect(host.textContent).toContain('Private observation');
  expect(read).not.toHaveBeenCalledWith(expect.objectContaining({ runId: 'exact-run' }));
  confirm.mockReturnValue(true);
  await click('.manager-followups article .text-button');
  expect(read).toHaveBeenCalledWith(expect.objectContaining({ runId: 'exact-run' }));
  expect(host.textContent).not.toContain('Private observation');
  expect(service.postTeamProjectMessage).not.toHaveBeenCalled();
});

const chatButton = '.topbar-actions .project-chat-launcher';
async function switchToTeam(host: HTMLElement) {
  const team = [...host.querySelectorAll<HTMLButtonElement>('.project-chat-scope button')]
    .find(button => button.textContent?.trim() === 'Team');
  expect(team).toBeTruthy();
  await act(async () => { team!.click(); await vi.dynamicImportSettled(); });
}
async function chooseManagerDestination(host: HTMLElement, value: string) {
  const routes = host.querySelector<HTMLSelectElement>('.project-chat-layer .manager-navigation')!;
  expect(routes).toBeTruthy();
  expect([...routes.options].map(item => item.value)).toContain(value);
  await act(async () => {
    routes.value = value;
    routes.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.dynamicImportSettled();
  });
}

it('uses one dialog from Team and the top bar and keeps the unsent public draft separate from a guarded manager draft', async () => {
  const { host, service, click, confirm } = await load('owner', true);
  const type = (selector: string, value: string) => act(async () => {
    const field = host.querySelector<HTMLTextAreaElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('nav[aria-label="Gemeinsames Projekt"] button[aria-label="Team"]');
  await act(async () => vi.dynamicImportSettled());
  await click('[data-area=discussion]');
  await act(async () => vi.dynamicImportSettled());
  expect(host.querySelectorAll('.team-project-discussion')).toHaveLength(1);
  expect(host.querySelector('[data-area=members][aria-current=page]')).toBeTruthy();
  const composer = '.project-chat-layer #team-discussion-body';
  await type(composer, 'Ungesendeter Teamentwurf');
  await click('.project-chat-close');
  await click(chatButton);
  expect(host.querySelector<HTMLTextAreaElement>(composer)?.value).toBe('Ungesendeter Teamentwurf');
  await click('.project-chat-close');
  await click('[data-area=manager]');
  const privateField = '.team-workspace-content .device-manager textarea';
  await type(privateField, 'Persönliche Frage');
  await click('[data-area=discussion]');
  expect(confirm).toHaveBeenCalledOnce();
  expect(host.querySelector<HTMLTextAreaElement>(privateField)?.value).toBe('Persönliche Frage');
  expect(host.querySelector('[data-area=discussion][aria-expanded=false]')).toBeTruthy();
  confirm.mockReturnValue(true);
  await click('[data-area=discussion]');
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(host.querySelector(privateField)).toBeNull();
  expect(host.querySelectorAll('#team-discussion-body')).toHaveLength(1);
  expect(host.querySelector<HTMLTextAreaElement>(composer)?.value).toBe('Ungesendeter Teamentwurf');
  await click('.project-chat-close');
  expect(host.querySelector('[data-area=manager][aria-current=page]')).toBeTruthy();
  expect(host.querySelector(privateField)).toBeTruthy();
  expect(service.previewDeviceManager).not.toHaveBeenCalled();
  expect(service.postTeamProjectMessage).not.toHaveBeenCalled();
});

it.each([false, true])('opens handoffs from project chat and respects the project permission (delegated: %s)', async delegated => {
  const { host, service, click, confirm } = await load('owner', true);
  const delegation = { revision: 1, policy: { actions: ['handoff'], roles: ['design'], calls: 1, seconds: 30, repeats: 0 },
    recent: [], used: 0 };
  if (delegated) {
    const settings = await service.deviceManagerSettings();
    service.deviceManagerSettings.mockResolvedValue({ ...settings, delegation });
  }
  const followup = vi.fn(async (cmd: import('../../src/shared/manager-followup').FollowupRequest) => {
    const data = { ...cmd, managerId: 'planner', managerRevision: 1, limit: 5, attempts: 0, automaticAttempts: 0,
      ...(delegated && { delegation }),
      profiles: [{ role: 'design', name: 'Louise', kind: 'codex', criteria: [] }], offers: [], opinions: [] };
    if (cmd.action === 'inspect') return { ...data, ...(delegated && { approval: 'activation' }) };
    if (cmd.action === 'arm') return { ...data, window: { role: 'design', remaining: 1, permit: 'permit', expiresAt: Date.now() + 900_000 } };
    return null;
  });
  Object.assign(service, { deviceManagerFollowup: followup });
  await click(chatButton);
  await act(async () => vi.dynamicImportSettled());
  await switchToTeam(host);
  await click('.team-manager-ask-link');
  await chooseManagerDestination(host, 'handoffs');
  expect(host.querySelector('[data-area=manager]')?.getAttribute('aria-current')).toBe('page');
  expect(host.querySelector('.manager-in-chat')).toBeNull();
  expect(host.querySelectorAll('.device-manager-card')).toHaveLength(1);
  expect(followup.mock.calls.map(([cmd]) => cmd.action)).toEqual(['inspect']);
  const toggle = host.querySelector('.manager-followups button');
  expect(document.activeElement).toBe(toggle);
  if (!delegated) {
    expect(host.querySelector('.manager-followups select')).toBeNull();
    await click(chatButton);
    expect(confirm).not.toHaveBeenCalled();
    expect(followup.mock.calls.map(([cmd]) => cmd.action)).toEqual(['inspect', 'stop']);
    return;
  }
  await click('.manager-followups summary');
  const [role, count] = host.querySelectorAll<HTMLSelectElement>('.manager-followups select');
  expect([...role!.options].map(option => option.value)).toEqual(['', 'design']);
  expect([...count!.options].map(option => option.value)).toEqual(['', '1']);
  for (const [select, value] of [[role, 'design'], [count, '1']] as const) await act(async () => {
    select!.value = value;
    select!.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const enable = [...host.querySelectorAll<HTMLButtonElement>('.manager-followups button')].find(item => item.textContent === 'Für 15 Minuten aktivieren');
  await act(async () => enable!.click());
  expect(followup).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'arm', role: 'design', minutes: 15,
    attempts: 1, confirmed: true, approval: 'activation' }));
  await click(chatButton);
  expect(confirm).toHaveBeenCalledOnce();
  expect(followup.mock.calls.map(([cmd]) => cmd.action)).toEqual(['inspect', 'arm']);
  confirm.mockReturnValue(true);
  await click(chatButton);
  expect(followup.mock.calls.map(([cmd]) => cmd.action)).toEqual(['inspect', 'arm', 'stop']);
  expect(host.querySelector('.manager-followups')).toBeNull();
  await click('.team-manager-ask-link');
  expect(host.querySelectorAll('.manager-in-chat .device-manager')).toHaveLength(1);
  await click('.project-chat-close');
  expect(host.querySelector('.manager-in-chat')).toBeNull();
  expect(host.querySelector('.manager-followups button')?.getAttribute('aria-expanded')).toBe('false');
  expect(followup.mock.calls.map(([cmd]) => cmd.action)).toEqual(['inspect', 'arm', 'stop']);
  expect(service.previewDeviceManager).not.toHaveBeenCalled();
  expect(service.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('guards the private question on Escape, close, manage and a same-project shortcut', async () => {
  const { host, service, click, confirm } = await load('owner', true);
  await click(chatButton);
  await act(async () => vi.dynamicImportSettled());
  await switchToTeam(host);
  await click('.team-manager-ask-link');
  const field = host.querySelector<HTMLTextAreaElement>('.manager-in-chat textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Privater Entwurf');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })); });
  expect(host.querySelector('.project-chat-backdrop')).toBeNull();
  await click('.project-chat-close');
  await click('.manager-in-chat nav button:last-child');
  await chooseManagerDestination(host, 'calendar');
  expect(confirm).toHaveBeenCalledTimes(4);
  expect(host.querySelector('.manager-in-chat textarea')).toBe(field);
  expect(field.value).toBe('Privater Entwurf');
  confirm.mockReturnValue(true);
  await chooseManagerDestination(host, 'board');
  expect(host.querySelector('.manager-in-chat')).toBeNull();
  expect(service.previewDeviceManager).not.toHaveBeenCalled();
  expect(service.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('guards an in-flight default manager question and requests a stop only on confirmed exit', async () => {
  const { host, service, click, confirm, leave } = await load('owner');
  const stop = vi.fn(async () => undefined);
  const start = vi.fn(() => new Promise<unknown>(() => undefined));
  Object.assign(service, { startDeviceManager: start, stopDeviceManager: stop });
  service.previewDeviceManager.mockResolvedValueOnce({ ...await service.deviceManagerSettings(), approval: 'reviewed',
    question: 'Welche Karten hängen zusammen und was fehlt noch?', cards: [] });
  const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>('.device-manager button')]
    .find(item => item.textContent?.trim() === text)!;
  await act(async () => button('Vorschau ansehen').click());
  await act(async () => button('An den Agenten senden').click());
  expect(start).toHaveBeenCalledOnce();
  expect(leave()).toBe(false);
  await click('[data-area=members]');
  expect(stop).not.toHaveBeenCalled();
  expect(host.querySelector('.device-manager')).toBeTruthy();
  confirm.mockReturnValue(true);
  await click('[data-area=members]');
  expect(stop).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'ws', projectId: 'game', memberId: 'owner' });
  expect(service.postTeamProjectMessage).not.toHaveBeenCalled();
});

async function discussionQuestion() {
  const view = await load('owner');
  const { host, service, click } = view;
  const snapshot = await service.teamCoordination();
  const board = await service.teamBoard();
  board.observedAt = '2026-03-01T10:06:00Z';
  const cards = board.cards.map((row: { id: string }) => ({ ...row, coordination: { id: 'group', openQuestions: 1 },
    memberRun: row.id === 'Inventar' ? { runId: 'provider', actorId: 'owner', actorName: 'Ada', state: 'running',
      updatedAt: board.observedAt, stopRequestedAt: null } : null }));
  service.teamBoard.mockResolvedValue({ ...board, cards });
  service.teamCoordination.mockImplementation(async ({ cardId }: { cardId: string }) => structuredClone({ ...snapshot, cardId }));
  const start = vi.fn(async () => ({ workspaceId: 'ws', projectId: 'game', memberId: 'owner', attempts: 1, limit: 5,
    references: ['Inventar'], answer: 'Die Partnerkarte kennt die vereinbarte Menge.', proposals: [] }));
  const read = vi.fn();
  const post = vi.fn();
  Object.assign(service, { startDeviceManager: start, readTeamRunCoordination: read, postTeamCoordination: post });
  const settings = await service.deviceManagerSettings();
  service.previewDeviceManager.mockImplementation(async (request: { question: string; agentQuestion: { includeText: boolean } }) => ({
    ...settings, ...request, approval: 'verified', ...(request.agentQuestion.includeText ? { agentQuestionText: 'Offene Frage aus dem Lauf' } : {}),
    focusSources: [{ cardId: 'Inventar', revision: 1 }, { cardId: 'Shop', revision: 1 }],
    cards: [{ number: 1, title: 'Inventar', column: 'In Arbeit', linked: true, activity: 'Frage' },
      { number: 2, title: 'Shop', column: 'In Arbeit', linked: true, activity: 'Geplant' }] }));
  await click('[data-area=discussion]');
  await click('.team-discussion-start');
  await click('.team-discussion-picker button[title=Shop]');
  const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('.device-manager button')]
    .find(item => item.textContent?.trim() === label)!;
  const refresh = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  const quiet = () => {
    expect(read).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    expect(service.postTeamProjectMessage).not.toHaveBeenCalled();
    expect(service.saveTeamCoordination).not.toHaveBeenCalled();
  };
  return { ...view, snapshot, cards, start, button, refresh, quiet };
}

it('opens the actual asking card from its peer, shows a targeted preview and offers only safe navigation', async () => {
  const { host, service, click, openCard, button, start, quiet } = await discussionQuestion();
  expect(host.querySelectorAll('.agent-question-clarify')).toHaveLength(1);
  await click('.agent-question-clarify');
  expect(service.teamCoordination).toHaveBeenLastCalledWith({
    workspaceId: 'ws', projectId: 'game', cardId: 'Inventar', expectedMemberId: 'owner' });
  expect(host.querySelector('.manager-agent-question')?.textContent).toContain('Inventar');
  expect(host.querySelector('.manager-agent-question')?.textContent).toContain('Offene Frage aus dem Lauf');
  expect(host.querySelector('.manager-agent-question')?.textContent).not.toContain('Welche Menge?');
  expect(host.querySelector<HTMLTextAreaElement>('.manager-in-chat textarea')?.value).not.toContain('Offene Frage aus dem Lauf');
  const include = host.querySelector<HTMLInputElement>('.agent-question-controls input')!;
  expect(include.checked).toBe(false);
  expect(service.previewDeviceManager).not.toHaveBeenCalled();
  await act(async () => button('Vorschau ansehen').click());
  const first = service.previewDeviceManager.mock.calls[0]![0];
  expect(first).toMatchObject({ focus: { cardId: 'Inventar', revision: 1 }, agentQuestion: {
    topic: 'coordination', includeText: false, ref: { cardId: 'Inventar', cardRevision: 1, runId: 'provider',
      questionId: 'q2', groupId: 'group', revision: 1 } } });
  expect(JSON.stringify(first)).not.toContain('Offene Frage aus dem Lauf');
  expect(host.querySelector('.device-manager-preview')?.textContent).not.toContain('Offene Frage aus dem Lauf');
  expect(start).not.toHaveBeenCalled();
  await click('.device-manager-actions .text-button');
  const select = host.querySelector<HTMLSelectElement>('.agent-question-controls select')!;
  await act(async () => {
    select.value = 'disclosure';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click('.agent-question-controls input');
  await act(async () => button('Vorschau ansehen').click());
  expect(host.querySelector('.device-manager-preview')?.textContent).toContain('Offene Frage aus dem Lauf');
  expect(host.querySelector('.device-manager-preview')?.textContent).toContain('Kein eindeutiges separates Fachprofil');
  expect(start).not.toHaveBeenCalled();
  await act(async () => button('An den Agenten senden').click());
  expect(start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ confirmed: true, approval: 'verified',
    focus: first.focus, agentQuestion: { ...first.agentQuestion, topic: 'disclosure', includeText: true } }));
  expect(host.querySelector('.device-manager-answer')?.textContent).toContain('Partnerkarte');
  expect(host.querySelector('.manager-plan-action, .team-run-write, .team-manager-coordination')).toBeNull();
  expect(host.querySelector('.manager-in-chat')?.textContent).not.toContain('Antwort im Teamchat vorbereiten');
  await click('.manager-agent-question button');
  expect(openCard).toHaveBeenCalledWith('Shop');
  quiet();
});

it('returns from a private consultation to the exact original question and keeps the ordinary channel draft', async () => {
  const { host, click, quiet } = await discussionQuestion();
  const field = host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Separater Teamtext');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('.agent-question-clarify');
  expect(host.querySelector<HTMLTextAreaElement>('.manager-in-chat textarea')?.value).not.toContain('Separater Teamtext');
  await click('.manager-in-chat nav button');
  expect(host.querySelector<HTMLDetailsElement>('.team-discussion-coordination')?.open).toBe(true);
  expect(document.activeElement?.textContent).toContain('Offene Frage aus dem Lauf');
  expect(host.querySelector<HTMLTextAreaElement>('#team-discussion-body')?.value).toBe('Separater Teamtext');
  quiet();
});

it.each(['waiting', 'missed', 'fetched', 'unknown', 'ended', 'missing', 'changed', 'mute', 'stale', 'replacement'] as const)(
  'reports only verified coordination state and closes the old advisory preview on %s', async mode => {
    const { host, service, click, snapshot, button, refresh, quiet, start, cards } = await discussionQuestion();
    await click('.agent-question-clarify');
    await act(async () => button('Vorschau ansehen').click());
    expect(host.querySelector('.device-manager-preview')).toBeTruthy();
    const question = snapshot.group.messages[2]!;
    if (mode === 'ended' || mode === 'missed') question.askingRunEnded = true;
    if (mode === 'missing') snapshot.group.messages.pop();
    if (mode === 'changed') question.text = 'Neue Frage';
    if (mode === 'mute') service.listTeamTopicMutes.mockResolvedValue(['Inventar']);
    if (mode === 'stale') snapshot.group.stale = true;
    if (mode === 'replacement') cards[1]!.memberRun!.runId = 'new-run';
    if (['waiting', 'missed', 'fetched', 'unknown'].includes(mode)) snapshot.group.messages.push({
      id: 'a2', cardId: 'Shop', runId: 'peer', kind: 'answer', text: 'Vier', replyTo: 'q2',
      ...(mode === 'unknown' ? {} : { fetchedAt: mode === 'fetched' ? '2026-03-01T10:06:00Z' : null }),
      createdAt: '2026-03-01T10:05:00Z' });
    await refresh();
    expect(host.querySelector('.device-manager')).toBeNull();
    const text = host.querySelector('.manager-in-chat')!.textContent;
    if (mode === 'ended') expect(text).toContain('fragende Lauf ist beendet');
    else if (mode === 'waiting') expect(text).toContain('noch nicht belegt');
    else if (mode === 'missed') expect(text).toContain('Abruf der Antwort ist nicht belegt');
    else if (mode === 'fetched') expect(text).toContain('Die Umsetzung bleibt zu prüfen');
    else if (mode === 'unknown') expect(text).toContain('keinen Abrufstatus');
    else if (mode === 'replacement') expect(text).toContain('nicht mehr als aktuell bestätigt');
    else expect(text).not.toContain('Offene Frage aus dem Lauf');
    expect(start).not.toHaveBeenCalled();
    quiet();
  });

it('keeps the active public human reply draft isolated from both coordination shortcuts', async () => {
  const { host, service, click, quiet } = await discussionQuestion();
  const source = { id: 'public', projectId: 'game', topicCardId: 'Shop', authorId: 'mate', authorName: 'Jo',
    mutationId: 'client', body: '@Manager Aufgabe prüfen?', createdAt: '2026-03-01T10:00:00Z', managerAnswerId: null };
  const publish = vi.fn();
  Object.assign(service, { teamDiscussionPage: async () => ({ messages: [source], supportsManagerQuestions: true }),
    listTeamManagerQuestions: async () => ({ items: [{ source, topicTitle: 'Shop', sourceDigest: 'proof', answer: null }],
      full: false, hasMore: false }), answerTeamManagerQuestion: publish });
  await click('.team-discussion-refresh');
  await click('.team-owner-question .team-manager-ask-link');
  const input = host.querySelector<HTMLTextAreaElement>('.manager-question-answer textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'Menschlicher Entwurf');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(host.querySelector('.team-discussion-coordination .agent-question-clarify')).toBeNull();
  expect(host.querySelector('.team-discussion-coordination')?.textContent).not.toContain('Blockade privat');
  await click('[data-area=manager]');
  expect(host.querySelector('.manager-question-answer textarea')).toBe(input);
  expect(input.value).toBe('Menschlicher Entwurf');
  expect(publish).not.toHaveBeenCalled();
  expect(service.previewDeviceManager).not.toHaveBeenCalled();
  quiet();
});
