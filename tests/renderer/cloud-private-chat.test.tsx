// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { CloudPrivateChat, type QuestionForManager } from '../../src/renderer/components/CloudPrivateChat';
import { sendButton } from '../../src/renderer/dictation-chat';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { PrivateChatRequest, PrivateChatView } from '../../src/shared/cloud-private-chat';
import { deviceManagerErrors as codes } from '../../src/shared/device-manager';

async function fixture(initialQuestion: string | QuestionForManager = '', selected = false, onOpenCard?: (id: string) => void, language: LanguagePreference = 'de',
  onPrepareTeamPlan?: (text: string) => boolean) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const scope = { projectId: 'project', workspaceId: 'workspace', memberId: 'member' };
  const profile: PrivateChatView = { ...scope, ticket: 'ticket', agentId: selected ? 'agent' : null,
    profiles: [{ id: 'agent', name: 'Lou', kind: 'codex', model: 'synthetic' }], attempts: 0, limit: 5, truncated: false, descriptions: 'included',
    cards: [{ id: 'card', title: 'Waterwheel', column: 'Review' }] };
  const api = vi.fn(async (command: PrivateChatRequest): Promise<PrivateChatView | null> => {
    if (command.action === 'check' || command.action === 'close' || command.action === 'stop') return null;
    if (command.action === 'select') return { ...profile, ticket: 'selected', agentId: command.agentId };
    if (command.action === 'ask') return { ...profile, agentId: command.agentId, ticket: 'answered',
      answer: 'Only this reader', attempts: 1 };
    return profile;
  });
  const postTeamProjectMessage = vi.fn(), listTeamProjectMessages = vi.fn(), onPrivateWork = vi.fn();
  vi.stubGlobal('studio', { cloudPrivateChat: api, postTeamProjectMessage, listTeamProjectMessages, projectPlanning: vi.fn(async () => ({})) });
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  // The app keeps one object per hand-over.
  const handed = new Map<string, { text: string }>();
  const handOver = (question: string | QuestionForManager) => typeof question !== 'string' ? question
    : question ? handed.get(question) ?? handed.set(question, { text: question }).get(question) : undefined;
  const show = (memberId = scope.memberId, question = initialQuestion, active = true) => act(async () => root.render(
    <UiLanguageContext.Provider value={language}>
      <CloudPrivateChat {...scope} memberId={memberId} initialQuestion={handOver(question)} active={active} onPrivateWork={onPrivateWork} onOpenCard={onOpenCard} onPrepareTeamPlan={onPrepareTeamPlan} />
    </UiLanguageContext.Provider>));
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.unstubAllGlobals();
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
    expect(listTeamProjectMessages).not.toHaveBeenCalled();
  });
  await show();
  const field = () => host.querySelector<HTMLTextAreaElement>('#cloud-private-message')!;
  const enter = (options?: KeyboardEventInit) => act(async () => {
    field().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', ...options }));
  });
  const type = (value: string, element: HTMLTextAreaElement | HTMLSelectElement = field()) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
  const poll = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  return { scope, profile, api, onPrivateWork, host, field, enter, type, show, poll };
}

it('opens an empty private composer, selects a local profile and sends only deliberately submitted messages', async () => {
  const f = await fixture();
  expect(f.host.textContent).toContain('Nur für dich');
  expect(f.field().value).toBe('');
  await f.type('First question');
  await f.enter();
  expect(f.api).toHaveBeenCalledOnce();
  await f.type('agent', f.host.querySelector('select')!);
  expect(f.api).toHaveBeenLastCalledWith({ ...f.scope, action: 'select', agentId: 'agent', ticket: 'ticket' });
  await f.enter({ shiftKey: true }); await f.enter({ isComposing: true });
  expect(f.api).toHaveBeenCalledTimes(2);
  await f.enter();
  expect(f.api).toHaveBeenLastCalledWith({ ...f.scope, action: 'ask', ticket: 'selected',
    agentId: 'agent', question: 'First question', confirmed: true, language: 'de' });
  expect(f.field().value).toBe('');
  expect(f.host.textContent).toContain('Only this reader');
  await f.type('card', f.host.querySelectorAll('select')[1]!);
  await f.type('Second question');
  // Dictation presses the same button.
  expect(sendButton(f.field())?.chat).toBe('private');
  await act(async () => sendButton(f.field())!.button.click());
  expect(f.api).toHaveBeenLastCalledWith({ ...f.scope, action: 'ask', ticket: 'answered',
    agentId: 'agent', question: 'Second question', cardId: 'card', confirmed: true, language: 'de' });
  expect(f.host.textContent).toContain('Waterwheel');
  expect(f.onPrivateWork).toHaveBeenLastCalledWith(true);
});

