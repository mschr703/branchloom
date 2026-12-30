// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CardPanel } from '../../src/renderer/components/CardPanel';
import { failureMessage } from '../../src/renderer/failure-message';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { CardRunGate } from '../../src/shared/parallel-runs';
import type { CardStartRequest, MissingPredecessorCode } from '../../src/shared/start-package';
import type { ProjectSnapshot } from '../../src/shared/types';

vi.mock('../../src/renderer/components/SessionTerminal', () => ({ SessionTerminal: () => <textarea className="terminal" /> }));

const at = '2026-01-01T00:00:00.000Z';
const base = { projectId: 'garden', columnId: 'todo', description: '', priority: 'none' as const, labels: [], position: 0, createdAt: at, updatedAt: at, archivedAt: null };
const harvest = { ...base, id: 'harvest', title: 'Erntetag anzeigen' }, beds = { ...base, id: 'beds', title: 'Beete anlegen' };
const agent = { id: 'worker', kind: 'custom' as const, name: 'Beispielagent', command: 'sample', args: [], model: null, enabled: true };
const full = 'Projektkapazität erreicht: 2 von 2 Plätzen belegt.';
let host: HTMLElement, root: Root, gate: Partial<CardRunGate>, state: string, missing: MissingPredecessorCode[], errors: string[];
let made: ProjectSnapshot['managerCards'], talk: Record<string, unknown> | undefined;
let folder: { repository: boolean; own: boolean; existing: boolean };
let free: { start: (value: unknown) => void; fail: (reason: Error) => void };
const startSession = vi.fn(), endStartWait = vi.fn(), setCardWorkspace = vi.fn();
const startWhenFree = vi.fn((_input: CardStartRequest) => new Promise((start, fail) => { free = { start, fail }; }));
const close = vi.fn(), ask = vi.fn(() => false);

const workspace = (cardId: string) => ({ cardId, choice: { folder: folder.own ? 'own' : 'project', baseRef: null }, standardOwn: true, ranBefore: false, standardBase: null, base: { name: 'main', commit: 'a'.repeat(40) }, baseMissing: null,
  checkedOut: null, branches: [], inTeam: false, repositoryBases: false, ...folder });
