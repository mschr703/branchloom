// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { sendButton } from '../../src/renderer/dictation-chat';
import { TeamProjectDiscussion, type TeamTopicFocus } from '../../src/renderer/components/TeamProjectDiscussion';
import type { TeamProjectMessage } from '../../src/shared/team-project-discussion';
import { TEAM_WHITEBOARD_AI_MESSAGE_PREFIX } from '../../src/shared/team-whiteboard-ai';

const workspaceId = 'workspace';
const projectId = 'project';
const memberId = 'member';
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const sample = (overrides: Partial<TeamProjectMessage> = {}): TeamProjectMessage => ({
  id: 'message-1', projectId, mutationId: 'mutation-1', authorId: 'peer', authorName: 'Alex Morgan',
  body: 'Let us review the plan together.', topicCardId: null,
  createdAt: '2026-11-29T05:00:00.000Z', ...overrides,
});

const previousStudio = window.studio;
afterEach(() => { Object.defineProperty(window, 'studio', { configurable: true, value: previousStudio }); });

it('opens one sourced run from the card topic and keeps its cursor scoped to that run', async () => {
  const cardId = 'card-run';
  const runId = 'run-selected';
  const now = new Date().toISOString();
  const event = { sequence: 17, projectId, runId, cardId, cardTitle: 'Review setup',
    actorId: 'member-a', actorName: 'Ada', kind: 'failed', occurredAt: now };
  const post = { sourceSequence: 17, projectId, runId, cardId, cardTitle: 'Review setup',
    actorId: 'member-a', actorName: 'Ada', kind: 'failed',
    body: 'Das Mitglied hat den Agentenlauf als fehlgeschlagen gemeldet.', createdAt: now };
  const cardPage = { events: [event], systemMessages: [post], hasMore: false, observedAt: now };
  const checkpoint = { sourceId: 25, projectId, runId, cardId, cardTitle: 'Review setup',
    actorId: 'member-a', actorName: 'Ada', reportedAt: now };
  const runPage = { ...cardPage, hasMore: true, checkpoints: [checkpoint], checkpointsTruncated: true };
  const olderPage = { ...cardPage, events: [{ ...event, sequence: 7, kind: 'running' }],
    systemMessages: [], hasMore: false };
  const teamCardRunEvents = vi.fn().mockResolvedValueOnce(cardPage).mockResolvedValueOnce(runPage)
    .mockResolvedValueOnce(olderPage).mockResolvedValueOnce(runPage)
    .mockRejectedValueOnce(new Error('Access revoked'));
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([]), teamCardRunEvents },
    false, [{ id: cardId, title: 'Review setup' }]);
  try {
    await act(async () => { view.root.render(view.view()); });
    await chooseFirstCard(view.host);
    expect(view.host.querySelectorAll('[aria-label="Gespeicherte Systemmeldungen"] li')).toHaveLength(1);
    expect(view.host.querySelector('.team-discussion-run-latest-checkpoint')).toBeNull();
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-discussion-run-link')!.click(); });
    expect(teamCardRunEvents).toHaveBeenLastCalledWith({ workspaceId, projectId, expectedMemberId: memberId, cardId, runId });
    expect(view.host.querySelectorAll('[aria-label="Quellereignisse dieses Laufs"] li')).toHaveLength(1);
    expect(view.host.textContent).toContain('Quelle #17');
    expect(view.host.querySelectorAll('[aria-label="Gerätequellen dieses Laufs"] li')).toHaveLength(1);
    expect(view.host.textContent).toContain('Quelle G#25');
    expect(view.host.querySelector('.team-discussion-run-latest-checkpoint')?.textContent)
      .toContain('Neuester Gerätebericht · Ada · gemeldet');
    expect(view.host.querySelector('.team-discussion-run-latest-checkpoint')?.textContent)
      .toContain('Quelle G#25. Kein unabhängiger Prozess- oder Fortschrittsbeleg.');
    expect(view.host.textContent).toContain('Keine unabhängige Prüfung des Prozesses');
    expect(view.host.textContent).toContain('Weitere ältere Gerätemeldungen dieses Laufs');
    await act(async () => {
      [...view.host.querySelectorAll<HTMLButtonElement>('.team-discussion-run-more')]
        .find((button) => button.textContent === 'Ältere Meldungen anzeigen')!.click();
    });
    expect(teamCardRunEvents).toHaveBeenLastCalledWith({ workspaceId, projectId, expectedMemberId: memberId, cardId,
      runId, beforeSequence: 17 });
    expect(view.host.querySelectorAll('[aria-label="Quellereignisse dieses Laufs"] li')).toHaveLength(2);
    expect(view.host.textContent).toContain('Quelle #7');
    expect(view.host.querySelectorAll('[aria-label="Gerätequellen dieses Laufs"] li')).toHaveLength(1);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(teamCardRunEvents).toHaveBeenLastCalledWith({ workspaceId, projectId, expectedMemberId: memberId, cardId, runId });
    expect(view.host.querySelectorAll('[aria-label="Quellereignisse dieses Laufs"] li')).toHaveLength(1);
    expect(view.host.textContent).toContain('Quelle #17');
    expect(view.host.textContent).not.toContain('Quelle #7');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(view.host.textContent).not.toContain('Quelle #17');
    expect(view.host.textContent).not.toContain('Quelle #7');
    expect(view.host.textContent).not.toContain('Quelle G#25');
    expect(view.host.querySelector('.team-discussion-run-latest-checkpoint')).toBeNull();
    expect(view.host.textContent).toContain('Laufmeldungen derzeit nicht erreichbar.');
  } finally { await view.unmount(); }
});

const fixedManager = { workspaceId, agentId: 'agent-id', agentName: 'Mira', agentKind: 'codex',
  agentEnabled: true, memberQuestionsEnabled: false, repliesSupported: true,
  model: null, effort: null, initiative: 'attentive', revision: 3, updatedAt: null };

async function chooseFirstCard(host: HTMLElement) {
  await act(async () => { host.querySelector<HTMLButtonElement>('.team-discussion-start')!.click(); });
  await act(async () => { host.querySelector<HTMLButtonElement>('.team-discussion-picker button[title]')!.click(); });
}

function mount(api: Record<string, unknown>, canPost = true,
  topicCards: Array<{ id: string; title: string }> = [], canAskManager = false, canPropose = false, onDraftWork?: (held: boolean) => void) {
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    pendingTeamProjectMessages: vi.fn().mockResolvedValue([]),
    discardTeamProjectMessage: vi.fn().mockResolvedValue(undefined),
    listTeamTopicMutes: vi.fn().mockResolvedValue([]),
    listTeamManagerReplies: vi.fn().mockResolvedValue([]),
    setTeamTopicMute: vi.fn(async (input: { topicCardId: string | null; muted: boolean }) => input),
    teamManagerSettings: vi.fn().mockResolvedValue(fixedManager),
    teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [] }),
    teamCardRunEvents: vi.fn().mockResolvedValue({ events: [], hasMore: false, observedAt: new Date().toISOString() }),
    ...api,
  } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const view = (active = true, actorId = memberId, focusTopic?: TeamTopicFocus) =>
    <TeamProjectDiscussion key={actorId} workspaceId={workspaceId} projectId={projectId}
      memberId={actorId} canPost={canPost} canAskManager={canAskManager} canPropose={canPropose} onDraftWork={onDraftWork}
      topicCards={topicCards} focusTopic={focusTopic} active={active} />;
  return { host, root, view, unmount: async () => { await act(async () => { root.unmount(); }); host.remove(); } };
}

it('reports actual input without its contents and clears composing on blur, inactivity and channel changes', async () => {
  vi.useFakeTimers();
  const signal = vi.fn().mockResolvedValue(undefined);
  const page = vi.fn().mockResolvedValue({ messages: [], supportsManagerQuestions: false,
    activity: { lifetimeMs: 5_000, people: [{ id: 'editor', name: 'Sam', visibleForMs: 1200 }], manager: true } });
  const { host, root, view, unmount } = mount({ teamDiscussionPage: page, setTeamDiscussionTyping: signal });
  try {
    await act(async () => { root.render(view()); });
    const field = host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!;
    expect(signal).not.toHaveBeenCalled();
    expect(host.querySelector('.team-typing')?.textContent).toContain('Sam');
    expect(host.querySelector('.team-typing')?.textContent).toContain('Manager');
    await act(async () => { field.focus(); });
    const uuidV8 = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    function expectSignal(count: number, typing: boolean, clientId?: string): string {
      expect(signal).toHaveBeenCalledTimes(count);
      const args = signal.mock.calls[count - 1]!;
      expect(args).toStrictEqual([{ workspaceId, projectId, expectedMemberId: memberId, topicCardId: null,
        clientId: clientId ?? expect.stringMatching(uuidV8), typing }]);
      return args[0].clientId;
    }

    await typeInto(field, 'Text that stays here');
    const first = expectSignal(1, true);
    await typeInto(field, 'Text that stays here!');
    expect(signal).toHaveBeenCalledTimes(1);
    await act(async () => { field.blur(); });
    expectSignal(2, false, first);
    await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
    expect(host.querySelector('.team-typing')?.textContent).not.toContain('Sam');

    await typeInto(field, 'Kept locally');
    const afterBlur = expectSignal(3, true);
    expect(afterBlur).not.toBe(first);
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    await typeInto(field, 'Kept locally!');
    expectSignal(4, true, afterBlur);
    await act(async () => { await vi.advanceTimersByTimeAsync(4300); });
    expectSignal(5, false, afterBlur);

    await typeInto(field, 'Kept locally again');
    const afterIdle = expectSignal(6, true);
    expect([first, afterBlur]).not.toContain(afterIdle);
    await act(async () => { root.render(view(false)); });
    expectSignal(7, false, afterIdle);
    expect(host.querySelector('.team-typing')).toBeNull();
  } finally { await unmount(); vi.useRealTimers(); }
});

it('lists two active conversations and searches 300 cards even though the board has only 200 loaded', async () => {
  const cards = Array.from({ length: 300 }, (_, i) => ({ id: 'key-' + i, title: 'Card ' + i }));
  const topicCards = cards.slice(0, 200);
  const topicCatalog = { version: 'a'.repeat(64), truncated: false };
  const page = { messages: [], topicCardIds: ['key-250', 'archived', 'key-7'], topicCatalog };
  const teamDiscussionPage = vi.fn().mockResolvedValueOnce({ ...page, topicCatalog: { ...topicCatalog, cards } })
    .mockResolvedValue(page);
  const postTeamProjectMessage = vi.fn();
  const view = mount({ teamDiscussionPage, postTeamProjectMessage }, true, topicCards);
  const titles = () => [...view.host.querySelectorAll<HTMLButtonElement>('.team-discussion-channels button[title]')].map(b => b.title);
  try {
    await act(async () => view.root.render(view.view()));
    expect(titles()).toEqual(['Card 250', 'Card 7']);
    expect(view.host.textContent).not.toContain('Card 299');
    expect(teamDiscussionPage).toHaveBeenCalledOnce();
    const select = view.host.querySelector<HTMLSelectElement>('.team-discussion-topic select')!;
    expect(select.options).toHaveLength(4);
    await act(async () => { select.value = 'pick'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    const search = view.host.querySelector<HTMLInputElement>('.team-discussion-picker input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'card 299');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(view.host.querySelectorAll('.team-discussion-picker button[title]')).toHaveLength(1);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-discussion-picker button[title]')!.click(); });
    expect(teamDiscussionPage).toHaveBeenCalledTimes(2);
    expect(teamDiscussionPage).toHaveBeenLastCalledWith(expect.objectContaining({ topicCardId: 'key-299', catalogVersion: topicCatalog.version }));
    expect(titles()).toEqual(['Card 250', 'Card 7']);
    expect(view.host.querySelector('.team-discussion-topic h3')?.textContent).toBe('Card 299');
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
    teamDiscussionPage.mockRejectedValueOnce(Error('Team access was revoked'));
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-discussion-refresh')!.click(); });
    expect(titles()).toEqual([]);
    expect(view.host.textContent).not.toContain('Card 299');
  } finally { await view.unmount(); }
});

it('marks a public question for owner review without contacting or impersonating the manager', async () => {
  const postTeamProjectMessage = vi.fn(async input => ({ message: sample({ ...input, authorId: memberId }) }));
  const requestTeamManagerReply = vi.fn();
  const listTeamProjectMessages = vi.fn().mockResolvedValue([]);
  const view = mount({ listTeamProjectMessages, postTeamProjectMessage, requestTeamManagerReply,
    teamManagerSettings: vi.fn().mockResolvedValue({ workspaceId, repliesSupported: false }) });
  try {
    await act(async () => view.root.render(view.view()));
    const field = view.host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!;
    const set = (text: string) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const mark = () => view.host.querySelector<HTMLButtonElement>('.team-discussion-ask-button')!.click();
    await act(async () => mark());
    expect(view.host.querySelector<HTMLButtonElement>('.team-discussion-compose [type=submit]')?.disabled).toBe(true);
    await act(async () => set(field.value + 'Was braucht die Karte?'));
    await act(async () => mark());
    expect(field.value).toBe('Was braucht die Karte?');
    await act(async () => mark());
    expect(field.value).toBe('@Manager Was braucht die Karte?');
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
    // Dictation presses the same button when the person has chosen this chat for it.
    expect(sendButton(field)).toEqual({ chat: 'team', button: view.host.querySelector('.team-discussion-compose [type=submit]') });
    await act(async () => sendButton(field)!.button.click());
    expect(postTeamProjectMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      expectedMemberId: memberId, topicCardId: null, body: '@Manager Was braucht die Karte?',
    }));
    expect(requestTeamManagerReply).not.toHaveBeenCalled();
  } finally { await view.unmount(); }
});

it('keeps the reading position on refresh and jumps to the latest message on demand', async () => {
  const listTeamProjectMessages = vi.fn().mockResolvedValue([sample()]);
  const view = mount({ listTeamProjectMessages });
  try {
    await act(async () => view.root.render(view.view()));
    const messages = view.host.querySelector<HTMLOListElement>('.team-discussion-messages')!;
    Object.defineProperties(messages, { scrollHeight: { value: 800 }, clientHeight: { value: 300 } });
    messages.scrollTop = 90;
    await act(async () => messages.dispatchEvent(new Event('scroll')));
    listTeamProjectMessages.mockResolvedValue([sample(), sample({ id: 'later', createdAt: '2026-11-29T05:10:00.000Z' })]);
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-discussion-refresh')!.click());
    expect(messages.scrollTop).toBe(90);
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-chat-jump button')!.click());
    expect(messages.scrollTop).toBe(800);
    expect(document.activeElement).toBe(messages);
    expect(view.host.querySelector('.team-chat-jump')).toBeNull();
  } finally { await view.unmount(); }
});

it('shows the own message right away, even when an earlier one was being read', async () => {
  const listTeamProjectMessages = vi.fn().mockResolvedValue([sample()]);
  const postTeamProjectMessage = vi.fn().mockImplementation(async (input: { mutationId: string; body: string }) => {
    const message = sample({ id: 'mine', authorId: memberId, mutationId: input.mutationId, body: input.body, createdAt: '2026-11-29T05:10:00.000Z' });
    listTeamProjectMessages.mockResolvedValue([sample(), message]);
    return { message };
  });
  const view = mount({ listTeamProjectMessages, postTeamProjectMessage });
  try {
    await act(async () => view.root.render(view.view()));
    const messages = view.host.querySelector<HTMLOListElement>('.team-discussion-messages')!;
    Object.defineProperties(messages, { scrollHeight: { value: 800 }, clientHeight: { value: 300 } });
    messages.scrollTop = 90;
    await act(async () => messages.dispatchEvent(new Event('scroll')));
    const field = view.host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!;
    await typeInto(field, 'Ich bin wieder da.');
    await act(async () => sendButton(field)!.button.click());
    expect(postTeamProjectMessage).toHaveBeenCalledOnce();
    expect(messages.scrollTop).toBe(800);
    expect(view.host.querySelector('.team-chat-jump')).toBeNull();
  } finally { await view.unmount(); }
});

