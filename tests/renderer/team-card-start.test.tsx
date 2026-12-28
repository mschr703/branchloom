// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TeamCardStart } from '../../src/renderer/components/TeamCardStart';
import { cardQuestionText } from '../../src/renderer/components/card-questions-language';
import type { LanguagePreference } from '../../src/renderer/language';
import { pressStartElsewhere } from '../../src/renderer/start-asker';
import type { AgentPreset } from '../../src/shared/types';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { CardQuestion, CardQuestionCall, CardQuestions } from '../../src/shared/card-questions';
import type { MemberStartRequest, MissingPredecessorCode, StartPackagePreview } from '../../src/shared/start-package';
import { leftInGerman } from './shown-language';

const request: MemberStartRequest = { workspaceId: 'w', projectId: 'p', cardId: 'fares', expectedMemberId: 'm', expectedRevision: 1, agentId: 'a' };
let host: HTMLElement, root: Root, missingCode: MissingPredecessorCode[], owner: string | null, fixed: boolean, here: boolean;
const openCard = vi.fn();
const preview = vi.fn(async (_input: MemberStartRequest): Promise<StartPackagePreview> => ({ text: 'Task: Tarife', characters: 12, surplus: 0, attachments: 0, left: [],
  parts: [{ id: 'title', characters: 12 }, { id: 'predecessors', characters: 90, count: 1 }], missingCode }));
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(600); });
const show = async (language: LanguagePreference = 'de', revision = '') => {
  await act(async () => root.render(<UiLanguageContext.Provider value={language}><TeamCardStart request={request} revision={revision} language={language} disabled={false} agreement={false} fallback="Der Agent bekommt die Karte." code={{ owner, fixed, here, onOpen: openCard }}>
    {({ blocked }) => <button type="button" disabled={blocked}>Start</button>}</TeamCardStart></UiLanguageContext.Provider>));
  await settle();
};
const button = (name: string) => [...host.querySelectorAll('button')].find((item) => item.textContent!.trim() === name);
const note = () => host.querySelector<HTMLElement>('.missing-code');

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { previewTeamMemberStart: preview });
  missingCode = [{ cardId: 'route', title: 'Route', reason: 'apart', accepted: false }]; owner = null; fixed = false; here = true; openCard.mockClear();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('says right before the button that the code of the card before is missing, and leaves the decision to the person', async () => {
  await show();
  expect(note()!.textContent).toBe('Code der Vorgängerkarte fehlt„Route“ ist noch nicht ins Projekt übernommen.Startest du trotzdem, erfährt der Agent, dass dieser Code fehlt.Karte öffnen');
  const start = button('Start')!;
  expect(start.disabled).toBe(false);
  expect(note()!.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(host.querySelector('.card-start-preview summary')!.textContent).toContain('1 Vorgängerkarte');
});

it('tells the owner of a result that is taken over but not released, and leads to where that happens', async () => {
  missingCode = [{ cardId: 'route', title: 'Route', reason: 'held', accepted: false }];
  await show();
  expect(note()!.querySelector('li')!.textContent).toBe('„Route“ ist übernommen, aber noch nicht für alle freigegeben. Neue Läufe starten noch vom alten Stand.');
  expect(note()!.textContent).toContain('Öffne die Karte und klick auf „Für alle freigeben“.');
  await act(async () => button('Karte öffnen')!.click());
  expect(openCard).toHaveBeenCalledExactlyOnceWith('route');
  // A card with a state of its own keeps it, whatever is released.
  fixed = true;
  await show();
  expect(note()!.querySelector('li')!.textContent).toBe('„Route“ ist im Projekt, aber diese Karte startet von einem älteren, festen Stand.');
  expect(note()!.querySelector('button')).toBeNull();
});

it.each(['apart', 'held'] as const)('says to everybody else who can bring the code in (%s)', async (reason) => {
  missingCode = [{ cardId: 'route', title: 'Route', reason, accepted: false }]; owner = 'Mara';
  await show();
  expect(note()!.textContent).toBe('Code der Vorgängerkarte fehltDer Code von „Route“ ist noch nicht im gemeinsamen Projektstand.Mara kann das Ergebnis übernehmen und für alle freigeben.Startest du trotzdem, erfährt der Agent, dass dieser Code fehlt.');
});

it('does not claim that code is missing when nobody can tell', async () => {
  missingCode = [{ cardId: 'route', title: 'Route', reason: 'unknown', accepted: false }]; owner = 'Mara';
  await show();
  expect(note()!.textContent).toBe('Vielleicht fehlt Code der VorgängerkarteOb der Code von „Route“ im gemeinsamen Projektstand ist, lässt sich hier nicht feststellen.Mara weiß, ob das Ergebnis schon übernommen und für alle freigegeben ist.Startest du trotzdem, erfährt der Agent, dass dieser Code fehlen kann.');
  owner = null;
  await show();
  await act(async () => button('Karte öffnen')!.click());
  expect(openCard).toHaveBeenCalledExactlyOnceWith('route');
});

it('does not guess before this device has the state the run starts from', async () => {
  here = false;
  missingCode = [{ cardId: 'zones', title: 'Zonen', reason: 'unknown', accepted: false }];
  await show();
  expect(note()).toBeNull();
  // What the team server knows for sure counts anyway.
  missingCode = [...missingCode, { cardId: 'route', title: 'Route', reason: 'apart', accepted: false }];
  await show('de', 'later');
  expect(note()!.querySelectorAll('li')).toHaveLength(1);
  expect(note()!.textContent).toContain('„Route“ ist noch nicht ins Projekt übernommen.');
});

it('says so in the language of the app and names every card', async () => {
  missingCode.push({ cardId: 'zones', title: 'Zonen', reason: 'unknown', accepted: false });
  await show('en');
  expect(note()!.querySelector('strong')!.textContent).toBe('Code of 2 prerequisite cards is missing');
  expect([...note()!.querySelectorAll('li')].map((item) => item.textContent)).toEqual(['“Route” has not been merged into the project yet.', 'It cannot be determined here whether the code of “Zonen” is in the shared project state.']);
});

it('stays quiet once the code is there', async () => {
  missingCode = [];
  await show();
  expect(note()).toBeNull();
});

describe('a card that says little', () => {
  const place = { id: 'q1', text: 'Wo soll der Tarif stehen?', options: ['Am Automaten', 'Im Menü'] }, team = { workspaceId: 'w', expectedMemberId: 'm', expectedRevision: 1 };
  const about = { projectId: 'p', cardId: 'fares', team };
  let state: CardQuestions, calls: CardQuestionCall[], next: CardQuestion[] | Error, manager: object | null;
  const started = vi.fn();
  const claude = { id: 'a', name: 'Claude Code', kind: 'claude' as const, command: 'claude', args: [], model: null, enabled: true };
  const open = async ({ active = true, locked = false, language = 'de' as LanguagePreference, agent = undefined as AgentPreset | undefined } = {}) => {
    await act(async () => root.render(<UiLanguageContext.Provider value={language}><TeamCardStart request={request} revision="" language={language} disabled={false} agreement={false} fallback="" code={{ owner, fixed, here, onOpen: openCard }}
      asked={{ card: { id: 'fares', projectId: 'p', title: 'Tarife', team }, agent, active, locked, start: started }}>
      {({ blocked, press }) => <button type="button" disabled={blocked || locked} onClick={press}>Start</button>}</TeamCardStart></UiLanguageContext.Provider>));
    await settle();
  };
  const click = async (name: string) => { await act(async () => button(name)!.click()); await settle(); };
  const asks = () => host.querySelector<HTMLElement>('.start-questions');

  beforeEach(() => {
    missingCode = []; calls = []; next = [place]; manager = { key: 'manager-1', name: 'Nora' }; state = { cardId: 'fares', questions: [], unsure: true }; started.mockClear(); localStorage.clear();
    vi.stubGlobal('studio', { previewTeamMemberStart: preview, workflowAgentSettings: async () => ({ recipient: manager }), cardQuestions: async (call: CardQuestionCall) => {
      calls.push(call);
      if (call.action === 'ask') { if (next instanceof Error) throw next; state = { ...state, questions: next, unsure: false }; }
      if (call.action === 'answer') state = { ...state, questions: state.questions.map(item => item.id === call.id ? { ...item, answer: call.answer } : item) };
      return structuredClone(state);
    } });
  });

  it('is read once after the click, and the answer starts the agent', async () => {
    await open();
    expect(host.textContent).toContain('Die Karte sagt noch wenig. Nora liest sie vor dem Start');
    expect(calls).toEqual([{ action: 'read', ...about }]);
    await click('Start');
    expect(calls[1]).toEqual({ action: 'ask', ...about, recipientKey: 'manager-1', language: 'de' });
    expect(asks()!.textContent).toContain('Wo soll der Tarif stehen?');
    expect(started).not.toHaveBeenCalled();
    // The start button comes back once the question is through.
    expect(button('Start')).toBeUndefined();
    await click('Am Automaten');
    expect(calls[2]).toEqual({ action: 'answer', ...about, id: 'q1', answer: 'Am Automaten' });
    expect(started).toHaveBeenCalledOnce();
    expect(asks()).toBeNull();
    const notes = host.querySelector('.card-question-notes')!;
    expect(notes.textContent).toContain('Am Automaten');
    expect(notes.textContent).toContain('Das bleibt auf diesem Gerät. Nur dein Agent bekommt es.');
  });

  it('is read by the agent that would start where nobody chose a manager', async () => {
    manager = null;
    await open({ agent: claude });
    expect(host.textContent).toContain('Claude Code liest sie vor dem Start');
    await click('Start');
    expect(calls[1]).toEqual({ action: 'ask', ...about, agentId: 'a', language: 'de' });
    await click('Am Automaten');
    expect(started).toHaveBeenCalledOnce();
  });

  it('starts at once when neither a manager nor the agent can read it', async () => {
    manager = null;
    await open({ agent: { ...claude, kind: 'custom' } }); await click('Start');
    expect(started).toHaveBeenCalledOnce();
    expect(calls).toEqual([{ action: 'read', ...about }]);
  });

  it('starts anyway, and also when the manager cannot be reached', async () => {
    await open(); await click('Start'); await click('Trotzdem starten');
    expect(started).toHaveBeenCalledOnce();
    state = { cardId: 'fares', questions: [], unsure: true }; next = new Error('offline');
    await act(async () => root.render(null)); await open(); await click('Start');
    expect(started).toHaveBeenCalledTimes(2);
  });

  it('goes back to the button on cancel, with the question still there to answer', async () => {
    await open(); await click('Start'); await click('Abbrechen');
    expect(started).not.toHaveBeenCalled();
    expect(asks()!.textContent).toContain('Wo soll der Tarif stehen?');
    await click('Im Menü');
    // Nobody pressed start this time.
    expect(started).not.toHaveBeenCalled();
    await click('Start');
    expect(started).toHaveBeenCalledOnce();
    expect(calls.filter(call => call.action === 'ask')).toHaveLength(1);
  });

  it('goes on with a start that was pressed in the chat', async () => {
    state.questions = [place]; state.unsure = false; pressStartElsewhere('fares');
    await open();
    expect(asks()!.textContent).toContain('Nach deiner Antwort startet der Agent.');
    await click('Am Automaten');
    expect(started).toHaveBeenCalledOnce();
    // It counts once.
    state.questions = [place]; await act(async () => root.render(null)); await open(); await click('Im Menü');
    expect(started).toHaveBeenCalledOnce();
  });

  it('does not offer a start that something else holds back, and stays quiet while an agent works', async () => {
    state.questions = [place]; state.unsure = false;
    await open({ locked: true });
    expect(button('Trotzdem starten')!.disabled).toBe(true);
    await click('Im Menü');
    expect(started).not.toHaveBeenCalled();
    await open({ active: false });
    expect(asks()).toBeNull();
    expect(host.querySelector('.card-question-notes')!.querySelector('button')).toBeNull();
  });

  it('leaves out what the person took out of this start, also after a question', async () => {
    preview.mockResolvedValue({ text: '', characters: 1, surplus: 0, attachments: 0, left: [], parts: [{ id: 'title', characters: 12 }, { id: 'area', characters: 9 }], missingCode: [] });
    await open();
    await act(async () => host.querySelector<HTMLInputElement>('.card-start-preview input[type="checkbox"]')!.click()); await settle();
    await click('Start'); await click('Am Automaten');
    expect(started).toHaveBeenCalledExactlyOnceWith(['area'], undefined);
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('speaks %s', async language => {
    await open({ language }); await click('Start');
    const [start] = [...asks()!.querySelectorAll('button')].filter(item => item.querySelector('svg'));
    await act(async () => start!.click()); await settle();
    state.questions = [{ ...place, answer: 'Im Menü' }]; await act(async () => root.render(null)); await open({ language });
    expect(leftInGerman(host.querySelector('.card-question-notes')!, language, cardQuestionText, [place.text, ...place.options])).toEqual([]);
  });
});
