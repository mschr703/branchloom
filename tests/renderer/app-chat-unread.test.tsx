// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { TeamUnread } from '../../src/renderer/components/NotificationCenter';

let tell: (unread: TeamUnread | null) => void;
let feedUnread = 0;
vi.mock('../../src/renderer/components/RemoteTeamBoardView', () => ({ RemoteTeamBoardView: () => <div>Board</div> }));
vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
vi.mock('../../src/renderer/components/NotificationCenter', () => ({
  NotificationCenter: (props: { onTeamUnread: typeof tell }) => { tell = props.onTeamUnread; return null; },
}));
vi.mock('../../src/renderer/use-agent-feed', async original => {
  const real = await original<typeof import('../../src/renderer/use-agent-feed')>();
  return { ...real, useAgentFeed: (...input: Parameters<typeof real.useAgentFeed>) => ({ ...real.useAgentFeed(...input), unread: feedUnread }) };
});
const pane = vi.hoisted(() => ({ focus: undefined as unknown, active: false, draft: undefined as ((open: boolean) => void) | undefined }));
vi.mock('../../src/renderer/components/TeamProjectChatPane', () => ({
  TeamProjectChatPane: (props: { focusTopic: unknown; active: boolean; onDraftWork: (open: boolean) => void }) => {
    pane.focus = props.focusTopic; pane.active = props.active; pane.draft = props.onDraftWork; return <p>Team conversation</p>; },
}));

const unread = (count: number, topicCardId: string | null = null): TeamUnread =>
  ({ count, workspaceId: 'team', projectId: 'project', memberId: 'me', topicCardId });

async function setup(reports = 0) {
  feedUnread = reports;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Element.prototype.scrollIntoView = vi.fn();
  const origin = 'https://teams.example.test';
  vi.stubGlobal('studio', {
    projects: async () => [], projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: () => new Promise(() => {}), pendingTeamJoin: async () => null, onOpenTeamInvitation: () => () => undefined,
    personalAccount: async () => null, ownedTeamWorkspaces: async () => [],
    cloudAccountOrigin: async () => origin, supportsDeviceManager: () => true,
    teamConnections: async () => [{ workspaceId: 'team', memberId: 'me', coordinatorUrl: origin + '/cloud' }],
    teamWorkspace: async () => ({ member: { workspaceId: 'team', id: 'me', role: 'editor', revokedAt: null },
      projects: [{ id: 'project', name: 'Plan', archived: false, canEditDraft: true }] }),
    teamBoard: async () => ({ cards: [], columns: [], projectPauseState: 'active' }),
    teamManagerSettings: async () => ({ workspaceId: 'team', repliesSupported: false }),
    cloudPrivateChat: async () => null, teamProjectPresence: async () => [], setTeamProjectPresence: async () => [],
    agentQuestionDecisionCount: async () => 0, reviewInboxItems: async () => ({ items: [], hasMore: false }),
    onSessionEvent: () => () => undefined, onBrowserSearchShortcut: () => () => undefined,
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<App />));
  const settle = async (ready: () => unknown) => {
    for (let i = 0; i < 10 && !ready(); i++) await act(async () => { await vi.dynamicImportSettled(); });
    expect(ready()).toBeTruthy();
  };
  await settle(() => host.querySelector('.project-chat-launcher'));
  const launcher = () => host.querySelector<HTMLButtonElement>('.project-chat-launcher')!;
  return { host, settle, launcher, press: () => act(async () => launcher().click()), say: (value: TeamUnread | null) => act(async () => tell(value)),
    count: () => launcher().querySelector('.chat-unread')?.textContent,
    scope: () => host.querySelector('.project-chat-scope [aria-current]')?.textContent };
}

