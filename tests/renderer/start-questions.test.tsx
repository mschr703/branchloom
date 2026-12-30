// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setAskBeforeStart } from '../../src/renderer/ask-before-start';
import { AskBeforeStartSetting } from '../../src/renderer/components/AskBeforeStartSetting';
import { CardPanel } from '../../src/renderer/components/CardPanel';
import { cardQuestionText } from '../../src/renderer/components/card-questions-language';
import { QueuedCardQuestions } from '../../src/renderer/components/StartQuestions';
import { failureMessage } from '../../src/renderer/failure-message';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { openQuestions, type CardQuestion, type CardQuestionCall, type CardQuestions } from '../../src/shared/card-questions';
import type { MissingPredecessorCode } from '../../src/shared/start-package';
import type { ProjectSnapshot } from '../../src/shared/types';
import { leftInGerman } from './shown-language';

vi.mock('../../src/renderer/components/SessionTerminal', () => ({ SessionTerminal: () => <textarea className="terminal" /> }));

const at = '2026-01-01T00:00:00.000Z';
const base = { projectId: 'booking', columnId: 'todo', description: '', priority: 'none' as const, labels: [], position: 0, createdAt: at, updatedAt: at, archivedAt: null };
const shop = { ...base, id: 'shop', title: 'Shop bauen' }, menu = { ...base, id: 'menu', title: 'Menü verbessern' };
const agent = { id: 'worker', kind: 'custom' as const, name: 'Beispielagent', command: 'sample', args: [], model: null, enabled: true }, helper = { ...agent, id: 'helper', name: 'Zweiter Agent' };
const place = { id: 'q1', text: 'Wo soll der Shop aufgehen?', options: ['Auf der Startseite', 'Im Menü'] }, money = { id: 'q2', text: 'Womit bezahlt man?', options: ['Mit Karte', 'Auf Rechnung'] };

