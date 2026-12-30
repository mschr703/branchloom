// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TeamProjectDiscussion } from '../../src/renderer/components/TeamProjectDiscussion';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { deviceManagerErrors } from '../../src/shared/device-manager';
import type { TeamProjectMessage } from '../../src/shared/team-project-discussion';

const workspaceId = 'workspace', projectId = 'project', memberId = 'mara';
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const previousStudio = window.studio;
const people = [{ id: 'mara', displayName: 'Mara Lindner', role: 'owner' }, { id: 'jonas', displayName: 'Jonas Weber', role: 'member' },
  { id: 'aylin', displayName: 'Aylin Kaya', role: 'admin' }];
let count = 0;
const message = (authorId: string, body: string, extra: Partial<TeamProjectMessage> = {}): TeamProjectMessage => {
  count++;
  return { id: `message-${count}`, projectId, mutationId: `mutation-${count}`, authorId, authorName: people.find(person => person.id === authorId)!.displayName,
    body, topicCardId: null, createdAt: new Date(Date.UTC(2026, 11, 24, 8, count)).toISOString(), ...extra };
};
const codex = { id: 'codex', name: 'Nova', kind: 'codex', model: 'gpt-5' }, claude = { id: 'claude', name: 'Claude Code', kind: 'claude', model: null };
const answered = { basis: 'cards', cards: [{ id: 'card-1', title: 'Hafen bauen', column: 'Planung' }] };
const manager = { workspaceId, agentId: null, agentName: null, agentKind: null, agentEnabled: true, memberQuestionsEnabled: false, repliesSupported: false,
  model: null, effort: null, initiative: 'attentive', revision: 1, updatedAt: null };

type Chat = (command: Record<string, unknown>) => unknown;
/** The manager of this device without any program behind it. */
const chatService = (ask: Chat = () => ({ answer: 'Als Nächstes ist der Hafen dran.', finding: answered }), agentId: string | null = 'codex') => {
  let ticket = 0;
  const state = { agentId };
  const base = () => ({ workspaceId, projectId, memberId, ticket: `ticket-${++ticket}`, profiles: [codex, claude], agentId: state.agentId, cards: [], truncated: false,
    descriptions: 'team', attempts: 0, limit: 60 });
  return Object.assign(vi.fn(async (command: Record<string, unknown>) => command.action === 'open' ? base()
    : command.action === 'ask' ? { ...base(), ...await ask(command) as object } : null), { state });
};

/** A browser takes the focus from a field that is locked. The test environment leaves it there. */
const loseFocus = () => { const other = document.body.appendChild(document.createElement('button')); other.focus(); other.remove(); };

let open: (() => Promise<void>) | undefined;
beforeEach(() => { count = 0; });
afterEach(async () => { await open?.(); open = undefined; Object.defineProperty(window, 'studio', { configurable: true, value: previousStudio }); });