it.each([['the latest message', 500, 620, 1_400], ['earlier messages', 90, 130, 130]])('keeps the place at %s when a card beside the chat makes it narrower', async (_, before, moved, after) => {
  let resized = () => {}, height = 800, width = 670;
  vi.stubGlobal('ResizeObserver', class {
    constructor(private readonly changed: () => void) {}
    observe(target: Element) { if (target.matches('.team-discussion-messages')) resized = this.changed; }
    disconnect() {}
  });
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([sample()]) });
  try {
    await act(async () => view.root.render(view.view()));
    const messages = view.host.querySelector<HTMLOListElement>('.team-discussion-messages')!;
    Object.defineProperties(messages, { scrollHeight: { get: () => height }, clientHeight: { value: 300 }, clientWidth: { get: () => width } });
    const scroll = async (to: number) => { messages.scrollTop = to; await act(async () => messages.dispatchEvent(new Event('scroll'))); };
    await act(async () => resized());
    await scroll(before);
    // Chromium keeps the first message in view by scrolling itself. It says so before it tells the new size.
    height = 1_400; width = 417;
    await scroll(moved);
    await act(async () => resized());
    expect(messages.scrollTop).toBe(after);
    // From then on it is the person again who scrolls.
    await scroll(200);
    await act(async () => resized());
    expect(messages.scrollTop).toBe(200);
  } finally { await view.unmount(); vi.unstubAllGlobals(); }
});

it('keeps the way to the latest message under the pointer while it is pressed', () => {
  // A pressed button in the chat shrinks by `transform`. Whoever centres it with the same property lets it jump aside, and the click is lost.
  const rule = /\.team-chat-jump button \{([^}]*)\}/.exec(readFileSync('src/renderer/components/team-project-discussion.css', 'utf8'))![1]!;
  expect(rule).toContain('left: 50%');
  expect(rule).not.toMatch(/transform:/);
});

it('shows one sourced reservation-end notice in the card topic without a second manager projection', async () => {
  const cardId = 'card-run';
  const now = new Date().toISOString();
  const event = { sequence: 24, projectId, runId: 'run-expired', cardId, cardTitle: 'Review setup',
    actorId: 'member-a', actorName: 'Ada', kind: 'expired', occurredAt: now };
  const post = { sourceSequence: event.sequence, projectId, runId: event.runId, cardId,
    cardTitle: event.cardTitle, actorId: event.actorId, actorName: event.actorName, kind: event.kind,
    body: 'Die Reservierung wurde beendet. Ein Agentenstart ist dadurch nicht belegt.', createdAt: now };
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([]),
    teamCardRunEvents: vi.fn().mockResolvedValue({ events: [event], systemMessages: [post],
      hasMore: false, observedAt: now }) }, false, [{ id: cardId, title: 'Review setup' }]);
  try {
    await act(async () => { view.root.render(view.view()); });
    await chooseFirstCard(view.host);
    expect(view.host.querySelectorAll('[aria-label="Gespeicherte Systemmeldungen"] li')).toHaveLength(1);
    expect(view.host.querySelectorAll('.team-discussion-run-updates > ol')).toHaveLength(1);
    expect(view.host.textContent).toContain('Quelle #24');
    expect(view.host.textContent).toContain('Ein Agentenstart ist dadurch nicht belegt.');
  } finally { await view.unmount(); }
});

it('opens an externally focused manager run and replaces it with the next exact source', async () => {
  const cardId = 'card-run';
  const now = new Date().toISOString();
  const teamCardRunEvents = vi.fn(async (input: { runId?: string }) => ({
    events: input.runId ? [{ sequence: input.runId === 'run-a' ? 11 : 12, projectId, cardId,
      runId: input.runId, cardTitle: 'Source card', actorId: 'member-a', actorName: 'Ada',
      kind: 'running', occurredAt: now }] : [],
    checkpoints: input.runId ? [{ sourceId: input.runId === 'run-a' ? 31 : 32, projectId, cardId,
      runId: input.runId, cardTitle: 'Source card', actorId: 'member-a', actorName: 'Ada',
      reportedAt: now }] : [],
    systemMessages: [], hasMore: false, observedAt: now,
  }));
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([]), teamCardRunEvents },
    false, [{ id: cardId, title: 'Source card' }]);
  try {
    await act(async () => { view.root.render(view.view(true, memberId,
      { cardId, runId: 'run-a', token: 1 })); });
    expect(teamCardRunEvents).toHaveBeenLastCalledWith({ workspaceId, projectId, expectedMemberId: memberId, cardId, runId: 'run-a' });
    expect(view.host.textContent).toContain('Quelle G#31');
    expect(view.host.querySelector('.team-discussion-run-latest-checkpoint')?.textContent).toContain('Quelle G#31');
    await act(async () => { view.root.render(view.view(true, memberId,
      { cardId, runId: 'run-b', token: 2 })); });
    expect(teamCardRunEvents).toHaveBeenLastCalledWith({ workspaceId, projectId, expectedMemberId: memberId, cardId, runId: 'run-b' });
    expect(view.host.textContent).toContain('Quelle G#32');
    expect(view.host.textContent).not.toContain('Quelle G#31');
    expect(view.host.querySelector('.team-discussion-run-latest-checkpoint')?.textContent).toContain('Quelle G#32');
    await act(async () => { view.root.render(view.view(true, memberId,
      { cardId, token: 3 })); });
    expect(teamCardRunEvents).toHaveBeenLastCalledWith({ workspaceId, projectId, expectedMemberId: memberId, cardId });
    expect(view.host.textContent).not.toContain('Quelle G#32');
  } finally { await view.unmount(); }
});

it('does not restore an older run source after a newer manager run was selected', async () => {
  const cardId = 'card-run';
  const now = new Date().toISOString();
  let releaseOld!: (page: { events: unknown[]; checkpoints: unknown[]; systemMessages: unknown[];
    hasMore: boolean; observedAt: string }) => void;
  const old = new Promise<{ events: unknown[]; checkpoints: unknown[]; systemMessages: unknown[];
    hasMore: boolean; observedAt: string }>((resolve) => { releaseOld = resolve; });
  const page = (runId: string, sourceId: number) => ({ events: [{ sequence: sourceId, projectId, cardId,
    runId, cardTitle: 'Source card', actorId: 'member-a', actorName: 'Ada', kind: 'running', occurredAt: now }],
    checkpoints: [{ sourceId, projectId, cardId, runId, cardTitle: 'Source card',
      actorId: 'member-a', actorName: 'Ada', reportedAt: now }],
    systemMessages: [], hasMore: false, observedAt: now });
  const teamCardRunEvents = vi.fn((input: { runId?: string }) => input.runId === 'run-a'
    ? old : Promise.resolve(input.runId === 'run-b' ? page('run-b', 32) : page('other', 0)));
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([]), teamCardRunEvents },
    false, [{ id: cardId, title: 'Source card' }]);
  try {
    await act(async () => { view.root.render(view.view(true, memberId,
      { cardId, runId: 'run-a', token: 1 })); });
    expect(teamCardRunEvents).toHaveBeenCalledWith({ workspaceId, projectId, expectedMemberId: memberId, cardId, runId: 'run-a' });
    await act(async () => { view.root.render(view.view(true, memberId,
      { cardId, runId: 'run-b', token: 2 })); });
    expect(view.host.textContent).toContain('Quelle G#32');
    await act(async () => { releaseOld(page('run-a', 31)); });
    expect(view.host.textContent).toContain('Quelle G#32');
    expect(view.host.textContent).not.toContain('Quelle G#31');
  } finally { await view.unmount(); }
});

it('makes a sourced, editable proposal for a current card and leaves acceptance to an admin', async () => {
  const source = sample();
  const reply = { id: 'manager-reply', projectId, mutationId: 'reply-mutation', sourceMessageId: source.id,
    sourceCreatedAt: source.createdAt, topicCardId: null, question: 'What next?',
    body: 'Review the handoff first.', citedMessageIds: [source.id], agentId: 'codex',
    agentName: 'Codex', createdAt: '2026-11-29T05:01:00.000Z' };
  const board = { cards: [{ id: 'card-1', title: 'Review setup', planningArea: 'Current area',
    nextStep: 'Current step', revision: 3 }] };
  const proposeTeamCardPlanning = vi.fn(async (input: Record<string, unknown>) => ({
    request: { id: 'request-1', cardId: input.cardId, sourceMessageId: input.sourceMessageId,
      sourceManagerReplyId: input.sourceManagerReplyId }, repeated: false }));
  const teamBoard = vi.fn().mockResolvedValue(board);
  const draftWork = vi.fn();
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([source]),
    listTeamManagerReplies: vi.fn().mockResolvedValue([reply]), teamBoard, proposeTeamCardPlanning },
  true, [{ id: 'card-1', title: 'Review setup' }], false, true, draftWork);
  try {
    await act(async () => { view.root.render(view.view()); });
    const human = [...view.host.querySelectorAll('button')].find((item) =>
      item.textContent === 'Planung aus Nachricht vorschlagen')!;
    await act(async () => { human.click(); });
    expect(view.host.textContent).toContain('Entwurf aus Teamnachricht');
    expect(view.host.textContent).not.toContain('Nachricht als nächsten Schritt übernehmen');
    expect(view.host.querySelector<HTMLInputElement>('[aria-label="Planungsbereich aus Gespräch"]')?.value).toBe('Current area');
    await typeInto(view.host.querySelector<HTMLTextAreaElement>('[aria-label="Begründung aus Gespräch"]')!,
      'The team agreed to review ownership.');
    expect(draftWork).toHaveBeenLastCalledWith(true);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    try {
      await chooseFirstCard(view.host);
      expect(confirm).toHaveBeenCalledOnce();
      expect(view.host.querySelector<HTMLTextAreaElement>('[aria-label="Begründung aus Gespräch"]')?.value)
        .toBe('The team agreed to review ownership.');
    } finally { confirm.mockRestore(); }
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-chat-planning-draft button[type="submit"]')!.click(); });
    expect(draftWork).toHaveBeenLastCalledWith(false);
    expect(proposeTeamCardPlanning).toHaveBeenCalledWith(expect.objectContaining({ cardId: 'card-1', baseRevision: 3,
      sourceMessageId: source.id, sourceManagerReplyId: null, rationale: 'The team agreed to review ownership.' }));
    expect(view.host.textContent).toContain('bis zur Prüfung durch Owner oder Projekt-Admin unverändert');
    const manager = [...view.host.querySelectorAll('button')].find((item) =>
      item.textContent === 'Planung aus Antwort vorschlagen')!;
    await act(async () => { manager.click(); });
    expect(view.host.textContent).toContain('Entwurf aus Manager-Antwort');
    expect(view.host.querySelector<HTMLInputElement>('[aria-label="Nächster Schritt aus Gespräch"]')?.value).toBe('Current step');
    const useReply = [...view.host.querySelectorAll<HTMLButtonElement>('.team-chat-planning-draft button')]
      .find((item) => item.textContent === 'Antwort als nächsten Schritt in Entwurf setzen')!;
    await act(async () => { useReply.click(); });
    expect(view.host.querySelector<HTMLInputElement>('[aria-label="Nächster Schritt aus Gespräch"]')?.value)
      .toBe(reply.body);
    expect(proposeTeamCardPlanning).toHaveBeenCalledTimes(1);
    const stepInput = view.host.querySelector<HTMLInputElement>('[aria-label="Nächster Schritt aus Gespräch"]')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      .call(stepInput, 'Review the handoff with the owner.');
      stepInput.dispatchEvent(new Event('input', { bubbles: true })); });
    await typeInto(view.host.querySelector<HTMLTextAreaElement>('[aria-label="Begründung aus Gespräch"]')!,
      'The reply suggests a review.');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-chat-planning-draft button[type="submit"]')!.click(); });
    expect(proposeTeamCardPlanning).toHaveBeenLastCalledWith(expect.objectContaining({
      sourceMessageId: source.id, sourceManagerReplyId: reply.id,
      nextStep: 'Review the handoff with the owner.' }));
    expect(view.host.textContent).toContain('bis zur Prüfung durch Owner oder Projekt-Admin unverändert');
  } finally { await view.unmount(); }
});

it('opens and submits a proposal from a manager answer about a card beyond the first page of a large board', async () => {
  const topicCardId = 'card-250';
  const make = (id: string) => ({ id, title: id, planningArea: null, nextStep: 'Existing task', revision: 3 });
  const source = sample({ topicCardId });
  const reply = { id: 'manager-reply', projectId, mutationId: 'reply-mutation', sourceMessageId: source.id,
    sourceCreatedAt: source.createdAt, topicCardId, question: 'What next?', body: 'Review the handoff first.',
    citedMessageIds: [source.id], agentId: 'codex', agentName: 'Codex', createdAt: '2026-11-29T05:01:00.000Z' };
  // Like the host: 200 cards at most. A requested card takes the last place.
  const teamBoard = vi.fn(async ({ focusCardId }: { focusCardId?: string }) => ({ truncated: true, cards: [
    ...Array.from({ length: 199 }, (_, i) => make('card-' + i)), make(focusCardId ?? 'card-199')] }));
  const proposeTeamCardPlanning = vi.fn(async (input: Record<string, unknown>) => ({
    request: { id: 'request-1', cardId: input.cardId, sourceMessageId: input.sourceMessageId,
      sourceManagerReplyId: input.sourceManagerReplyId }, repeated: false }));
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([source]),
    listTeamManagerReplies: vi.fn().mockResolvedValue([reply]), teamBoard, proposeTeamCardPlanning },
  true, [make(topicCardId)], false, true);
  try {
    await act(async () => { view.root.render(view.view(true, memberId, { cardId: topicCardId, token: 1 })); });
    const button = (text: string) => [...view.host.querySelectorAll('button')].find(item => item.textContent === text)!;
    await act(async () => { button('Planung aus Antwort vorschlagen').click(); });
    expect(view.host.querySelector<HTMLSelectElement>('[aria-label="Karte für Planungsvorschlag"]')?.value).toBe(topicCardId);
    await act(async () => { button('Antwort als nächsten Schritt in Entwurf setzen').click(); });
    await typeInto(view.host.querySelector<HTMLTextAreaElement>('[aria-label="Begründung aus Gespräch"]')!, 'The answer fits.');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-chat-planning-draft button[type="submit"]')!.click(); });
    expect(proposeTeamCardPlanning).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: topicCardId,
      nextStep: reply.body, sourceManagerReplyId: reply.id }));
  } finally { await view.unmount(); }
});

