// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { TeamUnread } from '../../src/renderer/components/NotificationCenter';

let tell: (unread: TeamUnread | null) => void;
let feedUnread = 0;
type ChatPane = typeof import('../../src/renderer/components/TeamProjectChatPane').TeamProjectChatPane;
type BoardProps = import('react').ComponentProps<typeof import('../../src/renderer/components/RemoteTeamBoardView').RemoteTeamBoardView>;
const source = vi.hoisted(() => ({ Pane: undefined as ChatPane | undefined, board: undefined as BoardProps | undefined }));
vi.mock('../../src/renderer/components/RemoteTeamBoardView', () => ({
  RemoteTeamBoardView: (props: BoardProps) => { source.board = props; return <div>Board</div>; },
}));
vi.mock('../../src/renderer/components/ProjectResultView', () => ({ ProjectResultView: () => <div data-test-results /> }));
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
  TeamProjectChatPane: (props: import('react').ComponentProps<ChatPane>) => {
    pane.focus = props.focusTopic; pane.active = props.active; pane.draft = props.onDraftWork;
    const Live = source.Pane;
    return Live ? <Live {...props} /> : <p>Team conversation</p>;
  },
}));

const unread = (count: number, topicCardId: string | null = null): TeamUnread =>
  ({ count, workspaceId: 'team', projectId: 'project', memberId: 'me', topicCardId });

