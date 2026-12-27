// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import type { Idea } from '../../src/shared/ideas';
import type { ProjectSnapshot } from '../../src/shared/types';

const projectId = 'synthetic-project';
const ideas: Idea[] = ['First idea', 'Second idea', 'Third idea'].map((title, index) => ({
  id: `idea-${index + 1}`, projectId, title, body: `${title} body`, category: 'idea', turns: [],
  cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
}));
const snapshot = {
  project: { id: projectId, name: 'Synthetic project', path: 'C:\\synthetic', createdAt: '' },
  columns: [{ id: 'todo', projectId, name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [], agents: [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [], workflows: [], notes: [],
  queue: { projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} satisfies ProjectSnapshot;

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

async function setup() {
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const discussIdea = vi.fn();
  const discussIdeaSelection = vi.fn();
  const onOpenWhiteboard = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    ideas: vi.fn(async () => ideas), workflowAgentSettings: vi.fn(async () => ({ agentId: 'codex', model: null, effort: null })),
    previewIdeaSelection: vi.fn(async () => ({ projectId, ideas: ideas.slice(0, 2).map(({ id, title, body, category, updatedAt }) =>
      ({ id, title, body, category, updatedAt })), previewToken: 'a'.repeat(64) })),
    discussIdea, discussIdeaSelection,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(<IdeasView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()}
    onOpenCard={() => undefined} onOpenWhiteboard={onOpenWhiteboard} />); });
  return { host, root, previousApi, discussIdea, discussIdeaSelection, onOpenWhiteboard };
}

async function finish(flow: Awaited<ReturnType<typeof setup>>) {
  await act(async () => { flow.root.unmount(); });
  if (flow.previousApi) Object.defineProperty(window, 'studio', flow.previousApi);
  else Reflect.deleteProperty(window, 'studio');
}

function typeIn(element: HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

it('retains a single idea question when opening another saved note is declined', async () => {
  const flow = await setup();
  try {
    const note = (title: string) => [...flow.host.querySelectorAll<HTMLButtonElement>('.ideas-note-open')]
      .find((button) => button.textContent?.includes(title))!;
    await act(async () => { note('First idea').click(); });
    await act(async () => { [...flow.host.querySelectorAll<HTMLButtonElement>('.ideas-note-foot button')]
      .find((button) => button.textContent?.includes('Weiterdenken'))!.click(); });
    const message = flow.host.querySelector<HTMLTextAreaElement>('.ideas-ask textarea')!;
    await act(async () => { typeIn(message, 'Keep this question'); });
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    await act(async () => { note('Second idea').click(); });
    expect(confirm).toHaveBeenCalledWith('Nicht gespeicherte Änderungen oder eine ungesendete Nachricht verwerfen?');
    expect(flow.host.querySelector<HTMLTextAreaElement>('.ideas-note-field textarea')?.value).toBe('First idea body');
    expect(message.value).toBe('Keep this question');
    expect(flow.discussIdea).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await act(async () => { note('Second idea').click(); });
    expect(flow.host.querySelector<HTMLTextAreaElement>('.ideas-note-field textarea')?.value).toBe('Second idea body');
    expect(flow.host.querySelector<HTMLTextAreaElement>('.ideas-ask textarea')!.value).toBe('');
  } finally { await finish(flow); }
});

it('retains an unsent joint question when changing or clearing the selected sources is declined', async () => {
  const flow = await setup();
  try {
    const select = (title: string) => flow.host.querySelector<HTMLInputElement>(
      `input[aria-label="Idee „${title}“ für gemeinsames Gespräch auswählen"]`)!;
    await act(async () => { select('First idea').click(); select('Second idea').click(); });
    await act(async () => { [...flow.host.querySelectorAll<HTMLButtonElement>('.ideas-selection-discussion button')]
      .find((button) => button.textContent?.includes('Auswahl prüfen'))!.click(); });
    const message = flow.host.querySelector<HTMLTextAreaElement>('.ideas-selection-discussion textarea')!;
    await act(async () => { typeIn(message, 'Compare these two only'); });
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    await act(async () => { select('Third idea').click(); });
    expect(select('Third idea').checked).toBe(false);
    expect(message.value).toBe('Compare these two only');
    await act(async () => { [...flow.host.querySelectorAll<HTMLButtonElement>('.ideas-selection-discussion button')]
      .find((button) => button.textContent?.includes('Auswahl leeren'))!.click(); });
    expect(flow.host.querySelector('.ideas-selection-discussion')).not.toBeNull();
    expect(message.value).toBe('Compare these two only');
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(flow.discussIdeaSelection).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await act(async () => { select('Third idea').click(); });
    expect(select('Third idea').checked).toBe(true);
    expect(flow.host.querySelector<HTMLTextAreaElement>('.ideas-selection-discussion textarea')).toBeNull();
  } finally { await finish(flow); }
});

it('keeps an unsent question when whiteboard navigation is declined', async () => {
  const flow = await setup();
  try {
    await act(async () => { [...flow.host.querySelectorAll<HTMLButtonElement>('.ideas-note-foot button')]
      .find((button) => button.textContent?.includes('Weiterdenken'))!.click(); });
    const message = flow.host.querySelector<HTMLTextAreaElement>('.ideas-ask textarea')!;
    await act(async () => { typeIn(message, 'Keep before the Whiteboard'); });
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    await act(async () => { [...flow.host.querySelectorAll<HTMLButtonElement>('.ideas-note-foot button')]
      .find((button) => button.textContent?.includes('Auf Whiteboard'))!.click(); });
    expect(confirm).toHaveBeenCalledWith('Nicht gespeicherte Änderungen oder eine ungesendete Nachricht verwerfen?');
    expect(message.value).toBe('Keep before the Whiteboard');
    expect(flow.onOpenWhiteboard).not.toHaveBeenCalled();
    expect(flow.discussIdea).not.toHaveBeenCalled();
  } finally { await finish(flow); }
});
