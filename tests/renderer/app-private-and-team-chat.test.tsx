// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { PrivateChatRequest, PrivateChatView } from '../../src/shared/cloud-private-chat';
import { deviceManagerErrors as codes } from '../../src/shared/device-manager';
import type { EventNoticeTarget } from '../../src/shared/event-notices';

vi.mock('../../src/renderer/components/RemoteTeamBoardView', () => ({ RemoteTeamBoardView: () => <div>Board</div> }));
vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
let openItem: (item: EventNoticeTarget) => void;
vi.mock('../../src/renderer/components/NotificationCenter', () => ({ NotificationCenter: (props: { onOpenItem: typeof openItem }) => { openItem = props.onOpenItem; return null; } }));

async function setup(projects = [{ id: 'project', name: 'Plan' }], api = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Element.prototype.scrollIntoView = vi.fn();
  const confirm = vi.fn(() => false);
  vi.stubGlobal('confirm', confirm);
  const origin = 'https://teams.example.test';
  const scope = { workspaceId: 'team', projectId: 'project', memberId: 'me' };
  const view: PrivateChatView = { ...scope, ticket: 'ticket', agentId: 'agent', attempts: 0, limit: 5, truncated: false, descriptions: 'included',
    profiles: [{ id: 'agent', name: 'Lou', kind: 'codex', model: 'synthetic' }], cards: [] };
  const waiting = Promise.withResolvers<PrivateChatView>();
  const cloudPrivateChat = vi.fn(async (command: PrivateChatRequest): Promise<PrivateChatView | null> =>
    command.action === 'open' ? view : command.action === 'ask' ? waiting.promise : null);
  const messages: unknown[] = [];
  const postTeamProjectMessage = vi.fn(async (input: { mutationId: string; body: string; topicCardId: string | null }) => {
    const message = { ...input, id: 'm' + messages.length, projectId: 'project', authorId: 'me', authorName: 'Noa',
      createdAt: '2026-01-02T10:00:00.000Z' };
    messages.push(message);
    return { message };
  });
  vi.stubGlobal('studio', {
    projects: async () => [], projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: () => new Promise(() => {}), pendingTeamJoin: async () => null, onOpenTeamInvitation: () => () => undefined,
    personalAccount: async () => null, ownedTeamWorkspaces: async () => [],
    cloudAccountOrigin: async () => origin, supportsDeviceManager: () => true,
    teamConnections: async () => [{ workspaceId: 'team', memberId: 'me', coordinatorUrl: origin + '/cloud' }],
    teamWorkspace: async () => ({ member: { workspaceId: 'team', id: 'me', role: 'editor', revokedAt: null },
      projects: projects.map(row => ({ ...row, archived: false, canEditDraft: true })) }),
    teamBoard: async () => ({ cards: [], columns: [], projectPauseState: 'active' }),
    teamManagerSettings: async () => ({ workspaceId: 'team', repliesSupported: false }),
    listTeamProjectMessages: async () => [...messages], listTeamTopicMutes: async () => [], listTeamManagerReplies: async () => [],
    pendingTeamProjectMessages: async () => [], postTeamProjectMessage, cloudPrivateChat,
    teamProjectPresence: async () => [], setTeamProjectPresence: async () => [],
    agentQuestionDecisionCount: async () => 0, reviewInboxItems: async () => ({ items: [], hasMore: false }),
    onSessionEvent: () => () => undefined, onBrowserSearchShortcut: () => () => undefined, ...api,
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); localStorage.clear(); });
  await act(async () => root.render(<App />));
  const settle = async (ready: () => unknown) => {
    for (let i = 0; i < 10 && !ready(); i++) await act(async () => { await vi.dynamicImportSettled(); });
    expect(ready(), host.querySelector('.project-chat-host')?.textContent?.slice(0, 400)).toBeTruthy();
  };
  const tab = (name: string) => act(async () => {
    [...host.querySelectorAll<HTMLButtonElement>('.project-chat-scope button')].find(row => row.textContent === name)!.click();
  });
  const visible = <T extends HTMLElement>(selector: string) =>
    [...host.querySelectorAll<T>(selector)].find(row => !row.closest('[hidden]'));
  const type = (selector: string, value: string) => act(async () => {
    const field = visible<HTMLTextAreaElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const enter = (selector: string) => act(async () => {
    visible(selector)!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
  });
  const click = (selector: string) => act(async () => host.ownerDocument.querySelector<HTMLButtonElement>(selector)!.click());
  if (projects.length > 1) await act(async () => [...host.querySelectorAll<HTMLButtonElement>('.shared-choice')]
    .find(row => row.querySelector('bdi')?.textContent === 'Plan')!.click());
  await settle(() => host.querySelector('.project-chat-launcher'));
  await click('.project-chat-launcher');
  await settle(() => host.querySelector('.project-chat-scope'));
  return { host, scope, view, waiting, click, confirm, cloudPrivateChat, postTeamProjectMessage, settle, tab, visible, type, enter };
}

const privateField = '#cloud-private-message', teamField = '#team-discussion-body';

it('opens with the conversation of the whole team', async () => {
  const f = await setup();
  await f.settle(() => f.visible(teamField));
  expect(f.host.querySelector('.project-chat-scope [aria-current=page]')!.textContent).toBe('Team');
  // The chosen tab stays for the next time.
  await f.tab('Manager');
  await f.click('.project-chat-launcher');
  await f.click('.project-chat-launcher');
  await f.settle(() => f.visible(privateField));
  expect(f.host.querySelector('.project-chat-scope [aria-current=page]')!.textContent).toBe('Manager');
});

it('says above the team chat that the owner does not have the project open right now', async () => {
  const f = await setup(undefined, { teamProjectMembers: async () => [{ id: 'me', displayName: 'Noa', role: 'editor' }, { id: 'boss', displayName: 'Mara', role: 'owner' }] });
  await f.settle(() => f.host.querySelector('.team-manager-away'));
  expect(f.host.querySelector('.team-manager-away')!.textContent).toContain('Mara');
});

it('leads from the notice about a look of the manager to the team chat, also from the private tab', async () => {
  const f = await setup();
  await f.tab('Manager');
  await f.settle(() => f.visible(privateField));
  await act(async () => openItem({ kind: 'manager', id: 'team-report:project', projectId: 'project', sourceId: 'project', team: { workspaceId: 'team', expectedMemberId: 'me' } }));
  await f.settle(() => f.visible(teamField));
  expect(f.host.querySelector('.project-chat-scope [aria-current=page]')!.textContent).toBe('Team');
});

it('keeps a private question running while the member writes to the team, and never mixes the two', async () => {
  const f = await setup();
  await f.tab('Manager');
  await f.settle(() => f.visible(privateField));
  await f.type(privateField, 'Private question');
  await f.enter(privateField);
  await f.tab('Team');
  await f.settle(() => f.visible(teamField));
  expect(f.confirm).not.toHaveBeenCalled();
  expect(f.visible(privateField)).toBeUndefined();
  await f.type(teamField, 'Shared message');
  await act(async () => { f.waiting.resolve({ ...f.view, ticket: 'answered', answer: 'Private answer' }); });
  expect(f.visible<HTMLTextAreaElement>(teamField)!.value).toBe('Shared message');
  await act(async () => f.visible(teamField)!.closest('form')!.requestSubmit());
  expect(f.postTeamProjectMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ body: 'Shared message', topicCardId: null }));
  expect(f.host.querySelector('.project-chat-team')!.textContent).not.toMatch(/Private question|Private answer/);
  await f.type(teamField, 'Unsent team draft');
  await f.tab('Manager');
  expect(f.confirm).not.toHaveBeenCalled();
  expect(f.visible('.cloud-private-log')!.textContent).toMatch(/Private question.*Private answer/s);
  expect(f.visible('.cloud-private-chat')!.textContent).not.toContain('Shared message');
  await f.tab('Team');
  await f.settle(() => f.visible(teamField));
  expect(f.visible<HTMLTextAreaElement>(teamField)!.value).toBe('Unsent team draft');
  expect(f.cloudPrivateChat.mock.calls.map(([input]) => input.action).filter(action => action !== 'check')).toEqual(['open', 'ask']);
  expect(JSON.stringify(f.postTeamProjectMessage.mock.calls)).not.toMatch(/Private/);
});