it('keeps the newest answer in view when the chat moves to the side', async () => {
  let resized: () => void = () => undefined, width = 900, height = 1_100;
  vi.stubGlobal('ResizeObserver', class { constructor(done: () => void) { resized = done; } observe() {} disconnect() {} });
  const own = HTMLElement.prototype, spies = [vi.spyOn(own, 'clientWidth', 'get').mockImplementation(() => width), vi.spyOn(own, 'clientHeight', 'get').mockReturnValue(400),
    vi.spyOn(own, 'scrollHeight', 'get').mockImplementation(() => height)];
  onTestFinished(() => { for (const spy of spies) spy.mockRestore(); });
  const f = await fixture('First question', true), log = f.host.querySelector('.cloud-private-log')!;
  await f.type('agent', f.host.querySelector('select')!);
  await f.enter();
  expect(f.host.textContent).toContain('Only this reader');
  expect(log.scrollTop).toBe(1_100);
  // The same text needs more lines there.
  width = 390; height = 1_900; resized();
  expect(log.scrollTop).toBe(1_900);
});

it('preserves the card selected before the first agent and submits the untouched draft only on Enter', async () => {
  const f = await fixture();
  const draft = 'Review the waterwheel.\nWhich change comes next?';
  const card = () => f.host.querySelectorAll('select')[1]!;
  await f.type(draft);
  await f.type('card', card());
  expect(card().value).toBe('card');
  const waiting = Promise.withResolvers<PrivateChatView>();
  f.api.mockReturnValueOnce(waiting.promise);
  await f.type('agent', f.host.querySelector('select')!);
  expect(f.api).toHaveBeenLastCalledWith({ ...f.scope, action: 'select', agentId: 'agent', ticket: 'ticket' });
  // The refreshed list has a different first card with the same title.
  await act(async () => waiting.resolve({ ...f.profile, ticket: 'selected', agentId: 'agent',
    cards: [{ id: 'other', title: 'Waterwheel', column: 'Review' }, ...f.profile.cards] }));
  expect(card().value).toBe('card');
  expect(f.field().value).toBe(draft);
  expect(f.api.mock.calls.map(([command]) => command.action)).toEqual(['open', 'select']);
  await f.enter();
  expect(f.api).toHaveBeenLastCalledWith({ ...f.scope, action: 'ask', ticket: 'selected',
    agentId: 'agent', question: draft, cardId: 'card', confirmed: true, language: 'de' });
  expect(f.api.mock.calls.filter(([command]) => command.action === 'ask')).toHaveLength(1);
});

it.each([true, false])('blocks submission if agent selection loses the chosen card (replacement available %s)', async replacement => {
  const draft = 'What changed on this card?';
  const f = await fixture(draft);
  await f.type('card', f.host.querySelectorAll('select')[1]!);
  f.api.mockResolvedValueOnce({ ...f.profile, ticket: 'selected', agentId: 'agent',
    cards: replacement ? [{ id: 'other', title: 'Waterwheel', column: 'Review' }] : [] });
  await f.type('agent', f.host.querySelector('select')!);
  expect(f.field().value).toBe(draft);
  const send = sendButton(f.field())!.button;
  expect(send.disabled).toBe(true);
  await act(async () => send.click());
  await f.enter();
  expect(f.api.mock.calls.some(([command]) => command.action === 'ask')).toBe(false);
  expect(f.field().value).toBe(draft);
  if (replacement) {
    await f.type('other', f.host.querySelectorAll('select')[1]!);
    expect(f.api.mock.calls.some(([command]) => command.action === 'ask')).toBe(false);
    await f.enter();
    expect(f.api).toHaveBeenLastCalledWith({ ...f.scope, action: 'ask', ticket: 'selected',
      agentId: 'agent', question: draft, cardId: 'other', confirmed: true, language: 'de' });
  }
});

it('retains the explicit handoff as a draft, then hides all private text on loss of project access', async () => {
  const f = await fixture('Private draft', true);
  expect(f.api).toHaveBeenCalledOnce();
  expect(f.field().value).toBe('Private draft');
  await f.enter();
  expect(f.host.textContent).toContain('Only this reader');
  f.api.mockRejectedValueOnce(Error(codes.denied));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(f.host.textContent).not.toMatch(/Private draft|Only this reader|Waterwheel/);
  expect(f.host.querySelector('[role=alert]')).toBeTruthy();
  expect(f.host.querySelector('textarea')).toBeNull();
  expect(f.host.querySelector('#team-discussion-body')).toBeNull();
});

it('stops a request and ignores its late answer without replaying it', async () => {
  const f = await fixture('A private question', true);
  const waiting = Promise.withResolvers<PrivateChatView>();
  f.api.mockReturnValueOnce(waiting.promise);
  await f.enter();
  await act(async () => { f.host.querySelector<HTMLButtonElement>('.secondary-button')!.click(); });
  expect(f.api).toHaveBeenLastCalledWith({ ...f.scope, action: 'stop', ticket: 'ticket' });
  await act(async () => { waiting.resolve({ ...f.profile, ticket: 'late', answer: 'Do not display this' }); });
  expect(f.host.textContent).not.toContain('Do not display this');
  expect(f.api.mock.calls.filter(([input]) => input.action === 'ask')).toHaveLength(1);
});

