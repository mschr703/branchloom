// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TeamChatDraft, TeamChatDraftScope, TeamProjectMessage } from '../../src/shared/team-project-discussion';

const cardId = 'card', projectId = 'project', workspaceId = 'team', memberId = 'jonas';
const scope = { workspaceId, projectId, expectedMemberId: memberId };
const previousStudio = window.studio;
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let close: (() => Promise<void>) | undefined;
/** What the main process would hold across a restart. */
let kept: Array<TeamChatDraftScope & TeamChatDraft>;
let messages: TeamProjectMessage[];
let pending: object[];
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); kept = []; messages = []; pending = []; });
afterEach(async () => {
  await close?.(); close = undefined; vi.useRealTimers();
  Object.defineProperty(window, 'studio', { configurable: true, value: previousStudio });
});

const saved = (body: string, more: Partial<TeamChatDraft> = {}) => ({ ...scope, topicCardId: null, inCard: false, body, ...more });

/** Each call starts the interface again, without anything it remembered. */
async function start({ onlyCard, api = {} }: { onlyCard?: string; api?: Record<string, unknown> } = {}) {
  await close?.(); vi.resetModules();
  const { TeamProjectChatPane } = await import('../../src/renderer/components/TeamProjectChatPane');
  const same = (a: TeamChatDraftScope & TeamChatDraft, b: TeamChatDraftScope & TeamChatDraft) => a.projectId === b.projectId && a.topicCardId === b.topicCardId && a.inCard === b.inCard;
  const service = {
    teamProjectLink: vi.fn(), teamBoard: vi.fn().mockResolvedValue({ cards: [{ id: cardId, title: 'Fahrplan' }], columns: [] }),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: memberId, role: 'developer', workspaceId }, projects: [{ id: projectId, canEditDraft: true, canProposePlan: true }] }),
    pendingTeamProjectMessages: vi.fn(async () => pending), listTeamTopicMutes: vi.fn().mockResolvedValue([]), listTeamManagerReplies: vi.fn().mockResolvedValue([]),
    teamManagerSettings: vi.fn().mockResolvedValue({ workspaceId, repliesSupported: false }), teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [] }),
    teamProjectMembers: vi.fn().mockResolvedValue([{ id: memberId, displayName: 'Jonas Weber', role: 'developer' }]),
    teamDiscussionPage: vi.fn(async ({ topicCardId }: { topicCardId: string | null }) => ({ messages: messages.filter(item => item.topicCardId === topicCardId), supportsManagerQuestions: true })),
    discardTeamProjectMessage: vi.fn(async () => { pending = []; }),
    postTeamProjectMessage: vi.fn(async (input: { body: string; mutationId: string; topicCardId: string | null }) => {
      const sent: TeamProjectMessage = { id: 'sent-' + input.mutationId, projectId, authorId: memberId, authorName: 'Jonas Weber', createdAt: '2026-12-24T08:00:00.000Z', ...input };
      messages.push(sent);
      return { message: sent, repeated: false };
    }),
    teamChatDrafts: vi.fn(async () => kept.map(({ topicCardId, inCard, body }) => ({ topicCardId, inCard, body }))),
    saveTeamChatDraft: vi.fn(async (input: TeamChatDraftScope & TeamChatDraft) => {
      kept = [...kept.filter(item => !same(item, input)), ...input.body.trim() ? [input] : []];
    }), ...api };
  Object.defineProperty(window, 'studio', { configurable: true, value: service });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const draw = (node: ReactElement) => act(async () => root.render(node));
  close = async () => { await act(async () => root.unmount()); host.remove(); };
  await draw(<TeamProjectChatPane projectId={projectId} remoteWorkspaceId={workspaceId} expectedWorkspaceId={workspaceId} expectedMemberId={memberId}
    active onlyCard={onlyCard} onOpenChat={onlyCard ? vi.fn() : undefined} />);
  const field = () => host.querySelector<HTMLTextAreaElement>(onlyCard ? '#team-card-discussion-body' : '#team-discussion-body')!;
  return { host, service, field,
    type: (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value);
      field().dispatchEvent(new Event('input', { bubbles: true }));
    }),
    enter: () => act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); }),
    pause: () => act(async () => { vi.advanceTimersByTime(500); }) };
}

