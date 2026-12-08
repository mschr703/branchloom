// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectSnapshot, WhiteboardNode, WhiteboardSnapshot } from '../../src/shared/types';

vi.mock('@xyflow/react', async () => {
  const React = await import('react');
  return {
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
    MarkerType: { ArrowClosed: 'arrowclosed' }, SelectionMode: { Partial: 'partial' },
    useNodesState: (initial: unknown[]) => { const [nodes, setNodes] = React.useState(initial); return [nodes, setNodes, () => undefined]; },
    ReactFlow: ({ children, nodes, onInit, onNodeClick, onSelectionChange, selectionOnDrag }: {
      children: React.ReactNode; nodes: Array<{ id: string; className?: string }>;
      onInit: (api: unknown) => void; onNodeClick?: (event: unknown, node: { id: string }) => void;
      onSelectionChange: (selection: { nodes: Array<{ id: string }> }) => void; selectionOnDrag: boolean;
    }) => {
      React.useEffect(() => { onInit({ fitView: () => Promise.resolve(true), screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }) }); }, [onInit]);
      return <div className="react-flow">{selectionOnDrag ? <button onClick={() => onSelectionChange({ nodes: nodes.filter((node) => !node.id.startsWith('whiteboard-section:')) })}>Select saved items</button> : null}
        {nodes.map((node) => <button type="button" key={node.id} data-node-id={node.id} className={node.className} onClick={(event) => onNodeClick?.(event, node)} />)}{children}</div>;
    },
    NodeResizer: () => null, Background: () => null, Controls: () => null, MiniMap: () => null,
    ViewportPortal: ({ children }: { children: React.ReactNode }) => children,
  };
});

import { WhiteboardView } from '../../src/renderer/components/WhiteboardView';