const run = (title: string, worktreePath: string | null) => ({ cardId: title, title, sessionId: title, worktreePath });
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(600); });
const show = async (card = harvest, language: LanguagePreference = 'de') => {
  const snapshot = { project: { id: 'garden', name: 'Garten', path: '/synthetic', createdAt: at },
    columns: [{ id: 'todo', projectId: 'garden', name: 'To Do', position: 0, autoStart: false, agentId: 'worker', model: null, effort: null }],
    cards: [harvest, beds], managerCards: made, agents: [talk ? { ...agent, kind: 'claude' } : agent], sessions: talk ? [{ id: 'first', cardId: 'harvest', projectId: 'garden', agentId: 'worker', state: 'exited', exitCode: 0, inputMode: 'one-shot', output: '', startedAt: at, endedAt: at, worktreePath: null }] : [], workflows: [], notes: [],
    queue: { projectId: 'garden', state, templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null } } as unknown as ProjectSnapshot;
  const mutate = async <T,>(action: () => Promise<T>) => { try { return await action(); } catch (reason) { errors.push(failureMessage(reason, language)); return null; } };
  await act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <CardPanel card={card} snapshot={snapshot} mutate={mutate} onClose={close} onOpenCard={() => undefined} onOpenWorktree={() => undefined} />
  </UiLanguageContext.Provider>));
  await settle();
};
const start = () => host.querySelector<HTMLElement>('.card-start-content')!;
const button = (name: string) => [...host.querySelectorAll('button')].find((item) => item.textContent!.trim() === name);
const form = () => host.querySelector<HTMLElement>('.card-start-form')!;
const write = (text: string) => act(async () => { const field = form().querySelector('textarea')!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text); field.dispatchEvent(new Event('input', { bubbles: true })); });
const click = async (name: string) => { await act(async () => button(name)!.click()); await settle(); };
const leave = () => act(async () => { host.querySelector<HTMLElement>('button[aria-label="Karte schließen"]')!.click(); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  gate = { canStart: false, waitsForSlot: true, blockers: [full] }; state = 'running'; missing = []; errors = []; made = undefined; talk = undefined;
  folder = { repository: true, own: true, existing: false };
  for (const call of [startSession, startWhenFree, endStartWait, setCardWorkspace, close, ask]) call.mockClear();
  vi.stubGlobal('confirm', ask);
  setCardWorkspace.mockImplementation(async ({ cardId, choice }) => { folder = { ...folder, own: choice.folder === 'own' }; return workspace(cardId); });
  endStartWait.mockImplementation(async () => { gate = { ...gate, startWaits: undefined }; free?.start(null); });
  const known: Record<string, unknown> = { startSession, startWhenFree, endStartWait, setCardWorkspace, cardConversation: async () => talk, teamProjectLink: async () => null,
    cardStudio: async (target: { projectId: string; cardId: string }) => ({ ...target, uses: null }),
    previewCardStart: async () => ({ text: 'Work on this card.', characters: 18, surplus: 0, attachments: 0, left: [], parts: [{ id: 'title', characters: 18 }], missingCode: missing }),
    locateAgents: async () => [{ profileId: 'worker', kind: agent.kind, command: agent.command, available: true, status: 'found', version: null }],
    cardWorkspace: async (cardId: string) => workspace(cardId),
    cardRunGate: async (cardId: string) => ({ cardId, projectId: 'garden', capacity: 2, runningCount: 2, running: [], dependency: null, dependencies: [], blockers: [], ...gate }) };
  vi.stubGlobal('studio', new Proxy({}, { get: (_target, name) => known[String(name)] ?? (String(name).startsWith('on') ? () => () => undefined : () => new Promise(() => undefined)) }));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('offers to start as soon as a place is free, and says who comes first', async () => {
  await show();
  expect(button('Agent starten')).toBeUndefined();
  expect(button('Starten, sobald ein Platz frei ist')!.disabled).toBe(false);
  expect(start().textContent).toContain('Gerade ist kein Platz frei. Dein Start kommt vor neuen Karten der Automatik dran.');
  // Nothing has to be changed in the options for that.
  expect(host.querySelector<HTMLDetailsElement>('.card-start-options')!.open).toBe(false);
  await write('Nur den Kalender');
  await settle();
  await click('Starten, sobald ein Platz frei ist');
  expect(startWhenFree).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: 'harvest', agentId: 'worker', prompt: 'Nur den Kalender' }));
  expect(startSession).not.toHaveBeenCalled();
  expect(start().querySelector('.card-start-wait [role="status"]')!.textContent).toContain('Wartet auf einen freien Platz');
  expect(host.querySelector('.card-start-wait')!.textContent).toContain('Beispielagent');
  expect(host.querySelector('.card-start-wait section')!.textContent).toBe('Nur den Kalender');
  expect(form().hidden).toBe(true);
});

it('closes without a question while the typed task waits for its place, and asks once it is back', async () => {
  await show();
  await write('Nur den Kalender');
  await settle();
  await leave();
  expect(ask).toHaveBeenCalledExactlyOnceWith('Ungespeicherte Änderungen an dieser Karte verwerfen?');
  expect(close).not.toHaveBeenCalled();
  await click('Starten, sobald ein Platz frei ist');
  await leave();
  expect(close).toHaveBeenCalledOnce();
  await click('Nicht mehr warten');
  expect(form().querySelector('textarea')!.value).toBe('Nur den Kalender');
  await leave();
  expect(ask).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalledOnce();
});

it('asks about a task only until an agent has it, and again when it is changed', async () => {
  gate = { canStart: true };
  await show();
  await write('Nur den Kalender');
  await settle();
  startSession.mockRejectedValueOnce(new Error('Beispielagent is disabled'));
  await click('Agent starten');
  await leave();
  expect([startSession.mock.calls.length, ask.mock.calls.length, close.mock.calls.length]).toEqual([1, 1, 0]);
  startSession.mockResolvedValueOnce({ id: 'run' });
  await click('Agent starten');
  await leave();
  expect([startSession.mock.calls.length, ask.mock.calls.length, close.mock.calls.length]).toEqual([2, 1, 1]);
  await write('Nur den Kalender, bitte in Blau');
  await leave();
  expect([ask.mock.calls.length, close.mock.calls.length]).toEqual([2, 1]);
});

it('names Autopilot only while it runs', async () => {
  state = 'paused';
  await show();
  expect(start().textContent).toContain('Gerade ist kein Platz frei.');
  expect(start().textContent).not.toContain('Automatik');
});

