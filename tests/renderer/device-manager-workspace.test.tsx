// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamWorkspaceView } from '../../src/renderer/components/TeamWorkspaceView';

vi.mock('../../src/renderer/components/TeamManagerActivity', () => ({ TeamManagerActivity: () => null }));

async function load(mode: 'owner' | 'server' | 'restricted' | 'unsupported') {
  const scope = { workspaceId: 'ws', projectId: 'game' };
  const origin = 'https://service.example.org';
  const owner = {id: 'owner', workspaceId:scope.workspaceId, revokedAt:null, displayName: 'Ada', role: 'owner', projectAccess: 'edit', roleRevision: 1,
    canStartAgent: mode !== 'restricted', canManageTask: true, canEditDraft: true, lastCardChangeAt: null, colorRevision: 0 };
  const project = {id: 'game', name: 'Spiel', canAcceptPlan: true, canStartAgent: true, canManageTask: true, canEditDraft: true};
  const cards = ['Shop','Inventar'].map(id => ({ id, title:id, revision:1, columnId:'a', memberRun:null }));
  const desk = { ...scope, memberId:owner.id, revision:1, agentId: null, profiles:[], attempts:0, limit:5 };
  const service = {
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
    teamConnections: vi.fn().mockResolvedValue([{...scope,role:'owner',memberId:owner.id,coordinatorUrl:origin+'/cloud'}]),
    supportsDeviceManager: () => mode !== 'unsupported',
    teamManagerSettings: vi.fn().mockResolvedValue({...scope,repliesSupported:mode==='server'}),
    deviceManagerSettings: vi.fn().mockResolvedValue({...desk, agentId: 'planner', profiles: [{id:'planner', name:'Lou'}]}),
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
  await act(async () => root.render(<TeamWorkspaceView {...scope} onSignedOut={vi.fn()} registerLeaveGuard={register}/>));
  await click('[data-area=manager]');
  return { host, service, click, confirm, leave: () => guard?.() ?? true };
}

it.each(['restricted','server','unsupported'] as const)('leaves the existing manager available for %s', async mode => {
  const {host,service} = await load(mode);
  expect(host.querySelector('.device-manager')).toBeNull();
  expect(service.deviceManagerSettings).not.toHaveBeenCalled();
  expect(host.querySelector('.team-manager-settings')).not.toBeNull();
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