const snapshot = { project: { id: 'p', name: 'Sample' }, cards: [], columns: [{ id: 'todo', name: 'To Do', autoStart: false }], queue: { state: 'idle' } } as unknown as ProjectSnapshot;
const makeNode = (patch: Partial<WhiteboardNode> = {}): WhiteboardNode => ({ id: 'n1', projectId: 'p', title: 'Plan the review', description: 'Check the source', x: 120, y: 120,
  width: null, height: null, shape: 'note', reference: null, materialUrl: null, planState: 'draft', sectionId: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', ...patch });

const setText = (element: HTMLTextAreaElement | HTMLInputElement, value: string) => {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
};

describe('Whiteboard planning surface', () => {
  it('starts on an editable blank canvas and keeps a captured thought as a draft until approval', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    let board: WhiteboardSnapshot = { nodes: [], edges: [], sections: [] };
    const createWhiteboardNode = vi.fn(async (input: Partial<WhiteboardNode>) => { const node = makeNode({ title: input.title, description: input.description }); board = { ...board, nodes: [node] }; return node; });
    const acceptWhiteboardNodeDraft = vi.fn(async () => { const node = makeNode({ planState: 'accepted', updatedAt: '2026-01-01T00:00:01.000Z' }); board = { ...board, nodes: [node] }; return node; });
    const previewRepoMap = vi.fn(async () => ({ nodes: [], edges: [] }));
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => board), whiteboardFreeLines: vi.fn(async () => []),
      previewRepoMap, createWhiteboardNode, acceptWhiteboardNodeDraft } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes(label));
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      expect(host.textContent).toContain('Hier beginnt der Plan');
      expect(host.textContent).not.toContain('Vorschau aus Git');
      expect(previewRepoMap).not.toHaveBeenCalled();
      await act(async () => { button('Notiz beginnen')!.click(); });
      const thought = host.querySelector<HTMLTextAreaElement>('.wb-inspector textarea[maxlength="2121"]')!;
      await act(async () => { setText(thought, 'Plan the review\nCheck the source'); });
      expect(host.querySelector('[data-node-id="whiteboard-unsaved-draft"]')).not.toBeNull();
      expect(createWhiteboardNode).not.toHaveBeenCalled();
      await act(async () => { button('Entwurf speichern')!.click(); });
      expect(createWhiteboardNode).toHaveBeenCalledWith(expect.objectContaining({ title: 'Plan the review', description: 'Check the source', shape: 'note', planState: 'draft' }));
      expect(host.textContent).toContain('noch kein freigegebener Plankontext');
      await act(async () => { button('In Plan übernehmen')!.click(); });
      expect(acceptWhiteboardNodeDraft).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p', nodeId: 'n1' }));
      expect(previewRepoMap).not.toHaveBeenCalled();
      await act(async () => { button('Git-Struktur ansehen')!.click(); });
      expect(previewRepoMap).toHaveBeenCalledOnce();
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('stages a web source without loading it and opens the saved URL only on request', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    let board: WhiteboardSnapshot = { nodes: [], edges: [], sections: [] };
    const createWhiteboardNode = vi.fn(async (input: Partial<WhiteboardNode>) => { const node = makeNode({ title: input.title, description: input.description,
      shape: 'document', materialUrl: input.materialUrl }); board = { ...board, nodes: [node] }; return node; });
    const openWhiteboardMaterialUrl = vi.fn(async () => undefined);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('A URL card must not fetch automatically.'));
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => board), whiteboardFreeLines: vi.fn(async () => []),
      previewRepoMap: vi.fn(async () => ({ nodes: [], edges: [] })), createWhiteboardNode, openWhiteboardMaterialUrl } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes(label));
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      await act(async () => { button('Weblink')!.click(); });
      const url = host.querySelector<HTMLInputElement>('.wb-inspector input[type="url"]')!;
      await act(async () => { setText(url, 'https://example.org/planning'); });
      expect(host.querySelector<HTMLInputElement>('.wb-inspector input[maxlength="120"]')?.value).toBe('example.org');
      expect(fetchSpy).not.toHaveBeenCalled();
      await act(async () => { button('Entwurf speichern')!.click(); });
      expect(createWhiteboardNode).toHaveBeenCalledWith(expect.objectContaining({ materialUrl: 'https://example.org/planning', planState: 'draft' }));
      expect(openWhiteboardMaterialUrl).not.toHaveBeenCalled();
      await act(async () => { button('Link im Standardbrowser öffnen')!.click(); });
      expect(openWhiteboardMaterialUrl).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n1' });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      await act(async () => { root.unmount(); });
      fetchSpy.mockRestore();
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('creates a named planning section and assigns a new note to its persistent group', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    let board: WhiteboardSnapshot = { nodes: [], edges: [], sections: [] };
    const section = { id: 's1', projectId: 'p', title: 'Neuer Bereich', x: 200, y: 120, width: 340, height: 400,
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
    const createWhiteboardSection = vi.fn(async () => { board = { ...board, sections: [section] }; return section; });
    const createWhiteboardNode = vi.fn(async (input: Partial<WhiteboardNode>) => { const node = makeNode({ title: input.title, sectionId: input.sectionId }); board = { ...board, nodes: [node] }; return node; });
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => board), whiteboardFreeLines: vi.fn(async () => []),
      previewRepoMap: vi.fn(async () => ({ nodes: [], edges: [] })), createWhiteboardSection, createWhiteboardNode } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === label);
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      await act(async () => { button('Bereich')!.click(); });
      expect(createWhiteboardSection).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p', title: 'Neuer Bereich' }));
      expect(host.querySelector('[data-node-id="whiteboard-section:s1"]')).not.toBeNull();
      expect(host.textContent).toContain('Gruppiert Elemente auf der Fläche');
      await act(async () => { button('Notiz')!.click(); });
      const thought = host.querySelector<HTMLTextAreaElement>('.wb-inspector textarea[maxlength="2121"]')!;
      await act(async () => { setText(thought, 'A first thought'); });
      await act(async () => { button('Entwurf speichern')!.click(); });
      expect(createWhiteboardNode).toHaveBeenCalledWith(expect.objectContaining({ title: 'A first thought', sectionId: 's1', planState: 'draft' }));
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis as object, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('turns an explicitly chosen work-step box into one Board card', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const box = makeNode({ shape: 'step', title: 'Build login view', planState: 'accepted' });
    const board: WhiteboardSnapshot = { nodes: [box], edges: [], sections: [] };
    const promoteWhiteboardNodeToCard = vi.fn(async () => ({ id: 'card-1', title: box.title }));
    const onOpenCard = vi.fn();
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => board), whiteboardFreeLines: vi.fn(async () => []),
      promoteWhiteboardNodeToCard } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes(label));
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={onOpenCard} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click(); });
      expect(button('Als Aufgabe ins Board')).toBeDefined();
      await act(async () => { button('Als Aufgabe ins Board')!.click(); });
      expect(promoteWhiteboardNodeToCard).not.toHaveBeenCalled();
      await act(async () => { button('Aufgabe anlegen')!.click(); });
      expect(promoteWhiteboardNodeToCard).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n1', columnId: 'todo', expectedUpdatedAt: box.updatedAt });
      expect(onOpenCard).toHaveBeenCalledWith('card-1');
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('promotes an idea-origin note only after its saved Whiteboard draft is accepted', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const ideaNote = makeNode({ title: 'Review onboarding', description: 'Imported from the ideas room',
      reference: { kind: 'idea', ideaId: 'idea-1' }, sourceIdeaId: 'idea-1', shape: 'note', planState: 'draft' });
    let board: WhiteboardSnapshot = { nodes: [ideaNote], edges: [], sections: [] };
    const acceptWhiteboardNodeDraft = vi.fn(async () => {
      const accepted = { ...ideaNote, planState: 'accepted' as const, updatedAt: '2026-01-01T00:00:01.000Z' };
      board = { ...board, nodes: [accepted] };
      return accepted;
    });
    const promoteWhiteboardNodeToCard = vi.fn(async () => ({ id: 'card-1', title: ideaNote.title }));
    const onOpenCard = vi.fn();
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => board),
      whiteboardFreeLines: vi.fn(async () => []), acceptWhiteboardNodeDraft, promoteWhiteboardNodeToCard } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes(label));
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={onOpenCard} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click(); });
      expect(host.textContent).toContain('Ursprung: Idee aus dem Ideenraum');
      expect(host.querySelector('.wb-inspector select option[value="none"]')).toBeNull();
      expect(button('Als Aufgabe ins Board')).toBeUndefined();
      expect(promoteWhiteboardNodeToCard).not.toHaveBeenCalled();
      await act(async () => { button('In Plan übernehmen')!.click(); });
      expect(acceptWhiteboardNodeDraft).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n1', expectedUpdatedAt: ideaNote.updatedAt });
      expect(button('Als Aufgabe ins Board')).toBeDefined();
      await act(async () => { button('Als Aufgabe ins Board')!.click(); });
      expect(promoteWhiteboardNodeToCard).not.toHaveBeenCalled();
      await act(async () => { button('Aufgabe anlegen')!.click(); });
      expect(promoteWhiteboardNodeToCard).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n1', columnId: 'todo', expectedUpdatedAt: '2026-01-01T00:00:01.000Z' });
      expect(onOpenCard).toHaveBeenCalledWith('card-1');
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('keeps the original idea reachable after a Whiteboard item becomes a Board card', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const linked = makeNode({ shape: 'card', title: 'Build login view', reference: { kind: 'card', cardId: 'card-1' }, sourceIdeaId: 'idea-1', planState: 'accepted' });
    const onOpenIdea = vi.fn();
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => ({ nodes: [linked], edges: [], sections: [] })), whiteboardFreeLines: vi.fn(async () => []) } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} onOpenIdea={onOpenIdea} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click(); });
      expect(host.textContent).toContain('mit Board-Karte verbunden');
      expect(host.querySelector('.wb-inspector select option[value="none"]')).toBeNull();
      const source = [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes('Ursprung im Ideenraum öffnen'));
      expect(source).toBeDefined();
      await act(async () => { source!.click(); });
      expect(onOpenIdea).toHaveBeenCalledWith('idea-1');
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });
});
