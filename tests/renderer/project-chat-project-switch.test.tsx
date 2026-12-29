// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import type { IdeaReply } from '../../src/shared/ideas';
import type { ProjectChatInput, ProjectChatReply, ProjectChatThread, SaveProjectChatThreadInput } from '../../src/shared/project-chat';
import type { ProjectSnapshot } from '../../src/shared/types';

function snapshot(id: string): ProjectSnapshot {
  return { project: { id, name: `Project ${id}`, path: `/synthetic/${id}`, createdAt: '' },
    columns: [], cards: [], agents: [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
    sessions: [], workflows: [], notes: [], queue: { state: 'off' } } as ProjectSnapshot;
}
const workflowAgentSettings = () => Promise.resolve({ agentId: 'codex', model: null, effort: null });

function answer(projectId: string): ProjectChatReply {
  const cardId = `${projectId}-card`;
  return { answer: `Answer for ${projectId}`,
    sources: [{ kind: 'task', sourceId: cardId, title: `Source for ${projectId}`, snippet: 'Synthetic evidence.',
      updatedAt: '2026-11-28T10:00:00.000Z', gitRef: null, path: null, cardId, sessionId: null }],
    index: { projectId, state: 'ready', indexedAt: '2026-11-28T10:01:00.000Z', gitRef: null,
      counts: { task: 1, conversation: 0, commit: 0, code: 0 }, codeFilesSeen: 0, codeFilesIndexed: 0, warning: null },
    suggestion: { kind: 'task', title: `Draft for ${projectId}`, body: 'Synthetic draft.', steps: [] } };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function ask(mount: HTMLElement, text: string) {
  const field = mount.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
  mount.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

it('drops an old project reply after a switch while allowing the new project to be asked', async () => {
  const mount = document.createElement('div'); document.body.append(mount);
  const root = createRoot(mount);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const firstReply = deferred<ProjectChatReply>();
  const discussProject = vi.fn((input: { projectId: string }) => input.projectId === 'project-a'
    ? firstReply.promise : Promise.resolve(answer('project-b')));
  Object.defineProperty(window, 'studio', { configurable: true, value: { discussProject, workflowAgentSettings } });
  try {
    await act(async () => { root.render(<ProjectChat snapshot={snapshot('project-a')} />); });
    act(() => { ask(mount, 'What changed in A?'); });
    expect(discussProject).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project-a' }));

    await act(async () => { root.render(<ProjectChat snapshot={snapshot('project-b')} />); });
    expect(mount.querySelector('.project-chat')?.getAttribute('aria-description')).toBe('Project project-b');
    expect(mount.querySelector('.project-chat-heading')?.textContent).not.toContain('Project project-b');
    expect(mount.querySelector<HTMLTextAreaElement>('#project-chat-message')!.disabled).toBe(false);
    await act(async () => { ask(mount, 'What changed in B?'); });
    expect(mount.textContent).toContain('Answer for project-b');

    expect(mount.querySelector('.project-chat-turn.assistant .project-chat-avatar .brand-symbol')).not.toBeNull();
    expect(mount.querySelector('.project-chat-turn.user .project-chat-avatar')).toBeNull();

    await act(async () => { firstReply.resolve(answer('project-a')); });
    expect(mount.textContent).toContain('Answer for project-b');
    expect(mount.querySelector<HTMLInputElement>('.project-chat-draft input')?.value).toBe('Draft for project-b');
    expect(mount.textContent).not.toContain('Answer for project-a');
    expect(mount.textContent).not.toContain('Source for project-a');
    expect(mount.querySelector<HTMLInputElement>('.project-chat-draft input')?.value).not.toBe('Draft for project-a');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    mount.remove();
  }
});

it('does not show an old project save completion in the new project', async () => {
  const mount = document.createElement('div'); document.body.append(mount);
  const root = createRoot(mount);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const save = deferred<void>();
  const onSaveTask = vi.fn(() => save.promise);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    discussProject: vi.fn(async () => answer('project-a')), workflowAgentSettings,
  } });
  try {
    await act(async () => { root.render(<ProjectChat snapshot={snapshot('project-a')} onSaveTask={onSaveTask} />); });
    await act(async () => { ask(mount, 'Plan A'); });
    act(() => { [...mount.querySelectorAll('button')]
      .find((button) => button.textContent === 'Karte erstellen')!.click(); });
    expect(onSaveTask).toHaveBeenCalledOnce();

    await act(async () => { root.render(<ProjectChat snapshot={snapshot('project-b')} onSaveTask={onSaveTask} />); });
    await act(async () => { save.resolve(); });
    expect(mount.textContent).not.toContain('Draft for project-a');
    expect(mount.textContent).not.toContain('Karte erstellt');
    expect(mount.querySelector<HTMLTextAreaElement>('#project-chat-message')!.disabled).toBe(false);
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    mount.remove();
  }
});

