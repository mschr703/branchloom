// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import { IdeaAgentSetup } from '../../src/renderer/components/IdeaAgentSetup';
import type { Idea } from '../../src/shared/ideas';
import type { ProjectSnapshot, WorkflowAgentSettings } from '../../src/shared/types';

const projectId = 'synthetic-project';
const idea: Idea = {
  id: 'idea-one', projectId, title: 'First thought', body: 'Keep this draft', category: 'idea', turns: [],
  cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};
const snapshot = {
  project: { id: projectId, name: 'Synthetic project', path: 'C:\\synthetic', createdAt: '' },
  columns: [{ id: 'todo', projectId, name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [], agents: [{ id: 'codex-one', name: 'Local Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [], workflows: [], notes: [],
  queue: { projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} satisfies ProjectSnapshot;

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

it('points a first user without an enabled Codex profile to agent setup without starting work', async () => {
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const onOpenAgents = vi.fn();
  const onReadyChange = vi.fn();
  const saveWorkflowAgentSettings = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    workflowAgentSettings: vi.fn(async () => ({ agentId: null, model: null, effort: null })),
    saveWorkflowAgentSettings,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<IdeaAgentSetup agents={[]} onReadyChange={onReadyChange} onOpenAgents={onOpenAgents} />); });
    expect(host.textContent).toContain('Lege unter „Agenten“ ein aktives Codex-CLI-Profil an');
    expect(onReadyChange).toHaveBeenCalledWith(false);
    await act(async () => { host.querySelector<HTMLButtonElement>('button')!.click(); });
    expect(onOpenAgents).toHaveBeenCalledOnce();
    expect(saveWorkflowAgentSettings).not.toHaveBeenCalled();
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('keeps an unsent question and blocks model work until a Codex profile is explicitly chosen', async () => {
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  let settings: WorkflowAgentSettings = { agentId: null, model: null, effort: null };
  const saveWorkflowAgentSettings = vi.fn(async (value: WorkflowAgentSettings) => { settings = value; return settings; });
  const discussIdea = vi.fn(async () => ({ reply: 'A possible next step.', suggestedTitle: '', suggestedBody: '', suggestedCategory: null }));
  const saveIdea = vi.fn();
  const convertIdeaToCard = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    ideas: vi.fn(async () => [idea]), workflowAgentSettings: vi.fn(async () => settings),
    saveWorkflowAgentSettings, discussIdea, saveIdea, convertIdeaToCard,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<IdeasView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()}
      onOpenCard={() => undefined} />); });
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.ideas-note-foot button')]
      .find((button) => button.textContent?.includes('Weiterdenken'))!.click(); });
    expect(host.querySelector('.ideas-agent-setup')?.textContent).toContain('fehlt ein aktiver Codex-Workflow-Agent');
    const message = host.querySelector<HTMLTextAreaElement>('.ideas-ask textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(message, 'How should this work?');
      message.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const send = host.querySelector<HTMLButtonElement>('.ideas-ask button[type="submit"]')!;
    expect(send.disabled).toBe(true);
    expect(discussIdea).not.toHaveBeenCalled();
    await act(async () => { host.querySelector<HTMLButtonElement>('.ideas-agent-setup button')!.click(); });
    expect(saveWorkflowAgentSettings).toHaveBeenCalledWith({ agentId: 'codex-one', model: null, effort: null });
    expect(host.querySelector('.ideas-agent-setup')).toBeNull();
    expect(message.value).toBe('How should this work?');
    expect(send.disabled).toBe(false);
    expect(saveIdea).not.toHaveBeenCalled();
    expect(convertIdeaToCard).not.toHaveBeenCalled();
    await act(async () => { send.click(); });
    expect(discussIdea).toHaveBeenCalledOnce();
    expect(message.value).toBe('');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});