it('copies a confirmed card-topic message into an editable step and still requires explicit submission', async () => {
  const topicCardId = 'card-1';
  const source = sample({ topicCardId, body: 'Check the mobile navigation with a screen reader.' });
  const board = { cards: [{ id: topicCardId, title: 'Review setup', planningArea: 'Current area',
    nextStep: 'Existing task', revision: 3 }] };
  const proposeTeamCardPlanning = vi.fn(async (input: Record<string, unknown>) => ({
    request: { id: 'request-1', cardId: input.cardId, sourceMessageId: input.sourceMessageId,
      sourceManagerReplyId: input.sourceManagerReplyId }, repeated: false }));
  const messages = vi.fn().mockResolvedValue([source]);
  const teamBoard = vi.fn().mockResolvedValue(board);
  const view = mount({ listTeamProjectMessages: messages, teamBoard,
    proposeTeamCardPlanning }, true, board.cards, false, true);
  try {
    await act(async () => { view.root.render(view.view(true, memberId, { cardId: topicCardId, token: 1 })); });
    const button = (text: string) => [...view.host.querySelectorAll('button')].find(item => item.textContent === text)!;
    await act(async () => { button('Planung aus Nachricht vorschlagen').click(); });
    const field = view.host.querySelector<HTMLInputElement>('[aria-label="Nächster Schritt aus Gespräch"]')!;
    expect(teamBoard).toHaveBeenLastCalledWith({ workspaceId, projectId, focusCardId: topicCardId, expectedMemberId: memberId });
    expect(field.value).toBe('Existing task');
    expect(view.host.querySelector<HTMLSelectElement>('[aria-label="Karte für Planungsvorschlag"]')?.disabled).toBe(true);
    await act(async () => { button('Nachricht als nächsten Schritt übernehmen').click(); });
    expect(field.value).toBe(source.body);
    expect(view.host.textContent).toContain('Bisheriger Schritt');
    expect(proposeTeamCardPlanning).not.toHaveBeenCalled();
    messages.mockResolvedValueOnce([{ ...source, topicCardId: 'other' }]);
    await act(async () => { button('Zur Prüfung einreichen').click(); });
    expect(proposeTeamCardPlanning).not.toHaveBeenCalled();
    expect(field.value).toBe(source.body);
    await act(async () => { button('Zur Prüfung einreichen').click(); });
    expect(messages).toHaveBeenLastCalledWith({ workspaceId, projectId, topicCardId, expectedMemberId: memberId });
    expect(proposeTeamCardPlanning).toHaveBeenCalledTimes(1);
    expect(proposeTeamCardPlanning).toHaveBeenCalledWith(expect.objectContaining({ cardId: topicCardId, baseRevision: 3,
      sourceMessageId: source.id, sourceManagerReplyId: null, nextStep: source.body, planningArea: 'Current area',
      rationale: 'Bitte den Vorschlag aus dem Kartengespräch prüfen.' }));
    expect(view.host.textContent).toContain('bis zur Prüfung durch Owner oder Projekt-Admin unverändert');
  } finally { await view.unmount(); }
});

it.each(['A'.repeat(241), 'One\nTwo', '[Sensitive planning text hidden]'])('keeps an unsuitable card message out of automatic prefill', async body => {
  const topicCardId = 'card-1';
  const source = sample({ topicCardId, body });
  const card = { id: topicCardId, title: 'Review', nextStep: 'Original step', revision: 1 };
  const view = mount({ listTeamProjectMessages: async () => [source], teamBoard: async () => ({ cards: [card] }) },
    true, [card], false, true);
  try {
    await act(async () => { view.root.render(view.view(true, memberId, { cardId: topicCardId, token: 1 })); });
    await act(async () => { [...view.host.querySelectorAll('button')].find(item =>
      item.textContent === 'Planung aus Nachricht vorschlagen')!.click(); });
    expect(view.host.textContent).not.toContain('Nachricht als nächsten Schritt übernehmen');
    expect(view.host.querySelector<HTMLInputElement>('[aria-label="Nächster Schritt aus Gespräch"]')?.value).toBe('Original step');
  } finally { await view.unmount(); }
});

it('does not silently cut a multi-line manager answer into a card step', async () => {
  const source = sample();
  const reply = { id: 'manager-long', projectId, mutationId: 'reply-mutation', sourceMessageId: source.id,
    sourceCreatedAt: source.createdAt, topicCardId: null, question: 'What next?',
    body: 'First review the owner.\nThen agree on the handoff.', citedMessageIds: [source.id],
    agentId: 'codex', agentName: 'Codex', createdAt: '2026-11-29T05:01:00.000Z' };
  const proposeTeamCardPlanning = vi.fn();
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([source]),
    listTeamManagerReplies: vi.fn().mockResolvedValue([reply]),
    teamBoard: vi.fn().mockResolvedValue({ cards: [{ id: 'card-1', title: 'Review setup',
      planningArea: 'Current area', nextStep: 'Current step', revision: 3 }] }),
    proposeTeamCardPlanning }, true, [{ id: 'card-1', title: 'Review setup' }], false, true);
  try {
    await act(async () => { view.root.render(view.view()); });
    await act(async () => { [...view.host.querySelectorAll('button')].find((item) =>
      item.textContent === 'Planung aus Antwort vorschlagen')!.click(); });
    expect(view.host.textContent).toContain('Formuliere den konkreten nächsten Schritt selbst');
    expect([...view.host.querySelectorAll('button')].some((item) =>
      item.textContent === 'Antwort als nächsten Schritt in Entwurf setzen')).toBe(false);
    expect(view.host.querySelector<HTMLInputElement>('[aria-label="Nächster Schritt aus Gespräch"]')?.value)
      .toBe('Current step');
    expect(proposeTeamCardPlanning).not.toHaveBeenCalled();
  } finally { await view.unmount(); }
});

it('keeps a chat proposal editable when the card changes and requires an explicit new baseline', async () => {
  const source = sample();
  const initial = { cards: [{ id: 'card-1', title: 'Review setup', planningArea: 'Old area',
    nextStep: 'Old step', revision: 1 }] };
  const revised = { cards: [{ id: 'card-1', title: 'Review setup', planningArea: 'New area',
    nextStep: 'New step', revision: 2 }] };
  const teamBoard = vi.fn().mockResolvedValueOnce(initial).mockResolvedValue(revised);
  const proposeTeamCardPlanning = vi.fn(async (input: Record<string, unknown>) => ({
    request: { id: 'request-1', cardId: input.cardId, sourceMessageId: input.sourceMessageId,
      sourceManagerReplyId: input.sourceManagerReplyId }, repeated: false }));
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([source]), teamBoard,
    proposeTeamCardPlanning }, true, [{ id: 'card-1', title: 'Review setup' }], false, true);
  try {
    await act(async () => { view.root.render(view.view()); });
    await act(async () => { [...view.host.querySelectorAll('button')].find((item) =>
      item.textContent === 'Planung aus Nachricht vorschlagen')!.click(); });
    await typeInto(view.host.querySelector<HTMLTextAreaElement>('[aria-label="Begründung aus Gespräch"]')!,
      'The original idea still matters.');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-chat-planning-draft button[type="submit"]')!.click(); });
    expect(proposeTeamCardPlanning).not.toHaveBeenCalled();
    expect(view.host.textContent).toContain('Neuer Kartenstand');
    expect(view.host.querySelector<HTMLButtonElement>('.team-chat-planning-draft button[type="submit"]')?.disabled).toBe(true);
    await act(async () => { [...view.host.querySelectorAll('button')].find((item) =>
      item.textContent === 'Aktuellen Kartenstand als Entwurf laden')!.click(); });
    expect(view.host.querySelector<HTMLInputElement>('[aria-label="Planungsbereich aus Gespräch"]')?.value).toBe('New area');
    expect(view.host.querySelector<HTMLTextAreaElement>('[aria-label="Begründung aus Gespräch"]')?.value)
      .toBe('The original idea still matters.');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-chat-planning-draft button[type="submit"]')!.click(); });
    expect(proposeTeamCardPlanning).toHaveBeenCalledWith(expect.objectContaining({ baseRevision: 2,
      planningArea: 'New area', nextStep: 'New step' }));
  } finally { await view.unmount(); }
});

it('saves one team manager from the empty composer and keeps the unsent human draft', async () => {
  let selected = false;
  const agents = vi.fn().mockResolvedValue([{ id: fixedManager.agentId, name: 'Mira', kind: 'codex',
    model: null, enabled: true, role: 'design' }]);
  const teamManagerSettings = vi.fn(async () => selected ? fixedManager : {
    ...fixedManager, agentId: null, agentName: null, revision: 2,
  });
  const saveTeamManagerSettings = vi.fn(async () => { selected = true; return fixedManager; });
  const postTeamProjectMessage = vi.fn(), requestTeamManagerReply = vi.fn();
  const view = mount({ teamManagerSettings, saveTeamManagerSettings, agents,
    listTeamProjectMessages: vi.fn().mockResolvedValue([]), postTeamProjectMessage, requestTeamManagerReply }, true, [], true);
  const prototype = HTMLDialogElement.prototype;
  const stubDialog = !prototype.showModal;
  if (stubDialog) {
    prototype.showModal = function () { this.open = true; };
    prototype.close = function () { this.open = false; };
  }
  try {
    await act(async () => { view.root.render(view.view()); });
    expect(view.host.querySelector('.team-discussion-ask-button')).toBeNull();
    const body = view.host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(body, 'Für das Team');
      body.dispatchEvent(new Event('input', { bubbles: true }));
      view.host.querySelector<HTMLButtonElement>('.team-manager-configure')!.click();
    });
    const picker = view.host.querySelector<HTMLSelectElement>('dialog[open] .team-manager-fields select')!;
    expect(picker.value).toBe('');
    expect(picker.options[1]?.text).toContain('Mira · Codex · Design');
    await act(async () => {
      picker.value = fixedManager.agentId;
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(saveTeamManagerSettings).not.toHaveBeenCalled();
    await act(async () => { view.host.querySelector<HTMLButtonElement>('dialog .primary-button')!.click(); });
    expect(saveTeamManagerSettings).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId, agentId: fixedManager.agentId, expectedRevision: 2, memberQuestionsEnabled: false,
    }));
    expect(view.host.querySelector('dialog')).toBeNull();
    expect(view.host.querySelector('.team-discussion-manager .agent-identity')?.getAttribute('title')).toBe('Mira · Codex · Management');
    expect(view.host.querySelector('.team-discussion-ask-button')).not.toBeNull();
    expect(body.value).toBe('Für das Team');
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
    expect(requestTeamManagerReply).not.toHaveBeenCalled();
    await act(async () => { view.root.render(view.view(false)); });
    await act(async () => { view.root.render(view.view()); });
    expect(view.host.querySelector('.team-discussion-manager')?.textContent).toContain('Mira');
  } finally {
    await view.unmount();
    if (stubDialog) { Reflect.deleteProperty(prototype, 'showModal'); Reflect.deleteProperty(prototype, 'close'); }
  }
});

it.each([{ agentEnabled: false }, { repliesSupported: false }, { repliesSupported: undefined },
  { agentKind: 'gemini' }])('keeps human messages available for members when manager calls are unavailable (%o)', async (state) => {
  const view = mount({ teamManagerSettings: vi.fn().mockResolvedValue({ ...fixedManager, memberQuestionsEnabled: true, ...state }),
    listTeamProjectMessages: vi.fn().mockResolvedValue([sample()]) }, true, [], false, true);
  try {
    await act(async () => { view.root.render(view.view()); });
    expect(view.host.querySelector('.team-discussion-manager')?.textContent).toContain('Mira');
    expect(view.host.querySelector('.team-manager-configure')).toBeNull();
    // On a hosted team the button only addresses the message to the manager. A person lets it answer.
    expect(view.host.querySelectorAll('.team-discussion-ask-button')).toHaveLength('repliesSupported' in state && state.repliesSupported === false ? 1 : 0);
    expect(view.host.textContent).not.toContain('Manager zu dieser Nachricht fragen');
    expect(view.host.querySelector<HTMLTextAreaElement>('#team-discussion-body')?.disabled).toBe(false);
  } finally { await view.unmount(); }
});

it.each([
  [{ agentEnabled: false }, {}, 'Der Team-Manager Mira ist ausgeschaltet. Der Team-Owner kann ihn auf seinem Gerät einschalten'],
  [{ agentKind: 'gemini' }, {}, 'Mira (Gemini CLI) kann das hier noch nicht übernehmen.'],
  [{ agentId: null, agentName: null }, {}, 'Noch kein Team-Manager gewählt.'],
  [{ memberQuestionsEnabled: false }, {}, 'Der Team-Owner hat Fragen von Mitgliedern nicht freigegeben.'],
  [{}, { canPropose: false }, 'Den Team-Manager fragen nur Mitglieder mit Planungsrecht.'],
] as [object, { canPropose?: boolean }, string][])('says why the team manager does not answer instead of only calling it unavailable (%o %o)', async (state, rights, reason) => {
  const view = mount({ teamManagerSettings: vi.fn().mockResolvedValue({ ...fixedManager, memberQuestionsEnabled: true, ...state }),
    listTeamProjectMessages: vi.fn().mockResolvedValue([sample()]) }, true, [], false, rights.canPropose ?? true);
  try {
    await act(async () => { view.root.render(view.view()); });
    expect(view.host.querySelector('.team-discussion-manager .team-manager-reason')?.textContent).toContain(reason);
    expect(view.host.querySelector('.team-discussion-ask-button')).toBeNull();
  } finally { await view.unmount(); }
});

it('lets a member ask a team manager that runs with Claude Code', async () => {
  const view = mount({ teamManagerSettings: vi.fn().mockResolvedValue({ ...fixedManager, agentKind: 'claude', memberQuestionsEnabled: true }),
    listTeamProjectMessages: vi.fn().mockResolvedValue([sample()]) }, true, [], false, true);
  try {
    await act(async () => { view.root.render(view.view()); });
    expect(view.host.querySelector('.team-manager-reason')).toBeNull();
    expect(view.host.querySelector('.team-discussion-ask-button')).not.toBeNull();
  } finally { await view.unmount(); }
});

it('marks a reply with the program of today\'s manager only when the same agent wrote it', async () => {
  const source = sample();
  const reply = (id: string, agentId: string, agentName: string) => ({ id, projectId, mutationId: id, sourceMessageId: source.id,
    sourceCreatedAt: source.createdAt, topicCardId: null, question: 'What next?', body: 'Answer', citedMessageIds: [source.id],
    agentId, agentName, createdAt: '2026-11-29T05:01:00.000Z' });
  const view = mount({ teamManagerSettings: vi.fn().mockResolvedValue({ ...fixedManager, agentKind: 'claude', memberQuestionsEnabled: true }),
    listTeamProjectMessages: vi.fn().mockResolvedValue([source]),
    listTeamManagerReplies: vi.fn().mockResolvedValue([reply('one', 'agent-id', 'Mira'), reply('two', 'earlier', 'Nora')]) }, true, [], false, true);
  try {
    await act(async () => { view.root.render(view.view()); });
    expect(['one', 'two'].map(id => view.host.querySelector(`[data-manager-reply-id="${id}"] .agent-identity`)?.getAttribute('title')))
      .toEqual(['Mira · Claude Code · Management', 'Nora · Anbieter unbekannt · Management']);
  } finally { await view.unmount(); }
});

