// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import { projectChatText } from '../../src/renderer/components/project-chat-language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { ChatSource, ProjectChatTurn } from '../../src/shared/project-chat';
import type { ProjectPlanningState } from '../../src/shared/project-planning';
import type { ProjectSnapshot } from '../../src/shared/types';

const goal = 'Verteile die Ideen auf passende Spalten.';
const idea = (id: string, title: string): ChatSource => ({ kind: 'idea', sourceId: id, title, snippet: 'Nachts sind die Laternen an.', updatedAt: '2027-01-01T12:00:00.000Z', gitRef: null, path: null, cardId: null, sessionId: null });
const lamps = idea('i1', 'Tag und Nacht');
const index = { projectId: 'local', state: 'ready', indexedAt: null, gitRef: null, counts: { task: 0, conversation: 0, commit: 0, code: 0 }, codeFilesSeen: 0, codeFilesIndexed: 0, warning: null };

async function setup(answer: Record<string, unknown>, { saved, team }: { saved?: Partial<ProjectChatTurn>; team?: true } = {}) {
  const thread = saved && { id: 't1', projectId: 'local', title: 'Alt', createdAt: '', updatedAt: '', turnCount: 2, turns: [{ role: 'user', text: 'Alt' }, { role: 'assistant', text: 'Antwort', ...saved }] };
  const api = {
    discussProject: vi.fn(async () => ({ basis: 'project', sources: [], suggestion: null, index, ...answer })),
    listProjectChatThreads: vi.fn(async () => thread ? [thread] : []), projectChatThread: vi.fn(async () => thread),
    saveProjectChatThread: vi.fn(async (input: { turns: unknown[] }) => ({ id: 't1', ...input })),
    workflowAgentSettings: async () => ({ agentId: 'codex', model: null, effort: null }),
    projectPlanning: vi.fn((_request: unknown): Promise<ProjectPlanningState> => new Promise(() => undefined)),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  Object.defineProperty(window, 'studio', { configurable: true, value: new Proxy(api, { get: (target, key) => Reflect.get(target, key) ?? (key === 'getProjectChatThread' ? api.projectChatThread : undefined) }) });
  const snapshot = { project: { id: 'local', name: 'Beispielprojekt', path: '/synthetic', createdAt: '' }, columns: [], cards: [], sessions: [], workflows: [], notes: [], queue: { state: 'off' },
    ...(team && { team: { workspaceId: 'w1', revisions: {} } }), agents: [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }] } as unknown as ProjectSnapshot;
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host), openIdea = vi.fn();
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<UiLanguageContext.Provider value="de"><ProjectChat snapshot={snapshot} onOpenIdea={openIdea} /></UiLanguageContext.Provider>));
  const send = async (text: string) => {
    const field = host.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text); field.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => host.querySelector<HTMLButtonElement>('.chat-send')!.click());
  };
  const last = () => [...host.querySelectorAll<HTMLElement>('.project-chat-turn.assistant')].at(-1)!;
  const click = (found: Element | null | undefined) => act(async () => (found as HTMLElement).click());
  return { api, host, send, last, click, openIdea };
}

it('opens the idea behind an answer', async () => {
  const { host, send, last, click, openIdea } = await setup({ answer: 'Nachts leuchten die Laternen.', sources: [lamps], supplied: { messages: 1, items: [{ ...lamps, column: 'Ideen' }] } });
  await send('Was war mit den Laternen?');
  const source = last().querySelector('.project-chat-turn-sources button')!;
  expect(source.textContent).toBe('Idee · Tag und Nacht');
  await click(source);
  expect(openIdea).toHaveBeenCalledExactlyOnceWith('i1');
  await click(host.querySelector('.project-chat-info'));
  const panel = host.querySelector('.project-chat-sources')!;
  expect(panel.querySelector('ol li span')!.textContent).toContain('Idee ·');
  await click(panel.querySelector('ol li button'));
  expect(openIdea).toHaveBeenCalledTimes(2);
});

it('names what an answer rests on when it covers the whole board, the agents or the history', async () => {
  const { api, host, send, last, click } = await setup({ answer: 'In Review arbeitet Tim.', basis: 'project', overview: ['board', 'agents', 'history', 'calendar'], sources: [lamps] });
  await send('Prüf mal die Modellwahl');
  const list = last().querySelector('.project-chat-turn-sources')!;
  expect(list.querySelector('summary')!.textContent).toContain('5 Quellen');
  expect([...list.querySelectorAll('li')].map(row => row.textContent)).toEqual(['Kartenliste des Boards', 'Agenten dieses Projekts', 'Verlauf dieses Projekts', 'Termine mit dem Manager', 'Idee · Tag und Nachti1']);
  expect(api.saveProjectChatThread.mock.calls[0]![0].turns[1]).toMatchObject({ overview: ['board', 'agents', 'history', 'calendar'] });
  await click(host.querySelector('.project-chat-info'));
  const panel = host.querySelector('.project-chat-sources')!;
  expect(panel.querySelector('h3')!.textContent).toBe('Quellen zur letzten Antwort · 5');
  expect([...panel.querySelectorAll('ol > li')].slice(0, 4).map(row => row.textContent)).toEqual(['Kartenliste des Boards', 'Agenten dieses Projekts', 'Verlauf dieses Projekts', 'Termine mit dem Manager']);
});