it('waits for the original call and reports an unconfirmed stop', async () => {
  const f = await fixture('A private question', true);
  const waiting = Promise.withResolvers<PrivateChatView>();
  f.api.mockReturnValueOnce(waiting.promise);
  await f.enter();
  await act(async () => { f.host.querySelector<HTMLButtonElement>('.secondary-button')!.click(); });
  expect(f.host.querySelector('[role=alert]')).toBeNull();
  await act(async () => { waiting.reject(Error(codes.stop)); });
  expect(f.host.querySelector('[role=alert]')?.textContent).toContain('bestätigt');
  expect(f.host.textContent).not.toContain('Anfrage abgebrochen');
});

it('hides the conversation during an outage, keeps the draft and brings everything back after the next check', async () => {
  const f = await fixture('First question', true);
  await f.enter();
  await f.type('Unsent follow-up');
  f.api.mockRejectedValueOnce(Error(codes.unavailable));
  await f.poll();
  expect(f.host.textContent).not.toMatch(/Only this reader|First question|Waterwheel/);
  expect(f.host.querySelector('[role=status]')?.textContent).toContain('Verbindung unterbrochen');
  expect(f.field().value).toBe('Unsent follow-up');
  await f.enter();
  expect(f.api.mock.calls.filter(([input]) => input.action === 'ask')).toHaveLength(1);
  await f.poll();
  expect(f.host.textContent).toContain('Only this reader');
  expect(f.host.textContent).not.toContain('Verbindung unterbrochen');
  expect(f.field().value).toBe('Unsent follow-up');
  await f.enter();
  expect(f.api).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'ask', ticket: 'answered', question: 'Unsent follow-up' }));
  expect(f.api.mock.calls.some(([input]) => input.action === 'close')).toBe(false);
});

it.each([['stop', codes.cancelled, 'abgebrochen'], ['timeout', codes.timeout, 'Keine bestätigte Antwort'], ['outage', codes.unavailable, 'Keine bestätigte Antwort'],
  ['card', codes.changed, 'geändert']] as const)('keeps earlier answers and the question after a failed one (%s)', async (kind, code, message) => {
  const f = await fixture('First question', true);
  await f.enter();
  await f.type('Second question');
  const waiting = Promise.withResolvers<PrivateChatView>();
  f.api.mockReturnValueOnce(waiting.promise);
  await f.enter();
  if (kind === 'stop') await act(async () => { f.host.querySelector<HTMLButtonElement>('.secondary-button')!.click(); });
  await act(async () => { waiting.reject(Error(code)); });
  expect(f.host.querySelector('[role=alert]')?.textContent).toContain(message);
  expect(f.host.textContent).toContain('Only this reader');
  expect(f.field().value).toBe('Second question');
  expect(f.field().disabled).toBe(false);
  await f.enter();
  expect(f.host.querySelector('[role=alert]')).toBeNull();
  expect(f.api.mock.calls.map(([input]) => input.action)).not.toContain('close');
  expect(f.api.mock.calls.filter(([input]) => input.action === 'ask')).toHaveLength(3);
});

it.each([codes.changed, codes.denied])('clears the conversation if the service ended it after a failed answer (%s)', async code => {
  const f = await fixture('First question', true);
  await f.enter();
  await f.type('Second question');
  f.api.mockRejectedValueOnce(Error(codes.changed)).mockRejectedValueOnce(Error(code));
  await f.enter();
  expect(f.host.textContent).not.toMatch(/Only this reader|First question|Waterwheel/);
  expect(f.host.querySelector('textarea')).toBeNull();
  expect(f.host.querySelector('[role=alert]')).toBeTruthy();
});

it('adds a question from the feed to an open conversation without replacing a draft or sending it', async () => {
  const f = await fixture('First question', true);
  await f.enter();
  await f.show(undefined, 'Why did the run stop?');
  expect(f.field().value).toBe('Why did the run stop?');
  await f.type('My own draft');
  await f.show(undefined, 'What changed?');
  expect(f.field().value).toBe('My own draft\n\nWhat changed?');
  expect(f.host.textContent).toContain('Only this reader');
  expect(f.api.mock.calls.filter(([input]) => input.action === 'ask')).toHaveLength(1);
});

it('stays quiet behind another tab and shows an answer only after checking access again', async () => {
  const f = await fixture('First question', true);
  const waiting = Promise.withResolvers<PrivateChatView>();
  f.api.mockReturnValueOnce(waiting.promise);
  await f.enter();
  await f.show(undefined, undefined, false);
  const team = document.createElement('input');
  document.body.append(team); onTestFinished(() => team.remove());
  team.focus();
  await act(async () => { waiting.resolve({ ...f.profile, ticket: 'answered', answer: 'Only this reader' }); });
  expect(document.activeElement).toBe(team);
  expect(f.host.textContent).not.toMatch(/Only this reader|Waterwheel/);
  const checks = () => f.api.mock.calls.filter(([input]) => input.action === 'check').length;
  const before = checks();
  await f.poll();
  expect(checks()).toBe(before);
  const access = Promise.withResolvers<null>();
  f.api.mockReturnValueOnce(access.promise);
  await f.show();
  expect(f.host.textContent).toContain('Projektzugriff prüfen');
  expect(f.host.textContent).not.toContain('Only this reader');
  await act(async () => { access.resolve(null); });
  expect(f.host.textContent).toContain('Only this reader');
  expect(document.activeElement).toBe(f.field());
});