it('shows new team messages as a number on the chat button and opens their conversation', async () => {
  const f = await setup();
  expect(f.launcher().querySelector('span')).toBeNull();
  await f.say(unread(3, 'card-7'));
  expect(f.count()).toBe('3');
  expect(f.launcher().getAttribute('aria-description')).toBe('Neue Teamnachrichten · 3');
  await f.press();
  await f.settle(() => pane.active);
  expect(f.scope()).toMatch(/^Team/);
  expect(pane.focus).toMatchObject({ cardId: 'card-7', workspaceId: 'team', memberId: 'me' });
  await f.say(null);
  expect(f.count()).toBeUndefined();
  expect(f.launcher().hasAttribute('aria-description')).toBe(false);
  await f.press();
  expect(f.host.querySelector<HTMLElement>('.project-chat-host')!.hidden).toBe(true);
});

it('puts team messages before agent reports, and never adds the two up', async () => {
  const f = await setup(5);
  expect(f.launcher().querySelector('.agent-unread')!.textContent).toBe('5');
  await f.say(unread(120));
  expect(f.count()).toBe('99+');
  expect(f.launcher().querySelector('.agent-unread')).toBeNull();
  expect(f.launcher().getAttribute('aria-description')).toBe('Neue Teamnachrichten · 120, Neu · 5');
});

it('opens the team conversation after a run too, because the agent speaks there', async () => {
  const f = await setup(1);
  await f.press();
  await f.settle(() => pane.active);
  expect(f.scope()).toMatch(/^Team/);
  // The part with all runs keeps its number and is one click away.
  expect([...f.host.querySelectorAll('.project-chat-scope button')].map(row => row.textContent)).toContain('Agenten1');
  await act(async () => [...f.host.querySelectorAll<HTMLButtonElement>('.project-chat-scope button')].find(row => row.textContent!.startsWith('Agenten'))!.click());
  await f.press();
  await f.press();
  expect(f.scope()).toMatch(/^Team/);
});

it('leads from another part of the open chat to the new message instead of closing it', async () => {
  const f = await setup();
  await f.press();
  await f.settle(() => f.scope());
  await act(async () => [...f.host.querySelectorAll<HTMLButtonElement>('.project-chat-scope button')].find(row => row.textContent === 'Agenten')!.click());
  expect(f.scope()).toBe('Agenten');
  await f.say(unread(1));
  expect(f.host.querySelector('.project-chat-scope .chat-unread')!.textContent).toBe('1');
  await f.press();
  expect(f.scope()).toMatch(/^Team/);
  expect(f.host.querySelector<HTMLElement>('.project-chat-host')!.hidden).toBe(false);
});

it('still opens the chat when the message belongs to another connection of this device', async () => {
  const f = await setup();
  await f.say({ ...unread(2), workspaceId: 'elsewhere' });
  await f.press();
  expect(f.host.querySelector<HTMLElement>('.project-chat-host')!.hidden).toBe(false);
});

it('closes the chat when the new message is already in front of the person', async () => {
  const f = await setup();
  await f.say(unread(1, 'card-7'));
  await f.press();
  await f.settle(() => pane.active);
  await f.say(unread(2, 'card-7'));
  await f.press();
  expect(f.host.querySelector<HTMLElement>('.project-chat-host')!.hidden).toBe(true);
});

it('keeps an unfinished text in its topic until the person agrees to leave it', async () => {
  const f = await setup();
  await f.say(unread(1, 'card-7'));
  await f.press();
  await f.settle(() => pane.active);
  await act(async () => pane.draft!(true));
  const leave = vi.spyOn(window, 'confirm').mockReturnValue(false);
  onTestFinished(() => leave.mockRestore());
  await f.say(unread(2, 'card-8'));
  await f.press();
  expect(leave).toHaveBeenCalledOnce();
  expect(pane.focus).toMatchObject({ cardId: 'card-7' });
  expect(f.host.querySelector<HTMLElement>('.project-chat-host')!.hidden).toBe(false);
  leave.mockReturnValue(true);
  await f.press();
  expect(pane.focus).toMatchObject({ cardId: 'card-8' });
});