async function setup(reports = 0, api: Record<string, unknown> = {}) {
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
    ...api,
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

// The discussion owns its topic. Choose A in its selector, leave B unread and
// follow a citation to C. App's last focus request cannot tell us where to return.
async function visitSource() {
  source.Pane = (await vi.importActual<typeof import('../../src/renderer/components/TeamProjectChatPane')>(
    '../../src/renderer/components/TeamProjectChatPane')).TeamProjectChatPane;
  onTestFinished(() => { source.Pane = undefined; source.board = undefined; });
  vi.stubGlobal('ResizeObserver', class {
    observe(element: Element) {
      if (element.matches('.project-stage')) Object.defineProperties(element, {
        clientWidth: { configurable: true, value: 690 }, clientHeight: { configurable: true, value: 640 },
      });
    }
    unobserve() {}
    disconnect() {}
  });
  const cards = ['topic-a', 'topic-b', 'source-c', 'other-d'].map(id => ({ id, title: id, revision: 1 }));
  const at = '2026-10-12T12:00:00Z';
  const read = vi.fn(async ({ topicCardId }: { topicCardId: string | null }) => ({
    topicCardIds: ['topic-b', 'topic-a'], supportsManagerQuestions: false, supportsProtectedMessages: false,
    messages: topicCardId ? [{ id: 'm-' + topicCardId, projectId: 'project', topicCardId, authorId: 'peer',
      authorName: 'Jo', body: 'Frage zu ' + topicCardId, mutationId: 'ask-' + topicCardId, createdAt: at }] : [],
  }));
  const f = await setup(0, {
    teamBoard: async () => ({ cards, columns: [], projectPauseState: 'active' }),
    teamDiscussionPage: read, listTeamTopicMutes: async () => [], pendingTeamProjectMessages: async () => [],
    teamCardRunEvents: async () => ({ events: [], hasMore: false, observedAt: at }),
    listTeamManagerReplies: async ({ topicCardId }: { topicCardId: string | null }) => topicCardId === 'topic-a' ? [{
      id: 'proof', projectId: 'project', topicCardId, mutationId: 'reply', agentId: 'agent', agentName: 'Mira',
      question: 'Frage zu topic-a', body: 'Siehe Karte C.', sourceMessageId: 'm-topic-a', sourceCreatedAt: at,
      createdAt: '2026-10-12T12:01:00Z', citedMessageIds: ['m-topic-a'],
      citedCards: [{ id: 'source-c', title: 'source-c', column: 'Plan', updatedAt: at }],
    }] : [],
  });
  const chat = '.project-chat-team .project-chat-authorized:not([hidden]) ';
  const topic = () => f.host.querySelector<HTMLSelectElement>(chat + '.team-discussion-topic select');
  const cite = () => f.host.querySelector<HTMLButtonElement>(chat + '[data-manager-reply-id="proof"] .team-manager-card-source button');
  const hidden = () => f.host.querySelector<HTMLElement>('.project-chat-host')!.hidden;
  const closeChat = () => act(async () => f.host.querySelector<HTMLButtonElement>('.project-chat-close')!.click());
  await f.press();
  await f.settle(() => topic()?.querySelector('option[value="topic-a"]'));
  expect(topic()!.disabled).toBe(false);
  await act(async () => {
    const select = topic()!;
    select.value = 'topic-a';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await f.settle(cite);
  await f.say(unread(1, 'topic-b'));
  expect(topic()!.value).toBe('topic-a');
  await act(async () => cite()!.click());
  await f.settle(() => source.board?.focusCardId === 'source-c');
  expect(hidden()).toBe(true);
  // Mirror RemoteTeamBoardView.selectCard and the accepted switchDetail(null).
  const select = (id: string) => act(async () => { source.board!.onSourceCard!(id); });
  await select('source-c');
  const closeCard = () => act(async () => {
    source.board!.onSourceCard!('source-c', true);
    source.board!.onSourceCard!(null);
  });
  return { ...f, topic, cite, hidden, read, select, closeCard, closeChat };
}

it('returns from a cited card to the visible source topic in a narrow window and keeps launcher priority', async () => {
  const f = await visitSource();
  f.read.mockClear();
  await f.closeCard();
  await f.settle(f.cite);
  expect(f.hidden()).toBe(false);
  expect(f.topic()!.value).toBe('topic-a');
  expect(f.read).toHaveBeenCalledWith(expect.objectContaining({ expectedMemberId: 'me', topicCardId: 'topic-a' }));
  expect(f.read.mock.calls.map(([scope]) => scope.topicCardId)).not.toContain('topic-b');
  await f.closeChat();
  expect(f.hidden()).toBe(true);
  expect(f.count()).toBe('1');
  await f.press();
  await f.settle(() => f.topic()?.value === 'topic-b');
  expect(f.read).toHaveBeenCalledWith(expect.objectContaining({ expectedMemberId: 'me', topicCardId: 'topic-b' }));
  expect(f.cite()).toBeNull();
});

it('forgets the source after selecting another card even when the cited card is selected again', async () => {
  const f = await visitSource();
  await f.select('other-d');
  await f.select('source-c');
  await f.closeCard();
  expect(f.hidden()).toBe(true);
});

it('does not reopen the previous conversation after visiting project results', async () => {
  const f = await visitSource();
  const results = () => f.host.querySelector<HTMLButtonElement>('.project-result-launcher')!;
  await act(async () => results().click());
  await f.settle(() => f.host.querySelector('[data-test-results]'));
  await act(async () => results().click());
  expect(results().getAttribute('aria-expanded')).toBe('false');
  await f.closeCard();
  expect(f.hidden()).toBe(true);
});

it('opens an explicit follow-up in the card topic without restoring the citation later', async () => {
  const f = await visitSource();
  const draft = 'Wie geht es auf Karte C weiter?';
  await act(async () => { source.board!.onOpenChat!('source-c', draft); });
  await f.settle(() => f.host.querySelector<HTMLTextAreaElement>('.project-chat-team #team-discussion-body')?.value === draft);
  expect(f.topic()!.value).toBe('source-c');
  expect(f.hidden()).toBe(false);
  const leave = vi.spyOn(window, 'confirm').mockReturnValue(true);
  onTestFinished(() => leave.mockRestore());
  await f.closeChat();
  expect(f.hidden()).toBe(true);
  await f.closeCard();
  expect(f.hidden()).toBe(true);
});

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
