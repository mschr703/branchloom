// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TaskDraftAssistant } from '../../src/renderer/components/TaskDraftAssistant';
import type { ProjectSnapshot, WorkflowAgentSettings } from '../../src/shared/types';

const snapshot = {
  project: { id: 'synthetic-project', name: 'Synthetic project', path: 'C:\\synthetic', createdAt: '' },
  columns: [{ id: 'todo', projectId: 'synthetic-project', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [], agents: [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [], workflows: [], notes: [],
  queue: { projectId: 'synthetic-project', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} satisfies ProjectSnapshot;

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

it('keeps task-clarification text while an existing Codex profile is deliberately selected', async () => {
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  let settings: WorkflowAgentSettings = { agentId: null, model: null, effort: null };
  const saveWorkflowAgentSettings = vi.fn(async (value: WorkflowAgentSettings) => { settings = value; return settings; });
  const discussTaskDraft = vi.fn(async () => ({ reply: 'A draft scope.', ready: false,
    specTitle: '', specDescription: '', questions: [] }));
  const createCard = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    workflowAgentSettings: vi.fn(async () => settings), saveWorkflowAgentSettings, discussTaskDraft, createCard,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TaskDraftAssistant snapshot={snapshot}
      mutate={async <T,>(action: () => Promise<T>) => action()} onClose={() => undefined} onCreated={() => undefined} />); });
    const message = host.querySelector<HTMLTextAreaElement>('.task-draft-ask textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(message, 'Explain the review flow');
      message.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const discuss = host.querySelector<HTMLButtonElement>('.task-draft-ask button')!;
    expect(host.querySelector('.ideas-agent-setup')?.textContent).toContain('Für die Aufgabenklärung');
    expect(discuss.disabled).toBe(true);
    expect(discussTaskDraft).not.toHaveBeenCalled();
    await act(async () => { host.querySelector<HTMLButtonElement>('.ideas-agent-setup button')!.click(); });
    expect(saveWorkflowAgentSettings).toHaveBeenCalledWith({ agentId: 'codex', model: null, effort: null });
    expect(message.value).toBe('Explain the review flow');
    expect(discuss.disabled).toBe(false);
    expect(createCard).not.toHaveBeenCalled();
    await act(async () => { discuss.click(); });
    expect(discussTaskDraft).toHaveBeenCalledWith({ projectId: 'synthetic-project', turns: [
      { role: 'user', text: 'Explain the review flow' },
    ] });
    expect(createCard).not.toHaveBeenCalled();
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});