it('gives a started message back after the app was closed', async () => {
  let f = await start();
  await f.type('Der Fahrplan ist');
  await f.type('Der Fahrplan ist noch offen');
  await f.pause();
  // One write after a short pause, not one for each key.
  expect(f.service.saveTeamChatDraft).toHaveBeenCalledExactlyOnceWith(saved('Der Fahrplan ist noch offen'));
  f = await start();
  expect(f.field().value).toBe('Der Fahrplan ist noch offen');
  expect(f.field().disabled).toBe(false);
  expect(f.service.saveTeamChatDraft).not.toHaveBeenCalled();
});

it('keeps the text of a card apart from the text in the chat', async () => {
  let f = await start({ onlyCard: cardId });
  await f.type('Nur in der Karte');
  await f.pause();
  expect(kept).toEqual([saved('Nur in der Karte', { topicCardId: cardId, inCard: true })]);
  f = await start();
  expect(f.field().value).toBe('');
  f = await start({ onlyCard: cardId });
  expect(f.field().value).toBe('Nur in der Karte');
});

it('forgets a text at once when it was sent or emptied', async () => {
  let f = await start();
  await f.type('Fertig');
  await f.pause();
  expect(kept).toHaveLength(1);
  await f.enter();
  expect(kept).toEqual([]);
  await f.type('Doch nicht');
  await f.pause();
  expect(kept).toHaveLength(1);
  await f.type('');
  expect(kept).toEqual([]);
  f = await start();
  expect(f.field().value).toBe('');
});

it('does not offer a text again that had left before the app was closed', async () => {
  kept = [saved('Kommt gleich'), saved('Kommt gleich', { topicCardId: cardId, inCard: true })];
  pending = [{ workspaceId, projectId, memberId, mutationId: 'open', body: 'Kommt gleich', topicCardId: null }];
  messages = [{ id: 'one', projectId, mutationId: 'open', authorId: memberId, authorName: 'Jonas Weber', body: 'Kommt gleich', topicCardId: null, createdAt: '2026-12-24T08:00:00.000Z' }];
  const f = await start();
  expect(f.service.discardTeamProjectMessage).toHaveBeenCalledOnce();
  expect(f.field().value).toBe('');
  // The same words about the card were never sent.
  expect(kept).toEqual([saved('Kommt gleich', { topicCardId: cardId, inCard: true })]);
});

it('forgets the text of a card when its message is settled in the chat', async () => {
  kept = [saved('Aus der Karte', { topicCardId: cardId, inCard: true })];
  pending = [{ workspaceId, projectId, memberId, mutationId: 'open', body: 'Aus der Karte', topicCardId: cardId }];
  messages = [{ id: 'one', projectId, mutationId: 'open', authorId: memberId, authorName: 'Jonas Weber', body: 'Aus der Karte', topicCardId: cardId, createdAt: '2026-12-24T08:00:00.000Z' }];
  await start();
  expect(kept).toEqual([]);
});

it('waits with writing until the saved text is read, and goes on without it when that fails', async () => {
  let fail!: (reason: Error) => void;
  const f = await start({ api: { teamChatDrafts: vi.fn(() => new Promise((_, reject) => { fail = reject; })) } });
  expect(f.field()?.disabled ?? true).toBe(true);
  await act(async () => fail(new Error('Protected team message storage is unavailable.')));
  expect(f.field().disabled).toBe(false);
  await f.type('Geht trotzdem');
  expect(f.field().value).toBe('Geht trotzdem');
  expect(f.host.textContent).not.toContain('storage');
});
