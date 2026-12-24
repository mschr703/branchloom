// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LanguagePreference } from '../../src/renderer/language';
import { TeamTyping } from '../../src/renderer/components/TeamTyping';
import { TeamProjectDiscussion, type TeamTopicFocus } from '../../src/renderer/components/TeamProjectDiscussion';
import type { TeamDiscussionPage } from '../../src/shared/team-project-discussion';
import type { DiscussionActivity } from '../../src/shared/team-typing';

const workspaceId = 'workspace', projectId = 'project', memberId = 'member';
const me = { id: memberId, name: 'Alex', visibleForMs: 5_000 };
const lina = { id: 'a', name: 'Lina', visibleForMs: 5_000 };
const kim = { id: 'b', name: 'Kim', visibleForMs: 2_000 };
const card = { id: '00000000-0000-4000-8000-000000000001', title: 'Review' };
let host: HTMLDivElement, root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const status = () => host.querySelector('.team-typing[role="status"]');

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

describe('TeamTyping', () => {
  const show = (people: DiscussionActivity['people'], manager = false, language: LanguagePreference = 'de') => act(async () => {
    root.render(<TeamTyping language={language} memberId={memberId}
      snapshot={{ topic: null, received: Date.now(), started: performance.now(), activity: { people, manager } }} />);
  });

  it('excludes the current member and expires each person even with equal intervals between deadlines', async () => {
    await show([me, { ...lina, visibleForMs: 3_000 }, kim, { id: 'c', name: 'Sam', visibleForMs: 1_000 }]);
    expect(status()?.textContent).toBe('Lina und zwei weitere schreiben …');
    await tick(1_000);
    expect(status()?.textContent).toBe('Lina und Kim schreiben …');
    await tick(1_000);
    expect(status()?.textContent).toBe('Lina schreibt …');
    await tick(1_000);
    expect(status()).toBeNull();
  });

  it('shows the manager only while confirmed and expires both signals at exactly five seconds', async () => {
    await show([me]);
    expect(status()).toBeNull();
    await show([], true);
    expect(status()?.textContent).toBe('Team-Manager bearbeitet eine Frage …');
    await show([lina], false);
    expect(status()?.textContent).toBe('Lina schreibt …');
    await show([lina], true);
    await tick(4_999);
    expect(status()?.textContent).toBe('Lina schreibt … · Team-Manager bearbeitet eine Frage …');
    await tick(1);
    expect(status()).toBeNull();
  });

  it.each<[LanguagePreference, string]>([
    ['en', 'Lina is typing… · Team manager is working on a question…'],
    ['fr', 'Lina écrit… · Le responsable IA traite une question…'],
    ['zh-CN', 'Lina正在输入… · 团队助手正在处理一个问题…'],
    ['ru', 'Lina печатает… · Менеджер команды работает над вопросом…'],
  ])('distinguishes typing from manager activity in %s', async (language, expected) => {
    await show([lina], true, language);
    expect(status()?.textContent).toBe(expected);
  });

  it('rechecks deadlines on return when background timers have not run', async () => {
    await show([lina, kim], true);
    vi.setSystemTime(Date.now() + 2_000);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(status()?.textContent).toBe('Lina schreibt … · Team-Manager bearbeitet eine Frage …');
    vi.setSystemTime(Date.now() + 3_000);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(status()).toBeNull();
  });

  it('does not extend the lifetime when the system clock moves backwards', async () => {
    await show([lina]);
    await tick(1_000);
    vi.setSystemTime(Date.now() - 60_000);
    await tick(3_999);
    expect(status()?.textContent).toBe('Lina schreibt …');
    await tick(1);
    expect(status()).toBeNull();
  });
});