it('waits for access to the returned conversation when an answer crosses two tab changes', async () => {
  const f = await fixture('Private question', true);
  const answer = Promise.withResolvers<PrivateChatView>();
  f.api.mockReturnValueOnce(answer.promise);
  await f.enter();
  await f.show(undefined, '', false);
  await f.show();
  const access = Promise.withResolvers<null>();
  f.api.mockReturnValueOnce(access.promise);
  await act(async () => answer.resolve({ ...f.profile, ticket: 'reply', answer: 'New answer' }));
  expect(f.api).toHaveBeenLastCalledWith({ ...f.scope, action: 'check', ticket: 'reply' });
  expect(f.host.textContent).not.toContain('New answer');
  await act(async () => access.resolve(null));
  expect(f.host.textContent).toContain('New answer');
  expect(f.api.mock.calls.filter(([command]) => command.action === 'ask')).toHaveLength(1);
});

it('starts over on request and keeps only the unsent question', async () => {
  const f = await fixture('First question', true);
  const restart = () => [...f.host.querySelectorAll('button')].find(row => row.textContent === 'Neues Gespräch');
  expect(restart()).toBeUndefined();
  await f.enter();
  await f.type('Unsent follow-up');
  await f.type('card', f.host.querySelectorAll('select')[1]!);
  expect(f.host.querySelectorAll('select')[1]!.value).toBe('card');
  await act(async () => restart()!.click());
  expect(f.api).toHaveBeenLastCalledWith({ ...f.scope, action: 'open' });
  expect(f.host.textContent).not.toMatch(/First question|Only this reader/);
  expect(f.field().value).toBe('Unsent follow-up');
  expect(f.host.querySelectorAll('select')[1]!.value).toBe('');
});

it('starts empty for another member and ends the previous conversation', async () => {
  const f = await fixture('First question', true);
  await f.enter();
  await f.type('Unsent follow-up');
  f.api.mockImplementation(async command => command.action === 'open' ? { ...f.profile, memberId: 'other', ticket: 'other' } : null);
  await f.show('other', '');
  expect(f.api).toHaveBeenCalledWith({ ...f.scope, action: 'close', ticket: 'answered' });
  expect(f.host.textContent).not.toMatch(/First question|Only this reader/);
  expect(f.field().value).toBe('');
});

const button = (host: HTMLElement, text: string) => [...host.querySelectorAll('button')].find(row => row.textContent === text);

it('links the cards behind an answer with column and number, because titles repeat', async () => {
  const onOpenCard = vi.fn();
  const f = await fixture('Wie funktioniert unser Inventar?', true, onOpenCard);
  f.api.mockResolvedValueOnce({ ...f.profile, ticket: 'answered', answer: 'Es gibt **zwei** Karten.', finding: { basis: 'project',
    cards: [{ id: 'aaaaaaaa-1', title: 'Inventar', column: 'Fertig' }, { id: 'bbbbbbbb-2', title: 'Inventar', column: 'To Do' }] } });
  await f.enter();
  const rows = [...f.host.querySelectorAll('.cloud-private-log li')];
  expect(rows.map(row => row.textContent)).toEqual(['InventarFertig · #aaaaaaaa', 'InventarTo Do · #bbbbbbbb']);
  expect(f.host.querySelector('.cloud-private-log')!.textContent).not.toContain('**');
  await act(async () => rows[1]!.querySelector('button')!.click());
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('bbbbbbbb-2');
});

it.each([[{ cards: 300, total: 320 }, '300 von 320'], [{ cards: 200 }, 'nur 200']] as const)('says under the answer that it did not cover every card (%j)', async (evaluated, text) => {
  const f = await fixture('Welche Karten haben wir?', true);
  f.api.mockResolvedValueOnce({ ...f.profile, ticket: 'answered', answer: 'Ein Teil.', finding: { basis: 'project', cards: [], evaluated } });
  await f.enter();
  expect(f.host.querySelector('.cloud-private-log')!.textContent).toContain(text);
});

it('names general knowledge and says nothing under small talk', async () => {
  const f = await fixture('Was ist ein Inventar?', true);
  f.api.mockResolvedValueOnce({ ...f.profile, ticket: 'answered', answer: 'Eine Liste.', finding: { basis: 'general', cards: [] } });
  await f.enter();
  expect(f.host.querySelector('.cloud-private-log small')?.textContent).toContain('llgemein');
  f.api.mockResolvedValueOnce({ ...f.profile, ticket: 'next', answer: 'Gern!', finding: { basis: 'talk', cards: [] } });
  await f.type('Danke'); await f.enter();
  expect(f.host.querySelectorAll('.cloud-private-log small')).toHaveLength(1);
});

it.each([true, false])('opens the ordering proposal only for an admin and only below the newest answer (%s)', async mayOrder => {
  const f = await fixture('Sortier mal die Karten', true);
  const wish = { ...f.profile, mayOrder, answer: 'Zwei Karten erklären nur das Spiel.', finding: { basis: 'project' as const, cards: [], organize: 'Erklärungen trennen.' } };
  f.api.mockResolvedValueOnce({ ...wish, ticket: 'first' });
  await f.enter();
  const open = () => button(f.host, 'Vorschlag zum Ordnen öffnen');
  expect(!!open()).toBe(mayOrder);
  expect(f.host.textContent!.includes('Projekt-Admin')).toBe(!mayOrder);
  f.api.mockResolvedValueOnce({ ...wish, ticket: 'second', answer: 'Gern!', finding: { basis: 'talk', cards: [] } });
  await f.type('Danke'); await f.enter();
  expect(open()).toBeUndefined();
});

