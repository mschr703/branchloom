// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamProjectChatPane } from '../../src/renderer/components/TeamProjectChatPane';
import { CardTalkNews } from '../../src/renderer/components/CardTalkNews';
import { TeamNewsContext } from '../../src/renderer/team-news';

const cardId = 'card', projectId = 'project', workspaceId = 'team', memberId = 'jonas';
const previousStudio = window.studio;
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let close: (() => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; Object.defineProperty(window, 'studio', { configurable: true, value: previousStudio }); });

const message = (id: string, body: string, topicCardId: string | null = cardId, authorId = 'mara') => ({ id, projectId, mutationId: 'mutation-' + id, authorId,
  authorName: authorId === 'mara' ? 'Mara Lindner' : 'Jonas Weber', body, topicCardId, createdAt: '2026-12-24T08:00:00.000Z' });

let drafts: Array<{ topicCardId: string | null; inCard: boolean; body: string }>;
async function show(messages: Array<ReturnType<typeof message>>, api: Record<string, unknown> = {}, rights: object = {}) {
  drafts = [];
  const service = {
    teamChatDrafts: vi.fn(async () => drafts),
    saveTeamChatDraft: vi.fn(async ({ topicCardId, inCard, body }: (typeof drafts)[number]) => {
      drafts = [...drafts.filter(item => item.topicCardId !== topicCardId || item.inCard !== inCard), ...body ? [{ topicCardId, inCard, body }] : []];
    }),
    teamProjectLink: vi.fn(), teamBoard: vi.fn(),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: memberId, role: 'developer', workspaceId }, projects: [{ id: projectId, canEditDraft: true, canProposePlan: true, ...rights }] }),
    pendingTeamProjectMessages: vi.fn().mockResolvedValue([]), listTeamTopicMutes: vi.fn().mockResolvedValue([]), listTeamManagerReplies: vi.fn().mockResolvedValue([]),
    teamManagerSettings: vi.fn().mockResolvedValue({ workspaceId, repliesSupported: false }), teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [] }),
    teamProjectMembers: vi.fn().mockResolvedValue([{ id: 'mara', displayName: 'Mara Lindner', role: 'owner' }, { id: memberId, displayName: 'Jonas Weber', role: 'developer' }]),
    teamDiscussionPage: vi.fn(async ({ topicCardId }: { topicCardId: string | null }) => ({ messages: messages.filter(item => item.topicCardId === topicCardId), supportsManagerQuestions: true })),
    postTeamProjectMessage: vi.fn(async (input: { body: string; mutationId: string; topicCardId: string | null }) => {
      const sent = { ...message('sent', input.body, input.topicCardId, memberId), mutationId: input.mutationId };
      messages.push(sent);
      return { message: sent };
    }), ...api };
  Object.defineProperty(window, 'studio', { configurable: true, value: service });
  const host = document.createElement('div'); document.body.append(host);
  const onOpenChat = vi.fn();
  let root = createRoot(host);
  const render = (active = true, card = cardId) => act(async () => root.render(<TeamProjectChatPane key={card} projectId={projectId} remoteWorkspaceId={workspaceId} expectedWorkspaceId={workspaceId}
    expectedMemberId={memberId} active={active} onlyCard={card} onOpenChat={onOpenChat} />));
  close = async () => { await act(async () => root.unmount()); host.remove(); };
  await render();
  const field = () => host.querySelector<HTMLTextAreaElement>('#team-card-discussion-body')!;
  return { host, service, render, field, onOpenChat,
    reopen: async () => { await act(async () => root.unmount()); root = createRoot(host); await render(); },
    type: (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value);
      field().dispatchEvent(new Event('input', { bubbles: true }));
    }),
    press: (text: string) => act(async () => [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === text)!.click()) };
}

