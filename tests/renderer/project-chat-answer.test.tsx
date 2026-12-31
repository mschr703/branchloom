// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { ConversationPlanProvider } from '../../src/renderer/components/ConversationPlan';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import { projectChatText } from '../../src/renderer/components/project-chat-language';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { ProjectChatInput, ProjectChatTurn, SaveProjectChatThreadInput } from '../../src/shared/project-chat';
import type { ProjectMemoryHit } from '../../src/shared/project-memory-index';
import type { ProjectSnapshot } from '../../src/shared/types';

const recipient = { key: 'a'.repeat(64), name: 'Fritz', kind: 'codex', model: 'model-a', effort: 'low' };
const goal = 'Sortiere die Karten nach Bereichen und trenne die Erklärungen von den Aufgaben.';
const card: ProjectMemoryHit = { kind: 'task', sourceId: 'c1', title: 'Räder', snippet: 'Kette ölen',
  updatedAt: '2026-12-22T12:00:00.000Z', gitRef: null, path: null, cardId: 'c1', sessionId: null };
type Answer = Record<string, unknown>;

async function setup(answers: Answer[] = [], saved: Partial<ProjectChatTurn>[] = [], team?: { ownerMemberId: string } | null, language: LanguagePreference = 'de') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const snapshot = { project: { id: 'local', name: 'Radverleih' }, columns: [], cards: [{ id: 'c1', title: 'Räder', description: 'Zwei Räder.' }, { id: 'c2', title: 'Anhänger' }],
    sessions: [], workflows: [], notes: [], queue: { state: 'off' },
    ...(team !== undefined && { team: { workspaceId: 'w1', revisions: {} } }),
    agents: [{ id: 'Fritz', name: 'Fritz', kind: 'codex', model: 'model-a', kind: 'codex', enabled: true, command: 'codex', args: [] }],
  } as unknown as ProjectSnapshot;
  const api = {
    workflowAgentSettings: vi.fn(async () => ({ agentId: 'Fritz', model: 'model-a', effort: 'low', recipient })),
    listProjectChatThreads: vi.fn(async () => saved.length ? [{ id: 'one', title: 'Rad' }] : []),
    getProjectChatThread: vi.fn(async () => ({ id: 'one', turns: saved.flatMap((turn, index) => [
      { role: 'user', text: `Frage ${index + 1}` }, { role: 'assistant', text: `Antwort ${index + 1}`, recipientKey: recipient.key, ...turn }]) })),
    saveProjectChatThread: vi.fn(async (_input: SaveProjectChatThreadInput) => ({ id: 'one' })),
    discussProject: vi.fn(async (_input: ProjectChatInput) => ({ answer: 'OK', sources: [], suggestion: null,
      index: { projectId: 'local', indexedAt: null, warning: null }, ...answers.shift() })),
    hostedTeamMemberActivity: vi.fn(async () => team ?? null),
    projectPlanning: vi.fn(async () => new Promise(() => undefined)),
    suggestWorkflowPlan: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <ConversationPlanProvider pageKey="local" workflows open={() => true}><ProjectChat snapshot={snapshot} /></ConversationPlanProvider>
  </UiLanguageContext.Provider>));
  const send = async (text: string) => {
    const field = host.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => host.querySelector<HTMLButtonElement>('.chat-send')!.click());
  };
  const last = () => [...host.querySelectorAll<HTMLElement>('.project-chat-turn.assistant')].at(-1)!;
  return { api, host, send, last };
}