it.each([['included', /bis zu 300 offenen Karten.*bis zu zehn passenden Karten ist auch die Beschreibung dabei/u],
  ['right', /bis zu 300 offenen Karten.*Beschreibungen sind nicht dabei.*nur Mitglieder, die Agenten starten dürfen/u],
  ['service', /bis zu 300 offenen Karten.*Beschreibungen sind nicht dabei.*Teamserver/u]] as const)('tells before sending what leaves the device (%s)', async (descriptions, text) => {
  const f = await fixture();
  f.profile.descriptions = descriptions;
  await f.show('other');
  await f.show();
  expect(f.host.querySelector('.cloud-private-compose')!.textContent).toMatch(text);
});

it('names a missing setting of this device among what goes along, but not where the answer can go to the team', async () => {
  const f = await fixture(), sent = () => f.host.querySelector('.cloud-private-sent')!.textContent;
  expect(sent()).toContain('Fehlt auf diesem Gerät eine nötige Einstellung, geht auch das mit.');
  f.profile.descriptions = 'team';
  await f.show('other');
  await f.show();
  expect(sent()).not.toContain('Einstellung');
});

it.each([['de', /worauf sie warten.*letzter Agentenlauf/u], ['en', /what they are waiting for.*last agent run/u], ['fr', /attendent.*dernière exécution/u],
  ['zh-CN', /等待.*最近一次智能体运行/u], ['ru', /ожидают.*последн\S+ запуск/u]] as const)('names what the open cards wait for and their last run before sending (%s)', async (language, text) => {
  const f = await fixture('', true, undefined, language);
  expect(f.host.querySelector('.cloud-private-compose')!.textContent).toMatch(text);
});

it('corrects what leaves the device as soon as an answer shows that the service hands no descriptions over', async () => {
  const f = await fixture('Was kostet die Limo?', true);
  f.api.mockResolvedValueOnce({ ...f.profile, ticket: 'answered', descriptions: 'service', answer: 'Das steht nicht im Titel.', finding: { basis: 'missing', cards: [] } });
  await f.enter();
  expect(f.host.querySelector('.cloud-private-compose')!.textContent).toMatch(/Beschreibungen sind nicht dabei/u);
  expect(f.host.querySelector('.cloud-private-log')!.textContent).not.toContain('gelesen');
});