it('reads and answers the messages of a card inside the card, without the rest of the chat', async () => {
  const read = vi.fn();
  window.addEventListener('branchloom:team-discussion-read', read);
  const f = await show([message('one', 'Passt der Preis?'), message('two', 'Nur allgemein', null)]);
  expect(f.host.textContent).toContain('Passt der Preis?');
  expect(f.host.textContent).not.toContain('Nur allgemein');
  expect(f.host.querySelector('.team-discussion-channels, .team-discussion-heading, .team-message-actions, .team-discussion-manager')).toBeNull();
  expect(f.service.teamBoard).not.toHaveBeenCalled();
  // Reading here counts everywhere.
  expect((read.mock.lastCall![0] as CustomEvent).detail).toMatchObject({ workspaceId, projectId, memberId, messageIds: ['one'] });
  window.removeEventListener('branchloom:team-discussion-read', read);
  await f.type('Ja, passt.');
  await act(async () => { f.field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  expect(f.service.postTeamProjectMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ body: 'Ja, passt.', topicCardId: cardId }));
  expect(f.host.textContent).toContain('Ja, passt.');
  expect(f.field().value).toBe('');
});

it('asks for the messages only while its tab is open', async () => {
  const f = await show([message('one', 'Passt der Preis?')]);
  await f.render(false);
  const before = f.service.teamDiscussionPage.mock.calls.length;
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(f.service.teamDiscussionPage).toHaveBeenCalledTimes(before);
});

it('keeps a started message when the card closes and takes it along into the chat', async () => {
  const f = await show([]);
  expect(f.host.textContent).toContain('Hier besprecht ihr diese Karte.');
  await f.type('Noch nicht fertig');
  await f.reopen();
  expect(f.field().value).toBe('Noch nicht fertig');
  await f.render(true, 'other');
  expect(f.field().value).toBe('');
  await f.render();
  await f.press('Im Chat öffnen');
  expect(f.onOpenChat).toHaveBeenCalledExactlyOnceWith(cardId, 'Noch nicht fertig');
  expect(f.field().value).toBe('');
});

it('keeps a started message when the person stays on the card after all', async () => {
  const f = await show([]);
  await f.type('Noch nicht fertig');
  f.onOpenChat.mockReturnValueOnce(false);
  await f.press('Im Chat öffnen');
  expect(f.onOpenChat).toHaveBeenCalledExactlyOnceWith(cardId, 'Noch nicht fertig');
  expect(f.field().value).toBe('Noch nicht fertig');
  await f.reopen();
  expect(f.field().value).toBe('Noch nicht fertig');
});

it('leaves a message of another conversation with an unknown result to the chat', async () => {
  const pending = { workspaceId, projectId, memberId, mutationId: 'open', body: 'Von vorhin', topicCardId: null };
  const f = await show([], { pendingTeamProjectMessages: vi.fn().mockResolvedValue([pending]) });
  expect(f.field().value).not.toBe('Von vorhin');
  const buttons = [...f.host.querySelectorAll('.team-discussion-pending button')].map(button => button.textContent);
  expect(buttons).toContain('Im Chat öffnen');
  expect(buttons).not.toContain('Dieselbe Nachricht erneut senden');
  await act(async () => f.host.querySelectorAll<HTMLButtonElement>('.team-discussion-pending button')[1]!.click());
  expect(f.onOpenChat).toHaveBeenCalledExactlyOnceWith(null);
  expect(f.service.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('shows the conversation of an archived project without a field', async () => {
  const f = await show([message('one', 'Passt der Preis?')], {}, { archived: true });
  expect(f.host.textContent).toContain('Passt der Preis?');
  expect(f.field()).toBeNull();
});

it('marks a card with new messages until they are read', async () => {
  const f = await show([]);
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const draw = (news: Record<string, number>) => act(async () => root.render(<TeamNewsContext.Provider value={news}><CardTalkNews cardId={cardId} language="de" /></TeamNewsContext.Provider>));
  await draw({ [cardId]: 2, '': 4 });
  expect(document.querySelector('.card-talk-news')!.getAttribute('aria-label')).toBe('Neue Teamnachrichten · 2');
  await draw({ '': 4 });
  expect(document.querySelector('.card-talk-news')).toBeNull();
  await act(async () => root.unmount());
  expect(f.host).toBeTruthy();
});