it('stops waiting on a click and offers the start again', async () => {
  await show();
  button('Starten, sobald ein Platz frei ist')!.focus();
  await click('Starten, sobald ein Platz frei ist');
  expect(document.activeElement).toBe(button('Nicht mehr warten'));
  await click('Nicht mehr warten');
  // The card holds the keyboard, so that Escape still closes it.
  expect(document.activeElement).toBe(host.querySelector('.card-drawer'));
  expect(endStartWait).toHaveBeenCalledExactlyOnceWith('harvest');
  expect(errors).toEqual([]);
  expect(button('Starten, sobald ein Platz frei ist')!.disabled).toBe(false);
  expect(form().hidden).toBe(false);
  expect(form().querySelector('textarea')!.disabled).toBe(false);
});

it('still says what waits when the card is opened again, and gives the task back when the person stops', async () => {
  gate = { ...gate, startWaits: { agentId: 'worker', prompt: 'Nur den Kalender' } };
  await show();
  expect(host.querySelector('.card-start-wait')!.textContent).toMatch(/Wartet auf einen freien Platz.*Beispielagent.*Nur den Kalender/su);
  await click('Nicht mehr warten');
  expect(endStartWait).toHaveBeenCalledExactlyOnceWith('harvest');
  expect(host.querySelector('.card-start-wait')).toBeNull();
  expect(form().hidden).toBe(false);
  expect(form().querySelector('textarea')!.value).toBe('Nur den Kalender');
  await leave();
  expect([ask.mock.calls.length, close.mock.calls.length]).toEqual([1, 0]);
});

it('does not offer a second start on a card of the manager while the first one waits', async () => {
  made = { harvest: { because: null, at, held: true, agentId: 'worker' } }; state = 'off';
  await show();
  expect(button('Mit Beispielagent starten')!.disabled).toBe(false);
  await click('Starten, sobald ein Platz frei ist');
  expect(button('Mit Beispielagent starten')!.disabled).toBe(true);
  await click('Nicht mehr warten');
  expect(button('Mit Beispielagent starten')!.disabled).toBe(false);
});

it('shows what waits also where the conversation with Claude Code comes first, and keeps the task in sight afterwards', async () => {
  talk = { projectId: 'garden', cardId: 'harvest', agentId: 'worker', token: 'one', sessionId: 'first', checkout: 'project', access: 'workspace', route: 'continue', blockedCode: null,
    blockedReason: null, pendingRevisionId: null, remembers: true, interrupted: false, waiting: null, opening: null, turns: [], latestReply: 'Der Kalender steht.', truncated: false };
  const area = () => host.querySelector<HTMLDetailsElement>('.card-start')!;
  const look = async (card = harvest) => { await show(card); await act(async () => [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find(tab => tab.textContent === 'Agent')!.click()); await settle(); };
  await look();
  expect(host.querySelector('.on-card')!.textContent).toContain('Der Kalender steht.');
  expect(area().open).toBe(false);
  await look(beds);
  gate = { ...gate, startWaits: { agentId: 'worker', prompt: 'Nur den Kalender' } };
  await look();
  expect(area().open).toBe(true);
  expect(area().querySelector('.card-start-wait')!.textContent).toContain('Wartet auf einen freien Platz');
  await click('Nicht mehr warten');
  expect(area().open).toBe(true);
  expect(form().querySelector('textarea')!.value).toBe('Nur den Kalender');
});

it('leaves the other cards alone, and names the card when its start fails later', async () => {
  await show();
  await click('Starten, sobald ein Platz frei ist');
  await show(beds);
  expect(start().textContent).not.toContain('Wartet auf einen freien Platz');
  expect(button('Starten, sobald ein Platz frei ist')!.disabled).toBe(false);
  await write('Eigener Text');
  await act(async () => free.fail(new Error("Error invoking remote method 'studio:startWhenFree': Error: Beispielagent is disabled")));
  await settle();
  expect(errors).toEqual(['Erntetag anzeigen: Der Agent ist nicht gestartet. Das Agentenprofil „Beispielagent“ ist ausgeschaltet. Schalte es unter „Agenten“ wieder ein oder wähle ein anderes.']);
  expect(form().querySelector('textarea')!.value).toBe('Eigener Text');
});

it('asks about missing code before it waits', async () => {
  missing = [{ cardId: 'beds', title: 'Beete anlegen', reason: 'apart', accepted: false }];
  await show();
  await click('Trotzdem starten');
  expect(startWhenFree).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ withoutCode: ['beds'] }));
  expect(form().hidden).toBe(true);
  expect(start().textContent).toContain('Wartet auf einen freien Platz');
});