it.each([['de', 1, '1 Beschreibung gelesen'], ['de', 3, '3 Beschreibungen gelesen'], ['en', 1, 'Read 1 description'], ['en', 3, 'Read 3 descriptions'],
  ['fr', 3, '3 descriptions lues'], ['zh-CN', 3, '已读取 3 张卡片的描述'], ['ru', 3, 'Прочитано описаний: 3']] as const)('shows under the answer how many descriptions were read (%s, %i)', async (language, opened, text) => {
  const f = await fixture('Was kostet die Limo?', true, undefined, language);
  f.api.mockResolvedValueOnce({ ...f.profile, ticket: 'answered', answer: 'Drei Münzen.', finding: { basis: 'project', cards: [{ id: 'card', title: 'Waterwheel', column: 'Review' }], opened } });
  await f.enter();
  expect(f.host.querySelector('.cloud-private-log')!.textContent).toContain(text);
  expect(f.host.querySelector('.cloud-private-log')!.textContent).not.toMatch(/\{|undefined/u);
});

it('says that the chosen agent is off, switches it on only on request and then opens again', async () => {
  const f = await fixture();
  const off = { id: 'nora', name: 'Nora', kind: 'codex', command: 'codex', args: [], model: null, enabled: false };
  const saveAgent = vi.fn(async (input: object) => input);
  Object.assign(window.studio, { agents: vi.fn(async () => [off]), saveAgent });
  f.profile.missingAgentId = 'nora';
  await f.show('other');
  await f.show();
  expect(f.host.querySelector('.manager-gap')?.textContent).toContain('Nora ist unter „Agenten“ ausgeschaltet.');
  expect(f.host.querySelector('select')!.value).toBe('');
  const opened = f.api.mock.calls.filter(([command]) => command.action === 'open').length;
  expect(saveAgent).not.toHaveBeenCalled();
  await act(async () => { f.host.querySelector<HTMLButtonElement>('.manager-gap button')!.click(); });
  expect(saveAgent).toHaveBeenCalledExactlyOnceWith({ ...off, enabled: true });
  expect(f.api.mock.calls.filter(([command]) => command.action === 'open')).toHaveLength(opened + 1);
  expect(f.api.mock.calls.some(([command]) => command.action === 'select' || command.action === 'ask')).toBe(false);
});

it('names the program of each profile and what Claude Code itself says about a missing answer', async () => {
  const f = await fixture('Was fehlt noch?', true);
  f.api.mockImplementation(async command => {
    if (command.action === 'ask') throw new Error("Error invoking remote method 'studio:cloudPrivateChat': Error: Claude Code is not signed in.");
    return command.action !== 'open' ? null : { ...f.profile, memberId: 'another', agentId: null, profiles: [...f.profile.profiles,
      { id: 'mila', name: 'Mila', kind: 'claude', model: 'sonnet' }, { id: 'own', name: 'Claude Code', kind: 'claude', model: null }] };
  });
  await f.enter();
  const alert = f.host.querySelector('[role=alert]')!.textContent;
  expect(alert).toContain('Claude Code');
  // The short command fails where the search path misses the program. The help under Agents names one that works.
  expect(alert).toContain('Melde dich unter „Agenten“ beim Anbieter an');
  expect(alert).not.toContain('auth login');
  expect(f.field().value).toBe('Was fehlt noch?');
  await f.show('another');
  expect([...f.host.querySelector('select')!.options].slice(1).map(option => option.textContent))
    .toEqual(['Lou · Codex · synthetic', 'Mila · Claude Code · sonnet', 'Claude Code']);
});

const asks = (f: Awaited<ReturnType<typeof fixture>>) => f.api.mock.calls.map(([command]) => command).filter(command => command.action === 'ask');

it('sends a question that was already sent elsewhere exactly once, with its card and only after the access check', async () => {
  const waiting = Promise.withResolvers<PrivateChatView>();
  const f = await fixture('', true);
  const answer = f.api.getMockImplementation()!;
  f.api.mockImplementation(async command => command.action === 'open' ? waiting.promise : answer(command));
  await f.show('other', { text: 'Woran arbeite ich?', cardId: 'card', send: true });
  expect(asks(f)).toHaveLength(0);
  expect(f.field()).toBeNull();
  await act(async () => waiting.resolve({ ...f.profile, memberId: 'other' }));
  expect(asks(f)).toEqual([{ ...f.scope, memberId: 'other', action: 'ask', ticket: 'ticket', agentId: 'agent', cardId: 'card',
    question: 'Woran arbeite ich?', confirmed: true, language: 'de' }]);
  await f.poll();
  await f.show('other', { text: '', cardId: null });
  expect(asks(f)).toHaveLength(1);
});

it('sends an untouched question submitted elsewhere exactly once after the first agent is chosen', async () => {
  const handoff = { text: 'Which change is next?', cardId: 'card', send: true };
  const f = await fixture(handoff);
  expect(asks(f)).toHaveLength(0);
  await f.type('agent', f.host.querySelector('select')!);
  expect(asks(f)).toEqual([{ ...f.scope, action: 'ask', ticket: 'selected', agentId: 'agent',
    question: handoff.text, cardId: handoff.cardId, confirmed: true, language: 'de' }]);
  await f.show();
  await f.poll();
  expect(asks(f)).toHaveLength(1);
});

it('waits for a new submission after editing and restoring the question before choosing an agent', async () => {
  const handoff = { text: 'What is missing?', cardId: 'card', send: true };
  const f = await fixture(handoff);
  await f.type('What is missing from the review?');
  await f.type(handoff.text);
  await f.type('agent', f.host.querySelector('select')!);
  expect(asks(f)).toHaveLength(0);
  expect(f.field().value).toBe(handoff.text);
  await f.enter();
  expect(asks(f)).toEqual([expect.objectContaining({ question: handoff.text, cardId: handoff.cardId, ticket: 'selected' })]);
});

it('keeps a submitted project question as a draft when a card is chosen before the agent', async () => {
  const handoff = { text: 'What is ready for review?', cardId: null, send: true };
  const f = await fixture(handoff);
  await f.type('card', f.host.querySelectorAll('select')[1]!);
  await f.type('agent', f.host.querySelector('select')!);
  expect(asks(f)).toHaveLength(0);
  expect(f.field().value).toBe(handoff.text);
  await f.enter();
  expect(asks(f)).toEqual([expect.objectContaining({ question: handoff.text, cardId: 'card', ticket: 'selected' })]);
});

it.each(['new', 'open'])('never turns a submitted question about a removed card into a project question (%s chat)', async state => {
  const handoff = { text: 'Why is this card blocked?', cardId: 'removed', send: true };
  const f = await fixture(state === 'new' ? handoff : '', true);
  if (state === 'open') await f.show(undefined, handoff);
  expect(asks(f)).toHaveLength(0);
  expect(f.field().value).toBe(handoff.text);
  expect(sendButton(f.field())!.button.disabled).toBe(true);
  await f.enter();
  expect(asks(f)).toHaveLength(0);
  await f.type('card', f.host.querySelectorAll('select')[1]!);
  expect(asks(f)).toHaveLength(0);
  await f.enter();
  expect(asks(f)).toEqual([expect.objectContaining({ question: handoff.text, cardId: 'card' })]);
});

it('sends an explicit project question without inheriting the last card in the conversation', async () => {
  const f = await fixture('Why is this card blocked?', true);
  await f.type('card', f.host.querySelectorAll('select')[1]!);
  await f.enter();
  expect(asks(f)[0]).toMatchObject({ cardId: 'card' });
  const question = 'Which work is next?';
  await f.show(undefined, { text: question, cardId: null, send: true });
  expect(asks(f)).toHaveLength(2);
  expect(asks(f)[1]).toMatchObject({ question });
  expect(asks(f)[1]).not.toHaveProperty('cardId');
  expect(f.host.querySelectorAll('select')[1]!.value).toBe('');
});

it('keeps the existing draft and its card when a submitted project question is added', async () => {
  const f = await fixture('Review the card.', true);
  await f.type('card', f.host.querySelectorAll('select')[1]!);
  await f.show(undefined, { text: 'Which work is next?', cardId: null, send: true });
  expect(asks(f)).toHaveLength(0);
  expect(f.field().value).toBe('Review the card.\n\nWhich work is next?');
  expect(f.host.querySelectorAll('select')[1]!.value).toBe('card');
});

it('keeps an unsubmitted draft when a pending handoff is withdrawn before agent selection', async () => {
  const handoff = { text: 'What is missing?', cardId: 'card', send: true };
  const f = await fixture(handoff);
  await f.show(undefined, '', false);
  await f.show(undefined, '');
  await f.type('agent', f.host.querySelector('select')!);
  expect(asks(f)).toHaveLength(0);
  expect(f.field().value).toBe(handoff.text);
  expect(f.host.querySelectorAll('select')[1]!.value).toBe('card');
});

it.each(['typed', 'example'])('keeps a second question intact as a draft while the %s question is being answered', async source => {
  const f = await fixture('', true);
  const waiting = Promise.withResolvers<PrivateChatView>();
  f.api.mockReturnValueOnce(waiting.promise);
  if (source === 'typed') {
    await f.type('Which work is next?');
    await f.enter();
  } else {
    await act(async () => f.host.querySelector<HTMLButtonElement>('.cloud-private-empty button')!.click());
  }
  const followUp = asks(f)[0]!.question + ' Give details about this card.';
  await f.show(undefined, { text: followUp, cardId: 'card', send: true });
  await act(async () => { waiting.resolve({ ...f.profile, ticket: 'answered', answer: 'First answer' }); });
  expect(asks(f)).toHaveLength(1);
  expect(f.field().value).toBe(followUp);
  expect(f.host.querySelectorAll('select')[1]!.value).toBe('card');
  await f.enter();
  expect(asks(f)[1]).toMatchObject({ question: followUp, cardId: 'card', ticket: 'answered' });
});

it('retains the follow-up card when an example fails without a draft to restore', async () => {
  const f = await fixture('', true);
  const waiting = Promise.withResolvers<PrivateChatView>();
  f.api.mockReturnValueOnce(waiting.promise);
  await act(async () => f.host.querySelector<HTMLButtonElement>('.cloud-private-empty button')!.click());
  const text = 'Review the card.';
  await f.show(undefined, { text, cardId: 'card', send: true });
  await act(async () => { waiting.reject(Error(codes.timeout)); });
  expect(asks(f)).toHaveLength(1);
  expect(f.field().value).toBe(text);
  expect(f.host.querySelectorAll('select')[1]!.value).toBe('card');
  await f.enter();
  expect(asks(f)[1]).toMatchObject({ question: text, cardId: 'card' });
});

it('keeps the failed message and its card separate from the next project question on retry', async () => {
  const f = await fixture('Review the card.', true);
  await f.type('card', f.host.querySelectorAll('select')[1]!);
  const waiting = Promise.withResolvers<PrivateChatView>();
  f.api.mockReturnValueOnce(waiting.promise);
  await f.enter();
  await f.show(undefined, { text: 'Which work is next?', cardId: null, send: true });
  await act(async () => { waiting.reject(Error(codes.timeout)); });
  expect(asks(f)).toHaveLength(1);
  expect(f.field().value).toBe('Which work is next?');
  expect(f.host.querySelectorAll('select')[1]!.value).toBe('');
  await act(async () => f.host.querySelector<HTMLButtonElement>('.cloud-private-pair [role=alert] button')!.click());
  expect(asks(f)[1]).toMatchObject({ question: 'Review the card.', cardId: 'card' });
  expect(f.field().value).toBe('Which work is next?');
  await f.enter();
  expect(asks(f)[2]).toMatchObject({ question: 'Which work is next?' });
  expect(asks(f)[2]).not.toHaveProperty('cardId');
});

it('shows a private question at once and keeps typing, even when it starts like the old message', async () => {
  const f = await fixture('Why?', true);
  const waiting = Promise.withResolvers<PrivateChatView>();
  f.api.mockReturnValueOnce(waiting.promise);
  await f.enter();
  expect(f.host.querySelector('.cloud-private-pair p')?.textContent).toBe('Why?');
  expect(f.field().value).toBe('');
  expect(f.field().disabled).toBe(false);
  await f.type('Why? More detail.');
  await f.enter();
  expect(asks(f)).toHaveLength(1);
  await act(async () => waiting.resolve({ ...f.profile, ticket: 'answered', answer: 'First answer' }));
  expect(f.field().value).toBe('Why? More detail.');
  expect(f.host.querySelectorAll('.cloud-private-pair')).toHaveLength(1);
});

it.each(['member', 'project', 'permission', 'archive', 'tab', 'ok'])('checks the team draft recipient on the final click (%s)', async mode => {
  const prepare = vi.fn(() => true);
  const f = await fixture('Bitte die Anmeldung in mehrere Karten aufteilen.', true, undefined, 'de', prepare);
  const access = Promise.withResolvers<unknown>(), teamWorkspace = vi.fn(() => access.promise);
  Object.assign(window.studio, { teamWorkspace });
  await f.enter();
  const click = (selector: string) => act(async () => f.host.querySelector<HTMLButtonElement>('.cloud-plan-preview ' + selector)!.click());
  await click('button');
  await click('button.text-button:not([aria-expanded])');
  expect(teamWorkspace).not.toHaveBeenCalled();
  await click('.secondary-button');
  await click('.secondary-button');
  expect(teamWorkspace).toHaveBeenCalledExactlyOnceWith(f.scope.workspaceId);
  expect(prepare).not.toHaveBeenCalled();
  if (mode === 'tab') await f.show(undefined, undefined, false);
  await act(async () => access.resolve({
    member: { workspaceId: f.scope.workspaceId, id: mode === 'member' ? 'someone-else' : f.scope.memberId, revokedAt: null },
    projects: [{ id: mode === 'project' ? 'other' : f.scope.projectId, canEditDraft: mode !== 'permission', archived: mode === 'archive' }],
  }));
  if (mode === 'ok') expect(prepare).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^@Manager .*Anmeldung/s));
  else expect(prepare).not.toHaveBeenCalled();
});