it.each(Object.entries(projectChatText))('says in %s that recorded events of the last 30 days go along', (_language, text) => {
  expect(text.disclosureText).toMatch(/30.*Commit|30.*commit|30.*提交|30.*коммит/u);
  expect(text.historyOverview).toBeTruthy();
});

it('does not claim that no project source was used, also after a restart', async () => {
  const { host, last, click } = await setup({}, { saved: { basis: 'general', sources: [], overview: ['agents'] } });
  expect(last().querySelector('.project-chat-turn-sources')!.textContent).toContain('Agenten dieses Projekts');
  expect(last().querySelector('.project-chat-basis')).toBeNull();
  await click(host.querySelector('.project-chat-info'));
  expect(host.querySelector('.project-chat-sources')!.textContent).not.toContain('keine Projektquellen');
});

it('leads an order to the proposal for the ideas and starts nothing by itself', async () => {
  const { api, send, last, click } = await setup({ answer: 'Drei Ideen passen zum Bahnhof.', organize: goal, organizeFrom: 'ideas', organizeIds: ['i1'] });
  await send('Sortier meine Ideen ein');
  expect(api.saveProjectChatThread.mock.calls[0]![0].turns[1]).toMatchObject({ organize: goal, organizeFrom: 'ideas', organizeIds: ['i1'] });
  const open = last().querySelector('.project-chat-organize button')!;
  expect(open.textContent).toBe('Vorschlag für die Ideen öffnen');
  expect(api.projectPlanning).not.toHaveBeenCalled();
  await click(open);
  expect(api.projectPlanning).toHaveBeenCalledExactlyOnceWith({ projectId: 'local', source: 'ideas', action: 'read' });
});

it('keeps the way to the ideas after a restart, but not once the project is shared', async () => {
  const saved = { organize: goal, organizeFrom: 'ideas' as const, sources: [lamps] };
  const own = await setup({}, { saved });
  expect(own.last().querySelector('.project-chat-organize button')!.textContent).toBe('Vorschlag für die Ideen öffnen');
  expect(own.last().querySelector('.project-chat-turn-sources button')!.textContent).toBe('Idee · Tag und Nacht');
  const shared = await setup({}, { saved, team: true });
  expect(shared.last().querySelector('.project-chat-organize')).toBeNull();
});

const waiting = ['Bremse quietscht', 'Musik?', 'Weichen umstellen'].map((title, index) => ({ id: 'i' + (index + 1), title, column: 'Ideen', columnId: 'ideas', priority: 'none' as const, after: [] }));
const collection: ProjectPlanningState = { status: 'idle', digest: 'first', cards: waiting, completed: 0, covered: 0, batches: 1, total: 2, excluded: { archived: 0, completed: 0, locked: 0 },
  canApply: true, canPlan: true, agents: [{ id: 'codex', name: 'Codex', kind: 'codex', model: null }], preferredAgentId: 'codex', suggestions: [], unclassified: [], ideaColumns: [{ id: 'todo', name: 'To Do' }] };

it.each([
  ['every waiting idea', undefined, ['Bremse quietscht', 'Musik?', 'Weichen umstellen']],
  ['only the ideas that were meant and are still waiting', ['i3', 'gone'], ['Weichen umstellen']],
])('opens the proposal with %s selected and the wish filled in', async (_name, organizeIds, expected) => {
  const { api, send, last, click } = await setup({ answer: 'Klar.', organize: goal, organizeFrom: 'ideas', ...(organizeIds && { organizeIds }) });
  api.projectPlanning.mockResolvedValue(collection);
  await send('Sortier meine Ideen ein');
  await click(last().querySelector('.project-chat-organize button'));
  const dialog = document.querySelector('.pp-dialog')!;
  expect([...dialog.querySelectorAll<HTMLInputElement>('.pp-select input:checked')].map(box => box.getAttribute('aria-label')!.split(' · ')[1])).toEqual(expected);
  expect(dialog.querySelector('footer')!.textContent).toContain(`Ausgewählt · ${expected.length}`);
  expect([...dialog.querySelectorAll('textarea')].map(field => field.value)).toEqual([goal]);
  expect(api.projectPlanning).toHaveBeenCalledOnce();
});