async function show(messages: TeamProjectMessage[], { api = {}, owner = true, props = {}, language = 'de' }:
  { api?: Record<string, unknown>; owner?: boolean; props?: Record<string, unknown>; language?: 'de' | 'en' } = {}) {
  const me = owner ? 'mara' : 'jonas';
  const service = {
    pendingTeamProjectMessages: vi.fn().mockResolvedValue([]), discardTeamProjectMessage: vi.fn().mockResolvedValue(undefined),
    listTeamTopicMutes: vi.fn().mockResolvedValue([]), listTeamManagerReplies: vi.fn().mockResolvedValue([]),
    teamManagerSettings: vi.fn().mockResolvedValue(manager), teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [] }),
    teamProjectMembers: vi.fn().mockResolvedValue(people), supportsDeviceManager: () => true, cloudPrivateChat: chatService(),
    teamDiscussionPage: vi.fn(async () => ({ messages: [...messages], supportsManagerQuestions: true })),
    postTeamProjectMessage: vi.fn(async (input: { body: string; mutationId: string; topicCardId: string | null }) => {
      const sent = message(me, input.body, { mutationId: input.mutationId, topicCardId: input.topicCardId });
      messages.push(sent);
      return { message: sent };
    }),
    listTeamManagerQuestions: vi.fn(async ({ source }: { source?: string }) => ({ items: messages.filter(item => item.id === source)
      .map(item => ({ source: item, sourceDigest: 'digest', topicTitle: null, answer: null })), hasMore: false, full: false })),
    answerTeamManagerQuestion: vi.fn(async (input: { body: string; mutationId: string; sourceMessageId: string }) => {
      const sent = message(me, input.body, { mutationId: input.mutationId, managerQuestionId: input.sourceMessageId });
      messages.push(sent);
      const source = messages.findIndex(item => item.id === input.sourceMessageId);
      messages[source] = { ...messages[source]!, managerAnswerId: sent.id };
      return { message: sent };
    }),
    ...api,
  };
  Object.defineProperty(window, 'studio', { configurable: true, value: service });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const render = (extra: Record<string, unknown> = {}) => act(async () => { root.render(<UiLanguageContext.Provider value={language}><TeamProjectDiscussion
    workspaceId={workspaceId} projectId={projectId} memberId={me} canPost canAskManager={owner} canUseDescriptions={owner} localOwner={false} active {...props} {...extra} />
  </UiLanguageContext.Provider>); });
  open = async () => { await act(async () => { root.unmount(); }); host.remove(); };
  await render();
  const field = () => host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!;
  return {
    host, service, render, field,
    type: (value: string, caret = value.length) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value);
      field().setSelectionRange(caret, caret);
      field().dispatchEvent(new Event('input', { bubbles: true }));
    }),
    key: async (key: string, init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      await act(async () => { field().dispatchEvent(event); });
      return event.defaultPrevented;
    },
    press: (text: string, within = '') => act(async () => {
      [...host.querySelectorAll<HTMLButtonElement>(`${within} button`)].find(button => button.textContent === text)!.click();
    }),
    names: () => [...host.querySelectorAll('.team-mention-list [role=option] bdi')].map(item => item.textContent),
    answer: () => host.querySelector<HTMLElement>('.team-manager-answer'),
  };
}

it('offers the manager and everybody else after an @ and puts the chosen name into the message', async () => {
  const view = await show([]);
  await view.type('Hallo @');
  expect(view.names()).toEqual(['Manager', 'Jonas Weber', 'Aylin Kaya']);
  expect(view.host.querySelector('.team-mention-list')!.getAttribute('aria-label')).toBe('Jemanden erwähnen');
  await view.key('ArrowDown');
  const active = view.host.querySelector('.team-mention-list [aria-selected=true]')!;
  expect(active.textContent).toContain('Jonas Weber');
  expect(view.field().getAttribute('aria-activedescendant')).toBe(active.id);
  expect(await view.key('Enter')).toBe(true);
  expect(view.field().value).toBe('Hallo @Jonas Weber ');
  expect(view.field().selectionStart).toBe('Hallo @Jonas Weber '.length);
  expect(view.names()).toEqual([]);
  // The same key sends once the list is closed.
  expect(view.service.postTeamProjectMessage).not.toHaveBeenCalled();
  await view.key('Enter');
  expect(view.service.postTeamProjectMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ body: 'Hallo @Jonas Weber' }));
});