let host: HTMLElement, root: Root, errors: string[], missing: MissingPredecessorCode[], manager: object | null, calls: CardQuestionCall[], state: Record<string, CardQuestions>, running: boolean, shared: boolean, suggests: boolean, packed: Promise<void> | undefined;
/** What the manager finds out. The test lets it answer. */
let looks: { done: (questions: CardQuestion[]) => Promise<void>; fail: () => Promise<void> }[];
const startSession = vi.fn(async (_input: object) => ({ id: 's1' })), close = vi.fn();
const copy = (cardId: string) => structuredClone(state[cardId]!);
const cardQuestions = async (call: CardQuestionCall) => {
  calls.push(call);
  const own = state[call.cardId]!;
  if (call.action === 'answer') {
    if (call.answer === 'geheim') throw new Error("Error invoking remote method 'studio:cardQuestions': Error: Die Antwort sieht nach Zugangsdaten oder einem privaten Pfad aus. Sie geht an den Agenten, deshalb nimm sie bitte heraus.");
    own.questions = own.questions.map(item => item.id === call.id ? { ...item, answer: call.answer, answeredAt: at } : item);
  }
  if (call.action === 'ask') await new Promise<void>((resolve, reject) => looks.push({
    done: questions => act(async () => { own.questions = questions; own.unsure = false; resolve(); }), fail: () => act(async () => reject(new Error('offline'))) }));
  return copy(call.cardId);
};

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(600); });
const render = (content: React.ReactNode, language: LanguagePreference = 'de') => act(async () => root.render(<UiLanguageContext.Provider value={language}>{content}</UiLanguageContext.Provider>));
const show = async (card: typeof shop | null = shop, language: LanguagePreference = 'de') => {
  const snapshot = { ...(shared && { team: { workspaceId: 'w', revisions: {} } }), project: { id: 'booking', name: 'Terminseite', path: '/synthetic', createdAt: at }, columns: [{ id: 'todo', projectId: 'booking', name: 'To Do', position: 0, autoStart: false, agentId: suggests ? null : 'worker', model: null, effort: null }],
    cards: [shop, menu], agents: suggests ? [agent, helper] : [agent], sessions: suggests ? [{ id: 's0', cardId: 'menu', projectId: 'booking', agentId: 'helper', state: 'exited', exitCode: 0, output: '', startedAt: at, endedAt: at }] : running ? [{ id: 's1', cardId: 'shop', projectId: 'booking', agentId: 'worker', state: 'running', exitCode: null, output: '', startedAt: at, endedAt: null }] : [], workflows: [], attachments: [], notes: [], runs: [],
    cardQuestions: Object.fromEntries(Object.values(state).flatMap(item => openQuestions(item.questions).length ? [[item.cardId, openQuestions(item.questions).length]] : [])),
    queue: { projectId: 'booking', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null } } as unknown as ProjectSnapshot;
  const mutate = async <T,>(action: () => Promise<T>) => { try { return await action(); } catch (reason) { errors.push(failureMessage(reason, language)); return null; } };
  await render(card && <CardPanel card={card} snapshot={snapshot} mutate={mutate} onClose={close} onOpenCard={() => undefined} onOpenWorktree={() => undefined} />, language);
  await settle();
};
const start = () => host.querySelector<HTMLElement>('.card-start-content')!;
const block = () => host.querySelector<HTMLElement>('.start-questions');
const button = (name: string, within: HTMLElement = host) => [...within.querySelectorAll('button')].find(item => item.textContent!.trim() === name);
const click = async (name: string, within?: HTMLElement) => { await act(async () => button(name, within)!.click()); await settle(); };
const turnTo = async (tab: string) => { await act(async () => [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find(item => item.textContent!.startsWith(tab))!.click()); await settle(); };
const notes = () => host.querySelector<HTMLElement>('.card-question-notes')!;
const write = (field: HTMLInputElement | HTMLTextAreaElement, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, text); field.dispatchEvent(new Event('input', { bubbles: true })); });
const asked = () => calls.filter(call => call.action === 'ask');

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  errors = []; missing = []; calls = []; looks = []; running = false; shared = false; suggests = false; packed = undefined;
  manager = { key: 'manager-1', name: 'Nora', kind: 'codex', model: null, effort: null };
  state = { shop: { cardId: 'shop', questions: [], unsure: true }, menu: { cardId: 'menu', questions: [], unsure: false } };
  startSession.mockClear(); close.mockClear();
  const workspace = (cardId: string) => ({ cardId, choice: { folder: 'own', baseRef: null }, standardOwn: true, ranBefore: false, standardBase: null, base: { name: 'main', commit: 'a'.repeat(40) }, baseMissing: null,
    checkedOut: null, branches: [], inTeam: false, repositoryBases: false, repository: true, own: true, existing: false });
  const known: Record<string, unknown> = { startSession, cardQuestions, cardConversation: async () => undefined, teamProjectLink: async () => null, workflowAgentSettings: async () => ({ agentId: 'worker', model: null, effort: null, recipient: manager }),
    cardStudio: async (target: { projectId: string; cardId: string }) => ({ ...target, uses: null }),
    previewCardStart: async () => { await packed; return { text: 'Work on this card.', characters: 18, surplus: 0, attachments: 0, left: [], parts: [{ id: 'title', characters: 18 }, { id: 'rules', characters: 40, version: 'seen' }], missingCode: missing }; },
    locateAgents: async () => [agent, helper].map(({ id, kind, command }) => ({ profileId: id, kind, command, available: true, status: 'found', version: null })), cardWorkspace: async (cardId: string) => workspace(cardId),
    cardRunGate: async (cardId: string) => ({ cardId, projectId: 'booking', capacity: 2, runningCount: 0, running: [], dependency: null, dependencies: [], blockers: [], canStart: true, waitsForSlot: false }) };
  vi.stubGlobal('studio', new Proxy({}, { get: (_target, name) => known[String(name)] ?? (String(name).startsWith('on') ? () => () => undefined : () => new Promise(() => undefined)) }));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); setAskBeforeStart(true); localStorage.clear(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('reads an unclear card after the click, asks, and starts with the answer', async () => {
  await show();
  expect(asked()).toEqual([]);
  expect(start().textContent).toContain('Die Karte sagt noch wenig. Nora liest sie vor dem Start');
  button('Agent starten')!.focus();
  await click('Agent starten');
  expect(asked()).toEqual([{ action: 'ask', projectId: 'booking', cardId: 'shop', recipientKey: 'manager-1', language: 'de' }]);
  expect(block()!.querySelector('[role=status]')!.textContent).toBe('Nora liest die Karte …');
  expect(startSession).not.toHaveBeenCalled();

  await looks[0]!.done([place, money]);
  expect(block()!.textContent).toContain('Zwei kurze Fragen vor dem Start');
  expect(document.activeElement).toBe(block());
  await click('Auf der Startseite', block()!);
  // One is still open, so nothing begins yet. The first one keeps its place, so that a double click cannot answer the second.
  expect(startSession).not.toHaveBeenCalled();
  expect([...block()!.querySelectorAll('.card-question')].map(item => item.hasAttribute('data-answered'))).toEqual([true, false]);
  await click('Etwas anderes …', block()!);
  const field = block()!.querySelector('input')!;
  await write(field, 'Per Gutschein');
  await act(async () => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
  await settle();
  expect(calls.filter(call => call.action === 'answer').map(call => [call.id, call.answer])).toEqual([['q1', 'Auf der Startseite'], ['q2', 'Per Gutschein']]);
  expect(startSession).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: 'shop', agentId: 'worker' }));
});