it('lets the owner on the host switch the manager on beside the conversation and keeps the draft', async () => {
  const profile = { id: fixedManager.agentId, name: 'Mira', kind: 'codex', command: 'codex', args: [], model: null, enabled: false };
  let on = false;
  const saveAgent = vi.fn(async input => { on = input.enabled; return input; });
  const view = mount({ teamManagerSettings: vi.fn(async () => ({ ...fixedManager, agentEnabled: on })),
    agents: vi.fn(async () => [{ ...profile, enabled: on }]), saveAgent, locateAgents: vi.fn().mockResolvedValue([]),
    listTeamProjectMessages: vi.fn().mockResolvedValue([sample()]) }, true, [], true);
  try {
    await act(async () => { view.root.render(view.view()); });
    await typeInto(view.host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!, 'Was ist als Nächstes dran?');
    const reason = view.host.querySelector('.team-manager-reason')!;
    expect(reason.textContent).toContain('Mira ist unter „Agenten“ ausgeschaltet.');
    expect(view.host.querySelector('.team-discussion-ask-button')).toBeNull();
    await act(async () => { reason.querySelector('button')!.click(); });
    expect(saveAgent).toHaveBeenCalledExactlyOnceWith({ ...profile, enabled: true });
    expect(view.host.querySelector('.team-manager-reason')).toBeNull();
    expect(view.host.querySelector<HTMLButtonElement>('.team-discussion-ask-button')?.disabled).toBe(false);
    expect(view.host.querySelector<HTMLTextAreaElement>('#team-discussion-body')?.value).toBe('Was ist als Nächstes dran?');
  } finally { await view.unmount(); }
});

it('offers an owner on the host only the choice while no manager is set', async () => {
  const view = mount({ teamManagerSettings: vi.fn().mockResolvedValue({ ...fixedManager, agentId: null, agentName: null }),
    listTeamProjectMessages: vi.fn().mockResolvedValue([sample()]) }, true, [], true);
  try {
    await act(async () => { view.root.render(view.view()); });
    expect(view.host.querySelector('.team-manager-configure')?.textContent).toBe('Team-Manager festlegen');
    expect(view.host.querySelector('.team-manager-reason')).toBeNull();
  } finally { await view.unmount(); }
});

it('explains a manager that did not answer in the language of the reader', async () => {
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([sample()]),
    requestTeamManagerReply: vi.fn().mockRejectedValue(new Error('Selected team manager CLI is unavailable or failed.')) }, true, [], true);
  try {
    await act(async () => { view.root.render(view.view()); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-manager-ask-link')!.click(); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-manager-ask-actions button:last-child')!.click(); });
    const alert = view.host.querySelector('.team-manager-ask [role="alert"]')?.textContent;
    expect(alert).toContain('Der Agent des Team-Managers hat nicht geantwortet.');
    expect(alert).not.toContain('Selected team manager');
  } finally { await view.unmount(); }
});

it('starts afresh after a definite failure, and keeps the request while an answer may still arrive', async () => {
  const requestTeamManagerReply = vi.fn().mockRejectedValue(new Error("Error invoking remote method 'requestTeamManagerReply': Error: A team manager reply is already running for this project."));
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([sample()]), requestTeamManagerReply }, true, [], true);
  const ask = () => act(async () => { view.host.querySelector<HTMLButtonElement>('.team-manager-ask-actions button:last-child')!.click(); });
  const alert = () => view.host.querySelector('.team-manager-ask [role="alert"]')!.textContent;
  const used = () => requestTeamManagerReply.mock.calls.map(([input]) => input.mutationId as string);
  try {
    await act(async () => { view.root.render(view.view()); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-manager-ask-link')!.click(); });
    await ask();
    expect(alert()).toBe('Der Team-Manager beantwortet in diesem Projekt gerade eine andere Frage. Warte kurz und frag dann noch einmal.');
    requestTeamManagerReply.mockRejectedValue(new Error('Coordinator is unavailable.'));
    await ask();
    expect(alert()).toContain('Prüfe den Verlauf.');
    await ask();
    expect(new Set(used())).toHaveLength(2);
    expect(used()[2]).toBe(used()[1]);
  } finally { await view.unmount(); }
});

it('shows members the provider, model and level that will answer, with the origin of an inherited model', async () => {
  for (const [settings, text] of [
    [{ model: null, profileModel: 'model-a', effort: 'xhigh' }, 'Codex · model-a (Profil) · Extra High'],
    [{ model: 'team-model', profileModel: 'model-a', effort: null }, 'Codex · team-model · Denkstufe: CLI-Standard'],
    // An older host does not say which model its profile uses. Do not claim the CLI default.
    [{ model: null, effort: 'high' }, 'Codex · High'],
  ] as const) {
    const view = mount({ teamManagerSettings: vi.fn().mockResolvedValue({ ...fixedManager, memberQuestionsEnabled: true, ...settings }),
      listTeamProjectMessages: vi.fn().mockResolvedValue([sample()]) }, true, [], false, true);
    try {
      await act(async () => { view.root.render(view.view()); });
      expect(view.host.querySelector('.team-discussion-manager .agent-setup-details')?.textContent).toBe(text);
      expect(view.host.querySelector('.team-discussion-manager .agent-setup')?.getAttribute('title')).toBe('Mira · ' + text);
    } finally { await view.unmount(); }
  }
});

it('refreshes a changed manager without automatically resending a question', async () => {
  const teamManagerSettings = vi.fn().mockResolvedValueOnce(fixedManager)
    .mockResolvedValue({ ...fixedManager, agentName: 'Lina', agentId: 'other', revision: 4 });
  const requestTeamManagerReply = vi.fn().mockRejectedValue(new Error('Die Manager-Auswahl hat sich geändert.'));
  const view = mount({ teamManagerSettings, requestTeamManagerReply,
    listTeamProjectMessages: vi.fn().mockResolvedValue([sample()]) }, true, [], true);
  try {
    await act(async () => { view.root.render(view.view()); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-manager-ask-link')!.click(); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-manager-ask-actions button:last-child')!.click(); });
    expect(requestTeamManagerReply).toHaveBeenCalledTimes(1);
    expect(view.host.querySelector('.team-discussion-manager')?.textContent).toContain('Lina');
    expect(view.host.textContent).toContain('Manager-Auswahl hat sich geändert');
  } finally { await view.unmount(); }
});

it('shows member manager questions only while the owner grant remains available', async () => {
  let allowed = true;
  const teamManagerSettings = vi.fn(async () => ({ ...fixedManager,
    memberQuestionsEnabled: allowed }));
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([sample()]),
    teamManagerSettings }, true, [], false, true);
  try {
    await act(async () => { view.root.render(view.view()); });
    expect(view.host.textContent).toContain('Manager zu dieser Nachricht fragen');
    allowed = false;
    await act(async () => { window.dispatchEvent(new CustomEvent('branchloom:team-manager-settings-changed',
      { detail: { workspaceId } })); });
    expect(view.host.textContent).not.toContain('Manager zu dieser Nachricht fragen');
    allowed = true;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(view.host.textContent).toContain('Manager zu dieser Nachricht fragen');
    teamManagerSettings.mockRejectedValueOnce(new Error('Access revoked'));
    await act(async () => { window.dispatchEvent(new CustomEvent('branchloom:team-manager-settings-changed',
      { detail: { workspaceId } })); });
    expect(view.host.textContent).not.toContain('Manager zu dieser Nachricht fragen');
  } finally { await view.unmount(); }
});

function mountManagerActivity() {
  const source = sample();
  const page = (manager: boolean) => ({ messages: [source], supportsManagerQuestions: false,
    activity: { lifetimeMs: 5_000, people: [{ id: 'editor', name: 'Lina', visibleForMs: 5_000 }], manager } });
  const teamDiscussionPage = vi.fn().mockResolvedValue(page(false));
  const replies: Array<Record<string, unknown>> = [];
  let confirm!: () => void, fail!: (error: Error) => void;
  const pending = new Promise<void>((resolve, reject) => { confirm = resolve; fail = reject; });
  const requestTeamManagerReply = vi.fn(async (input: { mutationId: string; question: string }) => {
    await pending;
    const reply = { id: 'reply', projectId, mutationId: input.mutationId, sourceMessageId: source.id,
      sourceCreatedAt: source.createdAt, topicCardId: null, question: input.question, body: 'Review the plan.',
      citedMessageIds: [source.id], agentId: fixedManager.agentId, agentName: fixedManager.agentName,
      createdAt: '2026-11-29T05:01:00.000Z' };
    replies.push(reply);
    return { reply, repeated: false };
  });
  const view = mount({ teamDiscussionPage, requestTeamManagerReply,
    listTeamManagerReplies: vi.fn(async () => [...replies]) }, true, [], true);
  const button = () => view.host.querySelector<HTMLButtonElement>('.team-manager-ask-actions button:last-child')!;
  const activity = () => view.host.querySelector('.team-typing')?.textContent;
  const refresh = () => act(async () => { view.host.querySelector<HTMLButtonElement>('.team-discussion-refresh')!.click(); });
  async function ask() {
    await act(async () => { view.root.render(view.view()); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-manager-ask-link')!.click(); });
    expect(button().textContent).toBe('Antwort anfordern');
    await act(async () => { button().click(); });
    expect(requestTeamManagerReply).toHaveBeenCalledOnce();
  }
  async function showManager() {
    teamDiscussionPage.mockResolvedValueOnce(page(true));
    await refresh();
    expect(activity()).toContain('Lina schreibt …');
    expect(activity()).toContain('Team-Manager bearbeitet eine Frage …');
  }
  function delayNextPage(manager: boolean) {
    let release!: () => void;
    const paused = new Promise<void>(resolve => { release = resolve; });
    const read = vi.fn(async () => { await paused; return page(manager); });
    teamDiscussionPage.mockImplementationOnce(read);
    return { read, release };
  }
  return { ...view, ask, button, activity, refresh, showManager, delayNextPage, confirm, fail };
}

it('waits for manager activity and ignores an in-flight activity read after a failed request', async () => {
  vi.useFakeTimers();
  const chat = mountManagerActivity();
  try {
    await chat.ask();
    expect(chat.button().disabled).toBe(true);
    expect(chat.button().textContent).toBe('Antwort angefordert …');
    expect(chat.activity()).toBe('Lina schreibt …');
    await chat.refresh();
    expect(chat.activity()).toBe('Lina schreibt …');
    await chat.showManager();
    expect(chat.button().disabled).toBe(true);
    expect(chat.button().textContent).toBe('Antwort angefordert …');

    const stale = chat.delayNextPage(true);
    await chat.refresh();
    expect(stale.read).toHaveBeenCalledOnce();
    expect(chat.activity()).toContain('Team-Manager bearbeitet eine Frage …');
    await act(async () => { chat.fail(new Error('Request failed')); });
    expect(chat.host.querySelector('[role="alert"]')?.textContent).toContain('Request failed');
    expect(chat.button().disabled).toBe(false);
    expect(chat.activity()).toBe('Lina schreibt …');
    await act(async () => { stale.release(); });
    expect(chat.activity()).toBe('Lina schreibt …');
    await chat.showManager();
  } finally { await chat.unmount(); vi.useRealTimers(); }
});

it('clears only manager activity as soon as the reply is confirmed, before the next page arrives', async () => {
  vi.useFakeTimers();
  const chat = mountManagerActivity();
  try {
    await chat.ask();
    await chat.showManager();
    const next = chat.delayNextPage(false);
    await act(async () => { chat.confirm(); });
    expect(next.read).toHaveBeenCalledOnce();
    expect(chat.activity()).toBe('Lina schreibt …');
    await act(async () => { next.release(); });
    expect(chat.host.textContent).toContain('Review the plan.');
    expect(chat.activity()).toBe('Lina schreibt …');
  } finally { await chat.unmount(); vi.useRealTimers(); }
});

it('shows a cited manager reply as AI, not a human post, and clears it after a failed authorized refresh', async () => {
  const source = sample();
  const replies: Array<Record<string, unknown>> = [];
  const listTeamManagerReplies = vi.fn(async () => replies);
  const postTeamProjectMessage = vi.fn();
  const requestTeamManagerReply = vi.fn(async (input: { mutationId: string; question: string }) => {
    const reply = { id: 'manager-reply', projectId, mutationId: input.mutationId,
      sourceMessageId: source.id, sourceCreatedAt: source.createdAt, topicCardId: null,
      question: input.question, body: 'First agree on navigation scope.',
      citedMessageIds: [source.id], agentId: 'agent-id', agentName: 'Codex',
      createdAt: '2026-11-29T05:01:00.000Z' };
    replies.push(reply);
    return { reply, repeated: false };
  });
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([source]),
    listTeamManagerReplies, requestTeamManagerReply, postTeamProjectMessage }, true, [], true);
  try {
    await act(async () => { view.root.render(view.view()); });
    const ask = [...view.host.querySelectorAll('button')].find((button) =>
      button.textContent === 'Manager zu dieser Nachricht fragen')!;
    await act(async () => { ask.click(); });
    expect(view.host.textContent).toContain('Quelle: Alex Morgan');
    expect(view.host.textContent).toContain('bis zu sieben ältere Nachrichten dieses Themas, bis zu drei Manager-Antworten darauf und bis zu 300 offene gemeinsame Karten mit Titel, Spalte und Planung, aber ohne Beschreibung, gehen an den Modellanbieter');
    expect(view.host.textContent).toContain('Deine Frage und die AI-Antwort werden für alle Projektmitglieder');
    const request = [...view.host.querySelectorAll('button')].find((button) => button.textContent === 'Antwort anfordern')!;
    await act(async () => { request.click(); });
    expect(requestTeamManagerReply).toHaveBeenCalledWith(expect.objectContaining({ workspaceId, projectId, expectedMemberId: memberId,
      sourceMessageId: source.id, question: 'Welche nächsten Schritte würdest du vorschlagen?' }));
    expect(view.host.textContent).toContain('First agree on navigation scope.');
    expect(view.host.textContent).toContain('AI-Vorschlag · keine Planänderung');
    expect(view.host.textContent).toContain('Manager · Codex');
    expect(view.host.querySelector('button[aria-label^="Quellnachricht"]')).toBeTruthy();
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
    listTeamManagerReplies.mockRejectedValueOnce(new Error('Access revoked'));
    await act(async () => { view.host.querySelector<HTMLButtonElement>('[aria-label="Teamgespräch aktualisieren"]')!.click(); });
    expect(view.host.textContent).not.toContain('First agree on navigation scope.');
    expect(view.host.textContent).toContain('Teamgespräch nicht erreichbar');
  } finally { await view.unmount(); }
});

it('posts a direct team question once and requests a sourced manager answer from the composer', async () => {
  const messages: TeamProjectMessage[] = [];
  const replies: Array<Record<string, unknown>> = [];
  const postTeamProjectMessage = vi.fn(async (input: { body: string; mutationId: string }) => {
    const message = sample({ id: 'direct-question', authorId: memberId, authorName: 'Me',
      body: input.body, mutationId: input.mutationId });
    messages.push(message);
    return { message, repeated: false };
  });
  const requestTeamManagerReply = vi.fn(async (input: { mutationId: string; sourceMessageId: string; question: string }) => {
    const reply = { id: 'direct-answer', projectId, mutationId: input.mutationId,
      sourceMessageId: input.sourceMessageId, sourceCreatedAt: messages[0]!.createdAt, topicCardId: null,
      question: input.question, body: 'The project plan has one card.', citedMessageIds: [messages[0]!.id],
      citedCards: [{ id: 'card-1', title: 'Plan the launch', column: 'To Do',
        updatedAt: '2026-11-29T05:00:00.000Z' }],
      agentId: 'agent-id', agentName: 'Codex', createdAt: '2026-11-29T05:01:00.000Z' };
    replies.push(reply);
    return { reply, repeated: false };
  });
  const view = mount({ listTeamProjectMessages: vi.fn(async () => messages),
    listTeamManagerReplies: vi.fn(async () => replies), postTeamProjectMessage, requestTeamManagerReply }, true, [], true);
  try {
    await act(async () => { view.root.render(view.view()); });
    const field = view.host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Was ist bisher geplant?');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-discussion-ask-button')!.click(); });
    expect(postTeamProjectMessage).toHaveBeenCalledTimes(1);
    expect(requestTeamManagerReply).toHaveBeenCalledWith(expect.objectContaining({
      expectedManagerId: fixedManager.agentId, expectedManagerRevision: 3,
      sourceMessageId: 'direct-question', question: 'Was ist bisher geplant?' }));
    expect(view.host.textContent).toContain('The project plan has one card.');
    expect(view.host.textContent).toContain('Plan the launch');
    expect(view.host.textContent).toContain('AI-Vorschlag · keine Planänderung');
  } finally { await view.unmount(); }
});