it('filters by first and last name, takes a click and goes away with Escape', async () => {
  const view = await show([]);
  await view.type('@web');
  expect(view.names()).toEqual(['Jonas Weber']);
  const option = view.host.querySelector('.team-mention-list li')!;
  const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  await act(async () => { option.dispatchEvent(down); });
  expect(down.defaultPrevented).toBe(true);
  expect(view.field().value).toBe('@Jonas Weber ');
  // The chosen name stays closed. Correcting it opens the list again.
  await view.type('@Jonas Weber');
  expect(view.names()).toEqual([]);
  await view.type('@Jonas Web');
  expect(view.names()).toEqual(['Jonas Weber']);
  await view.type('@ay');
  expect(await view.key('Escape')).toBe(true);
  expect(view.names()).toEqual([]);
  await view.type('@ayl');
  expect(view.names()).toEqual([]);
  // Escape belongs to the window again.
  expect(await view.key('Escape')).toBe(false);
  await view.type('@niemand');
  expect(view.names()).toEqual([]);
  await view.type('mail@jonas');
  expect(view.names()).toEqual([]);
});

it('opens the list from the button and keeps the text around the caret', async () => {
  const view = await show([]);
  await view.type('Schau bitte', 5);
  await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-discussion-at')!.click(); });
  expect(view.field().value).toBe('Schau @ bitte');
  expect(view.names()).toHaveLength(3);
  await view.key('ArrowUp');
  await view.key('Tab');
  expect(view.field().value).toBe('Schau @Aylin Kaya bitte');
});

it('sends with Enter, but not with Shift, while composing or from a held key', async () => {
  const view = await show([]);
  await view.type('Guten Morgen');
  expect(await view.key('Enter', { shiftKey: true })).toBe(false);
  await view.key('Enter', { isComposing: true });
  await view.key('Enter', { repeat: true });
  expect(view.service.postTeamProjectMessage).not.toHaveBeenCalled();
  await view.key('Enter');
  expect(view.service.postTeamProjectMessage).toHaveBeenCalledTimes(1);
});

it('gives the field back after sending, unless the person went on elsewhere', async () => {
  let done: (() => void) | undefined;
  const view = await show([], { api: { postTeamProjectMessage: vi.fn(async (input: { body: string; mutationId: string }) => {
    await new Promise<void>(resolve => { done = resolve; });
    return { message: message('mara', input.body, { mutationId: input.mutationId }) };
  }) } });
  const send = async (meanwhile: () => void) => {
    await act(async () => { view.field().focus(); });
    await view.type('Guten Morgen');
    await view.key('Enter');
    expect(view.field().disabled).toBe(true);
    await act(async () => { loseFocus(); meanwhile(); });
    await act(async () => { done!(); });
    expect(view.field().disabled).toBe(false);
  };
  await send(() => undefined);
  expect(document.activeElement).toBe(view.field());
  await send(() => document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  expect(document.activeElement).toBe(document.body);
  const other = view.host.querySelector<HTMLButtonElement>('[aria-label="Teamgespräch aktualisieren"]')!;
  await send(() => other.focus());
  expect(document.activeElement).toBe(other);
});

it('lets a text go on while the connection is lost and only holds back the sending', async () => {
  let lost = '';
  const page = vi.fn(async () => { if (lost) throw new Error(lost); return { messages: [message('jonas', 'Hallo')], supportsManagerQuestions: true }; });
  const view = await show([], { api: { teamDiscussionPage: page } });
  const refresh = () => act(async () => { view.host.querySelector<HTMLButtonElement>('.team-discussion-refresh')!.click(); });
  const send = () => view.host.querySelector<HTMLButtonElement>('.team-discussion-compose [type=submit]')!;
  await view.type('Bist du');
  lost = 'Coordinator is unavailable.';
  await refresh();
  expect(view.host.querySelector('[role=alert]')!.textContent).toContain('Verbindung unterbrochen');
  expect([view.field().disabled, send().disabled]).toEqual([false, true]);
  await view.type('Bist du da, @jo');
  expect(view.names()).toEqual(['Jonas Weber']);
  await view.key('Tab');
  await view.key('Enter');
  expect(view.service.postTeamProjectMessage).not.toHaveBeenCalled();
  lost = '';
  await refresh();
  expect(view.field().value).toBe('Bist du da, @Jonas Weber ');
  await view.key('Enter');
  expect(view.service.postTeamProjectMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ body: 'Bist du da, @Jonas Weber' }));
});