// Exercise useTypingSignals through the real composer, including React's controlled input and send shortcut.
function discussion() {
  const empty: TeamDiscussionPage = { messages: [], supportsManagerQuestions: false,
    activity: { lifetimeMs: 5_000, people: [], manager: false } };
  const page = vi.fn<typeof window.studio.teamDiscussionPage>().mockResolvedValue(empty);
  const signal = vi.fn<typeof window.studio.setTeamDiscussionTyping>().mockResolvedValue(undefined);
  const post = vi.fn<typeof window.studio.postTeamProjectMessage>().mockImplementation(async input => ({
    message: { ...input, topicCardId: input.topicCardId ?? null, id: 'sent', authorId: memberId,
      authorName: me.name, createdAt: new Date().toISOString() }, repeated: false,
  }));
  vi.stubGlobal('studio', {
    teamDiscussionPage: page, setTeamDiscussionTyping: signal, postTeamProjectMessage: post,
    listTeamTopicMutes: async () => [], listTeamManagerReplies: async () => [], pendingTeamProjectMessages: async () => [],
    teamManagerSettings: async () => ({ workspaceId, agentId: 'agent', agentName: 'Mira', agentEnabled: true,
      repliesSupported: true, agentKind: 'codex' }),
    teamCardRunEvents: async () => ({ events: [], hasMore: false, observedAt: new Date().toISOString() }),
  });
  const render = (focusTopic?: TeamTopicFocus, active = true) => act(async () => {
    root.render(<TeamProjectDiscussion workspaceId={workspaceId} projectId={projectId}
      memberId={memberId} canPost active={active} topicCards={[card]} focusTopic={focusTopic} />);
  });
  const field = () => host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!;
  const input = (value: string) => act(async () => {
    const area = field();
    expect(area.disabled).toBe(false);
    area.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return { empty, page, signal, post, render, field, input };
}

describe('useTypingSignals in team discussion', () => {
  it('keeps the composer available without advertising activity to an older coordinator', async () => {
    const { page, render, input, field, signal } = discussion();
    page.mockResolvedValueOnce({ messages: [], supportsManagerQuestions: false });
    await render();
    await input('Local draft');
    expect(field().value).toBe('Local draft');
    expect(signal).not.toHaveBeenCalled();
    expect(status()).toBeNull();
  });

  it('converts unmarked seven-second signals without dropping confirmed manager activity', async () => {
    const { page, empty, render } = discussion();
    page.mockResolvedValueOnce({ ...empty, activity: {
      people: [{ ...lina, visibleForMs: 2_001 }, { ...kim, visibleForMs: 2_000 }], manager: true,
    } });
    await render();
    expect(status()?.textContent).toBe('Lina schreibt … · Team-Manager bearbeitet eine Frage …');
    await tick(1);
    expect(status()?.textContent).toBe('Team-Manager bearbeitet eine Frage …');
  });

  it('sends only scoped activity for real edits, coalesces rapid input and stops on clearing the draft', async () => {
    const { render, field, input, signal } = discussion();
    await render({ cardId: null, token: 1, draft: 'Prepared' });
    expect(field().value).toBe('Prepared');
    expect(status()).toBeNull();
    await input('   ');
    expect(signal).not.toHaveBeenCalled();
    await input('Local draft');
    await input('Local draft!');
    expect(signal).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, expectedMemberId: memberId,
      topicCardId: null, clientId: expect.any(String), typing: true });
    await input('');
    expect(signal).toHaveBeenCalledTimes(2);
    expect(signal).toHaveBeenLastCalledWith({ ...signal.mock.calls[0]![0], typing: false });
  });

  it.each([false, true])('stops on keyboard send without relying on blur or waiting for the post to finish (start pending: %s)', async startPending => {
    const { render, field, input, signal, post } = discussion();
    const start = deferred<void>();
    if (startPending) signal.mockReturnValueOnce(start.promise);
    const pending = deferred<void>();
    const send = post.getMockImplementation()!;
    post.mockImplementationOnce(async input => { await pending.promise; return send(input); });
    await render();
    await input('Ready');
    expect(signal).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, expectedMemberId: memberId,
      topicCardId: null, clientId: expect.any(String), typing: true });
    const first = signal.mock.calls[0]![0];
    await act(async () => {
      field().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', ctrlKey: true }));
    });
    expect(post).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ body: 'Ready' }));
    expect(signal).toHaveBeenCalledTimes(2);
    expect(signal).toHaveBeenLastCalledWith({ ...first, typing: false });
    await act(async () => pending.resolve());
    expect(field().value).toBe('');
    expect(signal).toHaveBeenCalledTimes(2);
    if (startPending) {
      await act(async () => start.resolve());
      expect(signal).toHaveBeenCalledTimes(3);
      expect(signal).toHaveBeenLastCalledWith({ ...first, typing: false });
      await tick(5_000);
      expect(signal).toHaveBeenCalledTimes(3);
    }
  });

  it('stops once in the background and waits for another edit after returning', async () => {
    const { render, input, signal, field } = discussion();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    await render();
    await input('Draft');
    hidden.mockReturnValue(true);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(signal.mock.calls.map(([pulse]) => pulse.typing)).toEqual([true, false]);
    await act(async () => { window.dispatchEvent(new Event('blur')); });
    hidden.mockReturnValue(false);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await tick(5_000);
    expect(field().value).toBe('Draft');
    expect(signal).toHaveBeenCalledTimes(2);
    await input('Draft!');
    await tick(5_000);
    expect(signal.mock.calls.map(([pulse]) => pulse.typing)).toEqual([true, false, true, false]);
  });

  it.each([
    { action: 'clearing the draft', topicCardId: null },
    { action: 'a topic switch', topicCardId: card.id },
  ])('clears only the old signal when its start completes after $action and another edit', async ({ topicCardId }) => {
    const { render, input, signal } = discussion();
    const pending = deferred<void>();
    signal.mockReturnValueOnce(pending.promise);
    await render();
    await input('First draft');
    expect(signal).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, expectedMemberId: memberId,
      topicCardId: null, clientId: expect.any(String), typing: true });
    const first = signal.mock.calls[0]![0];
    if (topicCardId === null) await input('');
    else await render({ cardId: topicCardId, token: 1 });
    expect(signal).toHaveBeenCalledTimes(2);
    expect(signal).toHaveBeenLastCalledWith({ ...first, typing: false });
    await input('Another draft');
    expect(signal).toHaveBeenCalledTimes(3);
    const second = signal.mock.calls[2]![0];
    expect(second).toEqual({ ...first, topicCardId, clientId: expect.any(String) });
    expect(second.clientId).not.toBe(first.clientId);
    await act(async () => pending.resolve());
    expect(signal).toHaveBeenCalledTimes(4);
    expect(signal).toHaveBeenLastCalledWith({ ...first, typing: false });
    await render(undefined, false);
    expect(signal).toHaveBeenLastCalledWith({ ...second, typing: false });
    expect(signal).toHaveBeenCalledTimes(5);
  });

  it.each(['delayed', 'failed'])('isolates new edits from a %s stop on the same topic', async mode => {
    const { render, input, signal } = discussion();
    const stop = deferred<void>();
    await render();
    await input('First draft');
    const first = signal.mock.calls[0]![0];
    if (mode === 'failed') signal.mockRejectedValueOnce(new Error('Offline'));
    else signal.mockReturnValueOnce(stop.promise);
    await input('');
    expect(signal).toHaveBeenLastCalledWith({ ...first, typing: false });
    await input('New draft');
    const next = signal.mock.calls[2]![0];
    expect(next).toEqual({ ...first, clientId: expect.any(String) });
    expect(next.clientId).not.toBe(first.clientId);
    await act(async () => stop.resolve());
    expect(signal).toHaveBeenCalledTimes(3);
    await tick(4_200);
    expect(signal).toHaveBeenCalledTimes(4);
    expect(signal).toHaveBeenLastCalledWith({ ...next, typing: false });
  });

  it('renews typing only on an edit after 2400 ms of elapsed time even if the system clock moves backwards', async () => {
    const { render, input, signal } = discussion();
    await render();
    await input('Draft');
    expect(signal).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, expectedMemberId: memberId,
      topicCardId: null, clientId: expect.any(String), typing: true });
    const first = signal.mock.calls[0]![0];
    await tick(1_000);
    vi.setSystemTime(Date.now() - 60_000);
    await tick(1_399);
    await input('Draft!');
    expect(signal).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(signal).toHaveBeenCalledTimes(1);
    await input('Draft!!');
    expect(signal).toHaveBeenCalledTimes(2);
    expect(signal).toHaveBeenLastCalledWith(first);
    await tick(5_000);
    expect(signal).toHaveBeenCalledTimes(3);
    expect(signal).toHaveBeenLastCalledWith({ ...first, typing: false });
  });

  it('counts time spent waiting for the page even if the system clock moves backwards during the request', async () => {
    const { page, empty, render } = discussion();
    const pending = deferred<TeamDiscussionPage>();
    page.mockReturnValueOnce(pending.promise);
    await render();
    // Keep the original request in flight without a newer foreground poll replacing it.
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    await tick(4_000);
    vi.setSystemTime(Date.now() - 3_000);
    hidden.mockReturnValue(false);
    await act(async () => pending.resolve({ ...empty, activity: { lifetimeMs: 5_000, people: [lina], manager: true } }));
    await tick(999);
    expect(status()?.textContent).toBe('Lina schreibt … · Team-Manager bearbeitet eine Frage …');
    await tick(1);
    expect(status()).toBeNull();
  });

  it('refreshes continuous typing before the previous signal expires', async () => {
    const { page, empty, render } = discussion();
    page.mockResolvedValueOnce({ ...empty, activity: {
      lifetimeMs: 5_000, people: [{ ...lina, visibleForMs: 2_800 }], manager: false,
    } }).mockResolvedValueOnce({ ...empty, activity: { lifetimeMs: 5_000, people: [lina], manager: false } });
    await render();
    expect(status()?.textContent).toBe('Lina schreibt …');
    await tick(2_000);
    expect(page).toHaveBeenCalledTimes(2);
    expect(status()?.textContent).toBe('Lina schreibt …');
    await tick(800);
    expect(status()?.textContent).toBe('Lina schreibt …');
  });

  async function openCardDuringGeneralPoll() {
    const { page, empty, render } = discussion();
    const general = deferred<TeamDiscussionPage>();
    await render();
    page.mockReturnValueOnce(general.promise)
      .mockResolvedValueOnce({ ...empty, activity: { lifetimeMs: 5_000, people: [lina], manager: false } });
    await tick(4_000);
    expect(page).toHaveBeenNthCalledWith(2, expect.objectContaining({ topicCardId: null }));
    await render({ cardId: card.id, token: 1 });
    expect(status()?.textContent).toBe('Lina schreibt …');
    return { page, empty, general };
  }

  it('refreshes card activity after two seconds while the general chat poll is still pending', async () => {
    const { page, empty, general } = await openCardDuringGeneralPoll();
    await tick(1_999);
    expect(page).toHaveBeenCalledTimes(3);
    expect(status()?.textContent).toBe('Lina schreibt …');
    await tick(1);
    expect(page).toHaveBeenNthCalledWith(4, expect.objectContaining({ topicCardId: card.id }));
    expect(status()).toBeNull();
    await act(async () => general.resolve({ ...empty, activity: { lifetimeMs: 5_000, people: [lina], manager: true } }));
    expect(status()).toBeNull();
  });

  it('ignores a late general chat poll without allowing overlapping card polls', async () => {
    const { page, empty, general } = await openCardDuringGeneralPoll();
    const cardPoll = deferred<TeamDiscussionPage>();
    page.mockReturnValueOnce(cardPoll.promise);
    await tick(2_000);
    expect(page).toHaveBeenNthCalledWith(4, expect.objectContaining({ topicCardId: card.id }));
    await act(async () => general.resolve({ ...empty, messages: [{
      id: 'old', mutationId: 'old', projectId, topicCardId: null, authorId: kim.id, authorName: kim.name,
      body: 'General chat only', createdAt: new Date().toISOString(),
    }] }));
    expect(host.textContent).not.toContain('General chat only');
    expect(status()?.textContent).toBe('Lina schreibt …');
    await tick(2_000);
    expect(page).toHaveBeenCalledTimes(4);
    await act(async () => cardPoll.resolve(empty));
    expect(status()).toBeNull();
  });

  it('subtracts the full request delay and ignores a late refresh from the previous topic', async () => {
    const { page, empty, render } = discussion();
    const initial = deferred<TeamDiscussionPage>();
    const stale = deferred<TeamDiscussionPage>();
    page.mockReturnValueOnce(initial.promise).mockReturnValueOnce(stale.promise);
    await render();
    await tick(2_000);
    await act(async () => initial.resolve({ ...empty, activity: { lifetimeMs: 5_000, people: [lina, kim], manager: false } }));
    expect(status()?.textContent).toBe('Lina schreibt …');
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-discussion-refresh')!.click(); });
    await render({ cardId: card.id, token: 1 });
    expect(page).toHaveBeenLastCalledWith(expect.objectContaining({ topicCardId: card.id }));
    expect(status()).toBeNull();
    await act(async () => stale.resolve({ ...empty, activity: { lifetimeMs: 5_000, people: [lina], manager: true } }));
    expect(status()).toBeNull();
  });
});
