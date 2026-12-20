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
      profiles: [{ id: 'planner', name: 'Lou', role: 'design' }, { id: 'layout', name: 'Layout', role: 'design' },
        { id: 'layout-b', name: 'Layout B', role: 'design' },
        { id: 'review', name: 'Review', role: 'review' }] }),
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
    await click('nav[aria-label="Gemeinsames Projekt"] button[aria-label="Agenten"]');
    await act(async () => { await import('../../src/renderer/components/SharedAgentView'); });
  } else {
    await act(async () => root.render(<TeamWorkspaceView {...scope} onSignedOut={vi.fn()} registerLeaveGuard={register}/>));
    await click('[data-area=manager]');
  }
  return { host, service, click, confirm, leave: () => guard?.() ?? true };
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
  expect(host.querySelector('.device-manager')?.textContent).toContain('Ada vertritt Jana');
  await click('nav[aria-label="Gemeinsames Projekt"] button[aria-label="Agenten"]');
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
      profiles: [{ role: 'design', name: 'Layout B', criteria: [] }], opinions: [],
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
  service.teamBoard.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.querySelector('.manager-agreement textarea')).toBe(input);
  expect(host.querySelector<HTMLButtonElement>('.manager-agreement [type=submit]')?.disabled).toBe(true);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.querySelector('.manager-agreement textarea')).toBe(input);
  expect(host.querySelector<HTMLButtonElement>('.manager-agreement [type=submit]')?.disabled).toBe(false);
  service.teamWorkspace.mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.querySelector('.manager-agreement')).toBeNull();
  expect(leave()).toBe(true);
  expect(service.saveTeamCoordination).not.toHaveBeenCalled();
});

it('opens help from the current card without forwarding coordination messages or generating an answer-fetch receipt', async () => {
  const { host, service, click } = await load('owner');
  await click('[data-area=discussion]');
  const source = [...host.querySelectorAll<HTMLButtonElement>('.team-discussion-channels button')].find(item => item.title === 'Shop')!;
  await act(async () => source.click());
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
    focus: { cardId: 'Shop', revision: 1 }, question: 'Was blockiert diese Karte und welche Klärung hilft als Nächstes?' });
  expect(service.postTeamProjectMessage).not.toHaveBeenCalled();
  expect(service.saveTeamCoordination).not.toHaveBeenCalled();
});

it('uses the same private profile and message action inside the team tab as in the project conversation', async () => {
  const { host, service, click } = await load('owner');
  await click('[data-area=discussion]');
  expect(host.querySelector('.team-discussion-manager button')?.textContent).toContain('Lou privat fragen');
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
      profiles: [{ role: 'design', name: 'Layout B', criteria: [] }],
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

const chatButton = 'button[aria-label="Projektgespräch als Seitenleiste"]';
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

it('opens verified handoffs from project chat and ends an armed window before showing another manager', async () => {
  const { host, service, click, confirm } = await load('owner', true);
  const followup = vi.fn(async (cmd: import('../../src/shared/manager-followup').FollowupRequest) => {
    const data = { ...cmd, managerId: 'planner', managerRevision: 1, limit: 5, attempts: 0, automaticAttempts: 0,
      profiles: [{ role: 'design', name: 'Louise', criteria: [] }], offers: [], opinions: [] };
    if (cmd.action === 'inspect') return { ...data, approval: 'activation' };
    if (cmd.action === 'arm') return { ...data, window: { role: 'design', remaining: 1, permit: 'permit', expiresAt: Date.now() + 900_000 } };
    return null;
  });
  Object.assign(service, { deviceManagerFollowup: followup });
  await click(chatButton);
  await act(async () => vi.dynamicImportSettled());
  await click('.team-discussion-manager button');
  await chooseManagerDestination(host, 'handoffs');
  expect(host.querySelector('[data-area=manager]')?.getAttribute('aria-current')).toBe('page');
  expect(host.querySelector('.manager-in-chat')).toBeNull();
  expect(host.querySelectorAll('.device-manager')).toHaveLength(1);
  expect(followup.mock.calls.map(([cmd]) => cmd.action)).toEqual(['inspect']);
  const toggle = host.querySelector('.manager-followups button');
  expect(document.activeElement).toBe(toggle);
  const [role, count] = host.querySelectorAll<HTMLSelectElement>('.manager-followups select');
  for (const [select, value] of [[role, 'design'], [count, '1']] as const) await act(async () => {
    select!.value = value;
    select!.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const enable = [...host.querySelectorAll<HTMLButtonElement>('.manager-followups button')].find(item => item.textContent === 'Für 15 Minuten aktivieren');
  await act(async () => enable!.click());
  await click(chatButton);
  expect(confirm).toHaveBeenCalledOnce();
  expect(followup.mock.calls.map(([cmd]) => cmd.action)).toEqual(['inspect', 'arm']);
  confirm.mockReturnValue(true);
  await click(chatButton);
  expect(followup.mock.calls.map(([cmd]) => cmd.action)).toEqual(['inspect', 'arm', 'stop']);
  expect(host.querySelector('.manager-followups')).toBeNull();
  await click('.team-discussion-manager button');
  expect(host.querySelectorAll('.device-manager')).toHaveLength(1);
  await click('.project-chat-close');
  expect(host.querySelector('.manager-in-chat')).toBeNull();
  expect(host.querySelector('.manager-followups button')?.getAttribute('aria-expanded')).toBe('false');
  expect(followup.mock.calls.map(([cmd]) => cmd.action)).toEqual(['inspect', 'arm', 'stop']);
  expect(service.previewDeviceManager).not.toHaveBeenCalled();
  expect(service.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('guards the private question on Escape, backdrop, close, manage and a same-project shortcut', async () => {
  const { host, service, click, confirm } = await load('owner', true);
  await click(chatButton);
  await act(async () => vi.dynamicImportSettled());
  await click('.team-discussion-manager button');
  const field = host.querySelector<HTMLTextAreaElement>('.manager-in-chat textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Privater Entwurf');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })); });
  await click('.project-chat-backdrop');
  await click('.project-chat-close');
  await click('.manager-in-chat nav button:last-child');
  await chooseManagerDestination(host, 'calendar');
  expect(confirm).toHaveBeenCalledTimes(5);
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
  await act(async () => button('An Codex senden').click());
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