it('stays blocked while more than a place is missing', async () => {
  gate = { canStart: false, waitsForSlot: false, blockers: ['Eigener Grund', full] };
  await show();
  expect(button('Agent starten')!.disabled).toBe(true);
  expect(host.querySelector('.card-start-blockers')!.textContent).toBe('Eigener Grund' + full);
});

describe('a card that works in the project folder', () => {
  const waits = 'Starten, sobald ein Platz frei ist', own = 'Eigenen Ordner benutzen';
  beforeEach(() => { folder = { ...folder, own: false }; gate = { ...gate, running: [run('Zaun streichen', '/synthetic/one'), run('Hecke schneiden', '/synthetic/two')] }; });

  it('says at the button why it cannot run next to others, and gets its own folder with one click', async () => {
    await show();
    expect(button(waits)!.disabled).toBe(true);
    const note = host.querySelector('.start-folder')!;
    expect(note.textContent).toContain('Diese Karte arbeitet direkt im Projektordner. Das geht nur, solange kein anderer Agent in diesem Projekt läuft.');
    expect(note.textContent).toContain('Was im Projektordner noch ohne Commit liegt, fehlt dort.');
    // Nothing that would only be true once the button works, and no search through the options.
    expect(start().textContent).not.toMatch(/Automatik|Gerade ist kein Platz frei|isolierten Git-Worktree/u);
    expect(host.querySelector<HTMLDetailsElement>('.card-start-options')!.open).toBe(false);
    button(own)!.focus();
    await click(own);
    expect(setCardWorkspace).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', cardId: 'harvest', choice: { folder: 'own', baseRef: null } });
    expect(host.querySelector('.start-folder')).toBeNull();
    expect(host.contains(document.activeElement)).toBe(true);
    expect(start().textContent).toContain('Gerade ist kein Platz frei. Dein Start kommt vor neuen Karten der Automatik dran.');
    await click(waits);
    expect(startWhenFree).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: 'harvest', useWorktree: true }));
  });

  it('says the same while a place is free', async () => {
    gate = { canStart: true, waitsForSlot: false, runningCount: 1, running: [run('Zaun streichen', '/synthetic/one')] };
    await show();
    expect(button('Agent starten')!.disabled).toBe(true);
    await click(own);
    expect(button('Agent starten')!.disabled).toBe(false);
  });

  it('keeps silent about missing files when the card already has a folder', async () => {
    folder = { ...folder, existing: true };
    await show();
    expect(host.querySelector('.start-folder')!.textContent).not.toContain('ohne Commit');
    expect(button(own)).toBeDefined();
  });

  it('can wait where only one agent runs at a time, because the folder is free together with the place', async () => {
    gate = { ...gate, capacity: 1, runningCount: 1, running: [run('Zaun streichen', null)] };
    await show();
    expect(host.querySelector('.start-folder')).toBeNull();
    await click(waits);
    expect(startWhenFree).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: 'harvest', useWorktree: false }));
  });

  it.each([true, false])('names the card that holds the project folder, and offers nothing that would not help (own folder: %s)', async (ownFolder) => {
    folder = { ...folder, own: ownFolder };
    gate = { canStart: true, waitsForSlot: false, runningCount: 1, running: [run('Zaun streichen', null)] };
    await show();
    expect(button('Agent starten')!.disabled).toBe(true);
    expect(host.querySelector('.start-folder')!.textContent).toBe('„Zaun streichen“ arbeitet gerade direkt im Projektordner. Solange kann hier kein zweiter Agent starten.');
    expect(button(own)).toBeUndefined();
  });
});

it.each([
  ['en', 'Start as soon as a place is free', 'Waiting for a free place', 'Stop waiting'],
  ['fr', 'Lancer dès qu’une place se libère', 'En attente d’une place libre', 'Ne plus attendre'],
  ['zh-CN', '有空位时立即启动', '正在等待空位', '不再等待'],
  ['ru', 'Запустить, как только освободится место', 'Ожидает свободного места', 'Больше не ждать'],
] as const)('speaks %s', async (language, label, waits, stop) => {
  await show(harvest, language);
  await click(label);
  expect(start().textContent).toContain(waits);
  expect(button(stop)).toBeDefined();
  expect(failureMessage(new Error('This card already waits for a free place.'), language)).not.toContain(language === 'en' ? 'Karte' : 'This card');
});