describe('what an answer in the private chat rests on', () => {
  it('marks general knowledge, and tells the next question and the saved conversation about it', async () => {
    const { api, send, last } = await setup([{ answer: 'Ein Inventar ist eine Liste.', basis: 'general' }, { answer: 'Gern.', basis: 'talk' }]);
    await send('Wie funktioniert ein Inventar?');
    expect(last().querySelector('.project-chat-basis')?.textContent).toBe('Allgemeines Wissen, nicht aus deinem Projekt');
    expect(api.saveProjectChatThread.mock.calls[0]![0].turns[1]).toMatchObject({ basis: 'general' });
    await send('Danke');
    expect(api.discussProject.mock.calls[1]![0].turns).toEqual([
      { role: 'user', text: 'Wie funktioniert ein Inventar?' },
      { role: 'assistant', text: 'Ein Inventar ist eine Liste.', basis: 'general' },
      { role: 'user', text: 'Danke' }]);
    expect(last().querySelector('.project-chat-basis')).toBeNull();
  });

  it('says when nothing in the project supports an answer, also after reopening', async () => {
    const { api, send, last } = await setup([{ answer: 'Vermutlich zehn Plätze.', basis: 'project', unproven: true }]);
    await send('Wie groß ist unser Inventar?');
    expect(last().querySelector('.project-chat-basis')?.textContent).toBe('Nicht im Projekt belegt');
    expect(api.saveProjectChatThread.mock.calls[0]![0].turns[1]).toMatchObject({ basis: 'project', unproven: true });
    const reopened = await setup([], [{ basis: 'project', unproven: true }]);
    expect(reopened.last().querySelector('.project-chat-basis')?.textContent).toBe('Nicht im Projekt belegt');
  });

  it('adds no note to a supported answer', async () => {
    const { send, last } = await setup([{ answer: 'Üblich sind 80 Glieder. Bei euch fehlt die Kette.', basis: 'general', sources: [card] },
      { answer: 'Die Kette fehlt.', basis: 'project', sources: [card] }]);
    await send('Wie lang ist so eine Kette?');
    // General knowledge beside a project source is not "not from your project".
    expect(last().querySelector('.project-chat-basis')).toBeNull();
    await send('Was fehlt?');
    expect(last().querySelector('.project-chat-basis')).toBeNull();
    expect(last().querySelector('.project-chat-turn-sources')?.textContent).toContain('Räder');
  });
});

describe('an order to sort the cards', () => {
  it('leads to the proposal with the wish already filled in, and starts nothing by itself', async () => {
    const { api, host, send, last } = await setup([{ answer: 'Mir fallen zwei Bereiche auf.', basis: 'project', organize: goal }]);
    await send('Sortier mal bitte die Karten');
    const open = last().querySelector<HTMLButtonElement>('.project-chat-organize button')!;
    expect(open.textContent).toBe('Vorschlag zum Ordnen öffnen');
    expect(api.saveProjectChatThread.mock.calls[0]![0].turns[1]).toMatchObject({ organize: goal });
    expect(api.projectPlanning).not.toHaveBeenCalled();
    await act(async () => open.click());
    expect(document.querySelector('.pp-dialog')).not.toBeNull();
    expect(api.projectPlanning).toHaveBeenCalledExactlyOnceWith({ projectId: 'local', action: 'read' });
    expect(host.querySelector('.project-chat-empty')).toBeNull();
  });

  it('keeps the way to the proposal after reopening, but only below the latest answer', async () => {
    const { host, last } = await setup([], [{ organize: 'Alt' }, { organize: goal }]);
    expect(host.querySelectorAll('.project-chat-organize')).toHaveLength(1);
    expect(last().querySelector('.project-chat-organize button')).not.toBeNull();
  });

  it('offers one next step at a time and no plan for small talk', async () => {
    const { host, send } = await setup([{ answer: 'Hallo!', basis: 'talk' }, { answer: 'Zwei Bereiche.', basis: 'project', organize: goal },
      { answer: 'Zuerst die Türen, dann die Kette.', basis: 'project', sources: [card] }]);
    const plan = () => [...host.querySelectorAll('button')].filter(button => button.textContent === 'Gespräch als Plan entwerfen').length;
    await send('Hallo');
    expect(plan()).toBe(0);
    await send('Sortier mal bitte die Karten');
    expect([plan(), host.querySelectorAll('.project-chat-organize button').length]).toEqual([0, 1]);
    await send('Was kommt zuerst?');
    expect([plan(), host.querySelectorAll('.project-chat-organize button').length]).toEqual([1, 0]);
  });

  it('offers the change of a card without a plan beside it', async () => {
    const { host, send } = await setup([{ answer: 'Ich würde die Kette ergänzen.', basis: 'project', sources: [card],
      suggestion: { kind: 'change', title: 'Räder', body: 'Die Kette glänzt.', steps: [], change: { cardIds: ['c1'] } } }]);
    await send('Bei den Rädern soll die Kette glänzen.');
    const named = () => [...host.querySelectorAll('button')].map(button => button.textContent);
    expect(host.querySelector('.project-chat-draft h3')?.textContent).toBe('Änderung an einer Karte');
    expect(named()).not.toContain('Gespräch als Plan entwerfen');
  });

  it('opens the proposal of the shared board with the rights of the owner', async () => {
    const { api, last } = await setup([], [{ organize: goal }], { ownerMemberId: 'm1' });
    const open = last().querySelector<HTMLButtonElement>('.project-chat-organize button')!;
    await act(async () => open.click());
    expect(api.projectPlanning).toHaveBeenCalledExactlyOnceWith({ projectId: 'local', action: 'read',
      team: { workspaceId: 'w1', expectedMemberId: 'm1' } });
  });

  it('says why there is no proposal while the team connection is missing, and never orders past it', async () => {
    const { last } = await setup([], [{ organize: goal }], null);
    expect(last().querySelector('.project-chat-organize button')).toBeNull();
    expect(last().querySelector('.project-chat-organize')?.textContent)
      .toBe('Zum Ordnen braucht dieses Projekt seine Teamverbindung. Sie ist gerade nicht erreichbar.');
  });
});