it('opens an older cited team message and discards a late source after access loss', async () => {
  const older = sample({ id: 'older-message', body: 'Original decision context.' });
  const newer = sample({ id: 'newer-message', body: 'A later team message.' });
  const reply = { id: 'manager-reply', projectId, mutationId: 'reply-mutation', sourceMessageId: older.id,
    sourceCreatedAt: older.createdAt, topicCardId: null, question: 'What next?',
    body: 'Review the original context.', citedMessageIds: [older.id], agentId: 'codex',
    agentName: 'Codex', createdAt: '2026-11-29T05:01:00.000Z' };
  let resolveLate!: (value: { replyId: string; message: TeamProjectMessage }) => void;
  const late = new Promise<{ replyId: string; message: TeamProjectMessage }>((resolve) => { resolveLate = resolve; });
  const teamManagerReplySource = vi.fn().mockResolvedValueOnce({ replyId: reply.id, message: older })
    .mockImplementationOnce(() => late);
  const listTeamManagerReplies = vi.fn().mockResolvedValueOnce([reply])
    .mockRejectedValueOnce(new Error('Access revoked'));
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([newer]),
    listTeamManagerReplies, teamManagerReplySource }, false);
  try {
    await act(async () => { view.root.render(view.view()); });
    const sourceButton = view.host.querySelector<HTMLButtonElement>('[aria-label^="Ältere Quellnachricht"]')!;
    expect(sourceButton).toBeTruthy();
    expect(view.host.textContent).not.toContain(older.body);
    await act(async () => { sourceButton.click(); });
    expect(teamManagerReplySource).toHaveBeenCalledWith({ workspaceId, projectId, expectedMemberId: memberId,
      replyId: reply.id, messageId: older.id, topicCardId: null });
    expect(view.host.querySelector('.team-manager-source-review')?.textContent).toContain(older.body);
    expect(view.host.textContent).toContain('AI-Vorschlag · keine Planänderung');

    await act(async () => { sourceButton.click(); });
    expect(view.host.querySelector('.team-manager-source-review')).toBeNull();
    await act(async () => { view.host.querySelector<HTMLButtonElement>('[aria-label="Teamgespräch aktualisieren"]')!.click(); });
    expect(view.host.textContent).toContain('Teamgespräch nicht erreichbar');
    await act(async () => { resolveLate({ replyId: reply.id, message: older }); });
    expect(view.host.textContent).not.toContain(older.body);
    expect(view.host.querySelector('.team-manager-source-review')).toBeNull();
  } finally { await view.unmount(); }
});

it('keeps human team chat available on an older host without the manager route, but fails closed on denial', async () => {
  const listTeamManagerReplies = vi.fn().mockRejectedValueOnce(new Error('Coordinator request failed (HTTP 404).'))
    .mockRejectedValueOnce(new Error('Coordinator request failed (HTTP 403).'));
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([sample()]),
    listTeamManagerReplies }, true);
  try {
    await act(async () => { view.root.render(view.view()); });
    expect(view.host.textContent).toContain('Let us review the plan together.');
    expect(view.host.textContent).not.toContain('Teamgespräch nicht erreichbar');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('[aria-label="Teamgespräch aktualisieren"]')!.click(); });
    expect(view.host.textContent).not.toContain('Let us review the plan together.');
    expect(view.host.textContent).toContain('Teamgespräch nicht erreichbar');
  } finally { await view.unmount(); }
});

it('retries an uncertain manager request with its original mutation ID', async () => {
  const source = sample();
  const requestTeamManagerReply = vi.fn().mockRejectedValueOnce(new Error('Network reply unavailable'))
    .mockImplementationOnce(async (input: { mutationId: string; question: string }) => ({
      reply: { id: 'reply', projectId, mutationId: input.mutationId, sourceMessageId: source.id,
        topicCardId: null, question: input.question }, repeated: true,
    }));
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([source]),
    requestTeamManagerReply }, true, [], true);
  try {
    await act(async () => { view.root.render(view.view()); });
    const ask = [...view.host.querySelectorAll('button')].find((button) =>
      button.textContent === 'Manager zu dieser Nachricht fragen')!;
    await act(async () => { ask.click(); });
    const request = [...view.host.querySelectorAll('button')].find((button) => button.textContent === 'Antwort anfordern')!;
    await act(async () => { request.click(); });
    expect(view.host.textContent).toContain('Network reply unavailable');
    await act(async () => { request.click(); });
    expect(requestTeamManagerReply).toHaveBeenCalledTimes(2);
    expect(requestTeamManagerReply.mock.calls[0]![0].mutationId)
      .toBe(requestTeamManagerReply.mock.calls[1]![0].mutationId);
  } finally { await view.unmount(); }
});

it('requires a separate click and mutation ID for a new member attempt after an already-started response', async () => {
  const source = sample();
  const requestTeamManagerReply = vi.fn()
    .mockRejectedValueOnce(new Error('CLI failed'))
    .mockRejectedValueOnce(new Error('This member manager request already started.'))
    .mockRejectedValueOnce(new Error('CLI failed again'));
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([source]),
    teamManagerSettings: vi.fn().mockResolvedValue({ ...fixedManager, memberQuestionsEnabled: true }),
    requestTeamManagerReply }, false, [], false, true);
  try {
    await act(async () => { view.root.render(view.view()); });
    const ask = [...view.host.querySelectorAll('button')].find((button) =>
      button.textContent === 'Manager zu dieser Nachricht fragen')!;
    await act(async () => { ask.click(); });
    const request = [...view.host.querySelectorAll('button')].find((button) =>
      button.textContent === 'Antwort anfordern')!;
    await act(async () => { request.click(); });
    await act(async () => { request.click(); });
    expect(view.host.textContent).toContain('startest du einen neuen Versuch');
    expect(requestTeamManagerReply.mock.calls[0]![0].mutationId)
      .toBe(requestTeamManagerReply.mock.calls[1]![0].mutationId);
    await act(async () => { request.click(); });
    expect(requestTeamManagerReply.mock.calls[2]![0].mutationId)
      .not.toBe(requestTeamManagerReply.mock.calls[0]![0].mutationId);
  } finally { await view.unmount(); }
});

it('lets a non-owner read a saved manager reply without showing a paid request action', async () => {
  const source = sample();
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([source]),
    listTeamManagerReplies: vi.fn().mockResolvedValue([{ id: 'manager-reply', projectId,
      mutationId: 'mutation-manager', sourceMessageId: source.id,
      sourceCreatedAt: source.createdAt, topicCardId: null,
      question: 'What next?', body: 'Review the source first.', citedMessageIds: [source.id],
      agentId: 'agent-id', agentName: 'Codex', createdAt: '2026-11-29T05:01:00.000Z' }]) },
  false);
  try {
    await act(async () => { view.root.render(view.view()); });
    expect(view.host.textContent).toContain('Review the source first.');
    expect(view.host.textContent).toContain('AI-Vorschlag · keine Planänderung');
    expect(view.host.textContent).not.toContain('Manager zu dieser Nachricht fragen');
  } finally { await view.unmount(); }
});

it.each([false, true])('shows member manager questions only with planning rights (%s)', async (canPropose) => {
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([sample()]),
    teamManagerSettings: vi.fn().mockResolvedValue({ ...fixedManager, memberQuestionsEnabled: true }) },
  false, [], false, canPropose);
  try {
    await act(async () => { view.root.render(view.view()); });
    expect(Boolean([...view.host.querySelectorAll('button')].find((button) =>
      button.textContent === 'Manager zu dieser Nachricht fragen'))).toBe(canPropose);
  } finally { await view.unmount(); }
});

it('shows only source-backed run notices for the selected card topic', async () => {
  const cardId = 'card-run';
  const now = new Date().toISOString();
  const teamMemberRunEvents = vi.fn();
  const teamCardRunEvents = vi.fn().mockResolvedValueOnce({ events: [
    { sequence: 17, projectId, runId: 'run-17', cardId, cardTitle: 'Review setup',
      actorId: 'member-a', actorName: 'Ada', kind: 'failed', occurredAt: now },
  ], hasMore: true, observedAt: now }).mockResolvedValueOnce({ events: [
    { sequence: 7, projectId, runId: 'run-7', cardId, cardTitle: 'Review setup',
      actorId: 'member-c', actorName: 'Carl', kind: 'succeeded', occurredAt: now },
  ], hasMore: false, observedAt: now }).mockRejectedValueOnce(new Error('Access revoked'));
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([]),
    teamMemberRunEvents, teamCardRunEvents },
    false, [{ id: cardId, title: 'Review setup' }]);
  try {
    await act(async () => { view.root.render(view.view()); });
    expect(view.host.textContent).not.toContain('Agentenlauf');
    await chooseFirstCard(view.host);
    expect(view.host.textContent).toContain('Fehlgeschlagen');
    expect(view.host.textContent).toContain('Quelle #17');
    expect(view.host.textContent).toContain('Zuletzt abgerufen');
    expect(view.host.textContent).toContain('kein Live-Prozessbeleg');
    expect(view.host.textContent).toContain('Weitere ältere Kartenereignisse sind abrufbar.');
    expect(view.host.querySelector<HTMLTimeElement>('.team-discussion-run-updates > p time')?.dateTime).toBe(now);
    expect(teamMemberRunEvents).not.toHaveBeenCalled();
    expect(teamCardRunEvents).toHaveBeenCalledWith({ workspaceId, projectId, expectedMemberId: memberId, cardId });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-discussion-run-more')!.click(); });
    expect(teamCardRunEvents).toHaveBeenLastCalledWith({ workspaceId, projectId, expectedMemberId: memberId, cardId, beforeSequence: 17 });
    expect(view.host.textContent).toContain('Quelle #7');
    expect(view.host.textContent).toContain('Carl');
    expect(view.host.textContent).not.toContain('Weitere ältere Kartenereignisse sind abrufbar.');
    await act(async () => { [...view.host.querySelectorAll<HTMLButtonElement>('.team-discussion-run-more')]
      .find((button) => button.textContent === 'Neueste Meldungen laden')!.click(); });
    expect(view.host.textContent).not.toContain('Quelle #17');
    expect(view.host.textContent).not.toContain('Quelle #7');
    expect(view.host.textContent).toContain('Laufmeldungen derzeit nicht erreichbar.');
  } finally { await view.unmount(); }
});

it('shows a saved coordinator system post once after reconnect and clears it on revoked access', async () => {
  const cardId = 'card-run';
  const now = new Date().toISOString();
  const event = { sequence: 17, projectId, runId: 'run-17', cardId, cardTitle: 'Review setup',
    actorId: 'member-a', actorName: 'Ada', kind: 'failed', occurredAt: now };
  const post = { sourceSequence: 17, projectId, runId: 'run-17', cardId, cardTitle: 'Review setup',
    actorId: 'member-a', actorName: 'Ada', kind: 'failed',
    body: 'Das Mitglied hat den Agentenlauf als fehlgeschlagen gemeldet.', createdAt: now };
  const page = { events: [event], systemMessages: [post], hasMore: false, observedAt: now };
  let resolveReconnect!: (value: typeof page) => void;
  const reconnect = new Promise<typeof page>((resolve) => { resolveReconnect = resolve; });
  const teamCardRunEvents = vi.fn().mockResolvedValueOnce(page).mockReturnValueOnce(reconnect)
    .mockRejectedValueOnce(new Error('Access revoked'));
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([]), teamCardRunEvents },
    false, [{ id: cardId, title: 'Review setup' }]);
  try {
    await act(async () => { view.root.render(view.view()); });
    await chooseFirstCard(view.host);
    expect(view.host.querySelectorAll('[aria-label="Gespeicherte Systemmeldungen"] li')).toHaveLength(1);
    expect(view.host.textContent).toContain(post.body);
    expect(view.host.textContent).not.toContain('Fehlgeschlagen');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(view.host.textContent).not.toContain(post.body);
    await act(async () => { resolveReconnect(page); });
    expect(view.host.querySelectorAll('[aria-label="Gespeicherte Systemmeldungen"] li')).toHaveLength(1);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(view.host.textContent).not.toContain(post.body);
    expect(view.host.textContent).toContain('Laufmeldungen derzeit nicht erreichbar.');
  } finally { await view.unmount(); }
});

it('hides previous card facts while a newly visible tab rechecks access', async () => {
  const cardId = 'card-run';
  const now = new Date().toISOString();
  const event = { sequence: 17, projectId, runId: 'run-17', cardId, cardTitle: 'Review setup',
    actorId: 'member-a', actorName: 'Ada', kind: 'failed', occurredAt: now };
  let resolveRead!: (page: { events: typeof event[]; hasMore: boolean; observedAt: string }) => void;
  const delayed = new Promise<{ events: typeof event[]; hasMore: boolean; observedAt: string }>((resolve) => {
    resolveRead = resolve;
  });
  const teamCardRunEvents = vi.fn().mockResolvedValueOnce({ events: [event], hasMore: false, observedAt: now })
    .mockReturnValueOnce(delayed);
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([]), teamCardRunEvents },
    false, [{ id: cardId, title: 'Review setup' }]);
  try {
    await act(async () => { view.root.render(view.view()); });
    await chooseFirstCard(view.host);
    expect(view.host.textContent).toContain('Quelle #17');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(teamCardRunEvents).toHaveBeenCalledTimes(2);
    expect(view.host.textContent).not.toContain('Quelle #17');
    await act(async () => { resolveRead({ events: [{ ...event, sequence: 18 }], hasMore: false,
      observedAt: new Date().toISOString() }); });
    expect(view.host.textContent).toContain('Quelle #18');
  } finally { await view.unmount(); }
});

it('ignores a delayed older page after visibility requires a fresh authorized read', async () => {
  const cardId = 'card-run';
  const now = new Date().toISOString();
  const event = { sequence: 17, projectId, runId: 'run-17', cardId, cardTitle: 'Review setup',
    actorId: 'member-a', actorName: 'Ada', kind: 'failed', occurredAt: now };
  type Page = { events: typeof event[]; hasMore: boolean; observedAt: string };
  let resolveOlder!: (page: Page) => void;
  let resolveFresh!: (page: Page) => void;
  const older = new Promise<Page>((resolve) => { resolveOlder = resolve; });
  const fresh = new Promise<Page>((resolve) => { resolveFresh = resolve; });
  const teamCardRunEvents = vi.fn().mockResolvedValueOnce({ events: [event], hasMore: true, observedAt: now })
    .mockReturnValueOnce(older).mockReturnValueOnce(fresh);
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([]), teamCardRunEvents },
    false, [{ id: cardId, title: 'Review setup' }]);
  try {
    await act(async () => { view.root.render(view.view()); });
    await chooseFirstCard(view.host);
    expect(view.host.textContent).toContain('Quelle #17');
    act(() => { view.host.querySelector<HTMLButtonElement>('.team-discussion-run-more')!.click(); });
    expect(teamCardRunEvents).toHaveBeenLastCalledWith({ workspaceId, projectId, expectedMemberId: memberId, cardId,
      beforeSequence: 17 });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(teamCardRunEvents).toHaveBeenCalledTimes(3);
    expect(view.host.textContent).not.toContain('Quelle #17');
    await act(async () => { resolveOlder({ events: [{ ...event, sequence: 7 }], hasMore: false,
      observedAt: now }); });
    expect(view.host.textContent).not.toContain('Quelle #7');
    expect(view.host.textContent).not.toContain('Quelle #17');
    const freshAt = new Date(Date.parse(now) + 1_000).toISOString();
    await act(async () => { resolveFresh({ events: [{ ...event, sequence: 18 }], hasMore: false,
      observedAt: freshAt }); });
    expect(view.host.textContent).toContain('Quelle #18');
    expect(view.host.textContent).not.toContain('Quelle #7');
    expect(view.host.querySelector<HTMLTimeElement>('.team-discussion-run-updates > p time')?.dateTime).toBe(freshAt);
  } finally { await view.unmount(); }
});