it('locks the text when the access was refused', async () => {
  let lost = '';
  const view = await show([], { api: { teamDiscussionPage: vi.fn(async () => { if (lost) throw new Error(lost); return { messages: [], supportsManagerQuestions: true }; }) } });
  await view.type('Bist du');
  lost = 'Something else went wrong.';
  await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-discussion-refresh')!.click(); });
  expect(view.field().disabled).toBe(true);
});

it('marks names in messages and stresses a message that is meant for this person', async () => {
  const view = await show([message('jonas', 'Schaut @Mara Lindner oder @Aylin Kaya? jo@example.test'), message('jonas', 'Danke @Aylin Kaya')]);
  const rows = [...view.host.querySelectorAll('[id^=team-message-]')];
  expect([...rows[0]!.querySelectorAll('.team-mention')].map(item => [item.textContent, item.classList.contains('is-me')]))
    .toEqual([['@Mara Lindner', true], ['@Aylin Kaya', false]]);
  expect(rows.map(row => row.classList.contains('is-mentioned'))).toEqual([true, false]);
});

it('leaves AM and PM out of the narrow edge beside a continued message', async () => {
  const messages = [message('jonas', 'Look at this'), message('jonas', 'And at that')];
  const chat = await show(messages, { language: 'en' });
  const times = [...chat.host.querySelectorAll('.team-discussion-meta time')];
  expect(times[0]!.textContent).toMatch(/^\d+:\d\d\s[AP]M$/u);
  expect(times[1]!.textContent).toMatch(/^\d+:\d\d$/u);
  const full = new Date(messages[1]!.createdAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'long' });
  expect(times[1]!.getAttribute('title')).toBe(full);
  expect(times[1]!.getAttribute('aria-label')).toBe(full);
});

it('knows the authors when the list of members cannot be read', async () => {
  const view = await show([message('aylin', 'Hallo')], { api: { teamProjectMembers: vi.fn().mockRejectedValue(Error('Coordinator request failed (HTTP 404).')) } });
  await view.type('@');
  expect(view.names()).toEqual(['Manager', 'Aylin Kaya']);
});

it('lets the manager answer an own question and shows the team nothing before it is sent', async () => {
  const view = await show([message('jonas', 'Der Hafen ist geplant.')]);
  await view.press('Manager fragen');
  expect(view.field().value).toBe('@Manager ');
  expect(view.host.querySelector('.team-discussion-compose')!.textContent).toContain('Schreib nach @Manager deine Frage.');
  await view.type('@Manager Was ist als Nächstes dran?');
  expect(view.host.querySelector('.team-discussion-compose')!.textContent).toContain('Nur du siehst sie, bis du sie ans Team sendest.');
  await view.key('Enter');
  const commands = view.service.cloudPrivateChat.mock.calls.map(([command]) => command);
  expect(commands.map(command => [command.action, command.audience])).toEqual([['open', 'team'], ['ask', 'team'], ['close', 'team']]);
  expect(commands[1]).toMatchObject({ question: 'Was ist als Nächstes dran?', agentId: 'codex', confirmed: true, language: 'de',
    chat: [{ author: 'Jonas Weber', text: 'Der Hafen ist geplant.' }] });
  expect(view.answer()!.textContent).toContain('Als Nächstes ist der Hafen dran.');
  expect(view.answer()!.textContent).toContain('Nova · gpt-5');
  expect(view.answer()!.textContent).toContain('Nur für dich sichtbar');
  expect(view.service.postTeamProjectMessage).toHaveBeenCalledTimes(1);
  await view.press('An das Team senden', '.team-manager-answer');
  expect(view.service.postTeamProjectMessage).toHaveBeenCalledTimes(2);
  expect(view.service.postTeamProjectMessage).toHaveBeenLastCalledWith(expect.objectContaining({ body: 'Manager (Nova · gpt-5):\nAls Nächstes ist der Hafen dran.' }));
  expect(view.answer()).toBeNull();
  // The team reads who answered, and the question leads to the answer.
  expect(view.host.querySelector('.team-discussion-list, ol')!.textContent).toContain('Nova · gpt-5');
  expect([...view.host.querySelectorAll('.manager-question-link')].map(item => item.textContent)).toContain('Zur Antwort');
});