it('starts at once when the card is clear, and when the manager finds nothing to ask', async () => {
  await show(menu);
  expect(start().textContent).not.toContain('sagt noch wenig');
  await click('Agent starten');
  expect(startSession).toHaveBeenCalledOnce();
  await show(shop);
  await click('Agent starten');
  await looks[0]!.done([]);
  expect(startSession).toHaveBeenCalledTimes(2);
  expect(block()).toBeNull();
  expect(asked()).toHaveLength(1);
});

it('starts anyway: while the manager reads, without an answer and when nobody can read', async () => {
  await show();
  await click('Agent starten');
  await click('Trotzdem starten');
  expect(startSession).toHaveBeenCalledOnce();
  // The late question starts nothing a second time.
  await looks[0]!.done([place]);
  expect(startSession).toHaveBeenCalledOnce();

  state.menu = { cardId: 'menu', questions: [place], unsure: false };
  await show(menu);
  expect(button('Agent starten')).toBeUndefined();
  expect(block()!.textContent).toContain('Ohne Antwort nimmt der Agent den ersten Vorschlag');
  expect(block()!.textContent).not.toContain('Nach deiner Antwort startet');
  await click('Trotzdem starten');
  expect(startSession).toHaveBeenCalledTimes(2);

  state.shop = { cardId: 'shop', questions: [], unsure: true };
  await show(shop);
  await click('Agent starten');
  await looks[1]!.fail();
  expect(startSession).toHaveBeenCalledTimes(3);
  expect(errors).toEqual([]);
});

it('answers a waiting question without starting anything the person did not start', async () => {
  state.shop = { cardId: 'shop', questions: [place], unsure: false };
  await show();
  await click('Im Menü', block()!);
  expect(startSession).not.toHaveBeenCalled();
  expect(block()).toBeNull();
  expect(button('Agent starten')!.disabled).toBe(false);
});

it('goes back on a click, and nothing starts afterwards', async () => {
  await show();
  await click('Agent starten');
  await click('Abbrechen', block()!);
  expect(button('Agent starten')).toBeTruthy();
  await looks[0]!.done([]);
  await settle();
  expect(startSession).not.toHaveBeenCalled();
});

it('still starts the card the person left while the manager was reading', async () => {
  await show();
  await click('Agent starten');
  await show(menu);
  expect(startSession).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: 'shop' }));
  await looks[0]!.done([place]);
  expect(startSession).toHaveBeenCalledOnce();

  startSession.mockClear();
  state.shop = { cardId: 'shop', questions: [], unsure: true };
  await show(shop);
  await click('Agent starten');
  await show(null);
  expect(startSession).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: 'shop' }));
});

