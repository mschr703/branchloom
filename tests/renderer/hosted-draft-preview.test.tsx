// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HostedDraftPreview } from '../../src/renderer/components/HostedDraftPreview';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import type { ProjectSnapshot } from '../../src/shared/types';

const snapshot = { project: { id: 'one', name: 'Test', path: '/synthetic', createdAt: '' },
  columns: [], cards: [], agents: [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [], workflows: [], notes: [], queue: { state: 'off' } } as ProjectSnapshot;
const working = { member: { id: 'alice', workspaceId: 'ws', role: 'owner' },
  projects: [{ id: 'one', name: 'Hafen', canEditDraft: true }] };

let root: ReturnType<typeof createRoot>;
const share = vi.fn(async (_input: unknown) => 'team-node');
const workspace = vi.fn(async () => working);
const onShared = vi.fn();
const onLocal = vi.fn();
function field(input: HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
function button(title: string) {
  const match = [...document.querySelectorAll('button')].find(item => item.textContent?.trim() === title);
  if (!match) throw new Error('Missing button ' + title);
  return match;
}
const preview = <HostedDraftPreview projectId="one" workspaceId="ws" title="Hafen" body="Ein Anleger"
  onDismiss={() => {}} onShared={onShared} />;

const dialogMethods = Object.getOwnPropertyDescriptors(HTMLDialogElement.prototype);
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    workflowAgentSettings: async () => ({ agentId: 'codex', model: null, effort: null }),
    conversationAgent: async () => ({ settings: { agentId: 'codex' }, workflowId: null, overrideId: null }),
    teamProjectLink: async () => ({ workspaceId: 'ws' }), teamWorkspace: workspace, shareBrainstormFeature: share,
    ideas: async () => [{ id: 'local-idea', title: 'Hafen', body: 'Ein Anleger', projectId: 'one', category: 'idea',
      updatedAt: '2026-01-02T00:00:00Z', turns: [{ role: 'assistant', text: 'Private idea transcript' }] }],
    discussProject: async () => ({ answer: 'Private answer', sources: [{ kind: 'task', sourceId: 'private-id',
      title: 'Local note', snippet: 'Private details', updatedAt: '2026-01-02T00:00:00Z' }],
      index: { projectId: 'one', state: 'ready', indexedAt: '2026-01-02T00:00:00Z' },
      suggestion: { kind: 'canvas', title: 'Hafen', body: 'Ein Anleger', steps: ['Treppen'] } }),
    createWhiteboardNode: onLocal, hostedTeamProject: onLocal,
  });
  // JSDOM does not implement native dialog focus or showModal.
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value() { this.open = true; } },
    close: { configurable: true, value() { this.open = false; } },
  });
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  for (const name of ['showModal', 'close'] as const) {
    const descriptor = dialogMethods[name];
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
  }
  document.body.replaceChildren();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it('previews a copy of a saved idea, supports cancellation and only submits the revised content once', async () => {
  await act(async () => root.render(<IdeasView snapshot={snapshot} workspaceId="ws"
    mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => {}} onOpenWhiteboard={onShared} />));
  await act(async () => button('Fürs Team prüfen').click());
  expect(document.querySelector('dialog')?.textContent).not.toContain('Private idea transcript');
  await act(async () => button('Abbrechen').click());
  expect(document.querySelector('dialog')).toBeNull();
  expect(share).not.toHaveBeenCalled();
  await act(async () => button('Fürs Team prüfen').click());
  const text = document.querySelector<HTMLTextAreaElement>('dialog textarea')!;
  expect(text.value).toBe('Ein Anleger');
  await act(async () => field(text, 'x'.repeat(601)));
  expect(button('Im Team-Whiteboard teilen').disabled).toBe(true);
  await act(async () => field(text, 'Eine Fähre'));
  const save = button('Im Team-Whiteboard teilen');
  await act(async () => { save.click(); save.click(); });
  expect(share).toHaveBeenCalledOnce();
  expect(share).toHaveBeenCalledWith({ projectId: 'one', workspaceId: 'ws', expectedMemberId: 'alice',
    title: 'Hafen', body: 'Eine Fähre', mutationId: expect.any(String) });
  expect(onShared).toHaveBeenCalledWith('team-node');
  expect(onLocal).not.toHaveBeenCalled();
});

it('shares a reviewed chat sketch without its private citations, answer or question', async () => {
  await act(async () => root.render(<ProjectChat snapshot={snapshot} workspaceId="ws"
    onSharedDraft={onShared} onSaveCanvas={onLocal} />));
  await act(async () => field(document.querySelector<HTMLTextAreaElement>('#project-chat-message')!, 'Private question'));
  await act(async () => { document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await act(async () => button('Fürs Team-Whiteboard prüfen').click());
  expect(share).not.toHaveBeenCalled();
  expect(document.querySelector<HTMLTextAreaElement>('dialog textarea')?.value).toBe('Ein Anleger\n- Treppen');
  await act(async () => button('Im Team-Whiteboard teilen').click());
  expect(share).toHaveBeenCalledWith({ projectId: 'one', workspaceId: 'ws', expectedMemberId: 'alice',
    title: 'Hafen', body: 'Ein Anleger\n- Treppen', mutationId: expect.any(String) });
  expect(onShared).toHaveBeenCalledWith('team-node');
  expect(onLocal).not.toHaveBeenCalled();
});

it.each([{ ...working, member: { ...working.member, id: 'other' } },
  { ...working, projects: [{ ...working.projects[0], canEditDraft: false }] },
  { ...working, member: { ...working.member, workspaceId: 'changed' } },
])('refuses a session or scope change after review %#', async (changed) => {
  await act(async () => root.render(preview));
  workspace.mockResolvedValueOnce(changed);
  await act(async () => button('Im Team-Whiteboard teilen').click());
  expect(share).not.toHaveBeenCalled();
  expect(onShared).not.toHaveBeenCalled();
  expect(document.querySelector('[role=alert]')).toBeTruthy();
});

it('retries the same mutation after a lost response and never falls back to local creation', async () => {
  share.mockRejectedValueOnce(new Error('offline'));
  await act(async () => root.render(preview));
  await act(async () => button('Im Team-Whiteboard teilen').click());
  expect(onShared).not.toHaveBeenCalled();
  expect(document.querySelector<HTMLTextAreaElement>('dialog textarea')?.readOnly).toBe(true);
  await act(async () => button('Erneut versuchen').click());
  expect(share.mock.calls[0]).toEqual(share.mock.calls[1]);
  expect(onShared).toHaveBeenCalledOnce();
  expect(onLocal).not.toHaveBeenCalled();
});