it('keeps a prepared answer while the question of a colleague is open and sends it afterwards', async () => {
  const view = await show([message('jonas', '@Manager Wer baut den Hafen?', { managerAnswerId: null })]);
  await view.type('@Manager Was ist als Nächstes dran?');
  await view.key('Enter');
  await view.press('Öffentlich antworten', '.team-message-answer');
  // Once it vanished here without being sent, and nobody was told.
  await view.press('An das Team senden', '.team-manager-answer');
  expect(view.service.postTeamProjectMessage).toHaveBeenCalledTimes(1);
  expect(view.answer()?.textContent).toContain('Als Nächstes ist der Hafen dran.');
  expect(view.answer()!.textContent).toContain('Du beantwortest gerade noch eine andere Frage. Danach kannst du diese Antwort senden.');
  expect(view.answer()!.querySelector<HTMLButtonElement>('.is-main')!.disabled).toBe(true);
  await view.press('Zurück zum Gespräch', '.manager-question-answer');
  expect(view.answer()!.textContent).not.toContain('Du beantwortest gerade noch eine andere Frage.');
  await view.press('An das Team senden', '.team-manager-answer');
  expect(view.service.postTeamProjectMessage).toHaveBeenCalledTimes(2);
  expect(view.service.postTeamProjectMessage).toHaveBeenLastCalledWith(expect.objectContaining({ body: 'Manager (Nova · gpt-5):\nAls Nächstes ist der Hafen dran.' }));
  expect(view.answer()).toBeNull();
});

it('still sends the answer for one colleague while the question of another is open', async () => {
  const [first, second] = [message('jonas', '@Manager Wer baut den Hafen?', { managerAnswerId: null }), message('aylin', '@Manager Wann kommt der Turm?', { managerAnswerId: null })];
  const view = await show([first, second]);
  await view.press('Manager antworten lassen', '#team-message-' + first.id);
  await view.press('Öffentlich antworten', '#team-message-' + second.id);
  await view.press('An das Team senden', '.team-manager-answer');
  expect(view.service.answerTeamManagerQuestion).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sourceMessageId: first.id }));
  expect(view.answer()).toBeNull();
});

it('answers the question of a colleague only after a click and links the answer to it', async () => {
  const question = message('jonas', '@Manager Wer baut den Hafen?', { managerAnswerId: null });
  const view = await show([question]);
  expect(view.service.cloudPrivateChat).not.toHaveBeenCalled();
  await view.press('Manager antworten lassen');
  expect(view.answer()!.textContent).toContain('Als Nächstes ist der Hafen dran.');
  expect(view.service.answerTeamManagerQuestion).not.toHaveBeenCalled();
  await view.press('Bearbeiten', '.team-manager-answer');
  const text = view.answer()!.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(text, 'Jonas baut ihn.');
    text.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await view.press('An das Team senden', '.team-manager-answer');
  expect(view.service.answerTeamManagerQuestion).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sourceMessageId: question.id, sourceDigest: 'digest',
    body: 'Manager (Nova · gpt-5):\nJonas baut ihn.' }));
  expect(view.service.postTeamProjectMessage).not.toHaveBeenCalled();
  expect(view.answer()).toBeNull();
  expect(view.host.textContent).not.toContain('Manager antworten lassen');
});

