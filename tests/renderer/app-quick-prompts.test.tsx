// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import { quickPromptText } from '../../src/renderer/components/quick-prompt-language';
import { workCopy } from '../../src/renderer/components/work-chat-copy';
import type { CardConversation, CardConversationKey } from '../../src/shared/card-conversation';
import type { ProjectSnapshot } from '../../src/shared/types';

vi.mock('../../src/renderer/components/BoardView', () => ({ BoardView: ({ prompts }: { prompts?: ReactNode }) => <div className="board">{prompts}</div> }));
vi.mock('../../src/renderer/components/RemoteTeamBoardView', () => ({ RemoteTeamBoardView: ({ prompts }: { prompts?: ReactNode }) => <div className="board">{prompts}</div> }));
vi.mock('../../src/renderer/components/MemoryView', () => ({ MemoryView: () => <div>Memory</div> }));
vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
vi.mock('../../src/renderer/components/NotificationCenter', () => ({ NotificationCenter: () => null }));

const at = '2026-01-02T00:00:00.000Z';
const local = { project: { id: 'project', name: 'Plan', path: '/synthetic', createdAt: at },
  columns: [{ id: 'todo', projectId: 'project', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [{ id: 'card', projectId: 'project', columnId: 'todo', title: 'Watering schedule', description: '', updatedAt: at, archivedAt: null }],
  agents: [{ id: 'agent', name: 'Lou', kind: 'codex', command: 'codex', args: [], enabled: true, model: null }],
  sessions: [{ id: 'session', projectId: 'project', cardId: 'card', agentId: 'agent', state: 'running', startedAt: at, endedAt: null, exitCode: null, output: '' }],
  workflows: [], notes: [], queue: { projectId: 'project', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
  runPause: { state: 'active', running: [] } } as unknown as ProjectSnapshot;

async function setup(kind: 'local' | 'cloud' | 'server') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Element.prototype.scrollIntoView = vi.fn();
  const origin = 'https://teams.example.test';
  const view = { workspaceId: 'team', projectId: 'project', memberId: 'me', ticket: 'ticket', agentId: 'agent', attempts: 0, limit: 5, truncated: false,
    descriptions: 'included', profiles: [{ id: 'agent', name: 'Lou', kind: 'codex', model: 'synthetic' }], cards: [] };
  const cloudPrivateChat = vi.fn(async ({ action }: { action: string }) => action === 'open' ? view : null);
  const postTeamProjectMessage = vi.fn();
  const cardConversation = vi.fn(async (key: CardConversationKey): Promise<CardConversation> => ({ ...key, agentId: key.agentId || 'agent', token: 'token',
    sessionId: 'session', route: 'interactive', blockedCode: null, blockedReason: null, checkout: 'project', access: 'terminal', pendingRevisionId: null,
    latestReply: null, turns: [], truncated: false }));
  const sendCardMessage = vi.fn();
  const remote = kind !== 'local';
  vi.stubGlobal('studio', {
    projects: async () => remote ? [] : [local.project], projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: async () => local, pendingTeamJoin: async () => null, onOpenTeamInvitation: () => () => undefined,
    personalAccount: async () => null, ownedTeamWorkspaces: async () => [], hostedTeamProject: async () => null, teamProjectLink: async () => null,
    workflowAgentSettings: async () => ({ agentId: 'agent', model: null, effort: null }),
    cloudAccountOrigin: async () => origin, supportsDeviceManager: () => true,
    teamConnections: async () => remote ? [{ workspaceId: 'team', memberId: 'me', coordinatorUrl: kind === 'cloud' ? origin + '/cloud' : 'http://192.0.2.1:4000' }] : [],
    teamWorkspace: async () => ({ member: { workspaceId: 'team', id: 'me', role: 'editor', revokedAt: null },
      projects: [{ id: 'project', name: 'Plan', archived: false, canEditDraft: true }] }),
    teamBoard: async () => ({ cards: [], columns: [], projectPauseState: 'active' }),
    teamManagerSettings: async () => ({ workspaceId: 'team', repliesSupported: false }),
    listTeamProjectMessages: async () => [], listTeamTopicMutes: async () => [], listTeamManagerReplies: async () => [], pendingTeamProjectMessages: async () => [],
    postTeamProjectMessage, cloudPrivateChat, cardConversation, sendCardMessage, teamProjectPresence: async () => [], setTeamProjectPresence: async () => [],
    agentQuestionDecisionCount: async () => 0, reviewInboxItems: async () => ({ items: [], hasMore: false }),
    onSessionEvent: () => () => undefined, onBrowserSearchShortcut: () => () => undefined,
  });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<App />));
  const settle = async (ready: () => unknown) => {
    for (let i = 0; i < 12 && !ready(); i++) await act(async () => { await vi.dynamicImportSettled(); });
    expect(ready(), host.querySelector('.project-chat-host')?.textContent?.slice(0, 300)).toBeTruthy();
  };
  const button = () => host.querySelector<HTMLButtonElement>('.quick-prompts-button:not(:disabled)');
  await settle(button);
  const pick = async (name: string, target?: string) => {
    await act(async () => button()!.click());
    if (target) await act(async () => {
      const select = host.querySelector<HTMLSelectElement>('.quick-prompts-target select')!;
      select.value = [...select.options].find(option => option.textContent === target)!.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => [...host.querySelectorAll<HTMLElement>('[role=option]')].find(row => row.querySelector('bdi')?.textContent === name)!.click());
  };
  const field = (selector: string) => [...host.querySelectorAll<HTMLTextAreaElement>(selector)].find(row => !row.closest('[hidden]'));
  return { host, settle, button, pick, field, cloudPrivateChat, postTeamProjectMessage, sendCardMessage };
}

it('sits on the board there and beside the terminal everywhere else, never twice', async () => {
  const f = await setup('local');
  expect(f.host.querySelectorAll('.quick-prompts-button')).toHaveLength(1);
  expect(f.button()!.closest('.board')).not.toBeNull();
  await act(async () => [...f.host.querySelectorAll<HTMLButtonElement>('nav[aria-label="Hauptnavigation"] button')]
    .find(row => row.textContent?.includes('Memory'))!.click());
  await f.settle(() => !f.host.querySelector('.board'));
  expect(f.host.querySelectorAll('.quick-prompts-button')).toHaveLength(1);
  expect(f.host.querySelector('.project-terminal-launcher')!.nextElementSibling!.contains(f.button())).toBe(true);
});

it('opens a private draft in a local project without sending it', async () => {
  const f = await setup('local');
  await f.pick('Board prüfen');
  await f.settle(() => f.field('#project-chat-message')?.value);
  expect(f.field('#project-chat-message')!.value).toContain('Welche Karten auf dem Board kommen nicht voran?');
  expect(f.host.querySelector('.project-chat-scope [aria-current]')!.textContent).toBe('Manager');
});

it('hands a prompt to the running agent of a card', async () => {
  const f = await setup('local');
  await f.pick('Stand melden', 'Lou · Watering schedule');
  await f.settle(() => f.field('#work-message')?.value);
  expect(f.field('#work-message')!.value).toContain('Was ist an dieser Karte fertig');
  expect(f.host.querySelector('.project-chat-agents')!.textContent).toContain('Watering schedule');
  expect(f.sendCardMessage).not.toHaveBeenCalled();
});

it('keeps the prompt picker open until the existing draft for the same running card is cleared', async () => {
  const f = await setup('local');
  const target = 'Lou · Watering schedule';
  const message = () => f.field('#work-message');
  const prompt = quickPromptText('de');
  await f.pick('Stand melden', target);
  await f.settle(() => message()?.value);
  expect(message()!.value).toBe(prompt('statusQuestion'));

  await f.pick('Umfang prüfen', target);
  expect(f.button()!.getAttribute('aria-expanded')).toBe('true');
  expect(f.host.querySelector('.quick-prompts-panel [role="alert"]')?.textContent).toContain(workCopy('de')('occupied'));
  expect(message()!.value).toBe(prompt('statusQuestion'));
  expect(f.sendCardMessage).not.toHaveBeenCalled();

  await act(async () => f.button()!.click());
  await act(async () => {
    const field = message()!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, '');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(message()!.value).toBe('');
  await f.pick('Umfang prüfen', target);
  expect(f.button()!.getAttribute('aria-expanded')).toBe('false');
  expect(message()!.value).toBe(prompt('extentQuestion'));
  expect(f.sendCardMessage).not.toHaveBeenCalled();
});

it('opens the private chat of a cloud project and never the team conversation', async () => {
  const f = await setup('cloud');
  await f.pick('Board prüfen');
  await f.settle(() => f.field('#cloud-private-message')?.value);
  expect(f.field('#cloud-private-message')!.value).toContain('Welche Karten auf dem Board kommen nicht voran?');
  expect(f.cloudPrivateChat.mock.calls.map(([input]) => input.action)).not.toContain('ask');
  expect(f.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('says that a team on its own server gets the draft in the open conversation, and posts nothing', async () => {
  const f = await setup('server');
  await act(async () => f.button()!.click());
  expect(f.host.querySelector('.quick-prompts-target')!.textContent).toContain('Teamchat, für alle sichtbar');
  expect(f.postTeamProjectMessage).not.toHaveBeenCalled();
});
