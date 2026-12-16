// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import type { Idea } from '../../src/shared/ideas';
import type { ProjectSnapshot } from '../../src/shared/types';

const conversationAgent = async () => ({ settings: { agentId: null }, workflowId: null, overrideId: null });

const snapshot = {
  project: { id: 'project-one', name: 'Synthetic project', path: 'C:\\synthetic', createdAt: '' },
  columns: [{ id: 'todo', projectId: 'project-one', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [], agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'project-one', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} satisfies ProjectSnapshot;
const saved: Idea = {
  id: 'idea-one', projectId: 'project-one', title: 'Source note', body: 'Plan the first screen',
  category: 'idea', turns: [], cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

it('opens a saved source note from the whiteboard without changing it', async () => {
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const ideas = vi.fn(async () => [saved]);
  const saveIdea = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: { conversationAgent, ideas, saveIdea } });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1; });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onIdeaOpened = vi.fn();
  try {
    await act(async () => { root.render(<IdeasView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()}
      onOpenCard={() => undefined} openIdeaId={saved.id} onIdeaOpened={onIdeaOpened} />); });
    expect(host.querySelector<HTMLTextAreaElement>('.ideas-note-field textarea')?.value).toBe(saved.body);
    expect(host.textContent).toContain('Notiz bearbeiten');
    expect(onIdeaOpened).toHaveBeenCalledOnce();
    expect(saveIdea).not.toHaveBeenCalled();
    await act(async () => { root.render(<IdeasView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()}
      onOpenCard={() => undefined} openIdeaId={null} onIdeaOpened={onIdeaOpened} />); });
    expect(host.querySelector<HTMLTextAreaElement>('.ideas-note-field textarea')?.value).toBe(saved.body);
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('opens a card source in Verarbeitet with its original text locked', async () => {
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const processed = { ...saved, cardId: 'card-one' };
  const saveIdea = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: { conversationAgent, ideas: vi.fn(async () => [processed]), saveIdea } });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1; });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<IdeasView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()}
      onOpenCard={() => undefined} openIdeaId={processed.id} />); });
    expect(host.querySelector<HTMLButtonElement>('.ideas-stage-filter button[aria-current="true"]')?.textContent).toContain('Verarbeitet');
    expect(host.querySelector<HTMLTextAreaElement>('.ideas-note-field textarea')?.value).toBe(processed.body);
    expect(host.querySelector<HTMLTextAreaElement>('.ideas-note-field textarea')?.disabled).toBe(true);
    expect(host.querySelector('.ideas-note-open strong')?.textContent).toBe(processed.title);
    expect(saveIdea).not.toHaveBeenCalled();
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('rejects a stale or foreign source id without saving anything', async () => {
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const saveIdea = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: { conversationAgent, ideas: vi.fn(async () => [{ ...saved, projectId: 'other-project' }]), saveIdea } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onIdeaOpened = vi.fn();
  try {
    await act(async () => { root.render(<IdeasView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()}
      onOpenCard={() => undefined} openIdeaId={saved.id} onIdeaOpened={onIdeaOpened} />); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('nicht mehr vorhanden');
    expect(host.querySelector<HTMLTextAreaElement>('.ideas-note-field textarea')?.value).toBe('');
    expect(onIdeaOpened).toHaveBeenCalledOnce();
    expect(saveIdea).not.toHaveBeenCalled();
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('preserves the source loading error instead of misreporting a missing note', async () => {
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  Object.defineProperty(window, 'studio', { configurable: true, value: { conversationAgent, ideas: vi.fn(async () => { throw new Error('Storage unavailable'); }) } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onIdeaOpened = vi.fn();
  try {
    await act(async () => { root.render(<IdeasView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()}
      onOpenCard={() => undefined} openIdeaId={saved.id} onIdeaOpened={onIdeaOpened} />); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Storage unavailable');
    expect(host.querySelector('[role="alert"]')?.textContent).not.toContain('nicht mehr vorhanden');
    expect(onIdeaOpened).toHaveBeenCalledOnce();
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});
