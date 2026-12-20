// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import type { ProjectChatReply } from '../../src/shared/project-chat';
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
      .find((button) => button.textContent === 'Karte bewusst erstellen')!.click(); });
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