it('takes along what the person adds while the manager reads, and does not ask whether to discard it', async () => {
  const ask = vi.fn(() => false);
  vi.stubGlobal('confirm', ask);
  await show();
  await click('Agent starten');
  await write(start().querySelector<HTMLTextAreaElement>('label.field-label > textarea')!, 'Nur die Startseite');
  await settle();
  await act(async () => host.querySelector<HTMLElement>('button[aria-label="Karte schließen"]')!.click());
  expect([ask.mock.calls.length, close.mock.calls.length]).toEqual([0, 1]);
  await show(null);
  expect(startSession).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: 'shop', prompt: 'Nur die Startseite' }));
});

// Only the start tab suggests the agent this project used last. The pressed start must not lose it.
it.each([['Details', () => looks[0]!.done([])], ['Änderungen', () => show(null)]] as const)('still starts the suggested agent after a look at „%s“ while the manager was reading', async (tab, then) => {
  suggests = true;
  await show();
  await turnTo('Agent');
  await click('Agent starten');
  await turnTo(tab);
  expect(startSession).not.toHaveBeenCalled();
  await then();
  expect(startSession).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: 'shop', agentId: 'helper' }));
});

// A new priority or label changes what the agent gets, and reading that takes a moment. Only a new click waits for it.
const changed = (card: typeof shop) => { packed = new Promise(() => undefined); return show({ ...card, updatedAt: '2026-01-01T00:05:00.000Z' }); };
it.each<[string, () => Promise<unknown>]>([
  ['the manager has nothing to ask', () => looks[0]!.done([])],
  ['the last answer is given', async () => { await looks[0]!.done([place]); await click('Im Menü', block()!); }],
  ['the card is closed', () => show(null)],
])('still starts a card that changed while the manager was reading, once %s', async (_name, then) => {
  await show();
  await click('Agent starten');
  await changed(shop);
  expect(startSession).not.toHaveBeenCalled();
  await then();
  // The main process compares the rules once more with what the person saw.
  expect(startSession).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: 'shop', expectedRules: JSON.stringify([['rules', 'seen']]) }));
});

it('offers no new start as long as the changed card is being read', async () => {
  await show(menu);
  expect(button('Agent starten')!.disabled).toBe(false);
  await changed(menu);
  expect(button('Agent starten')!.disabled).toBe(true);
});

it('takes the last answer under Details like one beside the button', async () => {
  state.shop = { cardId: 'shop', questions: [place], unsure: false };
  await show();
  expect(notes().textContent).not.toContain('startet der Agent');
  await click('Im Menü', notes());
  expect(startSession).not.toHaveBeenCalled();

  await show(menu);
  state.shop = { cardId: 'shop', questions: [], unsure: true };
  await show(shop);
  await click('Agent starten');
  await turnTo('Details');
  await looks[0]!.done([place, money]);
  expect(notes().textContent).toContain('Nach deinen Antworten startet der Agent.');
  await click('Im Menü', notes());
  expect(startSession).not.toHaveBeenCalled();
  await click('Mit Karte', notes());
  expect(startSession).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: 'shop' }));
});

it('does not read a card for a start with its own task, without a manager or when it is switched off', async () => {
  await show();
  await write(host.querySelector<HTMLTextAreaElement>('.card-start-form textarea')!, 'Der Shop verkauft drei Dinge');
  await settle();
  expect(start().textContent).not.toContain('sagt noch wenig');
  await click('Agent starten');
  expect(startSession).toHaveBeenCalledOnce();

  manager = null;
  await show(menu); state.shop!.unsure = true; await show(shop);
  await click('Agent starten');
  expect(startSession).toHaveBeenCalledTimes(2);

  manager = { key: 'manager-1', name: 'Nora' };
  await act(async () => setAskBeforeStart(false));
  await show(menu); await show(shop);
  await click('Agent starten');
  expect(startSession).toHaveBeenCalledTimes(3);
  expect(asked()).toEqual([]);
});

it('lets the person decide about missing code after the question', async () => {
  await show();
  await click('Agent starten');
  missing = [{ cardId: 'menu', title: 'Menü verbessern', reason: 'apart', accepted: false }];
  state.shop = { ...state.shop!, questions: [place] };
  await show({ ...shop, updatedAt: '2026-01-01T00:00:01.000Z' });
  await looks[0]!.done([place]);
  await click('Auf der Startseite', block()!);
  await settle();
  expect(startSession).not.toHaveBeenCalled();
  expect(host.querySelector('.card-start-content')!.textContent).toContain('Menü verbessern');
});

