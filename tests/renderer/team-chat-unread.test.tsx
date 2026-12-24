// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, onTestFinished, vi } from 'vitest';
import { NotificationCenter, type TeamUnread } from '../../src/renderer/components/NotificationCenter';
import { ProjectChatLauncher } from '../../src/renderer/components/ProjectChatLauncher';

const workspaceId = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const memberId = '33333333-3333-4333-8333-333333333333';
const cardId = '99999999-9999-4999-8999-999999999999';
const message = (id: string, minute: number, topicCardId: string | null = null) => ({ id, projectId, mutationId: 'mutation-' + id,
  authorId: 'peer', authorName: 'Peer', body: 'Review the plan', topicCardId, createdAt: `2026-11-29T05:0${minute}:00.000Z` });

async function setup(list: () => Promise<unknown[]>, member: object = {}, api: object = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.setItem('branchloom:team-discussion-baseline:v1', JSON.stringify([`${workspaceId}:${memberId}:${projectId}`]));
  let signal: ((event: { watchId: string; type: string }) => void) | undefined;
  const startTeamBoardWatch = vi.fn(async (_input: { watchId: string; workspaceId: string; projectId: string }) => undefined);
  const stopTeamBoardWatch = vi.fn(async () => undefined);
  const listTeamProjectMessages = vi.fn(list);
  vi.stubGlobal('studio', {
    globalInboxItems: async () => ({ items: [], hasMore: false, limitReached: false }),
    teamConnections: async () => [{ workspaceId, memberId }],
    teamWorkspace: async () => ({ member: { id: memberId, ...member }, projects: [{ id: projectId, name: 'Sample project' }] }),
    listTeamProjectMessages, startTeamBoardWatch, stopTeamBoardWatch,
    onTeamBoardEvent: (callback: typeof signal) => { signal = callback; return () => { signal = undefined; }; }, ...api,
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const told: Array<TeamUnread | null> = [];
  const onTeamUnread = (unread: TeamUnread | null) => { told.push(unread); };
  const render = (active: string | null = projectId) => act(async () => root.render(<NotificationCenter activeProjectId={active}
    reminderAccount={{ workspaceId, memberId }} onTeamUnread={onTeamUnread} onOpenTeamDiscussion={() => undefined}
    onOpenItem={() => undefined} onOpenInbox={() => undefined} />));
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); localStorage.clear(); vi.unstubAllGlobals(); vi.useRealTimers(); });
  await render();
  return { host, told, render, listTeamProjectMessages, startTeamBoardWatch, stopTeamBoardWatch,
    changed: (watchId = startTeamBoardWatch.mock.calls[0]![0].watchId, type = 'changed') => act(async () => signal?.({ watchId, type })) };
}

it('reports new team messages with the topic of the newest one and leaves them out of the bell', async () => {
  const f = await setup(async () => [message('one', 1), message('two', 3, cardId), message('three', 2)]);
  expect(f.told.at(-1)).toEqual({ count: 3, mentions: 0, workspaceId, projectId, memberId, topicCardId: cardId, topics: { '': 2, [cardId]: 1 } });
  expect(f.host.querySelector('.notification-count')).toBeNull();
  expect(f.host.querySelector('.notification-trigger')!.getAttribute('aria-label')).toBe('Mitteilungen');
  await act(async () => f.host.querySelector<HTMLButtonElement>('.notification-trigger')!.click());
  // The list behind the bell still leads to every single topic.
  expect(f.host.querySelectorAll('.notification-item')).toHaveLength(3);
});