it('keeps card-topic messages and sends scoped to the selected card', async () => {
  const cardId = 'card-topic';
  const listTeamProjectMessages = vi.fn(async (input: { topicCardId: string | null }) =>
    input.topicCardId === cardId ? [sample({ body: 'Card planning', topicCardId: cardId })] :
      [sample({ body: 'General planning' })]);
  const postTeamProjectMessage = vi.fn(async (input: { mutationId: string; body: string; topicCardId: string | null }) => ({
    message: sample({ mutationId: input.mutationId, authorId: memberId,
      body: input.body, topicCardId: input.topicCardId }), repeated: false,
  }));
  const view = mount({ listTeamProjectMessages, postTeamProjectMessage }, true,
    [{ id: cardId, title: 'Review setup' }]);
  try {
    await act(async () => { view.root.render(view.view()); });
    expect(view.host.textContent).toContain('General planning');
    await chooseFirstCard(view.host);
    expect(view.host.querySelector('.team-discussion-channels button[title]')?.textContent).toBe('Review setup');
    expect(listTeamProjectMessages).toHaveBeenLastCalledWith({ workspaceId, projectId, expectedMemberId: memberId, topicCardId: cardId });
    expect(view.host.textContent).toContain('Card planning');
    expect(view.host.textContent).not.toContain('General planning');
    await typeInto(view.host.querySelector('textarea')!, 'Let us inspect this card.');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-discussion-compose-actions [type=submit]')!.click(); });
    expect(postTeamProjectMessage).toHaveBeenCalledWith(expect.objectContaining({ topicCardId: cardId,
      body: 'Let us inspect this card.' }));
  } finally { await view.unmount(); }
});

it('keeps unsent text with its original topic when switching threads', async () => {
  const cardId = 'card-draft';
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([]) }, true,
    [{ id: cardId, title: 'Planning card' }]);
  try {
    await act(async () => { view.root.render(view.view()); });
    await typeInto(view.host.querySelector('textarea')!, 'General draft');
    const generalChannel = view.host.querySelector<HTMLButtonElement>('.team-discussion-channels button:first-of-type')!;
    await chooseFirstCard(view.host);
    expect(view.host.querySelector('.team-discussion-channels button[title]')).toBeNull();
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('');
    await typeInto(view.host.querySelector('textarea')!, 'Card draft');
    await act(async () => { generalChannel.click(); });
    expect(generalChannel.getAttribute('aria-current')).toBe('page');
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('General draft');
    const cardChannel = view.host.querySelector<HTMLButtonElement>('.team-discussion-channels button[title="Planning card"]')!;
    expect(cardChannel.textContent).toContain('Entwurf');
    await act(async () => { cardChannel.click(); });
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Card draft');
  } finally { await view.unmount(); }
});

it.each(['append', 'cancel'])('returns focus to the existing draft after choosing %s for prepared text', async action => {
  const signal = vi.fn().mockResolvedValue(undefined);
  const post = vi.fn();
  const { host, root, view, unmount } = mount({
    teamDiscussionPage: vi.fn().mockResolvedValue({ messages: [], supportsManagerQuestions: false,
      activity: { lifetimeMs: 5_000, people: [], manager: false } }),
    setTeamDiscussionTyping: signal, postTeamProjectMessage: post,
  });
  try {
    await act(async () => { root.render(view()); });
    const field = host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!;
    await act(async () => { field.focus(); });
    await typeInto(field, 'My draft');
    await act(async () => { root.render(view(true, memberId, { cardId: null, token: 1, draft: 'Prepared text' })); });
    expect(field.value).toBe('My draft');
    expect(host.querySelector('.team-discussion-pending bdi')?.textContent).toBe('Prepared text');
    const button = host.querySelectorAll<HTMLButtonElement>('.team-discussion-pending button')[action === 'append' ? 0 : 1]!;
    await act(async () => { button.focus(); });
    expect(document.activeElement).toBe(button);
    await act(async () => { button.click(); });
    expect(host.querySelector('.team-discussion-pending')).toBeNull();
    expect(field.value).toBe(action === 'append' ? 'My draft\nPrepared text' : 'My draft');
    expect(document.activeElement).toBe(field);
    expect(post).not.toHaveBeenCalled();
    expect(signal.mock.calls.map(([pulse]) => pulse.typing)).toEqual([true, false]);
  } finally { await unmount(); }
});

it('opens a notified card topic without carrying over the general composer draft', async () => {
  const cardId = 'card-notified';
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([]) }, true,
    [{ id: cardId, title: 'Planning card' }]);
  try {
    await act(async () => { view.root.render(view.view()); });
    await typeInto(view.host.querySelector('textarea')!, 'General draft');
    await act(async () => { view.root.render(view.view(true, memberId, { cardId, token: 1 })); });
    expect(view.host.querySelector<HTMLSelectElement>('.team-discussion-topic select')?.value).toBe(cardId);
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('');
    await act(async () => {
      const select = view.host.querySelector<HTMLSelectElement>('.team-discussion-topic select')!;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, '');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('General draft');
  } finally { await view.unmount(); }
});

it('lets a read-only member mute one topic without hiding its messages', async () => {
  const setTeamTopicMute = vi.fn(async (input: { topicCardId: string | null; muted: boolean }) => input);
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([sample()]),
    setTeamTopicMute }, false);
  try {
    await act(async () => { view.root.render(view.view()); });
    const button = view.host.querySelector<HTMLButtonElement>('.team-discussion-mute')!;
    expect(button.getAttribute('aria-pressed')).toBe('false');
    await act(async () => { button.click(); });
    expect(setTeamTopicMute).toHaveBeenCalledWith({ workspaceId, projectId, expectedMemberId: memberId, topicCardId: null, muted: true });
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(view.host.textContent).toContain('Let us review the plan together.');
  } finally { await view.unmount(); }
});

it.each(['', 'General draft'])('keeps the card draft separate when a general outbox entry clears during the topic switch (general draft: "%s")', async general => {
  vi.useFakeTimers();
  const pendingTeamProjectMessages = vi.fn().mockResolvedValue([]);
  const postTeamProjectMessage = vi.fn();
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([]), pendingTeamProjectMessages, postTeamProjectMessage },
    true, [{ id: 'card-a', title: 'Card A' }]);
  const body = () => view.host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!;
  const openCard = () => chooseFirstCard(view.host);
  try {
    await act(async () => view.root.render(view.view()));
    if (general) await typeInto(body(), general);
    await openCard();
    await typeInto(body(), 'Correction for card A');
    // A concurrent whiteboard share completes between the poll and the general topic read.
    pendingTeamProjectMessages.mockClear().mockResolvedValueOnce([{ workspaceId, projectId, memberId,
      mutationId: 'whiteboard-share', body: TEAM_WHITEBOARD_AI_MESSAGE_PREFIX + 'Shared plan', topicCardId: null }])
      .mockResolvedValueOnce([]);
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(pendingTeamProjectMessages).toHaveBeenCalledTimes(2);
    expect(view.host.querySelector<HTMLSelectElement>('.team-discussion-topic select')?.value).toBe('');
    expect(body().value).toBe(general);
    expect(view.host.querySelector<HTMLButtonElement>('.team-discussion-compose [type=submit]')?.disabled).toBe(!general);
    await openCard();
    expect(body().value).toBe('Correction for card A');
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
  } finally { await view.unmount(); vi.useRealTimers(); }
});

it.each(['confirmed immediately', 'confirmed later', 'discarded locally', 'retried with identical text'])(
  'keeps the general draft without restarting typing when a message from another window is %s', async outcome => {
    const queued = { workspaceId, projectId, memberId, mutationId: 'other-window', body: 'Shared update', topicCardId: null };
    const retry = outcome === 'retried with identical text';
    const draft = retry ? queued.body : '  Still editing\nthis reply.  ';
    const page = { messages: [], supportsManagerQuestions: false, activity: { lifetimeMs: 5_000, people: [], manager: false } };
    const teamDiscussionPage = vi.fn().mockResolvedValue(page);
    const pendingTeamProjectMessages = vi.fn().mockResolvedValue([]);
    const discardTeamProjectMessage = vi.fn(async () => { pendingTeamProjectMessages.mockResolvedValue([]); });
    const postTeamProjectMessage = vi.fn();
    const signal = vi.fn().mockResolvedValue(undefined);
    const { host, root, view, unmount } = mount({ teamDiscussionPage, pendingTeamProjectMessages,
      discardTeamProjectMessage, postTeamProjectMessage, setTeamDiscussionTyping: signal });
    const field = () => host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!;
    const refresh = () => act(async () => { host.querySelector<HTMLButtonElement>('.team-discussion-refresh')!.click(); });
    try {
      await act(async () => { root.render(view()); });
      await typeInto(field(), draft);
      expect(signal).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ typing: true, topicCardId: null }));
      pendingTeamProjectMessages.mockResolvedValue([queued]);
      if (outcome !== 'confirmed immediately') {
        await refresh();
        expect(field().disabled).toBe(true);
        expect(field().value).toBe(queued.body);
        expect(signal).toHaveBeenLastCalledWith({ ...signal.mock.calls[0]![0], typing: false });
      }
      expect(postTeamProjectMessage).not.toHaveBeenCalled();
      if (retry) {
        postTeamProjectMessage.mockImplementationOnce(async () => {
          pendingTeamProjectMessages.mockResolvedValue([]);
          return { message: sample({ authorId: memberId, mutationId: queued.mutationId, body: queued.body }) };
        });
        await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.team-discussion-pending button')]
          .find(button => button.textContent?.includes('erneut senden'))!.click(); });
        expect(postTeamProjectMessage).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId,
          expectedMemberId: memberId, topicCardId: null, mutationId: queued.mutationId, body: queued.body });
        expect(discardTeamProjectMessage).not.toHaveBeenCalled();
      } else if (outcome === 'discarded locally') {
        await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.team-discussion-pending button')]
          .find(button => button.textContent?.includes('Lokal verwerfen'))!.click(); });
        await act(async () => { host.querySelector<HTMLButtonElement>('.team-discussion-discard')!.click(); });
      } else {
        teamDiscussionPage.mockResolvedValue({ ...page, messages: [sample({ authorId: memberId,
          mutationId: queued.mutationId, body: queued.body })] });
        await refresh();
        expect(host.querySelector('.team-discussion-messages')?.textContent).toContain(queued.body);
      }
      if (!retry) {
        expect(discardTeamProjectMessage).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId,
          expectedMemberId: memberId, mutationId: queued.mutationId });
        expect(postTeamProjectMessage).not.toHaveBeenCalled();
      }
      expect(field().disabled).toBe(false);
      expect(field().value).toBe(draft);
      expect(signal.mock.calls.filter(([input]) => input.typing)).toHaveLength(1);
    } finally { await unmount(); }
  });

it('restores a pending card-topic send in its original thread without automatic replay', async () => {
  const cardId = 'card-pending';
  const postTeamProjectMessage = vi.fn();
  const listTeamProjectMessages = vi.fn().mockResolvedValue([]);
  const view = mount({ listTeamProjectMessages, postTeamProjectMessage,
    pendingTeamProjectMessages: vi.fn().mockResolvedValue([{ workspaceId, projectId, memberId,
      mutationId: 'pending-card', body: 'Check the API', topicCardId: cardId }]) }, true,
    [{ id: cardId, title: 'API review' }]);
  try {
    await act(async () => { view.root.render(view.view()); });
    expect(view.host.querySelector<HTMLSelectElement>('.team-discussion-topic select')?.value).toBe(cardId);
    expect(view.host.textContent).toContain('Check the API');
    expect(view.host.querySelector<HTMLSelectElement>('.team-discussion-topic select')?.disabled).toBe(true);
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
    expect(listTeamProjectMessages).toHaveBeenLastCalledWith({ workspaceId, projectId, expectedMemberId: memberId, topicCardId: cardId });
  } finally { await view.unmount(); }
});

it('opens a requested run after its earlier local send is deliberately discarded', async () => {
  const saved = [{ workspaceId, projectId, memberId, mutationId: 'pending-card',
    body: 'Unconfirmed draft', topicCardId: 'card-old' }];
  const pendingTeamProjectMessages = vi.fn(async () => [...saved]);
  const discardTeamProjectMessage = vi.fn(async () => { saved.length = 0; });
  const teamCardRunEvents = vi.fn(async () => ({ events: [], checkpoints: [], systemMessages: [],
    hasMore: false, observedAt: new Date().toISOString() }));
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([]),
    pendingTeamProjectMessages, discardTeamProjectMessage, teamCardRunEvents }, true,
    [{ id: 'card-old', title: 'Old task' }, { id: 'card-new', title: 'New task' }]);
  try {
    await act(async () => { view.root.render(view.view(true, memberId,
      { cardId: 'card-new', runId: 'run-new', token: 1 })); });
    expect(view.host.querySelector<HTMLSelectElement>('.team-discussion-topic select')?.value).toBe('card-old');
    expect(view.host.querySelector<HTMLSelectElement>('.team-discussion-topic select')?.disabled).toBe(true);
    await act(async () => { [...view.host.querySelectorAll<HTMLButtonElement>('.team-discussion-pending button')]
      .find((button) => button.textContent?.includes('Lokal verwerfen'))!.click(); });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-discussion-discard')!.click(); });
    expect(discardTeamProjectMessage).toHaveBeenCalledOnce();
    expect(view.host.querySelector<HTMLSelectElement>('.team-discussion-topic select')?.value).toBe('card-new');
    expect(teamCardRunEvents).toHaveBeenCalledWith({ workspaceId, projectId, expectedMemberId: memberId,
      cardId: 'card-new', runId: 'run-new' });
  } finally { await view.unmount(); }
});

async function typeInto(textarea: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  await act(async () => { setter!.call(textarea, value); textarea.dispatchEvent(new Event('input', { bubbles: true })); });
}

it('shows real project messages to a read-only member without a composer or AI claim', async () => {
  const listTeamProjectMessages = vi.fn().mockResolvedValue([sample()]);
  const view = mount({ listTeamProjectMessages }, false);
  try {
    await act(async () => { view.root.render(view.view()); });
    expect(view.host.textContent).toContain('Alex Morgan');
    expect(view.host.textContent).toContain('Let us review the plan together.');
    expect(view.host.textContent).toContain('Gemeinsamer Kanal für dieses Projekt');
    expect(view.host.querySelector('textarea')).toBeNull();
    expect(view.host.textContent).toContain('Zum Schreiben brauchst du Entwurfsrechte');
    expect(listTeamProjectMessages).toHaveBeenCalledWith({ workspaceId, projectId, expectedMemberId: memberId, topicCardId: null });
  } finally { await view.unmount(); }
});