it('previews a split for the team manager without forwarding the private exchange, links or sources', async () => {
  const f = await setup();
  await f.tab('Manager');
  await f.settle(() => f.visible(privateField));
  await f.type(privateField, 'Bitte in mehrere Karten aufteilen. Private Notiz https://example.test/only-me');
  await f.enter(privateField);
  await f.type(privateField, 'Noch eine private Idee');
  await act(async () => f.waiting.resolve({ ...f.view, ticket: 'answered', answer: 'Private Antwort',
    finding: { cards: [{ id: 'hidden', title: 'Private Quelle', column: 'Entwurf' }] } }));
  await f.click('.cloud-plan-preview button');
  const preview = '.cloud-plan-preview textarea', prepare = '.cloud-plan-preview .secondary-button';
  expect(f.visible<HTMLTextAreaElement>(preview)?.value).toBe('');
  expect(f.visible('.cloud-plan-preview')?.textContent).not.toContain('Meine letzte Frage einsetzen');
  await f.type(preview, 'https://example.test/private');
  expect(f.visible<HTMLButtonElement>(prepare)?.disabled).toBe(true);
  await f.type(preview, 'Kalender und Terminbuchung');
  await f.enter(preview);
  expect(f.visible(teamField)).toBeUndefined();
  await f.click(prepare);
  await f.settle(() => f.visible<HTMLTextAreaElement>(teamField)?.value.startsWith('@Manager '));
  const draft = f.visible<HTMLTextAreaElement>(teamField)!.value;
  expect(draft).toContain('Kalender und Terminbuchung');
  expect(draft).not.toMatch(/privat|example\.test|hidden/i);
  expect(f.postTeamProjectMessage).not.toHaveBeenCalled();
  await f.type(teamField, draft + ' im Web');
  await act(async () => f.visible(teamField)!.closest('form')!.requestSubmit());
  expect(f.postTeamProjectMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    topicCardId: null, body: expect.stringContaining('Kalender und Terminbuchung im Web'),
  }));
  expect(JSON.stringify(f.postTeamProjectMessage.mock.calls)).not.toMatch(/privat|example\.test|hidden/i);
  await f.tab('Manager');
  await f.settle(() => f.visible(privateField));
  expect(f.visible<HTMLTextAreaElement>(privateField)?.value).toBe('Noch eine private Idee');
});