it('names the card and the time of each message and asks for the titles only after a new one', async () => {
  const list = [message('one', 1, cardId), message('two', 3, cardId), message('three', 2)];
  const teamDiscussionPage = vi.fn(async (_input: object) => ({ messages: [], topicCatalog: { version: 'v1', cards: [{ id: cardId, title: 'Hafen bauen' }] } }));
  const f = await setup(async () => [...list], {}, { teamDiscussionPage });
  // Every opening of the bell looks for new messages.
  const bell = () => act(async () => f.host.querySelector<HTMLButtonElement>('.notification-trigger')!.click());
  await bell();
  const rows = () => [...f.host.querySelectorAll('.notification-item')].map(row => row.querySelector('bdi')?.closest('.notification-item-meta') ? 'Hafen bauen' : 'Allgemein');
  expect(rows()).toEqual(['Hafen bauen', 'Allgemein', 'Hafen bauen']);
  expect(new Set([...f.host.querySelectorAll('.notification-item time')].map(time => time.textContent)).size).toBe(3);
  expect(f.host.textContent).not.toContain('Review the plan');
  await bell(); await bell();
  expect(teamDiscussionPage).toHaveBeenCalledTimes(1);
  // The title is read again with the next message, and a list that did not change stays valid.
  teamDiscussionPage.mockResolvedValue({ messages: [], topicCatalog: { version: 'v1' } } as never);
  list.push(message('four', 4, cardId));
  await bell(); await bell();
  expect(teamDiscussionPage).toHaveBeenCalledTimes(2);
  expect(teamDiscussionPage).toHaveBeenLastCalledWith({ workspaceId, projectId, expectedMemberId: memberId, topicCardId: cardId, catalogVersion: 'v1' });
  expect(f.host.querySelector('.notification-item bdi')!.textContent).toBe('Hafen bauen');
});

it('puts a message that names this person before newer ones and says who wrote it', async () => {
  const f = await setup(async () => [{ ...message('one', 1, cardId), body: 'Hey @Mara Lindner, schaust du?', authorName: 'Jonas Weber' }, message('two', 2), message('three', 3),
    { ...message('four', 4), body: '@Aylin Kaya bitte' }], { displayName: 'Mara Lindner', role: 'developer' });
  expect(f.told.at(-1)).toMatchObject({ count: 4, mentions: 1, topicCardId: cardId });
  await act(async () => f.host.querySelector<HTMLButtonElement>('.notification-trigger')!.click());
  expect([...f.host.querySelectorAll('.notification-item strong')].map(item => item.textContent))
    .toEqual(['Jonas Weber hat dich erwähnt', 'Peer', 'Peer', 'Peer']);
  // The words themselves stay in the chat.
  expect(f.host.textContent).not.toContain('schaust du');
});

it.each([['owner', 1, 'Peer fragt den Manager'], ['developer', 0, 'Peer']])('counts an open question for the manager only for the owner who runs it (%s)', async (role, mentions, text) => {
  const f = await setup(async () => [{ ...message('one', 1), body: '@Manager Was ist dran?', managerAnswerId: null },
    { ...message('two', 2), body: '@Manager Und wann?', managerAnswerId: 'three' }], { displayName: 'Mara Lindner', role });
  expect(f.told.at(-1)).toMatchObject({ count: 2, mentions });
  await act(async () => f.host.querySelector<HTMLButtonElement>('.notification-trigger')!.click());
  expect(f.host.querySelector('.notification-item strong')!.textContent).toBe(text);
});

it('shows the sign on the chat button and says it aloud', async () => {
  const html = (mentions: number) => renderToStaticMarkup(<ProjectChatLauncher language="de" team={120} mentions={mentions} reports={2} expanded={false} disabled={false} onClick={() => undefined} />);
  expect(html(0)).toContain('>99+<');
  expect(html(1)).toContain('>@<');
  expect(html(3)).toContain('>@3<');
  expect(html(1)).toContain('aria-description="Du wurdest erwähnt, ');
  expect(html(0)).not.toContain('erwähnt');
});