it('does not retry an uncertain Whiteboard AI draft from the generic team composer', async () => {
  const postTeamProjectMessage = vi.fn();
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([]), postTeamProjectMessage,
    pendingTeamProjectMessages: vi.fn().mockResolvedValue([{ workspaceId, projectId, memberId,
      mutationId: 'pending-ai', body: TEAM_WHITEBOARD_AI_MESSAGE_PREFIX + 'Old source answer.' }]) });
  try {
    await act(async () => { view.root.render(view.view()); });
    expect(view.host.textContent).toContain('frische Quellenprüfung im Whiteboard');
    expect(view.host.textContent).not.toContain('Dieselbe Nachricht erneut senden');
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.disabled).toBe(true);
    await act(async () => { view.host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
  } finally { await view.unmount(); }
});

it('keeps an uncertain send visible across tab navigation and retries exactly the same message ID', async () => {
  let saved: TeamProjectMessage[] = [];
  const listTeamProjectMessages = vi.fn(async () => saved);
  const postTeamProjectMessage = vi.fn()
    .mockRejectedValueOnce(new Error('Coordinator unavailable'))
    .mockImplementationOnce(async (input: { mutationId: string; body: string }) => {
      const message = sample({ id: 'sent', mutationId: input.mutationId, authorId: memberId,
        authorName: 'Me', body: input.body });
      saved = [message];
      return { message, repeated: true };
    });
  const view = mount({ listTeamProjectMessages, postTeamProjectMessage });
  try {
    await act(async () => { view.root.render(view.view()); });
    const textarea = view.host.querySelector<HTMLTextAreaElement>('textarea')!;
    await typeInto(textarea, '  Can we split this task?  ');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-discussion-compose-actions [type=submit]')!.click(); });
    expect(view.host.textContent).toContain('Die Antwort ist noch unklar.');
    expect(view.host.textContent).not.toContain('Nachricht gesendet.');
    expect(postTeamProjectMessage).toHaveBeenCalledTimes(1);
    const original = postTeamProjectMessage.mock.calls[0]![0];
    expect(original.body).toBe('Can we split this task?');
    expect(original).toMatchObject({ expectedMemberId: memberId });

    await act(async () => { view.root.render(view.view(false)); });
    await act(async () => { view.root.render(view.view(true)); });
    expect(view.host.textContent).toContain('Dieselbe Nachricht erneut senden');
    await act(async () => { [...view.host.querySelectorAll<HTMLButtonElement>('.team-discussion-pending button')]
      .find((button) => button.textContent?.includes('erneut senden'))!.click(); });
    expect(postTeamProjectMessage).toHaveBeenCalledTimes(2);
    expect(postTeamProjectMessage.mock.calls[1]![0]).toEqual(original);
    expect(view.host.textContent).toContain('Can we split this task?');
    expect(view.host.textContent).not.toContain('Die Antwort ist noch unklar.');
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('');
  } finally { await view.unmount(); }
});

it('restores a sealed pending message after remount without sending it automatically', async () => {
  let saved = [{ workspaceId, projectId, memberId, mutationId: 'queued-1', body: 'Saved after outage.' }];
  const pendingTeamProjectMessages = vi.fn(async () => saved);
  const listTeamProjectMessages = vi.fn(async () => []);
  const discardTeamProjectMessage = vi.fn(async () => { saved = []; });
  const postTeamProjectMessage = vi.fn(async (input: { mutationId: string; body: string }) => {
    await discardTeamProjectMessage();
    return { message: sample({ id: 'sent', mutationId: input.mutationId,
      authorId: memberId, body: input.body }), repeated: true };
  });
  const api = { pendingTeamProjectMessages, listTeamProjectMessages,
    discardTeamProjectMessage, postTeamProjectMessage };
  const first = mount(api);
  await act(async () => { first.root.render(first.view()); });
  expect(first.host.textContent).toContain('Saved after outage.');
  expect(first.host.textContent).toContain('Dieselbe Nachricht erneut senden');
  expect(postTeamProjectMessage).not.toHaveBeenCalled();
  await first.unmount();
  const second = mount(api);
  try {
    await act(async () => { second.root.render(second.view()); });
    expect(second.host.textContent).toContain('Saved after outage.');
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
    await act(async () => { [...second.host.querySelectorAll<HTMLButtonElement>('.team-discussion-pending button')]
      .find((button) => button.textContent?.includes('erneut senden'))!.click(); });
    expect(postTeamProjectMessage).toHaveBeenCalledWith({ workspaceId, projectId, expectedMemberId: memberId,
      mutationId: 'queued-1', body: 'Saved after outage.', topicCardId: null });
    expect(saved).toEqual([]);
  } finally { await second.unmount(); }
});

it('reconciles a lost reply from the host list without sending a second POST', async () => {
  let saved: TeamProjectMessage[] = [];
  const listTeamProjectMessages = vi.fn(async () => saved);
  const postTeamProjectMessage = vi.fn(async (input: { mutationId: string; body: string }) => {
    saved = [sample({ id: 'persisted', mutationId: input.mutationId, authorId: memberId,
      authorName: 'Me', body: input.body })];
    throw new Error('Response lost');
  });
  const view = mount({ listTeamProjectMessages, postTeamProjectMessage });
  try {
    await act(async () => { view.root.render(view.view()); });
    await typeInto(view.host.querySelector('textarea')!, 'Review the wireframe.');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-discussion-compose-actions [type=submit]')!.click(); });
    expect(view.host.textContent).toContain('Die Antwort ist noch unklar.');
    await act(async () => { [...view.host.querySelectorAll<HTMLButtonElement>('.team-discussion-pending button')]
      .find((button) => button.textContent?.includes('Verlauf prüfen'))!.click(); });
    expect(postTeamProjectMessage).toHaveBeenCalledTimes(1);
    expect(view.host.textContent).toContain('Nachricht auf dem Team-Host bestätigt.');
    expect(view.host.textContent).toContain('Review the wireframe.');
    expect(view.host.textContent).not.toContain('Die Antwort ist noch unklar.');
  } finally { await view.unmount(); }
});

it('clears cached messages when the coordinator denies a later read', async () => {
  const listTeamProjectMessages = vi.fn().mockResolvedValueOnce([sample()])
    .mockRejectedValueOnce(new Error('Project access revoked'));
  const view = mount({ listTeamProjectMessages }, false);
  try {
    await act(async () => { view.root.render(view.view()); });
    expect(view.host.textContent).toContain('Let us review the plan together.');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('[aria-label="Teamgespräch aktualisieren"]')!.click(); });
    expect(view.host.textContent).not.toContain('Let us review the plan together.');
    expect(view.host.textContent).toContain('Project access revoked');
  } finally { await view.unmount(); }
});

it('ignores a late chat page after mute reports revoked access until a fresh read succeeds', async () => {
  vi.useFakeTimers();
  const page = (body: string, name: string) => ({ messages: [sample({ body })], supportsManagerQuestions: false,
    activity: { lifetimeMs: 5_000, people: [{ id: 'editor', name, visibleForMs: 5_000 }], manager: false } });
  let release!: (result: ReturnType<typeof page>) => void;
  const delayed = new Promise<ReturnType<typeof page>>(resolve => { release = resolve; });
  const teamDiscussionPage = vi.fn().mockResolvedValueOnce(page('First message', 'Sam'))
    .mockReturnValueOnce(delayed).mockResolvedValueOnce(page('Fresh message', 'Lina'));
  const setTeamTopicMute = vi.fn().mockRejectedValueOnce(new Error('Team access was revoked'));
  const { host, root, view, unmount } = mount({ teamDiscussionPage, setTeamTopicMute });
  const expectBlocked = () => {
    expect(host.querySelector('.team-discussion-messages, .team-typing')).toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Teamkonto');
  };
  try {
    await act(async () => { root.render(view()); });
    expect(host.textContent).toContain('First message');
    expect(host.querySelector('.team-typing')?.textContent).toContain('Sam');
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-discussion-refresh')!.click(); });
    expect(teamDiscussionPage).toHaveBeenCalledTimes(2);
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-discussion-mute')!.click(); });
    expect(setTeamTopicMute).toHaveBeenCalledOnce();
    expectBlocked();
    await act(async () => { release(page('Delayed message', 'Sam')); });
    expectBlocked();

    await act(async () => { host.querySelector<HTMLButtonElement>('[role="alert"] + button')!.click(); });
    expect(teamDiscussionPage).toHaveBeenCalledTimes(3);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain('Fresh message');
    expect(host.querySelector('.team-typing')?.textContent).toContain('Lina');
  } finally { await unmount(); vi.useRealTimers(); }
});

it('preserves local unsent text during a failed refresh but disables send until authorized again', async () => {
  const listTeamProjectMessages = vi.fn().mockResolvedValueOnce([sample()])
    .mockRejectedValueOnce(new Error('Coordinator disconnected')).mockResolvedValueOnce([sample()]);
  const postTeamProjectMessage = vi.fn();
  const view = mount({ listTeamProjectMessages, postTeamProjectMessage });
  try {
    await act(async () => { view.root.render(view.view()); });
    await typeInto(view.host.querySelector('textarea')!, 'Still editing this thought.');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('[aria-label="Teamgespräch aktualisieren"]')!.click(); });
    expect(view.host.textContent).not.toContain('Let us review the plan together.');
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Still editing this thought.');
    expect(view.host.querySelector<HTMLButtonElement>('.team-discussion-compose-actions [type=submit]')?.disabled).toBe(true);
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
    await act(async () => { view.host.querySelector<HTMLButtonElement>('[aria-label="Teamgespräch aktualisieren"]')!.click(); });
    expect(view.host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Still editing this thought.');
    expect(view.host.querySelector<HTMLButtonElement>('.team-discussion-compose-actions [type=submit]')?.disabled).toBe(false);
  } finally { await view.unmount(); }
});

const unreachable = (channel: string) => new Error(`Error invoking remote method 'studio:${channel}': Error: Coordinator is unavailable.`);

it.each([
  ['https://team.example.com/cloud', 'Prüfe deine Internetverbindung.'],
  ['http://100.64.0.8:43127', 'Prüfe Tailscale'],
])('keeps the read conversation while %s is unreachable and drops the notice once it answers again', async (coordinatorUrl, advice) => {
  const down = unreachable('teamDiscussionPage');
  const page = { messages: [sample()], supportsManagerQuestions: false, activity: undefined };
  const teamDiscussionPage = vi.fn().mockResolvedValueOnce(page).mockRejectedValueOnce(down).mockResolvedValue(page);
  const { host, root, view, unmount } = mount({ teamDiscussionPage,
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId, memberId, coordinatorUrl }]) });
  const refresh = () => act(async () => { host.querySelector<HTMLButtonElement>('.team-discussion-refresh')!.click(); });
  try {
    await act(async () => { root.render(view()); });
    await typeInto(host.querySelector('textarea')!, 'Still editing this thought.');
    await refresh();
    expect(host.querySelector('.team-discussion-messages')?.textContent).toContain('Let us review the plan together.');
    const notice = host.querySelector('[role="alert"]')?.textContent;
    expect(notice).toContain('Verbindung unterbrochen.');
    expect(notice).toContain(advice);
    expect(notice).toContain('Du siehst den letzten bestätigten Stand.');
    expect(host.textContent).not.toMatch(/invoking|Coordinator/);
    expect(host.querySelector<HTMLButtonElement>('[type="submit"]')?.disabled).toBe(true);

    await refresh();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Still editing this thought.');
    expect(host.querySelector<HTMLButtonElement>('[type="submit"]')?.disabled).toBe(false);
  } finally { await unmount(); }
});

it('shows one connection notice for a message sent without a connection and drops it before anything is sent again', async () => {
  const queue: Array<Record<string, unknown>> = [];
  const postTeamProjectMessage = vi.fn(async (input: { mutationId: string; body: string }) => {
    queue.push({ workspaceId, projectId, memberId, mutationId: input.mutationId, body: input.body, topicCardId: null });
    throw unreachable('postTeamProjectMessage');
  });
  const { host, root, view, unmount } = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([sample()]),
    postTeamProjectMessage, pendingTeamProjectMessages: vi.fn(async () => [...queue]) });
  try {
    await act(async () => { root.render(view()); });
    await typeInto(host.querySelector('textarea')!, 'Can we split this task?');
    await act(async () => { host.querySelector<HTMLButtonElement>('[type="submit"]')!.click(); });
    expect(host.textContent).not.toMatch(/invoking|Coordinator/);
    expect([...host.querySelectorAll('[role="alert"]')].map(alert => alert.textContent)).toEqual([expect.stringContaining('Verbindung unterbrochen.')]);
    expect(host.querySelector('.team-discussion-messages')?.textContent).toContain('Let us review the plan together.');
    expect(host.textContent).toContain('Diese Nachricht wurde nicht als gesendet markiert.');

    await act(async () => { host.querySelector<HTMLButtonElement>('.team-discussion-refresh')!.click(); });
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain('Dieselbe Nachricht erneut senden');
    expect(postTeamProjectMessage).toHaveBeenCalledOnce();
  } finally { await unmount(); }
});

it('keeps the reading position and asks for the manager again after a short outage', async () => {
  const listTeamProjectMessages = vi.fn().mockResolvedValueOnce([sample()])
    .mockRejectedValueOnce(unreachable('listTeamProjectMessages')).mockResolvedValue([sample()]);
  const teamManagerSettings = vi.fn().mockResolvedValueOnce(fixedManager)
    .mockRejectedValueOnce(unreachable('teamManagerSettings')).mockResolvedValue(fixedManager);
  const { host, root, view, unmount } = mount({ listTeamProjectMessages, teamManagerSettings }, true, [], true);
  const refresh = () => act(async () => { host.querySelector<HTMLButtonElement>('.team-discussion-refresh')!.click(); });
  try {
    await act(async () => { root.render(view()); });
    const messages = host.querySelector<HTMLElement>('.team-discussion-messages')!;
    Object.defineProperties(messages, { scrollHeight: { value: 800 }, clientHeight: { value: 300 } });
    messages.scrollTop = 120;
    await act(async () => { messages.dispatchEvent(new Event('scroll', { bubbles: true })); });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await refresh();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Verbindung unterbrochen.');
    expect(host.querySelector('.team-chat-jump')).not.toBeNull();
    await refresh();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector('.team-discussion-messages')).toBe(messages);
    expect(messages.scrollTop).toBe(120);
    expect(teamManagerSettings).toHaveBeenCalledTimes(3);
    expect(host.textContent).not.toContain('Auswahl nicht erreichbar');
  } finally { await unmount(); }
});