it('keeps the private conversation while the chat is closed and asks only before leaving the project', async () => {
  const f = await setup([{ id: 'project', name: 'Plan' }, { id: 'other', name: 'Other plan' }]);
  await f.tab('Manager');
  await f.settle(() => f.visible(privateField));
  await f.type(privateField, 'Private question');
  await f.enter(privateField);
  await act(async () => { f.waiting.resolve({ ...f.view, ticket: 'answered', answer: 'Private answer' }); });
  await f.click('.project-chat-close');
  expect(f.visible('.cloud-private-chat')).toBeUndefined();
  expect(f.host.innerHTML).not.toContain('Private answer');
  await f.click('.project-chat-launcher');
  expect(f.visible('.cloud-private-log')!.textContent).toContain('Private answer');
  expect(f.confirm).not.toHaveBeenCalled();
  const choose = async () => {
    await f.click('.project-switcher-trigger');
    await f.click('.project-switcher-project[data-project-id="other"] button');
  };
  await choose();
  expect(f.confirm).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Private Entwürfe'));
  expect(f.visible('.cloud-private-log')!.textContent).toContain('Private answer');
  f.confirm.mockReturnValue(true);
  await choose();
  expect(f.cloudPrivateChat).toHaveBeenCalledWith({ ...f.scope, action: 'close', ticket: 'answered' });
  expect(f.host.innerHTML).not.toMatch(/Private question|Private answer/);
});

it('forgets the private conversation when access ends while the team tab is open', async () => {
  const f = await setup();
  await f.tab('Manager');
  await f.settle(() => f.visible(privateField));
  await f.type(privateField, 'Private question');
  await f.enter(privateField);
  await act(async () => { f.waiting.resolve({ ...f.view, ticket: 'answered', answer: 'Private answer' }); });
  await f.tab('Team');
  await f.settle(() => f.visible(teamField));
  f.cloudPrivateChat.mockRejectedValue(Error(codes.denied));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await f.tab('Manager');
  expect(f.host.innerHTML).not.toMatch(/Private question|Private answer/);
  expect(f.visible('.cloud-private-chat [role=alert]')).toBeTruthy();
});