it('says so instead of sending when somebody else has answered meanwhile', async () => {
  const question = message('jonas', '@Manager Wer baut den Hafen?', { managerAnswerId: null });
  const view = await show([question], { api: { listTeamManagerQuestions: vi.fn(async () => ({
    items: [{ source: question, sourceDigest: 'digest', topicTitle: null, answer: message('aylin', 'Ich.') }], hasMore: false, full: false })) } });
  await view.press('Manager antworten lassen');
  await view.press('An das Team senden', '.team-manager-answer');
  expect(view.answer()!.querySelector('[role=alert]')!.textContent).toBe('Auf diese Frage gibt es inzwischen eine Antwort. Deine wurde nicht gesendet.');
  expect(view.service.answerTeamManagerQuestion).not.toHaveBeenCalled();
  await view.press('Schließen', '.team-manager-answer');
  expect(view.answer()).toBeNull();
});

it('repeats an uncertain answer under the same number', async () => {
  const question = message('jonas', '@Manager Wer baut den Hafen?', { managerAnswerId: null });
  const messages = [question];
  const answer = vi.fn().mockRejectedValueOnce(Error('Coordinator request failed (HTTP 503).')).mockImplementation(async (input: { body: string; mutationId: string; sourceMessageId: string }) =>
    ({ message: message('mara', input.body, { mutationId: input.mutationId, managerQuestionId: input.sourceMessageId }) }));
  const view = await show(messages, { api: { answerTeamManagerQuestion: answer } });
  await view.press('Manager antworten lassen');
  await view.press('An das Team senden', '.team-manager-answer');
  expect(view.answer()!.querySelector('[role=alert]')!.textContent).toContain('Es ist nicht sicher, ob die Antwort angekommen ist.');
  await view.press('An das Team senden', '.team-manager-answer');
  expect(answer).toHaveBeenCalledTimes(2);
  expect(answer.mock.calls[1]![0].mutationId).toBe(answer.mock.calls[0]![0].mutationId);
  expect(view.answer()).toBeNull();
});

it('asks once who answers for the team and keeps the choice of the person', async () => {
  const chat = chatService(undefined, null);
  const save = vi.fn(async ({ agentId }: { agentId: string }) => { chat.state.agentId = agentId; });
  const view = await show([message('jonas', '@Manager Wer baut den Hafen?', { managerAnswerId: null })], { api: { cloudPrivateChat: chat,
    deviceManagerSettings: vi.fn().mockResolvedValue({ workspaceId, projectId, memberId, revision: 7, agentId: null, profiles: [codex, claude] }), saveDeviceManager: save } });
  await view.press('Manager antworten lassen');
  expect(view.answer()!.textContent).toContain('Wer soll als Team-Manager antworten?');
  expect(chat.mock.calls.some(([command]) => command.action === 'ask')).toBe(false);
  await act(async () => { view.answer()!.querySelectorAll<HTMLInputElement>('input[type=radio]')[1]!.click(); });
  await view.press('Claude Code antworten lassen', '.team-manager-answer');
  expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ agentId: 'claude', expectedRevision: 7 }));
  expect(chat.mock.calls.filter(([command]) => command.action === 'ask').map(([command]) => command.agentId)).toEqual(['claude']);
  expect(view.answer()!.textContent).toContain('Als Nächstes ist der Hafen dran.');
});

