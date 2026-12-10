// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import type { ProjectChatReply, ProjectChatThread, ProjectChatTurn } from '../../src/shared/project-chat';
import type { ProjectSnapshot } from '../../src/shared/types';

const snapshot = { project: { id: 'project-a', name: 'Synthetic project', path: '/synthetic/project', createdAt: '' },
  columns: [], cards: [], agents: [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [], workflows: [], notes: [], queue: { state: 'off' } } as ProjectSnapshot;
const workflowAgentSettings = () => Promise.resolve({ agentId: 'codex', model: null, effort: null });

function reply(text: string): ProjectChatReply {
  return { answer: `Answer to ${text}`, sources: [], suggestion: { kind: 'task', title: `Draft for ${text}`, body: 'Synthetic proposed work.', steps: [] },
    index: { projectId: 'project-a', state: 'ready', indexedAt: '2026-11-28T12:00:00.000Z', gitRef: null,
      counts: { task: 1, conversation: 0, commit: 0, code: 0 }, codeFilesSeen: 0, codeFilesIndexed: 0, warning: null } };
}

function ask(host: HTMLElement, text: string) {
  const field = host.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
  host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
afterEach(() => {
  if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct);
  else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('saves, reopens, switches and explicitly deletes local project conversation threads', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const saved = new Map<string, ProjectChatThread>();
  let nextId = 1;
  const list = vi.fn(async () => [...saved.values()].reverse().map(({ turns, ...thread }) => ({ ...thread, turnCount: turns.length })));
  const get = vi.fn(async ({ id }: { projectId: string; id: string }) => saved.get(id)!);
  const save = vi.fn(async ({ projectId, id, turns }: { projectId: string; id: string | null; turns: ProjectChatTurn[] }) => {
    const key = id ?? `thread-${nextId++}`;
    const thread: ProjectChatThread = { id: key, projectId, title: turns[0]!.text, turns, turnCount: turns.length,
      createdAt: '2026-11-28T12:00:00.000Z', updatedAt: '2026-11-28T12:00:00.000Z' };
    saved.set(key, thread);
    return thread;
  });
  const remove = vi.fn(async ({ id }: { projectId: string; id: string }) => { saved.delete(id); });
  const discuss = vi.fn(async ({ turns }: { turns: Array<{ text: string }> }) => reply(turns.at(-1)!.text));
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    workflowAgentSettings,
    listProjectChatThreads: list, getProjectChatThread: get, saveProjectChatThread: save,
    deleteProjectChatThread: remove, discussProject: discuss,
  } });
  try {
    await act(async () => { root.render(<ProjectChat snapshot={snapshot} />); });
    await act(async () => { ask(host, 'First question'); });
    expect(save).toHaveBeenCalledOnce();
    expect(host.textContent).toContain('Answer to First question');
    expect(saved.size).toBe(1);

    await act(async () => { root.unmount(); });
    const reopenedRoot = createRoot(host);
    try {
      await act(async () => { reopenedRoot.render(<ProjectChat snapshot={snapshot} />); });
      expect(host.textContent).toContain('Answer to First question');
      expect(host.textContent).toContain('Gespeicherter Verlauf');
      await act(async () => { [...host.querySelectorAll('button')].find((button) => button.textContent === 'Neu')!.click(); });
      expect(host.textContent).not.toContain('Answer to First question');
      await act(async () => { ask(host, 'Second question'); });
      expect(saved.size).toBe(2);

      await act(async () => {
        const draftTitle = host.querySelector<HTMLInputElement>('.project-chat-draft input')!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(draftTitle, 'Edited second draft');
        draftTitle.dispatchEvent(new Event('input', { bubbles: true }));
      });

      await act(async () => {
        const selector = host.querySelector<HTMLSelectElement>('select[aria-label="Gespräch öffnen"]')!;
        selector.value = 'thread-1'; selector.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(host.textContent).toContain('Entwurf ist noch nicht übernommen');
      expect(host.textContent).toContain('Answer to Second question');
      await act(async () => { [...host.querySelectorAll('button')].find((button) => button.textContent === 'Zurück')!.click(); });
      expect(host.textContent).not.toContain('Entwurf ist noch nicht übernommen');
      await act(async () => {
        const selector = host.querySelector<HTMLSelectElement>('select[aria-label="Gespräch öffnen"]')!;
        selector.value = 'thread-1'; selector.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await act(async () => { [...host.querySelectorAll('button')].find((button) => button.textContent === 'Entwurf verwerfen und wechseln')!.click(); });
      expect(host.textContent).toContain('Answer to First question');
      expect(host.textContent).not.toContain('Answer to Second question');
      await act(async () => { [...host.querySelectorAll('button')].find((button) => button.textContent === 'Löschen')!.click(); });
      expect(remove).not.toHaveBeenCalled();
      await act(async () => { [...host.querySelectorAll('button')].find((button) => button.textContent === 'Löschen bestätigen')!.click(); });
      expect(remove).toHaveBeenCalledWith({ projectId: 'project-a', id: 'thread-1' });
      expect(host.textContent).toContain('Answer to Second question');
    } finally { await act(async () => { reopenedRoot.unmount(); }); }
  } finally {
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
    host.remove();
  }
});

it('keeps thread controls unavailable while a model request is in flight', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  let resolve!: (value: ProjectChatReply) => void;
  const pending = new Promise<ProjectChatReply>((done) => { resolve = done; });
  const discuss = vi.fn(() => pending);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    workflowAgentSettings,
    listProjectChatThreads: vi.fn(async () => []), getProjectChatThread: vi.fn(),
    saveProjectChatThread: vi.fn(async ({ projectId, turns }: { projectId: string; turns: ProjectChatTurn[] }) => ({
      id: 'thread-1', projectId, turns, turnCount: turns.length, title: turns[0]!.text,
      createdAt: '2026-11-28T12:00:00.000Z', updatedAt: '2026-11-28T12:00:00.000Z',
    })), deleteProjectChatThread: vi.fn(), discussProject: discuss,
  } });
  try {
    await act(async () => { root.render(<ProjectChat snapshot={snapshot} />); });
    act(() => { ask(host, 'Pending question'); });
    expect(discuss).toHaveBeenCalledOnce();
    expect([...host.querySelectorAll('button')].find((button) => button.textContent === 'Neu')?.disabled).toBe(true);
    expect(host.querySelector<HTMLSelectElement>('select[aria-label="Gespräch öffnen"]')?.disabled).toBe(true);
    await act(async () => { resolve(reply('Pending question')); });
    expect([...host.querySelectorAll('button')].find((button) => button.textContent === 'Neu')?.disabled).toBe(false);
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
    host.remove();
  }
});
