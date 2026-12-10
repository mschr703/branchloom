// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamPlanBundleComposer } from '../../src/renderer/components/TeamPlanBundleComposer';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamWhiteboardSnapshot } from '../../src/shared/team-whiteboard';

const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
afterEach(() => {
  if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
  if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const snapshot = { projectId: 'p', revision: 1,
  nodes: ['a', 'b'].map((id) => ({ id, title: id.toUpperCase(), description: `${id} detail`, revision: 2, planState: 'draft', shape: 'card', reference: null })),
  edges: [{ id: 'edge', sourceId: 'a', targetId: 'b', label: 'Flow', revision: 3, planState: 'draft', cardId: null }],
} as unknown as TeamWhiteboardSnapshot;
const board = { columns: [{ id: 'todo', name: 'To Do' }, { id: 'plan', name: 'Planning' }],
  cards: [{ id: 'existing', columnId: 'todo', title: 'Canonical task' }] } as unknown as CollaborativeTeamBoard;

function setup(canAccept: boolean) {
  const preview = vi.fn().mockImplementation(async (input) => ({ ...input, source: { nodeId: 'a', revision: 2, title: 'A', description: 'a detail', targetColumnId: 'todo',
      ...(input.sourceExistingCardId ? { cardId: input.sourceExistingCardId, cardTitle: 'Canonical task', columnName: 'To Do' } : {}) },
    target: { nodeId: 'b', revision: 2, title: 'B', description: 'b detail', targetColumnId: 'plan' },
    edge: { id: 'edge', revision: 3, sourceId: 'a', targetId: 'b', label: 'Flow' }, previewToken: 'checked' }));
  const submit = vi.fn().mockImplementation(async (input) => ({ request: { requestMutationId: input.mutationId,
    preview: { ...input, source: { cardId: input.sourceExistingCardId },
      target: { cardId: input.targetExistingCardId }, previewToken: input.previewToken } }, repeated: false }));
  const accept = vi.fn().mockImplementation(async (input) => ({ request: { requestMutationId: input.mutationId,
    preview: { ...input, source: { cardId: input.sourceExistingCardId },
      target: { cardId: input.targetExistingCardId }, previewToken: input.previewToken } }, repeated: false }));
  Object.defineProperty(window, 'studio', { configurable: true, value: { previewTeamPlanBundle: preview,
    submitTeamPlanBundle: submit, acceptTeamPlanBundle: accept } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onApplied = vi.fn().mockResolvedValue(undefined);
  const render = async (currentSnapshot = snapshot) => act(async () => root.render(<TeamPlanBundleComposer workspaceId="w" projectId="p" snapshot={currentSnapshot}
    board={board} selectedIds={['a', 'b']} canAccept={canAccept} canPropose={!canAccept} unavailable={false}
    onApplied={onApplied} onPendingChange={vi.fn()} />));
  const choose = async (label: string, value: string) => {
    const select = [...host.querySelectorAll('label')].find((item) => item.textContent?.includes(label))!.querySelector('select')!;
    await act(async () => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); });
  };
  const click = async (name: string) => {
    const button = [...host.querySelectorAll('button')].find((item) => item.textContent?.includes(name))!;
    await act(async () => button.click());
  };
  const cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  return { host, render, choose, click, cleanup, preview, submit, accept, onApplied };
}

it('requires explicit dependency meaning and a server preview before a member can request two cards', async () => {
  const view = setup(false);
  try {
    await view.render();
    await view.choose('Gespeicherte Verbindung', 'edge');
    await view.choose('Spalte für A', 'todo');
    await view.choose('Spalte für B', 'plan');
    expect(view.host.querySelector<HTMLButtonElement>('.team-plan-bundle-preview-action')!.disabled).toBe(true);
    await view.choose('Was soll der Pfeil bedeuten?', 'source-before-target');
    await view.click('Planvorschau prüfen');
    expect(view.preview).toHaveBeenCalledWith(expect.objectContaining({ sourceNodeId: 'a', targetNodeId: 'b', dependency: 'source-before-target' }));
    expect(view.host.textContent).toContain('Revision 2');
    await view.click('Zur Admin-Prüfung einreichen');
    expect(view.submit).toHaveBeenCalledOnce();
    expect(view.accept).not.toHaveBeenCalled();
    expect(view.onApplied).toHaveBeenCalledOnce();
  } finally { await view.cleanup(); }
});

it('uses the same explicit preview for direct admin acceptance', async () => {
  const view = setup(true);
  try {
    await view.render();
    await view.choose('Gespeicherte Verbindung', 'edge');
    await view.choose('Spalte für A', 'todo');
    await view.choose('Spalte für B', 'plan');
    await view.choose('Was soll der Pfeil bedeuten?', 'none');
    await view.click('Planvorschau prüfen');
    expect(view.host.textContent).toContain('keine Aufgabenabhängigkeit');
    await view.click('Beide Aufgaben übernehmen');
    expect(view.accept).toHaveBeenCalledWith(expect.objectContaining({ dependency: 'none', previewToken: 'checked' }));
    expect(view.submit).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('hides an old preview when a selected source revision changes', async () => {
  const view = setup(false);
  try {
    await view.render();
    await view.choose('Gespeicherte Verbindung', 'edge');
    await view.choose('Spalte für A', 'todo');
    await view.choose('Spalte für B', 'plan');
    await view.choose('Was soll der Pfeil bedeuten?', 'source-before-target');
    await view.click('Planvorschau prüfen');
    expect(view.host.textContent).toContain('Zur Admin-Prüfung einreichen');
    await view.render({ ...snapshot, nodes: snapshot.nodes.map((node) => node.id === 'a' ? { ...node, revision: 3 } : node) });
    expect(view.host.textContent).not.toContain('Zur Admin-Prüfung einreichen');
    expect(view.submit).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('previews a canonical existing card without changing its content or choosing a dependency', async () => {
  const view = setup(false);
  try {
    await view.render();
    await view.choose('Gespeicherte Verbindung', 'edge');
    await view.choose('Aufgabe für A', 'existing');
    await view.choose('Spalte für B', 'plan');
    await view.choose('Was soll der Pfeil bedeuten?', 'none');
    await view.click('Planvorschau prüfen');
    expect(view.preview).toHaveBeenCalledWith(expect.objectContaining({ sourceExistingCardId: 'existing',
      sourceColumnId: 'todo', dependency: 'none' }));
    expect(view.host.textContent).toContain('Vorhandene Karte existing');
    expect(view.host.textContent).toContain('Canonical task');
    expect(view.host.textContent).toContain('Neue Board-Karte');
    await view.click('Zur Admin-Prüfung einreichen');
    expect(view.submit).toHaveBeenCalledWith(expect.objectContaining({ sourceExistingCardId: 'existing',
      previewToken: 'checked' }));
    expect(view.accept).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});