it('stops a running answer, says what failed and asks again only after a click', async () => {
  let fail: ((reason: Error) => void) | undefined;
  const ask = vi.fn(() => new Promise((_, reject) => { fail = reject; })).mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
  const chat = chatService(ask);
  const view = await show([message('jonas', '@Manager Wer baut den Hafen?', { managerAnswerId: null })], { api: { cloudPrivateChat: chat } });
  await view.press('Manager antworten lassen');
  expect(view.answer()!.getAttribute('aria-busy')).toBe('true');
  expect(view.answer()!.querySelector('[role=status]')!.textContent).toMatch(/Nova.* antwortet …/);
  await view.press('Abbrechen', '.team-manager-answer');
  expect(chat.mock.calls.at(-1)![0]).toMatchObject({ action: 'stop' });
  await act(async () => { fail!(Error(deviceManagerErrors.stopped)); });
  expect(view.answer()!.getAttribute('aria-busy')).toBe('false');
  expect(view.answer()!.querySelector('[role=alert]')!.textContent).toBeTruthy();
  expect(ask).toHaveBeenCalledTimes(1);
  ask.mockImplementation(async () => ({ answer: 'Jonas.', finding: answered }) as never);
  await view.press('Noch einmal fragen', '.team-manager-answer');
  expect(ask).toHaveBeenCalledTimes(2);
  expect(view.answer()!.textContent).toContain('Jonas.');
  expect(view.answer()!.querySelector('[role=alert]')).toBeNull();
});

it('stops the manager when the chat closes', async () => {
  const chat = chatService(() => new Promise(() => undefined));
  const view = await show([message('jonas', '@Manager Wer baut den Hafen?', { managerAnswerId: null })], { api: { cloudPrivateChat: chat } });
  await view.press('Manager antworten lassen');
  await open!(); open = undefined;
  expect(chat.mock.calls.map(([command]) => command.action)).toEqual(['open', 'ask', 'stop', 'close']);
});

it('says in the topic that an answer was interrupted when the person went to another one', async () => {
  const chat = chatService(() => new Promise(() => undefined));
  const question = message('jonas', '@Manager Wer baut den Hafen?', { managerAnswerId: null });
  const view = await show([], { props: { topicCards: [{ id: 'card-1', title: 'Hafen bauen' }] }, api: { cloudPrivateChat: chat,
    teamDiscussionPage: vi.fn(async ({ topicCardId }: { topicCardId: string | null }) => ({ messages: topicCardId ? [] : [question], supportsManagerQuestions: true })) } });
  await view.press('Manager antworten lassen');
  await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-discussion-start')!.click(); });
  await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-discussion-picker button[title]')!.click(); });
  expect(view.answer()).toBeNull();
  expect(chat.mock.calls.some(([command]) => command.action === 'stop')).toBe(true);
  await view.render({ focusTopic: { cardId: null, token: 1 } });
  expect(view.answer()!.querySelector('[role=alert]')!.textContent).toBe('Unterbrochen, weil du den Chat verlassen hast.');
  expect(chat.mock.calls.filter(([command]) => command.action === 'ask')).toHaveLength(1);
});

it('tells the person who asked where the manager runs and offers the private way', async () => {
  const onAskPrivately = vi.fn();
  const view = await show([message('jonas', '@Manager Wer baut den Hafen?', { managerAnswerId: null })], { owner: false, props: { onAskPrivately } });
  expect(view.host.querySelector('.manager-question-link')!.textContent).toBe('Wartet auf Mara Lindner · Sofort privat fragen');
  expect(view.host.textContent).not.toContain('Manager antworten lassen');
  await view.press('Sofort privat fragen');
  expect(onAskPrivately).toHaveBeenCalledExactlyOnceWith('Wer baut den Hafen?', null);
  await view.type('@Manager Und wann?');
  expect(view.host.querySelector('.team-discussion-compose')!.textContent)
    .toContain('Der Manager läuft bei Mara Lindner. Die Antwort kommt von dort.');
  await view.key('Enter');
  expect(view.service.postTeamProjectMessage).toHaveBeenCalledTimes(1);
  expect(view.service.cloudPrivateChat).not.toHaveBeenCalled();
});

it('puts a mention of the manager to the front, where the team server looks for it', async () => {
  const view = await show([], { owner: false });
  await view.type('Hey @Manager, wer baut den Hafen?');
  await view.key('Enter');
  expect(view.service.postTeamProjectMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ body: '@Manager Hey Manager, wer baut den Hafen?' }));
});