it('leaves a handed over question to the person when no agent is chosen or another text is already there', async () => {
  const f = await fixture({ text: 'Was fehlt noch?', send: true });
  // Without an agent the question stays in the field. The choice sends it, because the person has already asked.
  expect(asks(f)).toHaveLength(0);
  expect(f.field().value).toBe('Was fehlt noch?');
  await f.type('Was fehlt noch bei der Mühle?');
  await f.type('agent', f.host.querySelector('select')!);
  expect(asks(f)).toHaveLength(0);
  expect(f.field().value).toBe('Was fehlt noch bei der Mühle?');
  await f.show(undefined, { text: 'Wo hängt es gerade?', send: true });
  expect(f.field().value).toBe('Was fehlt noch bei der Mühle?\n\nWo hängt es gerade?');
  expect(asks(f)).toHaveLength(0);
});

it('asks an example question with one click and explains who can read it', async () => {
  const f = await fixture('', true);
  const empty = f.host.querySelector('.cloud-private-empty')!;
  expect(empty.textContent).toContain('Deine Fragen und seine Antworten siehst nur du.');
  const examples = [...empty.querySelectorAll('button')];
  expect(examples.map(button => button.textContent)).toEqual(['Was ist als Nächstes dran?', 'Wo hängt es gerade?', 'Gib mir einen kurzen Überblick.']);
  await act(async () => examples[1]!.click());
  expect(asks(f)).toEqual([expect.objectContaining({ question: 'Wo hängt es gerade?', agentId: 'agent' })]);
  expect(f.host.querySelector('.cloud-private-empty')).toBeNull();
  expect(f.host.querySelector('.cloud-private-log')!.textContent).toContain('Only this reader');
});