it('keeps a planning proposal from the chat, but not the way to send it, while the team server does not answer', async () => {
  const proposeTeamCardPlanning = vi.fn(async (input: Record<string, unknown>) => ({ request: { id: 'request-1', cardId: input.cardId,
    sourceMessageId: input.sourceMessageId, sourceManagerReplyId: null }, repeated: false }));
  const listTeamProjectMessages = vi.fn().mockResolvedValue([sample()]);
  const { host, root, view, unmount } = mount({ listTeamProjectMessages, proposeTeamCardPlanning,
    teamBoard: vi.fn().mockResolvedValue({ cards: [{ id: 'card-1', title: 'Review setup', planningArea: null, nextStep: null, revision: 3 }] }) },
  true, [{ id: 'card-1', title: 'Review setup' }], false, true);
  const refresh = () => act(async () => { host.querySelector<HTMLButtonElement>('.team-discussion-refresh')!.click(); });
  const reason = () => host.querySelector<HTMLTextAreaElement>('.team-chat-planning-draft textarea');
  const submit = () => host.querySelector<HTMLButtonElement>('.team-chat-planning-draft [type="submit"]')!;
  try {
    await act(async () => { root.render(view()); });
    await act(async () => { [...host.querySelectorAll('button')].find(item => item.textContent === 'Planung aus Nachricht vorschlagen')!.click(); });
    await typeInto(reason()!, 'We agreed on this yesterday.');
    listTeamProjectMessages.mockRejectedValueOnce(unreachable('listTeamProjectMessages'));
    await refresh();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Verbindung unterbrochen.');
    expect(reason()?.value).toBe('We agreed on this yesterday.');
    expect(submit().disabled).toBe(true);
    await act(async () => { submit().form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await refresh();
    expect(reason()?.value).toBe('We agreed on this yesterday.');
    expect(proposeTeamCardPlanning).not.toHaveBeenCalled();
    await act(async () => { submit().click(); });
    expect(proposeTeamCardPlanning).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ rationale: 'We agreed on this yesterday.', baseRevision: 3 }));
  } finally { await unmount(); }
});

it.each(['Team access was revoked or is unavailable.', 'Invalid team data'])('drops a planning proposal from the chat at once after the answer "%s"', async answer => {
  const listTeamProjectMessages = vi.fn().mockResolvedValueOnce([sample()]).mockRejectedValue(new Error(answer));
  const { host, root, view, unmount } = mount({ listTeamProjectMessages, teamBoard: vi.fn().mockResolvedValue({ cards: [{ id: 'card-1', title: 'Review setup', planningArea: null, nextStep: null, revision: 3 }] }) },
    true, [{ id: 'card-1', title: 'Review setup' }], false, true);
  try {
    await act(async () => { root.render(view()); });
    await act(async () => { [...host.querySelectorAll('button')].find(item => item.textContent === 'Planung aus Nachricht vorschlagen')!.click(); });
    expect(host.querySelector('.team-chat-planning-draft')).not.toBeNull();
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-discussion-refresh')!.click(); });
    expect(host.querySelector('.team-chat-planning-draft')).toBeNull();
  } finally { await unmount(); }
});

/** A note to a running agent, opened from its result and changed. `again` repeats one of the two reads that it depends on. */
async function openedNote(read: 'messages' | 'manager') {
  const card = { id: 'card-1', title: 'Review setup', revision: 3, columnId: 'doing', assigneeMemberId: 'peer', completedAt: null,
    memberRun: { runId: 'run-1', actorId: 'peer', actorName: 'Alex Morgan', state: 'running', updatedAt: '2026-11-29T05:00:00.000Z', stopRequestedAt: null },
    supplement: { runId: 'run-1', state: 'available' } };
  const board = { observedAt: '2026-11-29T05:00:00.000Z', projectPauseState: 'active', queueState: 'off', cards: [card] } as never;
  const settings = { workspaceId, projectId, memberId, agentId: 'planner', revision: 1, profiles: [{ id: 'planner', name: 'Lou' }] } as never;
  const focus: TeamTopicFocus = { cardId: 'card-1', runId: 'run-1', intent: 'revise', draft: 'Also check the way back.', token: 7 };
  const listTeamProjectMessages = vi.fn().mockResolvedValue([]);
  const teamManagerSettings = vi.fn().mockResolvedValue({ workspaceId, repliesSupported: false });
  const teamRunSupplement = vi.fn(async (command: Record<string, unknown>) => ({ requestId: 'sent', text: '', ...command, state: 'offered', actorId: 'peer',
    senderId: memberId, createdAt: '2026-11-29T05:00:00.000Z' }));
  const { host, root, unmount } = mount({ listTeamProjectMessages, teamManagerSettings, teamRunSupplement, deviceManagerSettings: vi.fn().mockResolvedValue(settings),
    teamBoard: vi.fn().mockResolvedValue(board) });
  onTestFinished(unmount);
  const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent!.trim() === label);
  const note = () => host.querySelector<HTMLTextAreaElement>('.team-run-supplement textarea');
  await act(async () => { root.render(<TeamProjectDiscussion workspaceId={workspaceId} projectId={projectId} memberId={memberId} canPost canAskManager active
    topicCards={[{ id: 'card-1', title: 'Review setup' }]} focusTopic={focus} focusBoard={board} runSettings={settings} />); });
  expect(note()?.value).toBe('Also check the way back.');
  await typeInto(note()!, 'Check the way back and the door.');
  const again = (failure?: Error) => act(async () => {
    if (failure) (read === 'messages' ? listTeamProjectMessages : teamManagerSettings).mockRejectedValueOnce(failure);
    if (read === 'messages') host.querySelector<HTMLButtonElement>('.team-discussion-refresh')!.click();
    else document.dispatchEvent(new Event('visibilitychange'));
  });
  return { button, note, again, teamRunSupplement };
}

it.each(['messages', 'manager'] as const)('keeps a note to a running agent opened from its result while the %s get no answer', async read => {
  const { button, note, again, teamRunSupplement } = await openedNote(read);
  await again(unreachable('any'));
  expect(note()?.value).toBe('Check the way back and the door.');
  expect(button('Änderung prüfen')?.disabled).toBe(true);
  await again();
  expect(note()?.value).toBe('Check the way back and the door.');
  await act(async () => { button('Änderung prüfen')!.click(); });
  await act(async () => { button('Bitte an Mitglied senden')!.click(); });
  expect(teamRunSupplement.mock.calls.map(([command]) => command).filter(command => command.action === 'offer'))
    .toEqual([expect.objectContaining({ text: 'Check the way back and the door.', runId: 'run-1' })]);
});

it.each(['messages', 'manager'] as const)('drops a note to a running agent at once when the %s are refused', async read => {
  const { note, again } = await openedNote(read);
  await again(new Error('Team access was revoked or is unavailable.'));
  expect(note()).toBeNull();
});

it('says plainly that a conversation cannot be opened without a connection', async () => {
  const { host, root, view, unmount } = mount({ listTeamProjectMessages: vi.fn().mockRejectedValue(unreachable('listTeamProjectMessages')) });
  try {
    await act(async () => { root.render(view()); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Verbindung unterbrochen.');
    expect(host.textContent).not.toMatch(/invoking|Coordinator|letzten bestätigten Stand/);
    expect(host.querySelector('.team-discussion-messages, .team-discussion-empty')).toBeNull();
  } finally { await unmount(); }
});

it('hides a cached transcript before a reopened tab can verify access', async () => {
  let rejectRead!: (error: Error) => void;
  const delayed = new Promise<TeamProjectMessage[]>((_, reject) => { rejectRead = reject; });
  const listTeamProjectMessages = vi.fn().mockResolvedValueOnce([sample()]).mockReturnValueOnce(delayed);
  const view = mount({ listTeamProjectMessages }, false);
  try {
    await act(async () => { view.root.render(view.view()); });
    expect(view.host.textContent).toContain('Let us review the plan together.');
    await act(async () => { view.root.render(view.view(false)); });
    await act(async () => { view.root.render(view.view(true)); });
    expect(listTeamProjectMessages).toHaveBeenCalledTimes(2);
    expect(view.host.textContent).not.toContain('Let us review the plan together.');
    expect(view.host.textContent).toContain('Nachrichten werden geladen');
    await act(async () => { rejectRead(new Error('Project access revoked')); });
    expect(view.host.textContent).not.toContain('Let us review the plan together.');
    expect(view.host.textContent).toContain('Project access revoked');
  } finally { await view.unmount(); }
});

it('does not carry a previous account transcript into a new team identity', async () => {
  let resolveRead!: (messages: TeamProjectMessage[]) => void;
  const delayed = new Promise<TeamProjectMessage[]>((resolve) => { resolveRead = resolve; });
  const listTeamProjectMessages = vi.fn().mockResolvedValueOnce([sample()]).mockReturnValueOnce(delayed);
  const view = mount({ listTeamProjectMessages }, false);
  try {
    await act(async () => { view.root.render(view.view(true, memberId)); });
    expect(view.host.textContent).toContain('Let us review the plan together.');
    await act(async () => { view.root.render(view.view(true, 'different-member')); });
    expect(view.host.textContent).not.toContain('Let us review the plan together.');
    expect(view.host.textContent).toContain('Nachrichten werden geladen');
    await act(async () => { resolveRead([]); });
    expect(view.host.textContent).toContain('Noch kein Gespräch');
  } finally { await view.unmount(); }
});

it('does not expose a foreign outbox value or send it after an identity mismatch', async () => {
  const postTeamProjectMessage = vi.fn();
  const discardTeamProjectMessage = vi.fn();
  const pendingTeamProjectMessages = vi.fn().mockResolvedValue([{ workspaceId, projectId, memberId: 'other',
    mutationId: 'other-draft', body: 'Other account text', topicCardId: null }]);
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([sample()]),
    pendingTeamProjectMessages, postTeamProjectMessage, discardTeamProjectMessage });
  try {
    await act(async () => { view.root.render(view.view()); });
    expect(pendingTeamProjectMessages).toHaveBeenCalledWith({ workspaceId, projectId, expectedMemberId: memberId });
    expect(view.host.textContent).toContain('Teamkonto');
    expect(view.host.textContent).not.toContain('Other account text');
    expect(view.host.querySelector('textarea, .team-discussion-messages')).toBeNull();
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
    expect(discardTeamProjectMessage).not.toHaveBeenCalled();
  } finally { await view.unmount(); }
});

it('drops drafts even when the parent replaces the member on the same mounted conversation', async () => {
  const pendingTeamProjectMessages = vi.fn().mockResolvedValue([]);
  const teamManagerSettings = vi.fn().mockResolvedValue(fixedManager);
  const postTeamProjectMessage = vi.fn();
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([]), pendingTeamProjectMessages,
    teamManagerSettings, postTeamProjectMessage });
  const conversation = (who: string) => <TeamProjectDiscussion workspaceId={workspaceId} projectId={projectId}
    memberId={who} canPost active />;
  try {
    await act(async () => { view.root.render(conversation(memberId)); });
    await typeInto(view.host.querySelector('textarea')!, 'Private unsent text');
    await act(async () => { view.root.render(conversation('other')); });
    expect(teamManagerSettings).toHaveBeenLastCalledWith(workspaceId, 'other');
    expect(pendingTeamProjectMessages).toHaveBeenLastCalledWith({ workspaceId, projectId, expectedMemberId: 'other' });
    expect(view.host.querySelector('textarea')?.value).toBe('');
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
  } finally { await view.unmount(); }
});

it('allows reading other topics and explicitly clearing a sealed draft after losing write access', async () => {
  const pending = { workspaceId, projectId, memberId, mutationId: 'saved', body: 'Queued', topicCardId: 'first' };
  const pendingTeamProjectMessages = vi.fn().mockResolvedValue([pending]);
  const discardTeamProjectMessage = vi.fn(async () => { pendingTeamProjectMessages.mockResolvedValue([]); });
  const postTeamProjectMessage = vi.fn();
  const view = mount({ listTeamProjectMessages: vi.fn().mockResolvedValue([]), pendingTeamProjectMessages,
    discardTeamProjectMessage, postTeamProjectMessage });
  const conversation = (canPost: boolean) => <TeamProjectDiscussion workspaceId={workspaceId} projectId={projectId}
    memberId={memberId} canPost={canPost} active topicCards={[{ id: 'first', title: 'Source' }]} />;
  try {
    await act(async () => { view.root.render(conversation(true)); });
    expect(view.host.querySelector<HTMLSelectElement>('.team-discussion-topic select')?.disabled).toBe(true);
    await act(async () => { view.root.render(conversation(false)); });
    const topic = view.host.querySelector<HTMLSelectElement>('.team-discussion-topic select')!;
    expect(topic.disabled).toBe(false);
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-discussion-channels button')!.click(); });
    expect(topic.value).toBe('');
    expect(view.host.querySelector('textarea')).toBeNull();
    expect(view.host.textContent).not.toContain('Dieselbe Nachricht erneut senden');
    expect(view.host.textContent).toContain('Lokaler Entwurf für Source');
    expect(view.host.textContent).toContain('Ohne Schreibrecht');
    const discard = () => [...view.host.querySelectorAll<HTMLButtonElement>('.team-discussion-pending button')]
      .find(button => button.textContent?.startsWith('Lokal '))!;
    await act(async () => { discard().click(); });
    expect(discardTeamProjectMessage).not.toHaveBeenCalled();
    await act(async () => { discard().click(); });
    expect(discardTeamProjectMessage).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId,
      expectedMemberId: memberId, mutationId: pending.mutationId });
    expect(view.host.querySelector('.team-discussion-pending')).toBeNull();
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
  } finally { await view.unmount(); }
});

it('indexes only real marked messages of the current topic and focuses the selected source without posting', async () => {
  const sources = [sample({ id: 'm1', body: '@Manager Engine bereit?' }),
    sample({ id: 'm2', body: '@Manager Läuft es mobil?', authorName: 'Jo' }),
    sample({ id: 'empty', body: '@Manager ' }), sample({ id: 'own', authorId: memberId, body: '@Manager Selbst' }),
    sample({ id: 'card', topicCardId: 'other', body: '@Manager Andere Karte' }),
    sample({ id: 'other', projectId: 'other', body: '@Manager Fremdes Projekt' }),
    sample({ id: 'inline', body: 'Hallo @Manager' })];
  const listTeamProjectMessages = vi.fn().mockResolvedValue(sources);
  const postTeamProjectMessage = vi.fn();
  const requestTeamManagerReply = vi.fn();
  const view = mount({ listTeamProjectMessages, postTeamProjectMessage, requestTeamManagerReply,
    teamManagerSettings: vi.fn().mockResolvedValue({ workspaceId, repliesSupported: false }) }, true, [], true);
  try {
    await act(async () => view.root.render(view.view()));
    const menu = () => view.host.querySelector<HTMLSelectElement>('.manager-marked-questions');
    expect([...menu()!.options].map(option => option.value)).toEqual(['', 'm2', 'm1']);
    expect(menu()!.options[1]!.textContent).toContain('Jo');
    expect(menu()!.options[1]!.textContent).toContain('Läuft es mobil?');
    await act(async () => {
      menu()!.value = 'm1';
      menu()!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(document.activeElement).toBe(view.host.querySelector('#team-message-m1'));
    const click = async (selector: string) => act(async () => view.host.querySelector<HTMLButtonElement>(selector)!.click());
    await click('.team-discussion-mute');
    expect(menu()).toBeNull();
    await click('.team-discussion-mute');
    expect(menu()).toBeTruthy();
    listTeamProjectMessages.mockResolvedValue([]);
    await click('.team-discussion-refresh');
    expect(menu()).toBeNull();
    listTeamProjectMessages.mockResolvedValue(sources);
    await click('.team-discussion-refresh');
    expect(menu()).toBeTruthy();
    listTeamProjectMessages.mockRejectedValue(new Error('Team access was revoked'));
    await click('.team-discussion-refresh');
    expect(menu()).toBeNull();
    expect(view.host.textContent).not.toContain('Läuft es mobil?');
    expect(requestTeamManagerReply).not.toHaveBeenCalled();
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
  } finally { await view.unmount(); }
});