/** The way the app shows it: every project has a chat of its own, and what is left open waits beside them. */
async function app(api: Record<string, unknown> = {}) {
  const mount = document.body.appendChild(document.createElement('div')), root = createRoot(mount), openChats = new Map();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const threads: ProjectChatThread[] = [];
  const saveProjectChatThread = vi.fn(async ({ projectId, id, turns }: SaveProjectChatThreadInput) => {
    const thread = { id: id ?? `thread-${threads.length + 1}`, projectId, title: turns[0]!.text, turns, turnCount: turns.length, createdAt: '', updatedAt: '' };
    threads.splice(0, threads.length, thread, ...threads.filter(item => item.id !== thread.id));
    return thread;
  });
  const discussProject = vi.fn<(input: ProjectChatInput) => Promise<ProjectChatReply>>();
  vi.stubGlobal('studio', { workflowAgentSettings, discussProject, saveProjectChatThread,
    listProjectChatThreads: async (projectId: string) => threads.filter(item => item.projectId === projectId),
    getProjectChatThread: async ({ id }: { id: string }) => threads.find(item => item.id === id), ...api });
  onTestFinished(async () => { await act(async () => root.unmount()); mount.remove(); vi.unstubAllGlobals(); });
  const open = (id: string, goals?: ProjectSnapshot['goals']) => act(async () => {
    root.render(<ProjectChat key={id} openChats={openChats} snapshot={{ ...snapshot(id), ...(goals && { goals }) }} />);
  });
  const field = () => mount.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
  const write = (target: HTMLInputElement | HTMLTextAreaElement, text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value')!.set!.call(target, text);
    target.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const title = () => mount.querySelector<HTMLInputElement>('.project-chat-draft input');
  return { mount, open, field, write, title, discussProject, saveProjectChatThread, send: async (text: string) => { await write(field(), text); await act(async () => field().form!.requestSubmit()); } };
}

it('keeps a question, its answer and the proposed card for their own project while another one is open', async () => {
  const f = await app(), reply = deferred<ProjectChatReply>();
  f.discussProject.mockReturnValueOnce(reply.promise);
  await f.open('project-a');
  await f.send('What is missing in A?');
  await f.open('project-b');
  await act(async () => reply.resolve(answer('project-a')));
  expect(f.mount.textContent).not.toMatch(/What is missing in A|project-a/);
  expect(f.saveProjectChatThread.mock.calls.map(([{ projectId, turns }]) => [projectId, ...turns.map(turn => turn.text)]))
    .toEqual([['project-a', 'What is missing in A?', 'Answer for project-a']]);
  await f.open('project-a');
  expect([...f.mount.querySelectorAll('.project-chat-turn p')].map(item => item.textContent)).toEqual(['What is missing in A?', 'Answer for project-a']);
  expect(f.title()?.value).toBe('Draft for project-a');
  expect(f.field().disabled).toBe(false);
  expect(f.discussProject).toHaveBeenCalledOnce();
});

it('still waits for the answer when the person is back before it, also after a second look elsewhere', async () => {
  const f = await app(), reply = deferred<ProjectChatReply>();
  f.discussProject.mockReturnValueOnce(reply.promise);
  await f.open('project-a');
  await f.send('What is missing in A?');
  for (const id of ['project-b', 'project-a', 'project-b', 'project-a']) await f.open(id);
  expect(f.mount.querySelector('.project-chat-outgoing p')?.textContent).toBe('What is missing in A?');
  expect(f.mount.querySelector('.project-chat-outgoing [role=status]')?.textContent).toBe('Warte auf Antwort …');
  await f.write(f.field(), 'And then?');
  await act(async () => reply.resolve(answer('project-a')));
  expect(f.mount.querySelector('.project-chat-outgoing')).toBeNull();
  expect([...f.mount.querySelectorAll('.project-chat-turn p')].map(item => item.textContent)).toEqual(['What is missing in A?', 'Answer for project-a']);
  expect(f.title()?.value).toBe('Draft for project-a');
  expect(f.field().value).toBe('And then?');
  expect(f.saveProjectChatThread).toHaveBeenCalledOnce();
});

it('says after coming back that the agent did not answer, and asks again only on request', async () => {
  const f = await app(), reply = Promise.withResolvers<ProjectChatReply>();
  f.discussProject.mockReturnValueOnce(reply.promise).mockResolvedValueOnce(answer('project-a'));
  await f.open('project-a');
  await f.send('What is missing in A?');
  await f.open('project-b');
  await act(async () => reply.reject(Error('offline')));
  expect(f.mount.querySelector('[role=alert]')).toBeNull();
  await f.open('project-a');
  expect(f.mount.querySelector('.project-chat-outgoing [role=alert]')?.textContent).toContain('offline');
  expect(f.discussProject).toHaveBeenCalledOnce();
  await act(async () => f.mount.querySelector<HTMLButtonElement>('.project-chat-outgoing button')!.click());
  expect(f.mount.textContent).toContain('Answer for project-a');
  expect(f.field().value).toBe('');
});

it('keeps an unsent text and an edited proposal, and forgets a text that was removed', async () => {
  const f = await app();
  f.discussProject.mockResolvedValueOnce(answer('project-a'));
  await f.open('project-a');
  await f.send('What is missing in A?');
  await f.write(f.title()!, 'My own title');
  await f.write(f.field(), 'One more thing');
  await f.open('project-b');
  expect([f.field().value, f.title()]).toEqual(['', null]);
  await f.open('project-a');
  expect([f.field().value, f.title()?.value]).toEqual(['One more thing', 'My own title']);
  expect(f.mount.querySelectorAll('.project-chat-turn')).toHaveLength(2);
  await f.write(f.field(), '');
  await f.open('project-b');
  await f.open('project-a');
  expect([f.field().value, f.title()?.value]).toEqual(['', 'My own title']);
});

it('saves the draft of a goal at once, even when nobody is there to see it', async () => {
  const proposal = { title: 'Book online', text: 'Customers choose a time.', signs: ['A time can be chosen'], parts: [] };
  const projectGoals = vi.fn(async () => ({ goals: [], goalId: 'goal-1' }));
  const f = await app({ projectGoals }), reply = deferred<ProjectChatReply>();
  f.discussProject.mockReturnValueOnce(reply.promise);
  await f.open('project-a', []);
  await f.send('My goal: customers book online');
  await f.open('project-b', []);
  await act(async () => reply.resolve({ ...answer('project-a'), suggestion: { kind: 'goal', title: 'Book online', body: '', steps: [], goal: { proposal } } }));
  expect(projectGoals.mock.calls).toEqual([[{ projectId: 'project-a', action: 'propose', proposal }]]);
  await f.open('project-a', []);
  expect(f.mount.querySelector('.project-chat-preview')?.textContent).toContain('Book online');
  expect(projectGoals).toHaveBeenCalledOnce();
});

it('keeps the talk about an idea for its own project, too', async () => {
  const reply = Promise.withResolvers<IdeaReply>(), f = await app({ discussIdea: () => reply.promise });
  await f.open('project-a');
  await f.write(f.field(), 'A shelf that waters itself');
  await act(async () => f.mount.querySelector<HTMLButtonElement>('.chat-discuss')!.click());
  await f.open('project-b');
  await act(async () => reply.resolve({ reply: 'Start with one plant.', suggestedTitle: 'Watering shelf', suggestedBody: 'One plant first.' } as IdeaReply));
  expect(f.mount.textContent).not.toMatch(/Start with one plant|A shelf/);
  await f.open('project-a');
  expect(f.mount.querySelector('.project-chat-idea-draft')?.textContent).toContain('Start with one plant.');
  expect(f.mount.querySelector<HTMLInputElement>('.project-chat-idea-draft input')?.value).toBe('Watering shelf');
  expect(f.mount.querySelector('.project-chat-outgoing')).toBeNull();
});