it.each(['', 'A started question'])('starts an ended conversation again without a word while nothing would be lost (%s)', async draft => {
  const f = await fixture('', true);
  if (draft) await f.type(draft);
  const opened = () => f.api.mock.calls.filter(([command]) => command.action === 'open').length, before = opened();
  f.api.mockRejectedValueOnce(Error(codes.changed));
  await f.poll();
  expect(opened()).toBe(before + (draft ? 0 : 1));
  expect(!!f.host.querySelector('[role=alert]')).toBe(!!draft);
  if (!draft) { expect(f.field().disabled).toBe(false); return; }
  await act(async () => { [...f.host.querySelectorAll('button')].find(button => button.textContent === 'Erneut versuchen')!.click(); });
  expect(f.field().value).toBe(draft);
});

it.each([[codes.unavailable, true], [codes.denied, false], [codes.changed, false]] as const)('opens by itself after an outage, but never repeats a refusal (%s)', async (code, repeats) => {
  vi.useFakeTimers();
  try {
    const f = await fixture('', true);
    const opened = () => f.api.mock.calls.filter(([command]) => command.action === 'open').length;
    f.api.mockImplementation(async command => {
      if (command.action === 'open') throw Error(code);
      return null;
    });
    await f.show('other');
    const notice = f.host.querySelector('[role=alert]')!, before = opened();
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(opened()).toBe(before + (repeats ? 1 : 0));
    expect(f.host.querySelector('[role=alert]')).toBe(notice);
    expect(f.host.querySelector('[role=status]')).toBeNull();
    f.api.mockImplementation(async command => command.action === 'open' ? { ...f.profile, memberId: 'other' } : null);
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(f.host.querySelector('#cloud-private-message') !== null).toBe(repeats);
    expect(f.host.querySelector('[role=alert]') === null).toBe(repeats);
  } finally { vi.useRealTimers(); }
});
