// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { mentionsBoard } from '../../src/renderer/components/chat-board-context';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import { projectChatText } from '../../src/renderer/components/project-chat-language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { ProjectChatReply } from '../../src/shared/project-chat';
import type { ProjectSnapshot } from '../../src/shared/types';

const snapshot = { project: { id: 'project-1', name: 'Synthetic project', path: '/synthetic', createdAt: '' },
  columns: [], cards: [], agents: [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [], workflows: [], notes: [], queue: { state: 'off' } } as ProjectSnapshot;
const workflowAgentSettings = () => Promise.resolve({ agentId: 'codex', model: null, effort: null });

function answer(cardId: string, kind: 'task' | 'canvas'): ProjectChatReply {
  return { answer: `Answer from ${cardId}`,
    sources: [{ kind: 'task', sourceId: cardId, title: `Source ${cardId}`, snippet: 'Synthetic evidence.',
      updatedAt: '2026-11-28T10:00:00.000Z', gitRef: null, path: null, cardId, sessionId: null }],
    index: { projectId: 'project-1', state: 'ready', indexedAt: '2026-11-28T10:01:00.000Z', gitRef: null,
      counts: { task: 1, conversation: 0, commit: 0, code: 0 }, codeFilesSeen: 0, codeFilesIndexed: 0, warning: null },
    suggestion: { kind, title: `Draft ${cardId}`, body: 'Synthetic draft body.', steps: [] } };
}

function setValue(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

it('keeps each answer linked to its own evidence and preserves an edited draft until explicit replacement', async () => {
  const mount = document.createElement('div'); document.body.append(mount);
  const root = createRoot(mount);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const original = '**Answer** from `first-card`';
  const discussProject = vi.fn().mockResolvedValueOnce({ ...answer('first-card', 'task'), answer: original })
    .mockResolvedValueOnce(answer('second-card', 'task'));
  const onOpenCard = vi.fn();
  const onSaveTask = vi.fn(async (_title: string, _description: string) => undefined);
  Object.defineProperty(window, 'studio', { configurable: true, value: { discussProject, workflowAgentSettings } });
  try {
    await act(async () => { root.render(<ProjectChat snapshot={snapshot} onOpenCard={onOpenCard} onSaveTask={onSaveTask} />); });
    const question = mount.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
    await act(async () => { setValue(question, '**First** `question`'); });
    await act(async () => { mount.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    const draftTitle = mount.querySelector<HTMLInputElement>('.project-chat-draft input')!;
    await act(async () => { setValue(draftTitle, 'My edited draft'); });
    await act(async () => { setValue(question, 'Second question'); });
    await act(async () => { mount.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });

    expect(discussProject).toHaveBeenCalledTimes(2);
    expect(discussProject.mock.calls[1]![0].turns).toEqual([
      { role: 'user', text: '**First** `question`' }, { role: 'assistant', text: original },
      { role: 'user', text: 'Second question' },
    ]);
    expect(mount.querySelector('.project-chat-turn.user p')?.textContent).toBe('**First** `question`');
    expect(mount.querySelector('.project-chat-turn .model-answer-text strong')?.textContent).toBe('Answer');
    expect(mount.querySelector('.project-chat-turn .model-answer-text code')?.textContent).toBe('first-card');
    expect(draftTitle.value).toBe('My edited draft');
    expect(mount.textContent).toContain('Neuer Vorschlag: Draft second-card');
    const sourceGroups = mount.querySelectorAll<HTMLDetailsElement>('.project-chat-turn-sources');
    expect(sourceGroups).toHaveLength(2);
    expect(sourceGroups[0]!.textContent).toContain('Source first-card');
    expect(sourceGroups[0]!.textContent).not.toContain('Source second-card');
    expect(sourceGroups[1]!.textContent).toContain('Source second-card');
    await act(async () => { sourceGroups[0]!.querySelector('button')!.click(); });
    expect(onOpenCard).toHaveBeenCalledWith('first-card');
    await act(async () => { [...mount.querySelectorAll('button')]
      .find((button) => button.textContent === 'Neue Fassung übernehmen')!.click(); });
    expect(draftTitle.value).toBe('Draft second-card');
    expect(mount.textContent).not.toContain('Dein bearbeiteter Entwurf bleibt erhalten');
    expect(mount.querySelector('.project-chat-draft-origin')?.textContent).toContain('Aufgabe · Source second-card');
    await act(async () => { setValue(mount.querySelectorAll<HTMLTextAreaElement>('.project-chat-draft textarea')[1]!, 'Check UI\nReview access'); });
    await act(async () => { [...mount.querySelectorAll('button')]
      .find((button) => button.textContent === 'Karte erstellen')!.click(); });
    expect(onSaveTask).toHaveBeenCalledWith('Draft second-card', 'Synthetic draft body.\n\nSchritte:\n- Check UI\n- Review access', []);
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    mount.remove();
  }
});

it.each([
  ['de', 'Zur Karte „Booking page“ (#143a6f): ', 'Schritte:'],
  ['en', 'About the card “Booking page” (#143a6f): ', 'Steps:'],
  ['fr', 'À propos de la carte «\u00a0Booking page\u00a0» (#143a6f)\u00a0: ', 'Étapes\u00a0:'],
  ['zh-CN', '关于卡片“Booking page”（#143a6f）： ', '步骤：'],
  ['ru', 'О карточке «Booking page» (#143a6f): ', 'Шаги:'],
] as const)('writes the card reference, a new card and a note in the language of the app: %s', async (language, reference, steps) => {
  const mount = document.body.appendChild(document.createElement('div')), root = createRoot(mount), words = projectChatText[language];
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const suggested = (kind: 'task' | 'canvas') => ({ ...answer('first-card', kind), suggestion: { ...answer('first-card', kind).suggestion!, steps: ['Pick a day'] } });
  vi.stubGlobal('studio', { workflowAgentSettings, discussProject: vi.fn().mockResolvedValueOnce(suggested('task')).mockResolvedValueOnce(suggested('canvas')) });
  const onSaveTask = vi.fn(async (..._saved: unknown[]) => undefined), onSaveCanvas = vi.fn(async (_title: string, _description: string) => undefined);
  const card = { ...snapshot, cards: [{ id: '143a6f52-2062', title: 'Booking page', archivedAt: null }] } as ProjectSnapshot;
  const field = () => mount.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
  const click = (name: string) => act(async () => [...mount.querySelectorAll('button')].find(button => button.textContent === name)!.click());
  const send = () => act(async () => { field().form!.requestSubmit(); });
  try {
    await act(async () => root.render(<UiLanguageContext.Provider value={language}><ProjectChat snapshot={card} focusCard={{ cardId: '143a6f52-2062', token: 1 }}
      onSaveTask={onSaveTask} onSaveCanvas={onSaveCanvas} /></UiLanguageContext.Provider>));
    await act(async () => mount.querySelector<HTMLButtonElement>('.project-chat-card-reference')!.click());
    expect(field().value).toBe(reference);
    expect(mentionsBoard(reference)).toBe(true);
    await send();
    await click(words.createCard);
    expect(onSaveTask).toHaveBeenCalledExactlyOnceWith('Draft first-card', `Synthetic draft body.\n\n${steps}\n- Pick a day`, []);
    await act(async () => { setValue(field(), 'A note as well'); });
    await send();
    await click(words.saveBoard);
    expect(onSaveCanvas).toHaveBeenCalledOnce();
    expect(onSaveCanvas.mock.calls[0]![1]).toContain(`Synthetic draft body.\n\n${steps}\n- Pick a day\n\n`);
    expect(onSaveCanvas.mock.calls[0]![1]).toContain(`\n- ${words.task} · Source first-card (#first-ca)\n`);
  } finally { await act(async () => root.unmount()); mount.remove(); vi.unstubAllGlobals(); }
});

it('asks about an unclear new card in its draft and saves the answer with the card', async () => {
  const mount = document.body.appendChild(document.createElement('div')), root = createRoot(mount), first = answer('first-card', 'task');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { workflowAgentSettings, discussProject: vi.fn(async () => ({ ...first, suggestion: { ...first.suggestion!, questions: [{ text: 'For whom?', options: ['Customers', 'Admins'] }] } })) });
  const onSaveTask = vi.fn(async (..._saved: unknown[]) => undefined), click = (name: string) => act(async () => [...mount.querySelectorAll('button')].find(button => button.textContent === name)!.click());
  await act(async () => root.render(<ProjectChat snapshot={snapshot} onSaveTask={onSaveTask} />));
  await act(async () => { setValue(mount.querySelector<HTMLTextAreaElement>('#project-chat-message')!, 'A shop card, please'); });
  await act(async () => { mount.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  const review = mount.querySelector<HTMLDetailsElement>('.project-chat-follow-up details')!;
  expect(review.open).toBe(false);
  await act(async () => review.querySelector('summary')!.click());
  await click('Admins');
  await click('Karte erstellen');
  expect(onSaveTask).toHaveBeenCalledExactlyOnceWith('Draft first-card', 'Synthetic draft body.', [{ text: 'For whom?', options: ['Customers', 'Admins'], answer: 'Admins' }]);
  await act(async () => root.unmount());
  mount.remove(); vi.unstubAllGlobals();
});

it('lets the person answer the draft in the ordinary chat without opening a form or saving a card', async () => {
  const mount = document.body.appendChild(document.createElement('div')), root = createRoot(mount);
  const first = answer('first-card', 'task'), questions = [{ text: 'For whom?', options: ['Customers', 'Admins'] }];
  const task = { ...first.suggestion!, questions };
  const discussProject = vi.fn().mockResolvedValueOnce({ ...first, suggestion: task }).mockResolvedValueOnce({ ...first,
    answer: 'For people working at the desk.', suggestion: { ...first.suggestion, body: 'For everyone on the morning shift.' } });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { workflowAgentSettings, discussProject });
  const onSaveTask = vi.fn(async () => undefined);
  try {
    await act(async () => root.render(<ProjectChat snapshot={snapshot} onSaveTask={onSaveTask} />));
    const field = mount.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
    const send = async (text: string) => {
      await act(async () => setValue(field, text));
      await act(async () => field.form!.requestSubmit());
    };
    await send('A shop card, please');
    expect(mount.querySelector('.project-chat-follow-up > p')?.textContent).toBe('For whom?');
    expect(mount.querySelector<HTMLDetailsElement>('.project-chat-follow-up details')!.open).toBe(false);
    await send('Everyone on the morning shift.');
    expect(discussProject.mock.calls[1]![0].taskDraft).toMatchObject({ title: task.title, body: task.body, questions });
    expect(discussProject.mock.calls[1]![0].turns.at(-1)).toEqual({ role: 'user', text: 'Everyone on the morning shift.' });
    expect(mount.querySelector<HTMLTextAreaElement>('.project-chat-draft textarea')?.value).toBe('For everyone on the morning shift.');
    expect(onSaveTask).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); mount.remove(); vi.unstubAllGlobals(); }
});

it('saves a retained canvas with the evidence from its original answer', async () => {
  const mount = document.createElement('div'); document.body.append(mount);
  const root = createRoot(mount);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const discussProject = vi.fn().mockResolvedValueOnce(answer('first-card', 'canvas'))
    .mockResolvedValueOnce(answer('second-card', 'canvas'));
  const onSaveCanvas = vi.fn(async () => undefined);
  Object.defineProperty(window, 'studio', { configurable: true, value: { discussProject, workflowAgentSettings } });
  try {
    await act(async () => { root.render(<ProjectChat snapshot={snapshot} onSaveCanvas={onSaveCanvas} />); });
    const question = mount.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
    await act(async () => { setValue(question, 'First plan'); });
    await act(async () => { mount.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await act(async () => { setValue(mount.querySelector<HTMLInputElement>('.project-chat-draft input')!, 'Edited first canvas'); });
    await act(async () => { setValue(question, 'Another plan'); });
    await act(async () => { mount.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await act(async () => { [...mount.querySelectorAll('button')]
      .find((button) => button.textContent === 'Im Whiteboard speichern')!.click(); });
    expect(onSaveCanvas).toHaveBeenCalledOnce();
    expect(onSaveCanvas.mock.calls[0]![0]).toBe('Edited first canvas');
    expect(onSaveCanvas.mock.calls[0]![1]).toContain('- Aufgabe · Source first-card (#first-ca)');
    expect(onSaveCanvas.mock.calls[0]![1]).not.toContain('Source second-card');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    mount.remove();
  }
});

it('keeps a second run separate and sends only the question bound to that run', async () => {
  const mount = document.createElement('div'); document.body.append(mount);
  const root = createRoot(mount);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  const runA = { cardId: 'first', sessionId: 'run-a' };
  const runB = { cardId: 'second', sessionId: 'run-b' };
  const discussProject = vi.fn(async () => ({ ...answer('first', 'task'), suggestion: null }));
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  Object.defineProperty(window, 'studio', { configurable: true, value: { discussProject, workflowAgentSettings } });
  try {
    const field = () => mount.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
    const submit = () => act(async () => { field().form!.requestSubmit(); });
    await act(async () => root.render(<ProjectChat snapshot={snapshot} followRun={runA} followUp="Why?" />));
    expect(field().value).toBe('Why?');
    await act(async () => { setValue(field(), 'Unsent question A'); });
    await act(async () => root.render(<ProjectChat snapshot={snapshot} followRun={runB} followUp="Why?" />));
    expect(field().value).toBe('Unsent question A');
    const pending = () => mount.querySelector<HTMLButtonElement>('.project-chat-card-reference:last-of-type')!;
    expect(pending().disabled).toBe(true);
    expect(mount.querySelector('.chat-discuss')).toBeNull();
    await submit();
    expect(discussProject).toHaveBeenLastCalledWith({ projectId: 'project-1', language: 'de', run: runA,
      turns: [{ role: 'user', text: 'Unsent question A' }] });
    await act(async () => { pending().click(); });
    await submit();
    expect(discussProject).toHaveBeenLastCalledWith({ projectId: 'project-1', language: 'de', run: runB,
      turns: [{ role: 'user', text: 'Why?' }] });
  } finally {
    await act(async () => root.unmount());
    if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    mount.remove();
  }
});