it('takes a message back as soon as the conversation showed it', async () => {
  const f = await setup(async () => [message('one', 1), message('two', 2, cardId)]);
  const read = (id: string) => act(async () => { window.dispatchEvent(new CustomEvent('branchloom:team-discussion-read', {
    detail: { workspaceId, projectId, memberId, messageIds: [id] } })); });
  await read('two');
  expect(f.told.at(-1)).toMatchObject({ count: 1, topicCardId: null });
  await read('one');
  expect(f.told.at(-1)).toBeNull();
});

it('keeps the number while the next look is running and drops it when access is gone', async () => {
  let next: PromiseWithResolvers<unknown[]> | undefined;
  const f = await setup(async () => next ? next.promise : [message('one', 1)]);
  const before = f.told.length;
  next = Promise.withResolvers();
  await act(async () => f.host.querySelector<HTMLButtonElement>('.notification-trigger')!.click());
  expect(f.listTeamProjectMessages).toHaveBeenCalledTimes(2);
  expect(f.told).toHaveLength(before);
  expect(f.told.at(-1)).toMatchObject({ count: 1 });
  await act(async () => next!.reject(new Error('Access revoked')));
  expect(f.told.at(-1)).toBeNull();
});

it('stays quiet when team messages are switched off, and forgets the number with the project', async () => {
  const f = await setup(async () => [message('one', 1)]);
  expect(f.told.at(-1)).toMatchObject({ count: 1 });
  await f.render(null);
  expect(f.told.at(-1)).toBeNull();
  await f.render();
  expect(f.told.at(-1)).toMatchObject({ count: 1 });
  await act(async () => f.host.querySelector<HTMLButtonElement>('.notification-trigger')!.click());
  await act(async () => f.host.querySelector<HTMLButtonElement>('[aria-label="Mitteilungen anpassen"]')!.click());
  await act(async () => f.host.querySelector<HTMLInputElement>('.notification-preferences label input')!.click());
  expect(f.told.at(-1)).toBeNull();
});

it('looks again right after the host reported a change, but not for every change of a busy project', async () => {
  const messages = [message('one', 1)];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const f = await setup(async () => [...messages]);
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  expect(f.startTeamBoardWatch).toHaveBeenCalledExactlyOnceWith({ watchId: expect.any(String), workspaceId, projectId });
  const before = f.listTeamProjectMessages.mock.calls.length;
  await f.changed('another-watch');
  await f.changed(undefined, 'disconnected');
  await wait(20_000);
  expect(f.listTeamProjectMessages).toHaveBeenCalledTimes(before);
  messages.push(message('two', 2));
  await f.changed();
  await wait(0);
  expect(f.told.at(-1)).toMatchObject({ count: 2 });
  messages.push(message('three', 3));
  for (let i = 0; i < 4; i++) { await f.changed(); await wait(1_000); }
  expect(f.listTeamProjectMessages).toHaveBeenCalledTimes(before + 1);
  await wait(8_000);
  expect(f.listTeamProjectMessages).toHaveBeenCalledTimes(before + 2);
  expect(f.told.at(-1)).toMatchObject({ count: 3 });
  // The open list must not flicker while someone reads it.
  await act(async () => f.host.querySelector<HTMLButtonElement>('.notification-trigger')!.click());
  const open = f.listTeamProjectMessages.mock.calls.length;
  await f.changed();
  await wait(10_000);
  expect(f.listTeamProjectMessages).toHaveBeenCalledTimes(open);
  await f.render(null);
  expect(f.stopTeamBoardWatch).toHaveBeenCalledExactlyOnceWith(f.startTeamBoardWatch.mock.calls[0]![0].watchId);
});

it('drops the number when the connections of this device cannot be read', async () => {
  const f = await setup(async () => [message('one', 1)]);
  expect(f.told.at(-1)).toMatchObject({ count: 1 });
  window.studio.teamConnections = async () => { throw new Error('Storage locked'); };
  await act(async () => f.host.querySelector<HTMLButtonElement>('.notification-trigger')!.click());
  expect(f.told.at(-1)).toBeNull();
});