it('keeps an answer that cannot be sent in the field and says why', async () => {
  state.shop = { cardId: 'shop', questions: [place], unsure: false };
  await show();
  await click('Etwas anderes …', block()!);
  await write(block()!.querySelector('input')!, 'geheim');
  await click('Antworten', block()!);
  expect(block()!.querySelector('[role=alert]')!.textContent).toContain('Zugangsdaten');
  expect(block()!.textContent).toContain(place.text);
});

it('shows on the card what was answered, also while an agent runs', async () => {
  state.shop = { cardId: 'shop', questions: [{ ...place, answer: 'Auf der Startseite', answeredAt: at }, { ...money, passed: true }], unsure: false };
  await show();
  expect(block()).toBeNull();
  expect(notes().textContent).toContain('Vor dem Start geklärt');
  expect(notes().textContent).toContain('Ohne Antwort gestartet');
  await act(async () => notes().querySelector<HTMLButtonElement>('[aria-label="Antwort auf „Wo soll der Shop aufgehen?“ ändern"]')!.click());
  expect(button('Auf der Startseite', notes())!.getAttribute('aria-pressed')).toBe('true');
  await click('Im Menü', notes());
  expect(calls.at(-2) ?? calls.at(-1)).toBeTruthy();
  expect(state.shop.questions[0]!.answer).toBe('Im Menü');

  running = true;
  await show({ ...shop, updatedAt: '2026-01-01T00:00:02.000Z' });
  expect(notes().textContent).toContain('Im Menü');
  expect(notes().textContent).not.toContain(money.text);
  expect(notes().querySelectorAll('button')).toHaveLength(0);
});

it('collects the questions of the next cards for the automatic queue', async () => {
  state.shop = { cardId: 'shop', questions: [place], unsure: false };
  const queue = (counts: Record<string, number>, language: LanguagePreference = 'de') => render(<QueuedCardQuestions projectId="booking" cards={[shop, menu]} counts={counts} />, language);
  await queue({ shop: 1 });
  await settle();
  expect([...host.querySelectorAll('.queue-questions li > strong')].map(item => item.textContent)).toEqual(['Shop bauen']);
  await click('Auf der Startseite');
  await queue({});
  await settle();
  // The answer stays in sight, so that a slip can be corrected right there.
  expect(host.querySelector('.queue-questions')!.textContent).toContain('Auf der Startseite');
  expect(host.querySelector('.queue-questions')!.textContent).not.toContain('Ohne Antwort');
});

it('can be switched off in the settings', async () => {
  await render(<AskBeforeStartSetting />);
  const box = host.querySelector<HTMLInputElement>('input')!;
  expect(box.checked).toBe(true);
  await act(async () => box.click());
  expect(localStorage.getItem('branchloom:ask-before-start')).toBe('off');
  expect(host.querySelector<HTMLInputElement>('input')!.checked).toBe(false);
});

it('asks the owner of a shared project just the same', async () => {
  shared = true;
  await show();
  await act(async () => [...start().querySelectorAll<HTMLButtonElement>('.primary-button')].at(-1)!.click()); await settle();
  await looks[0]!.done([place]);
  await click(place.options[0]!, block()!);
  expect(startSession).toHaveBeenCalledOnce();
  expect(host.querySelector('.card-question-notes')!.textContent).toContain(place.options[0]);
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('speaks %s', async language => {
  await show(shop, language);
  await act(async () => [...start().querySelectorAll<HTMLButtonElement>('.primary-button')].at(-1)!.click());
  await settle();
  const members = [place.text, money.text, ...place.options, ...money.options, 'Nora'];
  expect(leftInGerman(block()!, language, cardQuestionText, members)).toEqual([]);
  await looks[0]!.done([place, money]);
  expect(leftInGerman(block()!, language, cardQuestionText, members)).toEqual([]);
});