describe('answer details in plain words', () => {
  it('names what was missing instead of the state of an index', async () => {
    const { host, send } = await setup([{ answer: 'Hallo!', basis: 'talk',
      index: { projectId: 'local', indexedAt: '2026-12-22T12:00:00.000Z', warning: null } }]);
    await send('Hallo');
    await act(async () => host.querySelector<HTMLButtonElement>('.project-chat-info')!.click());
    const details = host.querySelector('.project-chat-evidence')!.textContent!;
    expect(details).toContain('Für diese Antwort wurden keine Projektquellen verwendet.');
    // The project has sources, but this answer did not use them. Their date would suggest otherwise.
    expect(details).not.toMatch(/index|Projektquellen vom/i);
  });

  it('dates the sources without naming the index', async () => {
    const { host, send, last } = await setup([{ answer: 'Die Kette fehlt.', basis: 'project', sources: [card],
      index: { projectId: 'local', indexedAt: '2026-12-22T12:00:00.000Z', warning: null } }]);
    await send('Was fehlt?');
    await act(async () => host.querySelector<HTMLButtonElement>('.project-chat-info')!.click());
    expect(host.querySelector('.project-chat-evidence')!.textContent).toMatch(/Projektquellen vom \d/);
    expect(last().textContent).not.toMatch(/index/i);
  });

  it.each([
    ['de', 'Git hat gerade nicht geantwortet. Suche und Treffer zeigen den zuletzt gelesenen Stand.'],
    ['en', 'Git did not respond just now. Search and results show what was read last.'],
  ] as const)('says in %s that the sources may be older', async (language, warning) => {
    const { host, send } = await setup([{ answer: 'OK', basis: 'talk', index: { projectId: 'local', indexedAt: '2026-12-22T12:00:00.000Z',
      warning: 'Git hat gerade nicht geantwortet. Suche und Treffer zeigen den zuletzt gelesenen Stand.' } }], [], undefined, language);
    await send('Hallo');
    expect(host.querySelector('.chat-source-warning')!.getAttribute('title')).toBe(warning);
    await act(async () => host.querySelector<HTMLButtonElement>('.project-chat-info')!.click());
    expect(host.querySelector('.project-chat-warning')!.textContent).toBe(warning);
  });

  it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('keeps every hint free of index jargon in %s', language => {
    const text = projectChatText[language];
    for (const line of [text.noSources, text.sourcesFrom, text.checking]) expect(line).not.toMatch(/index|индекс|索引/i);
  });

  it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('says in %s that the agent receives the list of cards', language => {
    expect(projectChatText[language].disclosureText).toContain('300');
  });
});

describe('a correction of the manager', () => {
  const rule = { id: 'r1', projectId: 'local', body: 'Karten haben kurze Titel.', words: 'die Titel sind zu lang', source: 'manager', cardId: null, cardTitle: null, createdAt: '2026-12-25T12:00:00.000Z' };
  it('is offered as a rule below its answer, stays there after reopening and holds only once accepted', async () => {
    const { api, send, last } = await setup([{ answer: 'Ich kürze sie.', basis: 'talk', rules: [rule] }]);
    let open = [rule, { ...rule, id: 'other', body: 'Von einer anderen Stelle.' }];
    const decideRuleSuggestion = vi.fn(async () => { open = []; return null; });
    Object.assign(api, { ruleSuggestions: vi.fn(async () => open), decideRuleSuggestion });
    await send('Nein, die Titel sind zu lang');
    expect(last().querySelector('.rule-suggestions')?.textContent).toContain('Karten haben kurze Titel.');
    expect(last().textContent).not.toContain('Von einer anderen Stelle.');
    expect(api.saveProjectChatThread.mock.calls[0]![0].turns[1]).toMatchObject({ rules: ['r1'] });
    expect(decideRuleSuggestion).not.toHaveBeenCalled();
    await act(async () => [...last().querySelectorAll('button')].find(button => button.textContent === 'Übernehmen')!.click());
    expect(decideRuleSuggestion).toHaveBeenCalledExactlyOnceWith({ projectId: 'local', id: 'r1', accept: true, talkOnly: false });
  });
});
