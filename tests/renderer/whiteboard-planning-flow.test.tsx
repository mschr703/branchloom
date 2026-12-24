// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Node, OnNodesChange } from '@xyflow/react';
import type { WhiteboardSectionData } from '../../src/renderer/components/WhiteboardSectionLayer';
import type { ProjectSnapshot, WhiteboardEdge, WhiteboardNode, WhiteboardSection, WhiteboardSnapshot } from '../../src/shared/types';

const mockFitView = vi.hoisted(() => vi.fn(async () => true));
const mockResizeCallbacks = vi.hoisted(() => ({
  shouldResize: null as null | ((event: unknown, params: { x: number; y: number; width: number; height: number }) => boolean),
  onResizeEnd: null as null | ((event: unknown, params: { x: number; y: number; width: number; height: number }) => void),
}));

type FlowNode = Pick<Node, 'id' | 'position' | 'className' | 'style' | 'selected' | 'dragHandle'> &
  ({ type: 'whiteboardSection'; data: WhiteboardSectionData } | { type?: undefined; data: { label?: React.ReactNode } });

vi.mock('@xyflow/react', async (importOriginal) => {
  const React = await import('react');
  const { NodeChangeset, useNodesState } = await importOriginal<typeof import('@xyflow/react')>();
  return {
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
    MarkerType: { ArrowClosed: 'arrowclosed' }, SelectionMode: { Partial: 'partial' },
    useNodesState, NodeChangeset, useNodesStore: () => '', useViewportStore: () => '',
    ReactFlow: ({ children, nodes, nodeTypes, edges, onInit, onConnect, onConnectEnd, onNodeClick, onEdgeClick, onNodesChange, onNodeDrag, onNodeDragStop, onPaneClick, onSelectionChange, selectionOnDrag }: {
      children: React.ReactNode; nodes: FlowNode[]; onNodesChange: OnNodesChange;
      nodeTypes: { whiteboardSection: React.ComponentType<{ data: WhiteboardSectionData; selected: boolean }> };
      edges?: Array<{ id: string }>; onInit: (api: unknown) => void; onNodeClick?: (event: unknown, node: { id: string }) => void;
      onEdgeClick?: (event: unknown, edge: { id: string }) => void;
      onConnect?: (link: unknown) => void; onConnectEnd?: (event: React.MouseEvent, state: unknown) => void;
      onNodeDrag?: (event: unknown, node: FlowNode) => void; onNodeDragStop?: (event: unknown, node: FlowNode) => void;
      onPaneClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
      onSelectionChange: (selection: { nodes: Array<{ id: string }> }) => void; selectionOnDrag: boolean;
    }) => {
      React.useEffect(() => { onInit({ fitView: mockFitView, screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }) }); }, [onInit]);
      const Section = nodeTypes.whiteboardSection;
      const drag = (event: React.DragEvent, node: FlowNode, dragging: boolean) => {
        if (node.dragHandle && !(event.target as Element).closest(node.dragHandle)) return;
        const position = { x: event.clientX, y: event.clientY };
        onNodesChange(new NodeChangeset<Node>([{ id: node.id, type: 'position', position, dragging }]));
        (dragging ? onNodeDrag : onNodeDragStop)?.(event.nativeEvent, { ...node, position });
      };
      return <div className="react-flow"><button type="button" data-testid="empty-pane" onClick={onPaneClick}>Empty canvas</button>{selectionOnDrag ? <button onClick={() => onSelectionChange({ nodes: nodes.filter((node) => !node.id.startsWith('whiteboard-section:')) })}>Select saved items</button> : null}
        {nodes.map((node) => <div key={node.id} className={node.className} data-x={node.position.x} data-y={node.position.y} data-width={node.style?.width} data-height={node.style?.height}
          onDrag={event => drag(event, node, true)} onDragEnd={event => drag(event, node, false)}>
          <button type="button" data-node-id={node.id} onClick={(event) => onNodeClick?.(event, node)} onDoubleClick={(event) => onNodeDragStop?.(event, { ...node, position: { x: 340, y: 180 } })} aria-label={`Select ${node.id}`} />
          {node.type === 'whiteboardSection' ? <Section data={node.data} selected={!!node.selected} /> : node.data.label}
        </div>)}
        {onConnect && <button type="button" data-testid="drag-link" onClick={() => onConnect({ source: 'n1', target: 'n2' })} />}
        {onConnectEnd && <button type="button" className="react-flow__node" data-id="n2" data-testid="drag-box"
          onClick={event => onConnectEnd(event, { fromNode: { id: 'n1' }, fromHandle: { type: 'source' }, isValid: false })} />}
        {edges?.map((edge) => <button key={edge.id} type="button" data-edge-id={edge.id} onClick={(event) => onEdgeClick?.(event, edge)} />)}{children}</div>;
    },
    NodeResizer: ({ isVisible, shouldResize, onResizeEnd }: { isVisible: boolean; shouldResize: typeof mockResizeCallbacks.shouldResize;
      onResizeEnd: typeof mockResizeCallbacks.onResizeEnd }) => {
      if (isVisible) { mockResizeCallbacks.shouldResize = shouldResize; mockResizeCallbacks.onResizeEnd = onResizeEnd; }
      return null;
    }, Background: () => null, Controls: ({ children }: { children?: React.ReactNode }) => children ?? null, MiniMap: () => null,
    ViewportPortal: ({ children }: { children: React.ReactNode }) => children,
  };
});

import { WHITEBOARD_STEP_CONFLICT } from '../../src/shared/whiteboard-history';
import { whiteboardFocus } from '../../src/renderer/components/WhiteboardShortcuts';
import { WhiteboardView } from '../../src/renderer/components/WhiteboardView';

const snapshot = { project: { id: 'p', name: 'Sample' }, cards: [], columns: [{ id: 'todo', name: 'To Do', autoStart: false }], queue: { state: 'off' } } as unknown as ProjectSnapshot;
const makeNode = (patch: Partial<WhiteboardNode> = {}): WhiteboardNode => ({ id: 'n1', projectId: 'p', title: 'Plan the review', description: 'Check the source', x: 120, y: 120,
  width: null, height: null, shape: 'note', reference: null, materialUrl: null, planState: 'draft', sectionId: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', ...patch });

const setText = (element: HTMLTextAreaElement | HTMLInputElement, value: string) => {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
};
const settleAutosave = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 720)); }); };

describe('Whiteboard planning surface', () => {
  it('settles autosave after linking a draft note to a canonical card title', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const card = { id: 'card-1', title: 'Board task', columnId: 'todo', projectId: 'p' };
    const linkedSnapshot = { ...snapshot, cards: [card] } as ProjectSnapshot;
    let saved = makeNode({ title: 'Quiet welcome screen', description: '' });
    const updateWhiteboardNode = vi.fn(async () => {
      saved = { ...saved, title: card.title, description: 'Quiet welcome screen',
        reference: { kind: 'card', cardId: card.id }, updatedAt: '2026-01-01T00:00:01.000Z' };
      return saved;
    });
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      whiteboard: vi.fn(async () => ({ nodes: [saved], edges: [], sections: [] })),
      whiteboardFreeLines: vi.fn(async () => []), updateWhiteboardNode,
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={linkedSnapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click(); });
      const select = (name: string) => [...host.querySelectorAll<HTMLLabelElement>('.wb-inspector label')]
        .find((item) => item.textContent?.startsWith(name))!.querySelector('select')!;
      await act(async () => { const field = select('Verknüpfung'); field.value = 'card'; field.dispatchEvent(new Event('change', { bubbles: true })); });
      await act(async () => { const field = select('Karte'); field.value = card.id; field.dispatchEvent(new Event('change', { bubbles: true })); });
      await settleAutosave();
      expect(updateWhiteboardNode).toHaveBeenCalledTimes(1);
      expect(host.querySelector('.wb-inspector')?.textContent).toContain('Alle Änderungen gespeichert');
      expect(host.querySelector('.wb-linked-task')?.textContent).toContain('Quiet welcome screen');
      await settleAutosave();
      expect(updateWhiteboardNode).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('rejects invalid direct-resize geometry without showing an unsavable draft', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const saved = makeNode({ width: 320, height: 160 });
    const updateWhiteboardNode = vi.fn(async () => saved);
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => ({ nodes: [saved], edges: [], sections: [] })),
      whiteboardFreeLines: vi.fn(async () => []), updateWhiteboardNode } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click(); });
      const invalid = { x: 120, y: 120, width: -92, height: -44 };
      expect(mockResizeCallbacks.shouldResize?.(null, invalid)).toBe(false);
      await act(async () => { mockResizeCallbacks.onResizeEnd?.(null, invalid); await Promise.resolve(); });
      const sizeInputs = [...host.querySelectorAll<HTMLInputElement>('.wb-inspector [role="group"][aria-label="Boxgröße"] input')];
      expect(sizeInputs.map((input) => input.value)).toEqual(['320', '160']);
      expect(host.querySelector<HTMLElement>('[data-node-id="n1"]')?.parentElement?.dataset).toMatchObject({ width: '320', height: '160' });
      expect(host.querySelector('.wb-inspector')?.textContent).not.toContain('Größe und Position übernehmen');
      expect(updateWhiteboardNode).not.toHaveBeenCalled();
    } finally {
      mockResizeCallbacks.shouldResize = null; mockResizeCallbacks.onResizeEnd = null;
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('keeps every form available through the compact property field without saving a change on selection', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    let board: WhiteboardSnapshot = { nodes: [makeNode()], edges: [], sections: [] };
    const updateWhiteboardNode = vi.fn(async (input: Partial<WhiteboardNode>) => {
      const saved = makeNode({ ...board.nodes[0], shape: input.shape, updatedAt: '2026-01-01T00:00:01.000Z' });
      board = { ...board, nodes: [saved] }; return saved;
    });
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => board), whiteboardFreeLines: vi.fn(async () => []),
      previewRepoMap: vi.fn(async () => ({ nodes: [], edges: [] })), updateWhiteboardNode } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click(); });
      const shape = host.querySelector<HTMLSelectElement>('.wb-inspector select[data-wb-field="shape"]')!;
      expect(shape.closest('label')?.textContent).toContain('Form');
      expect([...shape.options].map((option) => option.value)).toEqual(['card', 'step', 'decision', 'terminator', 'document', 'data', 'note', 'text']);
      expect(shape.value).toBe('note');
      await act(async () => { shape.value = 'decision'; shape.dispatchEvent(new Event('change', { bubbles: true })); });
      expect(host.querySelector<HTMLSelectElement>('.wb-inspector select[data-wb-field="shape"]')?.value).toBe('decision');
      expect(updateWhiteboardNode).not.toHaveBeenCalled();
      await settleAutosave();
      expect(updateWhiteboardNode).toHaveBeenCalledWith(expect.objectContaining({ id: 'n1', shape: 'decision' }));
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-testid="empty-pane"]')!.click(); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Notiz hinzufügen"]')!.click(); });
      const newShape = host.querySelector<HTMLSelectElement>('.wb-inspector select[data-wb-field="shape"]')!;
      expect(newShape.value).toBe('note');
      await act(async () => { newShape.value = 'step'; newShape.dispatchEvent(new Event('change', { bubbles: true })); });
      expect(host.querySelector<HTMLSelectElement>('.wb-inspector select[data-wb-field="shape"]')?.value).toBe('step');
      expect(updateWhiteboardNode).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('keeps a visual connection explanatory until its dependency preview is confirmed', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const source = makeNode({ id: 'source', title: 'Source box', reference: { kind: 'card', cardId: 'source-card' }, planState: 'accepted' });
    const target = makeNode({ id: 'target', title: 'Target box', reference: { kind: 'card', cardId: 'target-card' }, planState: 'accepted' });
    const edge: WhiteboardEdge = { id: 'edge-1', projectId: 'p', sourceId: source.id, targetId: target.id, label: '', lineStyle: 'solid',
      endMarker: 'arrow', planState: 'accepted', createdAt: source.createdAt, updatedAt: source.updatedAt, cardId: null };
    let board: WhiteboardSnapshot = { nodes: [source, target], edges: [edge], sections: [] };
    const previewWhiteboardEdgeDependency = vi.fn(async () => ({ projectId: 'p', edgeId: edge.id, edgeUpdatedAt: edge.updatedAt,
      direction: 'source-before-target' as const, sourceCardId: 'source-card', sourceTitle: 'Real source card',
      targetCardId: 'target-card', targetTitle: 'Real target card', childCardId: 'target-card', prerequisiteCardId: 'source-card', previewToken: 'reviewed-edge' }));
    const confirmWhiteboardEdgeDependency = vi.fn(async () => {
      board = { ...board, edges: [{ ...edge, runDependency: { childCardId: 'target-card', prerequisiteCardId: 'source-card' } }] };
      return board.edges[0];
    });
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => board),
      whiteboardFreeLines: vi.fn(async () => []), previewWhiteboardEdgeDependency, confirmWhiteboardEdgeDependency } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes(label));
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-edge-id="edge-1"]')!.click(); });
      expect(host.querySelector('.wb-inspector')?.textContent).toContain('beeinflusst keinen Agentenstart');
      expect(button('Startabhängigkeit bestätigen')).toBeUndefined();
      expect(confirmWhiteboardEdgeDependency).not.toHaveBeenCalled();
      await act(async () => { button('Startabhängigkeit prüfen')!.click(); });
      expect(previewWhiteboardEdgeDependency).toHaveBeenCalledWith({ projectId: 'p', edgeId: 'edge-1', direction: 'source-before-target' });
      expect(host.querySelector('[aria-label="Startabhängigkeit übernehmen"]')?.textContent).toContain('Real source card → Real target card');
      expect(confirmWhiteboardEdgeDependency).not.toHaveBeenCalled();
      await act(async () => { button('Startabhängigkeit bestätigen')!.click(); });
      expect(confirmWhiteboardEdgeDependency).toHaveBeenCalledWith({ projectId: 'p', edgeId: 'edge-1', direction: 'source-before-target', previewToken: 'reviewed-edge' });
      expect(host.querySelector('.wb-inspector')?.textContent).toContain('Bestätigte Startabhängigkeit');
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('selects and centers the requested plan box opened from a card', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const board: WhiteboardSnapshot = { nodes: [makeNode(), makeNode({ id: 'target', title: 'Linked task plan', x: 2400 })], edges: [], sections: [] };
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => board),
      whiteboardFreeLines: vi.fn(async () => []), previewRepoMap: vi.fn(async () => ({ nodes: [], edges: [] })) } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mockFitView.mockClear();
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()}
        onOpenCard={() => undefined} openNodeId="target" />); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
      expect(mockFitView).toHaveBeenCalledWith(expect.objectContaining({ nodes: [{ id: 'target' }], padding: whiteboardFocus.padding }));
      expect(host.querySelector('.wb-inspector')?.textContent).toContain('Linked task plan');
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('keeps dragged position and edited size visible until the geometry draft is discarded', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const board: WhiteboardSnapshot = { nodes: [makeNode()], edges: [], sections: [] };
    const updateWhiteboardNode = vi.fn(async () => undefined);
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => board), whiteboardFreeLines: vi.fn(async () => []),
      previewRepoMap: vi.fn(async () => ({ nodes: [], edges: [] })), updateWhiteboardNode } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const box = () => host.querySelector<HTMLElement>('[data-node-id="n1"]')!.parentElement!;
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click(); });
      expect(box().dataset.x).toBe('120');
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
      expect(box().dataset.x).toBe('340');
      expect(box().dataset.y).toBe('180');
      expect(updateWhiteboardNode).not.toHaveBeenCalled();
      await act(async () => { setText(host.querySelector<HTMLInputElement>('.wb-size-fields input')!, '320'); });
      expect(box().dataset.width).toBe('320');
      expect(updateWhiteboardNode).not.toHaveBeenCalled();
      await act(async () => { host.querySelector<HTMLButtonElement>('.wb-move-draft .text-button')!.click(); });
      expect(box().dataset.x).toBe('120');
      expect(box().dataset.y).toBe('120');
      expect(box().dataset.width).toBeUndefined();
      expect(updateWhiteboardNode).not.toHaveBeenCalled();
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('automatically persists a finished move and resize', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    let board: WhiteboardSnapshot = { nodes: [makeNode()], edges: [], sections: [] };
    let revision = 1;
    const updateWhiteboardNode = vi.fn(async (input: Partial<WhiteboardNode>) => {
      const current = board.nodes[0]!;
      const saved = makeNode({ ...current, x: input.x ?? current.x, y: input.y ?? current.y,
        width: input.width === undefined ? current.width : input.width, height: input.height === undefined ? current.height : input.height,
        updatedAt: `2026-01-01T00:00:0${revision++}.000Z` });
      board = { ...board, nodes: [saved] }; return saved;
    });
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => board),
      whiteboardFreeLines: vi.fn(async () => []), updateWhiteboardNode } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click(); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
      await settleAutosave();
      expect(updateWhiteboardNode).toHaveBeenCalledWith(expect.objectContaining({ x: 340, y: 180 }));
      expect(board.nodes[0]).toMatchObject({ x: 340, y: 180 });
      await act(async () => { mockResizeCallbacks.onResizeEnd?.(null, { x: 340, y: 180, width: 320, height: 160 }); });
      await settleAutosave();
      expect(updateWhiteboardNode).toHaveBeenCalledWith(expect.objectContaining({ width: 320, height: 160 }));
      expect(board.nodes[0]).toMatchObject({ width: 320, height: 160 });
    } finally {
      mockResizeCallbacks.shouldResize = null; mockResizeCallbacks.onResizeEnd = null;
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('saves checklist edits when leaving the canvas without a discard prompt', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorConfirm = Object.getOwnPropertyDescriptor(window, 'confirm');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    let board: WhiteboardSnapshot = { nodes: [makeNode({ contentKind: 'checklist', checklistItems: [{ id: 'step-1', text: 'Original task', done: false }] }),
      makeNode({ id: 'n2', title: 'Another node', x: 420 })], edges: [], sections: [] };
    const confirm = vi.fn(() => false);
    Object.defineProperty(window, 'confirm', { configurable: true, value: confirm });
    const updateWhiteboardNode = vi.fn(async (input: Partial<WhiteboardNode>) => { const saved = makeNode({ ...board.nodes[0], checklistItems: input.checklistItems,
      updatedAt: '2026-01-01T00:00:01.000Z' }); board = { ...board, nodes: [saved, board.nodes[1]!] }; return saved; });
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => board), whiteboardFreeLines: vi.fn(async () => []),
      previewRepoMap: vi.fn(async () => ({ nodes: [], edges: [] })), updateWhiteboardNode } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click(); });
      await act(async () => { setText(host.querySelector<HTMLInputElement>('.wb-node-checklist input[aria-label="Aufgabe 1"]')!, 'Edited task'); });
      expect(host.textContent).toContain('Speichert automatisch');
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-testid="empty-pane"]')!.click(); });
      expect(confirm).not.toHaveBeenCalled();
      expect(updateWhiteboardNode).toHaveBeenCalledWith(expect.objectContaining({ checklistItems: [expect.objectContaining({ text: 'Edited task' })] }));
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-node-id="n2"]')!.click(); });
      expect(confirm).not.toHaveBeenCalled();
      expect(host.querySelector<HTMLInputElement>('.wb-node-checklist input[aria-label="Aufgabe 1"]')).toBeNull();
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorConfirm) Object.defineProperty(window, 'confirm', priorConfirm); else Reflect.deleteProperty(window, 'confirm');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('places every library tool on the drop point while keeping click as an alternative', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    let board: WhiteboardSnapshot = { nodes: [], edges: [], sections: [] };
    const createWhiteboardFreeLine = vi.fn(async (input: object) => ({ id: 'line', ...input }));
    const createWhiteboardSection = vi.fn(async (input: Pick<WhiteboardSection, 'x' | 'y' | 'title' | 'layout'>) => {
      const section = { id: input.layout ? 'c1' : 's1', projectId: 'p', ...input, width: input.layout ? 372 : 340, height: input.layout ? 180 : 400,
        createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
      board = { ...board, sections: [...(board.sections ?? []), section] }; return section;
    });
    const chooseWhiteboardImage = vi.fn(async (input: { x: number; y: number }) => {
      const image = makeNode({ id: 'image-1', title: 'Preview image', contentKind: 'image', x: input.x, y: input.y });
      board = { ...board, nodes: [image] }; return image;
    });
    const replaceWhiteboardImage = vi.fn(async () => {
      const image = makeNode({ ...board.nodes[0], updatedAt: '2026-01-01T00:00:01.000Z' });
      board = { ...board, nodes: [image] }; return image;
    });
    const whiteboardImage = vi.fn(async () => 'data:image/png;base64,AAAA');
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => board), whiteboardFreeLines: vi.fn(async () => []),
      previewRepoMap: vi.fn(async () => ({ nodes: [], edges: [] })), createWhiteboardSection, createWhiteboardFreeLine, chooseWhiteboardImage, replaceWhiteboardImage, whiteboardImage } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const drop = async (selector: string) => {
      if (selector.startsWith('.wb-tool-palette') && !host.querySelector('.wb-tool-palette'))
        await act(async () => { host.querySelector<HTMLButtonElement>('.wb-tool-add')!.click(); });
      const tool = host.querySelector<HTMLButtonElement>(selector)!;
      expect(tool.draggable).toBe(true);
      const payload = new Map<string, string>();
      const transfer = { types: ['application/x-branchloom-whiteboard-shape'], effectAllowed: 'none', dropEffect: 'none',
        setData: (kind: string, value: string) => payload.set(kind, value), getData: (kind: string) => payload.get(kind) ?? '' };
      const dragStart = new Event('dragstart', { bubbles: true, cancelable: true });
      Object.defineProperty(dragStart, 'dataTransfer', { value: transfer });
      await act(async () => { tool.dispatchEvent(dragStart); });
      expect(payload.size).toBe(1);
      const event = new Event('drop', { bubbles: true, cancelable: true });
      Object.defineProperties(event, { dataTransfer: { value: transfer }, clientX: { value: 500 }, clientY: { value: 360 } });
      await act(async () => { host.querySelector('.wb-canvas')!.dispatchEvent(event); });
    };
    const discard = async () => { await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.wb-inspector button')].find((item) => item.textContent?.trim() === 'Verwerfen')!.click(); }); };
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      const canvas = host.querySelector<HTMLElement>('.wb-canvas .react-flow')!;
      vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 40, 800, 600));
      const shortcut = (tool: string) => host.querySelector<HTMLButtonElement>(`.wb-tool-shortcut[data-tool="${tool}"]`)!;
      await act(async () => { shortcut('checklist').click(); });
      expect(host.querySelector<HTMLElement>('.wb-unsaved-node.wb-node-checklist')?.dataset).toMatchObject({ x: '330', y: '290', width: '340' });
      await discard();
      await act(async () => { shortcut('note').click(); });
      expect(host.querySelector<HTMLElement>('.wb-unsaved-node')?.dataset).toMatchObject({ x: '389', y: '290' });
      await discard();
      const palette = host.querySelector<HTMLButtonElement>('.wb-tool-add')!;
      await act(async () => { palette.click(); });
      await act(async () => { shortcut('line').click(); });
      expect(host.querySelector('.wb-tool-palette')).toBeNull();
      expect(palette.disabled).toBe(true);
      await act(async () => { shortcut('line').click(); });
      expect(palette.disabled).toBe(false);
      await drop('.wb-tool-shortcut[aria-label="Notiz hinzufügen"]');
      expect(host.querySelector('.wb-unsaved-node')?.getAttribute('data-x')).toBe('389');
      expect(host.querySelector('.wb-unsaved-node')?.getAttribute('data-y')).toBe('310');
      await discard();
      await drop('.wb-tool-palette [data-wb-tool="material"]');
      expect(host.querySelector('.wb-unsaved-node.wb-shape-document')?.getAttribute('data-x')).toBe('389');
      await discard();
      await drop('.wb-tool-palette [data-wb-tool="checklist"]');
      expect(host.querySelector<HTMLElement>('.wb-unsaved-node.wb-node-checklist')?.dataset).toMatchObject({ x: '330', y: '310' });
      await discard();
      await drop('.wb-tool-palette [data-wb-tool="image"]');
      expect(chooseWhiteboardImage).toHaveBeenCalledWith(expect.objectContaining({ x: 350, y: 260 }));
      expect(host.querySelector<HTMLImageElement>('.wb-node-image img[alt="Preview image"]')?.src).toBe('data:image/png;base64,AAAA');
      await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.wb-selection-bar button')].find((item) => item.textContent?.includes('Ersetzen'))!.click(); });
      expect(replaceWhiteboardImage).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p', nodeId: 'image-1' }));
      expect(whiteboardImage.mock.calls.length).toBeGreaterThanOrEqual(2);
      await act(async () => { host.querySelector<HTMLButtonElement>('.wb-selection-clear')!.click(); });
      await drop('.wb-tool-palette [data-wb-shape="step"]');
      expect(host.querySelector('.wb-unsaved-node.wb-shape-step')?.getAttribute('data-x')).toBe('389');
      await discard();
      await drop('.wb-tool-palette [data-wb-tool="section"]');
      expect(createWhiteboardSection).toHaveBeenCalledWith(expect.objectContaining({ x: 330, y: 160 }));
      expect(createWhiteboardSection.mock.calls[0]![0].layout).toBeUndefined();
      await act(async () => { host.querySelector<HTMLButtonElement>('.wb-selection-clear')!.click(); });
      await drop('.wb-tool-palette [data-wb-tool="column"]');
      // The drop point anchors the column heading.
      expect(createWhiteboardSection).toHaveBeenLastCalledWith(expect.objectContaining({ layout: 'column', x: 314, y: 338 }));
      await act(async () => { host.querySelector<HTMLButtonElement>('.wb-selection-clear')!.click(); });
      await drop('.wb-tool-shortcut[aria-label="Linie zeichnen"]');
      expect(createWhiteboardFreeLine).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ x1: 430, x2: 570 }));
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it.each(['drop', 'paste'] as const)('imports one local PNG on %s without forwarding paths or disturbing drafts', async (kind) => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/r3sAAAAASUVORK5CYII='), c => c.charCodeAt(0));
    const read = vi.fn(async () => bytes.buffer);
    const png = { name: 'private.png', type: 'image/png', size: bytes.length, arrayBuffer: read };
    const nodes: WhiteboardNode[] = [];
    const chooseWhiteboardImage = vi.fn(async ({ x, y }: { x: number; y: number }) => {
      const saved = makeNode({ id: 'image-1', title: 'Bild', contentKind: 'image', x, y });
      nodes.push(saved);
      return saved;
    });
    const acceptWhiteboardNodeDraft = vi.fn();
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      whiteboard: async () => ({ nodes: [...nodes], edges: [] }), whiteboardFreeLines: async () => [],
      chooseWhiteboardImage, acceptWhiteboardNodeDraft, whiteboardImage: async () => 'data:image/png;base64,AAAA',
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const send = async (target: Element, files: typeof png[]) => {
      const event = new Event(kind, { bubbles: true, cancelable: true });
      const transfer = { files, types: ['Files', 'text/uri-list'], getData: () => 'https://example.org/also-in-transfer' };
      Object.defineProperties(event, { [kind === 'paste' ? 'clipboardData' : 'dataTransfer']: { value: transfer },
        clientX: { value: 720 }, clientY: { value: 450 } });
      await act(async () => { target.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      const canvas = host.querySelector<HTMLElement>('.wb-canvas')!;
      vi.spyOn(canvas.querySelector('.react-flow')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 40, 800, 600));
      canvas.focus();
      expect(document.activeElement).toBe(canvas);
      if (kind === 'paste') {
        expect(await send(document.body, [png])).toBe(false);
        expect(await send(canvas, [])).toBe(false);
      } else {
        const drag = new Event('dragover', { bubbles: true, cancelable: true });
        const transfer = { types: ['Files'], dropEffect: 'none' };
        Object.defineProperty(drag, 'dataTransfer', { value: transfer });
        canvas.dispatchEvent(drag);
        expect(transfer.dropEffect).toBe('copy');
      }
      for (const files of [[{ ...png, type: 'image/jpeg' }], [png, png], [{ ...png, size: 4 * 1024 * 1024 + 1 }]]) {
        await send(canvas, files);
        expect(host.querySelector('[role="alert"]')?.textContent).toContain('4 MiB');
      }
      expect(read).not.toHaveBeenCalled();
      expect(chooseWhiteboardImage).not.toHaveBeenCalled();
      expect(await send(canvas, [png])).toBe(true);
      expect(chooseWhiteboardImage).toHaveBeenCalledWith({ projectId: 'p', sectionId: null, transferredPng: bytes,
        ...(kind === 'paste' ? { x: 350, y: 240 } : { x: 570, y: 350 }) });
      expect(host.querySelector('.wb-node-image img')).not.toBeNull();
      await act(async () => { host.querySelector<HTMLButtonElement>('.wb-selection-clear')!.click(); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-tool="note"]')!.click(); });
      const note = canvas.querySelector<HTMLTextAreaElement>('textarea')!;
      const prevented = await send(note, [png]);
      if (kind === 'paste') expect(prevented).toBe(false);
      await send(canvas, [png]);
      expect(canvas.contains(note)).toBe(true);
      if (kind === 'drop') {
        await send(canvas, []);
        expect(host.querySelector<HTMLInputElement>('.wb-inspector input[type="url"]')?.value).toBe('https://example.org/also-in-transfer');
      }
      expect(read).toHaveBeenCalledTimes(1);
      expect(chooseWhiteboardImage).toHaveBeenCalledTimes(1);
      expect(acceptWhiteboardNodeDraft).not.toHaveBeenCalled();
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('creates and edits a checklist inline while keeping it a draft until accepted', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    let board: WhiteboardSnapshot = { nodes: [], edges: [], sections: [] };
    const createWhiteboardNode = vi.fn(async (input: Partial<WhiteboardNode>) => {
      const node = makeNode({ title: input.title, description: input.description, contentKind: input.contentKind, checklistItems: input.checklistItems, width: input.width ?? null });
      board = { ...board, nodes: [node] }; return node;
    });
    const updateWhiteboardNode = vi.fn(async (input: Partial<WhiteboardNode>) => {
      const node = makeNode({ ...board.nodes[0], title: input.title, description: input.description, checklistItems: input.checklistItems, updatedAt: '2026-01-01T00:00:01.000Z' });
      board = { ...board, nodes: [node] }; return node;
    });
    const acceptWhiteboardNodeDraft = vi.fn(async () => {
      const node = makeNode({ ...board.nodes[0], planState: 'accepted', updatedAt: '2026-01-01T00:00:02.000Z' });
      board = { ...board, nodes: [node] }; return node;
    });
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => board), whiteboardFreeLines: vi.fn(async () => []),
      previewRepoMap: vi.fn(async () => ({ nodes: [], edges: [] })), createWhiteboardNode, updateWhiteboardNode, acceptWhiteboardNodeDraft } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.wb-tool-add')!.click(); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.wb-tool-palette [data-wb-tool="checklist"]')!.click(); });
      expect(host.querySelector('.wb-selection-bar')).not.toBeNull();
      expect(host.querySelector<HTMLInputElement>('.wb-unsaved-node .wb-checklist-title')?.value).toBe('');
      await act(async () => { setText(host.querySelector<HTMLInputElement>('.wb-unsaved-node .wb-checklist-title')!, 'Launch checklist'); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.wb-unsaved-node .wb-checklist-add')!.click(); });
      await act(async () => { setText(host.querySelector<HTMLInputElement>('.wb-unsaved-node input[aria-label="Aufgabe 1"]')!, 'Review onboarding'); });
      await settleAutosave();
      expect(createWhiteboardNode).toHaveBeenCalledWith(expect.objectContaining({ title: 'Launch checklist', shape: 'note', contentKind: 'checklist', planState: 'draft', checklistItems: [expect.objectContaining({ text: 'Review onboarding', done: false })] }));
      expect(acceptWhiteboardNodeDraft).not.toHaveBeenCalled();
      await act(async () => { host.querySelector<HTMLInputElement>('.wb-node-checklist input[aria-label="Aufgabe 1 erledigt"]')!.click(); });
      await settleAutosave();
      expect(updateWhiteboardNode).toHaveBeenCalledWith(expect.objectContaining({ checklistItems: [expect.objectContaining({ text: 'Review onboarding', done: true })] }));
      expect(acceptWhiteboardNodeDraft).not.toHaveBeenCalled();
      expect(([...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes('In Plan übernehmen'))!).disabled,
        host.querySelector('.wb-inspector')?.textContent ?? '').toBe(false);
      await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes('In Plan übernehmen'))!.click(); });
      expect(acceptWhiteboardNodeDraft).toHaveBeenCalledOnce();
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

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
      await settleAutosave();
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

  it('removes an untouched decision on outside click and autosaves one after inline typing', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    let board: WhiteboardSnapshot = { nodes: [], edges: [], sections: [] };
    const createWhiteboardNode = vi.fn(async (input: Partial<WhiteboardNode>) => {
      const created = makeNode({ title: input.title, description: input.description, shape: input.shape, planState: 'draft' });
      board = { ...board, nodes: [created] }; return created;
    });
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => board),
      whiteboardFreeLines: vi.fn(async () => []), createWhiteboardNode } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.wb-tool-add')!.click(); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.wb-tool-palette [data-wb-shape="decision"]')!.click(); });
      expect(host.querySelector<HTMLInputElement>('.wb-unsaved-node .wb-inline-draft-input')?.value).toBe('');
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-testid="empty-pane"]')!.click(); });
      expect(host.querySelector('.wb-unsaved-node')).toBeNull();
      expect(createWhiteboardNode).not.toHaveBeenCalled();
      await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Entscheidung hinzufügen"]')!.click(); });
      await act(async () => { setText(host.querySelector<HTMLInputElement>('.wb-unsaved-node .wb-inline-draft-input')!, 'Approve scope'); });
      host.querySelector<HTMLInputElement>('.wb-unsaved-node .wb-inline-draft-input')!.setSelectionRange(2, 5);
      await settleAutosave();
      const saved = host.querySelector<HTMLTextAreaElement>('.wb-node-draft .sketch-text-editor')!;
      expect(document.activeElement).toBe(saved);
      expect(saved.value).toBe('Approve scope');
      expect([saved.selectionStart, saved.selectionEnd]).toEqual([2, 5]);
      expect(createWhiteboardNode).toHaveBeenCalledWith(expect.objectContaining({ title: 'Approve scope', shape: 'decision', planState: 'draft' }));
      expect(host.querySelector('.wb-unsaved-node')).toBeNull();
      expect(host.querySelector('.wb-node-draft')).not.toBeNull();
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
      await act(async () => { host.querySelector<HTMLButtonElement>('.wb-tool-add')!.click(); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.wb-tool-palette [data-wb-tool="material"]')!.click(); });
      const url = host.querySelector<HTMLInputElement>('.wb-inspector input[type="url"]')!;
      await act(async () => { setText(url, 'https://example.org/planning'); });
      expect(host.querySelector<HTMLInputElement>('.wb-inspector input[maxlength="120"]')?.value).toBe('example.org');
      expect(fetchSpy).not.toHaveBeenCalled();
      await settleAutosave();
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
      await act(async () => { host.querySelector<HTMLButtonElement>('.wb-tool-add')!.click(); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.wb-tool-palette [data-wb-tool="section"]')!.click(); });
      expect(createWhiteboardSection).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p', title: 'Neuer Bereich' }));
      expect(host.querySelector('[data-node-id="whiteboard-section:s1"]')).not.toBeNull();
      expect(host.textContent).toContain('Gruppiert Elemente auf der Fläche');
      await act(async () => { button('Notiz')!.click(); });
      const thought = host.querySelector<HTMLTextAreaElement>('.wb-inspector textarea[maxlength="2121"]')!;
      await act(async () => { setText(thought, 'A first thought'); });
      await settleAutosave();
      expect(createWhiteboardNode).toHaveBeenCalledWith(expect.objectContaining({ title: 'A first thought', sectionId: 's1', planState: 'draft' }));
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis as object, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('reviews a mixed local selection before creating only checked tasks and resumes after a partial failure', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const prototype = HTMLDialogElement.prototype;
    const stub = !prototype.showModal;
    if (stub) {
      prototype.showModal = function () { this.open = true; };
      prototype.close = function () { this.open = false; };
    }
    const project = { ...snapshot, columns: [...snapshot.columns, { id: 'auto', name: 'Executing', autoStart: true },
      { id: 'manual', name: 'Manual', autoStart: false }], queue: { state: 'running' } } as ProjectSnapshot;
    let nodes = [
      makeNode({ id: 'a', title: 'Build menu', shape: 'step' }),
      makeNode({ id: 'b', title: 'Style the page', shape: 'card', planState: 'accepted' }),
      makeNode({ id: 'c', title: 'Leave unselected', shape: 'step' }),
      makeNode({ id: 'd', title: 'Which page?', shape: 'card' }),
      makeNode({ id: 'e', title: 'Context only' }),
      makeNode({ id: 'f', title: 'Linked', shape: 'card', reference: { kind: 'card', cardId: 'original' } }),
    ];
    const preview = vi.fn(async ({ nodeId }: { nodeId: string }) => {
      const task = nodes.find(item => item.id === nodeId)!;
      return { nodeId, nodeUpdatedAt: task.updatedAt, projectId: 'p', mode: 'create', columnId: 'manual', columnName: 'Manual',
        title: task.title, description: task.description, cardId: null, sourceIdeaId: null, previewToken: 'reviewed-' + nodeId };
    });
    let fail = true;
    const create = vi.fn(async ({ nodeId }: { nodeId: string }) => {
      if (nodeId === 'b' && fail) { fail = false; throw new Error('Try later'); }
      nodes = nodes.map(item => item.id === nodeId ? { ...item, planState: 'accepted', reference: { kind: 'card', cardId: 'new-' + nodeId } } : item);
      return { id: 'new-' + nodeId, projectId: 'p', columnId: 'manual', title: nodes.find(item => item.id === nodeId)!.title };
    });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('studio', { whiteboard: async () => ({ nodes, edges: [] }), whiteboardFreeLines: async () => [],
      previewWhiteboardTaskPromotion: preview, promoteWhiteboardNodeToCard: create });
    const click = async (action: string) => act(async () => { document.querySelector<HTMLButtonElement>(`[data-wb-batch="${action}"]`)!.click(); });
    const choices = () => [...document.querySelectorAll<HTMLInputElement>('[data-wb-batch="choose"]')];
    try {
      await act(async () => root.render(<WhiteboardView snapshot={project} mutate={async <T,>(action: () => Promise<T>) => action()}
        onOpenCard={() => undefined} />));
      await act(async () => { host.querySelector('.wb-canvas')!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'a', ctrlKey: true })); });
      await click('open');
      expect(document.querySelector('[data-batch-group="linked"]')?.textContent).toContain('#original');
      expect(document.querySelector('[data-batch-group="question"]')?.textContent).toContain('Which page?');
      expect(document.querySelector('[data-batch-group="other"]')?.textContent).toContain('Context only');
      expect(choices().map(item => item.checked)).toEqual([false, false, false]);
      const target = document.querySelector<HTMLSelectElement>('[data-wb-batch="column"]')!;
      expect([...target.options].map(option => option.value)).toEqual(['', 'manual']);
      await act(async () => {
        target.value = 'manual'; target.dispatchEvent(new Event('change', { bubbles: true }));
        choices()[0]!.click(); choices()[1]!.click();
      });
      await click('prepare');
      expect(preview.mock.calls.map(([item]) => item.nodeId)).toEqual(['a', 'b']);
      expect(create).not.toHaveBeenCalled();
      expect(document.querySelector('dialog')?.textContent).toContain('Check the source');
      await click('confirm');
      expect(document.querySelector('dialog [role="status"]')?.textContent).toContain('1/2');
      expect(document.querySelector('dialog [role="alert"]')?.textContent).toContain('Try later');
      await click('confirm');
      expect(create.mock.calls.map(([item]) => item.nodeId)).toEqual(['a', 'b', 'b']);
      expect(create).toHaveBeenLastCalledWith({ nodeId: 'b', projectId: 'p', columnId: 'manual',
        expectedUpdatedAt: nodes[1]!.updatedAt, acceptDraft: true, previewToken: 'reviewed-b' });
      expect(document.querySelector('dialog [role="status"]')?.textContent).toContain('2/2');
      await click('close');
      await click('open');
      expect(choices()).toHaveLength(1);
      expect(choices()[0]?.parentElement?.textContent).toContain('Leave unselected');
    } finally {
      await act(async () => root.unmount());
      host.remove(); vi.unstubAllGlobals();
      if (stub) { Reflect.deleteProperty(prototype, 'showModal'); Reflect.deleteProperty(prototype, 'close'); }
    }
  });

  it('turns an explicitly chosen work-step box into one Board card', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const box = makeNode({ shape: 'step', title: 'Build login view', planState: 'accepted' });
    const board: WhiteboardSnapshot = { nodes: [box], edges: [], sections: [] };
    const previewWhiteboardTaskPromotion = vi.fn(async () => ({ projectId: 'p', nodeId: box.id, nodeUpdatedAt: box.updatedAt,
      mode: 'create' as const, title: box.title, description: box.description, cardId: null, sourceIdeaId: null,
      columnId: 'todo', columnName: 'To Do', previewToken: 'reviewed-create' }));
    const promoteWhiteboardNodeToCard = vi.fn(async () => ({ id: 'card-1', title: box.title }));
    const onOpenCard = vi.fn();
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => board), whiteboardFreeLines: vi.fn(async () => []),
      previewWhiteboardTaskPromotion, promoteWhiteboardNodeToCard } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes(label));
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={onOpenCard} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click(); });
      expect(button('Als Aufgabe ins Board')).toBeDefined();
      await act(async () => { button('Als Aufgabe ins Board')!.click(); });
      expect(promoteWhiteboardNodeToCard).not.toHaveBeenCalled();
      await act(async () => { button('Übernahmevorschau prüfen')!.click(); });
      expect(previewWhiteboardTaskPromotion).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n1', columnId: 'todo' });
      expect(host.querySelector('[aria-label="Übernahmevorschau"]')?.textContent).toContain('Neue Aufgabe');
      expect(promoteWhiteboardNodeToCard).not.toHaveBeenCalled();
      await act(async () => { button('Aufgabe anlegen')!.click(); });
      expect(promoteWhiteboardNodeToCard).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n1', columnId: 'todo', expectedUpdatedAt: box.updatedAt, previewToken: 'reviewed-create' });
      expect(onOpenCard).toHaveBeenCalledWith('card-1');
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('offers a reviewed manual column while the project queue is running', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const box = makeNode({ shape: 'step', title: 'Review login copy', planState: 'accepted' });
    const running = { ...snapshot, columns: [
      { id: 'todo', name: 'To Do', autoStart: false }, { id: 'planning', name: 'Planning', autoStart: false },
    ], queue: { state: 'running' } } as ProjectSnapshot;
    const previewWhiteboardTaskPromotion = vi.fn(async ({ columnId }: { columnId: string }) => {
      if (columnId === 'todo') throw new Error('Pause the project queue before creating a card in To Do from the Whiteboard.');
      return { projectId: 'p', nodeId: box.id, nodeUpdatedAt: box.updatedAt, mode: 'create' as const,
        title: box.title, description: box.description, cardId: null, sourceIdeaId: null,
        columnId, columnName: 'Planning', previewToken: 'reviewed-planning' };
    });
    const promoteWhiteboardNodeToCard = vi.fn(async () => ({ id: 'card-1', title: box.title }));
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      whiteboard: vi.fn(async () => ({ nodes: [box], edges: [], sections: [] })), whiteboardFreeLines: vi.fn(async () => []),
      previewWhiteboardTaskPromotion, promoteWhiteboardNodeToCard,
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes(label));
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={running} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click(); });
      await act(async () => { button('Als Aufgabe ins Board')!.click(); });
      expect(host.textContent).toContain('manuellen Spalte außerhalb von To Do');
      const column = host.querySelector<HTMLSelectElement>('[data-wb-field="promote"]')!;
      expect(column.value).toBe('planning');
      await act(async () => { button('Übernahmevorschau prüfen')!.click(); });
      expect(host.querySelector('[aria-label="Übernahmevorschau"]')?.textContent).toContain('Planning');
      await act(async () => { root.render(<WhiteboardView snapshot={{ ...running, queue: { ...running.queue, state: 'off' } }}
        mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      expect(host.querySelector('[aria-label="Übernahmevorschau"]')).toBeNull();
      await act(async () => { root.render(<WhiteboardView snapshot={running}
        mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      expect(host.querySelector('[aria-label="Übernahmevorschau"]')).toBeNull();
      await act(async () => { column.value = 'todo'; column.dispatchEvent(new Event('change', { bubbles: true })); });
      expect(host.querySelector('[aria-label="Übernahmevorschau"]')).toBeNull();
      await act(async () => { button('Übernahmevorschau prüfen')!.click(); });
      expect(host.querySelector('.wb-promotion-error')?.textContent).toBe('Pausiere die Warteschlange, bevor du vom Whiteboard aus eine Karte in To Do anlegst.');
      expect(promoteWhiteboardNodeToCard).not.toHaveBeenCalled();
      await act(async () => { column.value = 'planning'; column.dispatchEvent(new Event('change', { bubbles: true })); });
      await act(async () => { button('Übernahmevorschau prüfen')!.click(); });
      expect(host.querySelector('[aria-label="Übernahmevorschau"]')?.textContent).toContain('Planning');
      expect(promoteWhiteboardNodeToCard).not.toHaveBeenCalled();
      await act(async () => { button('Aufgabe anlegen')!.click(); });
      expect(promoteWhiteboardNodeToCard).toHaveBeenCalledWith(expect.objectContaining({ columnId: 'planning', previewToken: 'reviewed-planning' }));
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
    const previewWhiteboardTaskPromotion = vi.fn(async () => ({ projectId: 'p', nodeId: ideaNote.id, nodeUpdatedAt: '2026-01-01T00:00:01.000Z',
      mode: 'create' as const, title: ideaNote.title, description: ideaNote.description, cardId: null, sourceIdeaId: 'idea-1',
      columnId: 'todo', columnName: 'To Do', synthesisSources: [
        { id: 'source-a', title: 'Current input', reviewedUpdatedAt: '2026-01-01', currentUpdatedAt: '2026-01-01', currentDisposition: 'open' },
        { id: 'source-b', title: 'Edited input', reviewedUpdatedAt: '2026-01-01', currentUpdatedAt: '2026-01-02', currentDisposition: 'open' },
        { id: 'source-c', title: 'Processed input', reviewedUpdatedAt: '2026-01-01', currentUpdatedAt: '2026-01-01', currentDisposition: 'processed' },
        { id: 'source-d', title: 'Removed input', reviewedUpdatedAt: '2026-01-01', currentUpdatedAt: null, currentDisposition: 'missing' },
      ], previewToken: 'reviewed-idea' }));
    const promoteWhiteboardNodeToCard = vi.fn(async () => ({ id: 'card-1', title: ideaNote.title }));
    const onOpenCard = vi.fn();
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => board),
      whiteboardFreeLines: vi.fn(async () => []), acceptWhiteboardNodeDraft, previewWhiteboardTaskPromotion, promoteWhiteboardNodeToCard } });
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
      await act(async () => { button('Übernahmevorschau prüfen')!.click(); });
      expect(host.querySelector('[aria-label="Übernahmevorschau"]')?.textContent).toContain('UrsprungIdeenraum');
      const sourceOutcomes = host.querySelector('.wb-promotion-sources')?.textContent ?? '';
      expect(sourceOutcomes).toContain('Current inputwird mit dieser Karte verbunden und verarbeitet');
      expect(sourceOutcomes).toContain('Edited inputseit dem Syntheseentwurf geändert · bleibt offen');
      expect(sourceOutcomes).toContain('Processed inputbereits verarbeitet · bleibt dort');
      expect(sourceOutcomes).toContain('Removed inputnicht mehr vorhanden');
      await act(async () => { button('Aufgabe anlegen')!.click(); });
      expect(promoteWhiteboardNodeToCard).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n1', columnId: 'todo', expectedUpdatedAt: '2026-01-01T00:00:01.000Z', previewToken: 'reviewed-idea' });
      expect(onOpenCard).toHaveBeenCalledWith('card-1');
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('keeps a promoted synthesis and its reviewed inputs reachable without accepting the inputs', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const linked = makeNode({ shape: 'card', title: 'Build login view', reference: { kind: 'card', cardId: 'card-1' }, sourceIdeaId: 'idea-1', planState: 'accepted' });
    const onOpenIdea = vi.fn();
    const ideas = vi.fn(async () => [
      { id: 'idea-1', projectId: 'p', synthesisSources: [
        { id: 'source-a', title: 'First input', reviewedUpdatedAt: '2026-01-01T00:00:00.000Z' },
        { id: 'source-b', title: 'Second input', reviewedUpdatedAt: '2026-01-01T00:00:00.000Z' },
        { id: 'source-c', title: 'Removed input', reviewedUpdatedAt: '2026-01-01T00:00:00.000Z' },
      ] },
      { id: 'source-a', projectId: 'p', updatedAt: '2026-01-01T00:00:00.000Z', cardId: null, acceptedPlanNodeId: null },
      { id: 'source-b', projectId: 'p', updatedAt: '2026-01-02T00:00:00.000Z', cardId: null, acceptedPlanNodeId: null },
    ]);
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => ({ nodes: [linked], edges: [], sections: [] })), whiteboardFreeLines: vi.fn(async () => []), ideas } });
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
      const lineage = host.querySelector<HTMLDetailsElement>('.wb-idea-lineage')!;
      expect(lineage.open).toBe(false);
      await act(async () => { lineage.querySelector('summary')!.click(); });
      expect(lineage.open).toBe(true);
      expect(lineage.textContent).toContain('First input');
      expect(lineage.textContent).toContain('Stand beim Syntheseentwurf');
      expect(lineage.textContent).toContain('Second input');
      expect(lineage.textContent).toContain('Seit dem Syntheseentwurf geändert');
      expect(lineage.textContent).toContain('Removed input');
      expect(lineage.textContent).toContain('Quelle nicht mehr vorhanden');
      expect(lineage.textContent).toContain('Die Ursprünge bleiben eigene Ideen');
      const inputLink = [...lineage.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes('Second input'))!;
      await act(async () => { inputLink.click(); });
      expect(onOpenIdea).toHaveBeenCalledWith('source-b');
      expect([...lineage.querySelectorAll('button')]).toHaveLength(2);
      expect(ideas).toHaveBeenCalledWith('p');
      ideas.mockRejectedValueOnce(new Error('offline'));
      await act(async () => { root.render(<WhiteboardView key="offline" snapshot={snapshot}
        mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} onOpenIdea={onOpenIdea} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click(); });
      expect(host.querySelector('.wb-idea-lineage')).toBeNull();
      expect(host.querySelector('.wb-idea-lineage-error[role="status"]')?.textContent).toContain('Herkunftsquellen konnten nicht geladen werden');
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('previews linking an already promoted idea to its existing card and actual column', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const ideaNote = makeNode({ shape: 'note', title: 'Review onboarding', reference: { kind: 'idea', ideaId: 'idea-1' },
      sourceIdeaId: 'idea-1', planState: 'accepted' });
    const previewWhiteboardTaskPromotion = vi.fn(async () => ({ projectId: 'p', nodeId: 'n1', nodeUpdatedAt: ideaNote.updatedAt,
      mode: 'link' as const, title: 'Current Board title', description: 'Existing task', cardId: 'card-1', sourceIdeaId: 'idea-1',
      columnId: 'review', columnName: 'Review', previewToken: 'reviewed-link' }));
    const promoteWhiteboardNodeToCard = vi.fn(async () => ({ id: 'card-1', title: 'Current Board title' }));
    const onOpenCard = vi.fn();
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => ({ nodes: [ideaNote], edges: [], sections: [] })),
      whiteboardFreeLines: vi.fn(async () => []), previewWhiteboardTaskPromotion, promoteWhiteboardNodeToCard } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes(label));
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={onOpenCard} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click(); });
      await act(async () => { button('Als Aufgabe ins Board')!.click(); });
      await act(async () => { button('Übernahmevorschau prüfen')!.click(); });
      const preview = host.querySelector('[aria-label="Übernahmevorschau"]')!;
      expect(preview.textContent).toContain('Bestehende Aufgabe');
      expect(preview.textContent).toContain('#card-1');
      expect(preview.textContent).toContain('Review');
      expect(preview.textContent).not.toContain('Neue Aufgabe');
      expect(button('Aufgabe anlegen')).toBeUndefined();
      await act(async () => { button('Mit Karte verbinden')!.click(); });
      expect(promoteWhiteboardNodeToCard).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n1', columnId: 'todo',
        expectedUpdatedAt: ideaNote.updatedAt, previewToken: 'reviewed-link' });
      expect(onOpenCard).toHaveBeenCalledWith('card-1');
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('shows the canonical card title and status while keeping the Whiteboard description editable', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const linked = makeNode({ shape: 'card', title: 'Old title', description: 'Planning context',
      reference: { kind: 'card', cardId: 'card-1' }, planState: 'accepted' });
    const renamedSnapshot = { ...snapshot, cards: [{ id: 'card-1', title: 'Current Board title', description: 'Board detail', columnId: 'todo' }] } as ProjectSnapshot;
    const updateWhiteboardNode = vi.fn(async () => linked);
    const onOpenCard = vi.fn();
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => ({ nodes: [linked], edges: [], sections: [] })),
      whiteboardFreeLines: vi.fn(async () => []), updateWhiteboardNode } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={renamedSnapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={onOpenCard} />); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click(); });
      expect(host.querySelector('.wb-node-content')?.textContent).toContain('Current Board title');
      expect(host.querySelector('.wb-node-content')?.textContent).toContain('Planning context');
      expect(host.querySelector('.wb-linked-task')?.textContent).toContain('Current Board title');
      expect(host.querySelector('.wb-linked-task')?.textContent).toContain('To Do');
      expect(host.querySelector('.wb-inspector label input[maxlength="120"]')).toBeNull();
      await act(async () => { setText(host.querySelector<HTMLTextAreaElement>('.wb-linked-task textarea')!, 'Updated planning context'); });
      await settleAutosave();
      expect(updateWhiteboardNode).toHaveBeenCalledWith(expect.objectContaining({ title: undefined, description: 'Updated planning context' }));
      await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes('Karte öffnen'))!.click(); });
      expect(onOpenCard).toHaveBeenCalledWith('card-1');
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('moves keyboard focus to connection details after choosing a saved line from the index', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const source = makeNode({ id: 'source', title: 'Source box', planState: 'accepted' });
    const target = makeNode({ id: 'target', title: 'Target box', planState: 'accepted' });
    const board: WhiteboardSnapshot = { nodes: [source, target], edges: [{ id: 'edge-1', projectId: 'p', sourceId: source.id,
      targetId: target.id, label: '', lineStyle: 'solid', endMarker: 'arrow', planState: 'accepted',
      createdAt: source.createdAt, updatedAt: source.updatedAt, cardId: null }], sections: [] };
    Object.defineProperty(window, 'studio', { configurable: true, value: { whiteboard: vi.fn(async () => board),
      whiteboardFreeLines: vi.fn(async () => []) } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      const index = host.querySelector<HTMLDetailsElement>('.wb-connection-index')!;
      expect(index).not.toBeNull();
      await act(async () => { index.querySelector('summary')!.click(); });
      const choice = index.querySelector<HTMLButtonElement>('button')!;
      choice.focus();
      expect(document.activeElement).toBe(choice);
      await act(async () => { choice.click(); });
      const inspector = host.querySelector<HTMLElement>('.wb-inspector');
      expect(inspector?.textContent).toContain('Verbindung');
      expect(document.activeElement).toBe(inspector?.querySelector('h3'));
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });
});

describe('Whiteboard columns', () => {
  const column: WhiteboardSection = { id: 'c1', projectId: 'p', layout: 'column', title: 'Review', x: 200, y: 100, width: 372, height: 180,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
  const first = makeNode({ sectionId: column.id, x: 216, y: 152, width: 340 });
  const second = makeNode({ id: 'n2', sectionId: column.id, x: 216, y: 274, width: 340, planState: 'accepted' });
  const group = { ...column, height: 300 };
  const drag = (target: Element, type: 'drag' | 'dragend', x: number, y: number) => act(async () => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }));
  });
  const save = () => act(async () => { await vi.advanceTimersByTimeAsync(720); });

  async function renderBoard(read: () => WhiteboardSnapshot, actions: Record<string, unknown>, project = snapshot) {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const acceptWhiteboardNodeDraft = vi.fn();
    const promoteWhiteboardNodeToCard = vi.fn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('studio', { whiteboard: async () => read(), whiteboardFreeLines: async () => [],
      acceptWhiteboardNodeDraft, promoteWhiteboardNodeToCard, ...actions });
    onTestFinished(async () => {
      await act(async () => root.unmount());
      host.remove(); vi.useRealTimers(); vi.unstubAllGlobals();
    });
    await act(async () => root.render(<WhiteboardView snapshot={project} mutate={action => action()} onOpenCard={vi.fn()} />));
    const node = (id: string) => host.querySelector<HTMLElement>(`[data-node-id="${id}"]`)!.parentElement!;
    return { host, node, acceptWhiteboardNodeDraft, promoteWhiteboardNodeToCard };
  }

  it.each([
    ['Notiz', 'plain', '.wb-inline-draft-input'],
    ['Liste', 'checklist', '.wb-checklist-title'],
  ] as const)('creates a column from the toolbar and adds %s as a draft', async (label, contentKind, selector) => {
    let board: WhiteboardSnapshot = { nodes: [], edges: [], sections: [] };
    const createWhiteboardSection = vi.fn(async (input: Partial<WhiteboardSection>) => {
      const saved = { ...column, ...input };
      board = { ...board, sections: [saved] }; return saved;
    });
    const createWhiteboardNode = vi.fn(async (input: Partial<WhiteboardNode>) => {
      const current = board.sections![0]!;
      const saved = makeNode({ ...input, x: current.x + 16, y: current.y + 52 });
      board = { ...board, nodes: [saved], sections: [{ ...current, height: contentKind === 'checklist' ? 288 : 180 }] };
      return saved;
    });
    const { host, node, acceptWhiteboardNodeDraft, promoteWhiteboardNodeToCard } = await renderBoard(() => board, { createWhiteboardSection, createWhiteboardNode });
    await act(async () => host.querySelector<HTMLButtonElement>('.wb-tool-shortcut[data-tool="column"]')!.click());
    expect(createWhiteboardSection).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ projectId: 'p', layout: 'column' }));
    expect(host.querySelector('.wb-inspector .wb-size-fields')).toBeNull();
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>('.wb-selection-bar button')].find(item => item.textContent?.trim() === label)!.click());
    await act(async () => setText(host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`.wb-unsaved-node ${selector}`)!, 'Review sources'));
    await save();
    expect(createWhiteboardNode).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sectionId: column.id, contentKind,
      title: 'Review sources', planState: 'draft', reference: null }));
    expect(node('whiteboard-section:c1').dataset.height).toBe(contentKind === 'checklist' ? '288' : '180');
    expect(acceptWhiteboardNodeDraft).not.toHaveBeenCalled();
    expect(promoteWhiteboardNodeToCard).not.toHaveBeenCalled();
  });

  it('keeps local columns out of team projects even when a column drag reaches the canvas', async () => {
    const createWhiteboardSection = vi.fn();
    const { host } = await renderBoard(() => ({ nodes: [], edges: [], sections: [] }), { createWhiteboardSection },
      { ...snapshot, team: { workspaceId: 'team', revisions: {} } });
    await act(async () => host.querySelector<HTMLButtonElement>('.wb-tool-add')!.click());
    expect(host.querySelector('[data-tool="column"], [data-wb-tool="column"]')).toBeNull();
    const drop = new MouseEvent('drop', { bubbles: true, cancelable: true, clientX: 100, clientY: 120 });
    Object.defineProperty(drop, 'dataTransfer', { value: { getData: (type: string) => type === 'application/x-branchloom-whiteboard-shape' ? 'column' : '' } });
    await act(async () => { host.querySelector('.wb-canvas')!.dispatchEvent(drop); });
    expect(drop.defaultPrevented).toBe(true);
    expect(createWhiteboardSection).not.toHaveBeenCalled();
  });

  it('cancels a heading edit with Escape and commits a changed name with Enter', async () => {
    let saved = column;
    const updateWhiteboardSection = vi.fn(async (input: Partial<WhiteboardSection>) => {
      saved = { ...saved, ...input }; return saved;
    });
    const { host } = await renderBoard(() => ({ nodes: [], edges: [], sections: [saved] }), { updateWhiteboardSection });
    const rename = async (key: 'Escape' | 'Enter') => {
      await act(async () => { host.querySelector('.wb-column-heading strong')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
      const field = host.querySelector<HTMLInputElement>('.wb-section-name')!;
      expect(document.activeElement).toBe(field);
      expect(field.value).toBe(column.title);
      await act(async () => {
        setText(field, '  Review notes  ');
        field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key }));
      });
    };
    await rename('Escape');
    expect(updateWhiteboardSection).not.toHaveBeenCalled();
    await rename('Enter');
    expect(updateWhiteboardSection).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', id: column.id, title: 'Review notes', expectedUpdatedAt: column.updatedAt });
    expect(host.querySelector('.wb-column-heading strong')?.textContent).toBe('Review notes');
  });

  it.each([['column', '.wb-tool-shortcut[data-tool="column"]', 'Neue Spalte'],
    ['area', '.wb-tool-palette [data-wb-tool="section"]', 'Neuer Bereich']])('lets the name of a new %s be typed at once', async (kind, tool, given) => {
    let sections: WhiteboardSection[] = [];
    const createWhiteboardSection = vi.fn(async (input: Partial<WhiteboardSection>) => {
      const saved = { ...column, layout: undefined, ...input }; sections = [saved]; return saved;
    });
    const updateWhiteboardSection = vi.fn(async (input: Partial<WhiteboardSection>) => {
      sections = [{ ...sections[0]!, ...input, updatedAt: '2026-01-02T00:00:00.000Z' }]; return sections[0]!;
    });
    const { host } = await renderBoard(() => ({ nodes: [], edges: [], sections }), { createWhiteboardSection, updateWhiteboardSection });
    if (kind === 'area') await act(async () => host.querySelector<HTMLButtonElement>('.wb-tool-add')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(tool)!.click());
    const field = host.querySelector<HTMLInputElement>('.wb-section-name')!;
    expect(document.activeElement).toBe(field);
    expect([field.value, field.selectionStart, field.selectionEnd]).toEqual([given, 0, given.length]);
    await act(async () => { setText(field, 'Material'); field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })); });
    expect(updateWhiteboardSection).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', id: column.id, title: 'Material', expectedUpdatedAt: column.updatedAt });
    expect(host.querySelector('.wb-section-name')).toBeNull();
    expect(host.querySelector('.wb-section-node strong')?.textContent).toBe('Material');
    expect(host.querySelector<HTMLInputElement>('.wb-inspector [data-wb-field="title"]')?.value).toBe(kind === 'area' ? 'Material' : undefined);
  });

  it('starts the next column with the click that ends the typing, and saves the name after it', async () => {
    let sections = [column];
    let made = () => {};
    const createWhiteboardSection = vi.fn((input: Partial<WhiteboardSection>) => new Promise(done => { made = () => {
      const next = { ...column, ...input, id: 'next' }; sections = [...sections, next]; done(next);
    }; }));
    const updateWhiteboardSection = vi.fn();
    const { host } = await renderBoard(() => ({ nodes: [], edges: [], sections }), { createWhiteboardSection, updateWhiteboardSection });
    await act(async () => host.querySelector<HTMLButtonElement>('.wb-rename-column')!.click());
    const field = host.querySelector<HTMLInputElement>('.wb-section-name')!;
    const tool = host.querySelector<HTMLButtonElement>('.wb-tool-shortcut[data-tool="column"]')!;
    await act(async () => { setText(field, 'Material'); tool.dispatchEvent(new Event('pointerdown', { bubbles: true })); field.blur(); });
    await act(async () => { tool.dispatchEvent(new Event('pointerup', { bubbles: true })); tool.click(); await vi.advanceTimersByTimeAsync(1); });
    expect(createWhiteboardSection).toHaveBeenCalledTimes(1);
    expect(updateWhiteboardSection).not.toHaveBeenCalled();
    await act(async () => made());
    expect(updateWhiteboardSection).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: column.id, title: 'Material' }));
    expect(host.querySelector<HTMLInputElement>('.wb-section-name')?.value).toBe('Spalte 2');
  });

  it('sets a new column below everything when there is no room beside it', async () => {
    const wall = makeNode({ id: 'wall', x: -2_000, y: -2_000, width: 4_000, height: 4_100 });
    const createWhiteboardSection = vi.fn(async (input: Partial<WhiteboardSection>) => ({ ...column, ...input }));
    const { host } = await renderBoard(() => ({ nodes: [wall], edges: [], sections: [] }), { createWhiteboardSection });
    await act(async () => host.querySelector<HTMLButtonElement>('.wb-tool-shortcut[data-tool="column"]')!.click());
    expect(createWhiteboardSection).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ y: 2_132 }));
  });

  it('lets an empty note started from the heading leave the column before its first save', async () => {
    let board: WhiteboardSnapshot = { nodes: [], edges: [], sections: [column] };
    const createWhiteboardNode = vi.fn(async (input: Partial<WhiteboardNode>) => {
      const saved = makeNode(input); board = { ...board, nodes: [saved] }; return saved;
    });
    const { host, node } = await renderBoard(() => board, { createWhiteboardNode });
    await act(async () => host.querySelector<HTMLButtonElement>('.wb-column-heading button[aria-label="Notiz hinzufügen"]')!.click());
    const draft = node('whiteboard-unsaved-draft');
    expect(draft.dataset).toMatchObject({ x: '216', y: '152' });
    await drag(draft, 'dragend', 640, 200);
    expect(createWhiteboardNode).not.toHaveBeenCalled();
    await act(async () => setText(draft.querySelector<HTMLTextAreaElement>('.wb-inline-draft-input')!, 'Loose thought'));
    await save();
    expect(createWhiteboardNode).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Loose thought', x: 640, y: 200, sectionId: null, planState: 'draft' }));
  });

  it('moves only assigned items with the heading during drag and saves the group once on release', async () => {
    const loose = makeNode({ id: 'loose', x: 300, y: 200 });
    let board: WhiteboardSnapshot = { nodes: [first, second, loose], edges: [], sections: [group] };
    const updateWhiteboardNode = vi.fn();
    const updateWhiteboardSection = vi.fn(async () => {
      const moved = { ...group, x: 320, y: 180 };
      board = { ...board, sections: [moved], nodes: [{ ...first, x: 336, y: 232 }, { ...second, x: 336, y: 354 }, loose] };
      return moved;
    });
    const { node } = await renderBoard(() => board, { updateWhiteboardSection, updateWhiteboardNode });
    const section = node('whiteboard-section:c1');
    const heading = section.querySelector('.wb-column-heading')!;
    expect(heading.textContent).toContain(column.title);
    await drag(section, 'drag', 250, 140);
    expect(section.dataset).toMatchObject({ x: '200', y: '100' });
    await drag(heading, 'drag', 250, 140);
    expect(node('n1').dataset).toMatchObject({ x: '266', y: '192' });
    await drag(heading, 'drag', 320, 180);
    expect(section.dataset).toMatchObject({ x: '320', y: '180' });
    expect(node('n1').dataset).toMatchObject({ x: '336', y: '232' });
    expect(node('n2').dataset).toMatchObject({ x: '336', y: '354' });
    expect(node('loose').dataset).toMatchObject({ x: '300', y: '200' });
    expect(updateWhiteboardSection).not.toHaveBeenCalled();
    await drag(heading, 'dragend', 320, 180);
    expect(updateWhiteboardSection).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', id: column.id, x: 320, y: 180, expectedUpdatedAt: column.updatedAt });
    expect(updateWhiteboardNode).not.toHaveBeenCalled();
  });

  it('offers reordering without dragging and disables the direction at each end of the column', async () => {
    let board: WhiteboardSnapshot = { nodes: [first, second], edges: [], sections: [group] };
    const moved = { ...first, y: second.y, updatedAt: '2026-01-01T00:00:01.000Z' };
    const updateWhiteboardNode = vi.fn(async ({ y }: { y: number }) => {
      board = { ...board, nodes: y > second.y ? [moved, { ...second, y: first.y }] : [first, second] };
      return board.nodes[0]!;
    });
    const { host, node } = await renderBoard(() => board, { updateWhiteboardNode });
    const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('.wb-inspector button')].find(item => item.textContent === label)!;
    await act(async () => host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click());
    expect(button('Nach oben').disabled).toBe(true);
    await act(async () => button('Nach unten').click());
    expect(updateWhiteboardNode).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', id: first.id, sectionId: column.id,
      x: first.x, y: second.y + 1, expectedUpdatedAt: first.updatedAt });
    expect(node(first.id).dataset.y).toBe('274');
    expect(node(second.id).dataset.y).toBe('152');
    expect(button('Nach unten').disabled).toBe(true);
    await act(async () => button('Nach oben').click());
    expect(updateWhiteboardNode).toHaveBeenNthCalledWith(2, { projectId: 'p', id: first.id, sectionId: column.id,
      x: first.x, y: first.y, expectedUpdatedAt: moved.updatedAt });
    expect(node(first.id).dataset.y).toBe('152');
  });

  it('uses the pointer to enter and leave a column and refreshes the saved positions and revisions', async () => {
    const original = makeNode({ x: 20, y: 200 });
    let board: WhiteboardSnapshot = { nodes: [original], edges: [], sections: [column] };
    const moved = makeNode({ sectionId: column.id, x: 275, y: 152, updatedAt: '2026-01-01T00:00:01.000Z' });
    const updateWhiteboardNode = vi.fn(async (input: Partial<WhiteboardNode>) => {
      const saved = input.sectionId ? moved : makeNode({ x: input.x, y: input.y });
      board = { ...board, nodes: [saved] }; return saved;
    });
    const { node, acceptWhiteboardNodeDraft, promoteWhiteboardNodeToCard } = await renderBoard(() => board, { updateWhiteboardNode });
    // At each edge the centre of the box and the pointer are on opposite sides.
    await drag(node('n1'), 'drag', 560, 200);
    expect(node('whiteboard-section:c1').querySelector('.wb-column-target')).not.toBeNull();
    expect(updateWhiteboardNode).not.toHaveBeenCalled();
    await drag(node('n1'), 'dragend', 560, 200);
    expect(node('whiteboard-section:c1').querySelector('.wb-column-target')).toBeNull();
    await save();
    expect(updateWhiteboardNode).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'n1', sectionId: column.id, expectedUpdatedAt: original.updatedAt }));
    expect(node('n1').dataset).toMatchObject({ x: '275', y: '152', width: '222', height: '110' });
    await drag(node('n1'), 'dragend', 120, 200);
    await save();
    expect(updateWhiteboardNode).toHaveBeenCalledTimes(2);
    expect(updateWhiteboardNode).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: 'n1', x: 120, y: 200, sectionId: null, expectedUpdatedAt: moved.updatedAt }));
    expect(node('n1').dataset).toMatchObject({ x: '120', y: '200' });
    expect(node('n1').dataset.width).toBeUndefined();
    expect(node('n1').dataset.height).toBeUndefined();
    expect(acceptWhiteboardNodeDraft).not.toHaveBeenCalled();
    expect(promoteWhiteboardNodeToCard).not.toHaveBeenCalled();
  });

  it('leaves a dropped box where it was released until its place in the column is saved', async () => {
    let board: WhiteboardSnapshot = { nodes: [makeNode({ x: 20, y: 200 })], edges: [], sections: [column] };
    let answer = (_saved: boolean) => {};
    const updateWhiteboardNode = vi.fn(() => new Promise<WhiteboardNode>((resolve, reject) => { answer = saved => {
      if (!saved) { reject(new Error('Datei gesperrt')); return; }
      board = { ...board, nodes: [makeNode({ sectionId: column.id, x: 275, y: 152 })] }; resolve(board.nodes[0]!);
    }; }));
    const { node } = await renderBoard(() => board, { updateWhiteboardNode });
    await drag(node('n1'), 'dragend', 560, 200);
    expect(node('n1').dataset).toMatchObject({ x: '560', y: '200' });
    await act(async () => answer(false));
    expect(node('n1').dataset).toMatchObject({ x: '20', y: '200' });
    await drag(node('n1'), 'dragend', 560, 200);
    await act(async () => answer(true));
    expect(node('n1').dataset).toMatchObject({ x: '275', y: '152' });
  });
});

it('previews local pointer connections and preserves untitled descriptions when the canvas or a node is clicked', async () => {
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  const board: WhiteboardSnapshot = { nodes: [makeNode(), makeNode({ id: 'n2', title: 'Target', x: 550 })], edges: [] };
  const createWhiteboardEdge = vi.fn(async input => {
    const edge = { ...input, id: 'saved', updatedAt: '', createdAt: '', cardId: null };
    board.edges.push(edge); return edge;
  });
  const createWhiteboardNode = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { whiteboard: vi.fn(async () => board), whiteboardFreeLines: vi.fn(async () => []),
    previewRepoMap: vi.fn(async () => ({ nodes: [], edges: [] })), createWhiteboardNode, createWhiteboardEdge });
  const click = (css: string) => act(async () => host.querySelector<HTMLButtonElement>(css)!.click());
  try {
    await act(async () => root.render(<WhiteboardView snapshot={snapshot} mutate={action => action()} onOpenCard={vi.fn()} />));
    await click('.wb-tool-connect');
    await click('[data-node-id="n1"]');
    expect(host.querySelector('.wb-connector-picker')).toBeTruthy();
    await click('[data-testid="empty-pane"]');
    expect(host.querySelector('.wb-connector-picker')).toBeNull();
    await click('[data-testid="drag-link"]');
    await click('.wb-connector-preview button[title="Target"]');
    expect(mockFitView).toHaveBeenLastCalledWith(expect.objectContaining({ nodes: [{ id: 'n2' }], padding: whiteboardFocus.padding }));
    await click('.wb-connector-preview button[aria-label="Beschriftung"]');
    expect(document.activeElement).toBe(host.querySelector('.wb-inspector [data-wb-field="title"]'));
    expect(host.querySelector('[data-edge-id="whiteboard-unsaved-edge"]')).toBeTruthy();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(host.querySelector('[data-edge-id="whiteboard-unsaved-edge"]')).toBeNull();
    expect(createWhiteboardEdge).not.toHaveBeenCalled();
    await click('[data-testid="drag-box"]');
    expect(host.querySelector('[data-edge-id="whiteboard-unsaved-edge"]')).toBeTruthy();
    await act(async () => { [...host.querySelectorAll('button')].find(item => item.textContent?.includes('Verbindung übernehmen'))!.click(); });
    expect(createWhiteboardEdge).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sourceId: 'n1', targetId: 'n2', planState: 'draft',
      expectedSourceUpdatedAt: board.nodes[0]!.updatedAt, expectedTargetUpdatedAt: board.nodes[1]!.updatedAt }));
    await click('[data-testid="empty-pane"]');
    await click('.wb-tool-shortcut[data-tool="text"]');
    await act(async () => setText(host.querySelector<HTMLTextAreaElement>('.wb-inspector textarea[maxlength="2000"]')!, 'Without title'));
    await click('[data-testid="empty-pane"]');
    await click('[data-node-id="n1"]');
    expect(host.querySelector<HTMLTextAreaElement>('.wb-inspector textarea[maxlength="2000"]')!.value).toBe('Without title');
    expect(createWhiteboardNode).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it('does not pass a remote image URL from a malformed preview response into the DOM', async () => {
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { whiteboard: vi.fn(async () => ({ nodes: [makeNode({ contentKind: 'image' })], edges: [] })),
    whiteboardImage: vi.fn(async () => 'https://example.invalid/blocked.png'), whiteboardFreeLines: vi.fn(async () => []),
    previewRepoMap: vi.fn(async () => ({ nodes: [], edges: [] })) });
  try {
    await act(async () => root.render(<WhiteboardView snapshot={snapshot} mutate={action => action()} onOpenCard={vi.fn()} />));
    expect(host.querySelector('.wb-image-preview img')).toBeNull();
    expect(host.textContent).toContain('Bild nicht verfügbar');
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it('keeps the tools in place and offers the actions of a marked box beside it', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const deleteWhiteboardNode = vi.fn(async () => undefined);
  const board: WhiteboardSnapshot = { nodes: [makeNode({ id: 'a', title: 'Einwurf' }), makeNode({ id: 'b', title: 'Preis' })], edges: [] };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('confirm', () => true);
  vi.stubGlobal('studio', { whiteboard: async () => board, whiteboardFreeLines: async () => [], deleteWhiteboardNode });
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<WhiteboardView snapshot={snapshot} mutate={action => action()} onOpenCard={vi.fn()} />));
  const tools = () => host.querySelectorAll('.sketch-shortcuts [data-tool]').length;
  const bar = () => host.querySelector('.wb-selection-bar');
  const action = (label: string) => [...bar()!.querySelectorAll('button')].find(item => item.textContent?.trim() === label)!;
  const before = tools();
  expect(before).toBeGreaterThan(4);
  expect(bar()).toBeNull();
  await act(async () => host.querySelector<HTMLElement>('[data-node-id="a"]')!.click());
  expect(tools()).toBe(before);
  expect(action('Verbinden').getAttribute('aria-pressed')).toBe('false');
  await act(async () => action('Verbinden').click());
  expect(host.querySelector('.wb-connector-picker')?.textContent).toContain('Einwurf');
  expect(bar()).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('.wb-tool-connect')!.click());
  await act(async () => action('Entfernen').click());
  expect(deleteWhiteboardNode).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'a' }));
  await act(async () => host.querySelector<HTMLButtonElement>('.wb-select-all')!.click());
  expect(tools()).toBe(before);
  expect(bar()?.textContent).toContain('Ausgewählt: 2');
  await act(async () => bar()!.querySelector<HTMLButtonElement>('.wb-selection-clear')!.click());
  expect(bar()).toBeNull();
});

it('says why the project cannot be left while a note is still being saved', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const board: WhiteboardSnapshot = { nodes: [], edges: [] };
  let finish: () => void = () => undefined;
  const createWhiteboardNode = vi.fn((input: Partial<WhiteboardNode>) => new Promise<WhiteboardNode>(resolve => {
    finish = () => { const saved = makeNode(input); board.nodes.push(saved); resolve(saved); };
  }));
  let leave: () => boolean = () => true;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { whiteboard: async () => ({ ...board, nodes: [...board.nodes] }), whiteboardFreeLines: async () => [], createWhiteboardNode });
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<WhiteboardView snapshot={snapshot} mutate={action => action()} onOpenCard={vi.fn()}
    registerLeaveGuard={guard => { leave = guard; return () => undefined; }} />));
  const notice = () => host.querySelector('.wb-leave-notice')?.textContent;
  expect(leave()).toBe(true);
  await act(async () => host.querySelector<HTMLButtonElement>('[data-tool="note"]')!.click());
  await act(async () => setText(host.querySelector<HTMLTextAreaElement>('.wb-unsaved-node .wb-inline-draft-input')!, 'Preis prüfen'));
  let allowed = true;
  await act(async () => { allowed = leave(); });
  expect(allowed).toBe(false);
  expect(createWhiteboardNode).toHaveBeenCalledOnce();
  expect(notice()).toBe('Dein Entwurf wird noch gespeichert. Danach kannst du wechseln.');
  await act(async () => finish());
  expect(notice()).toBe('Gespeichert. Du kannst jetzt wechseln.');
  expect(leave()).toBe(true);
});

describe('undo on the local Whiteboard', () => {
  async function open(nodes: WhiteboardNode[], history = { undo: true, redo: false }) {
    const stepWhiteboard = vi.fn(async (_input: { projectId: string; direction: 'undo' | 'redo' }) => undefined);
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const board: WhiteboardSnapshot = { nodes, edges: [], history };
    const updateWhiteboardNode = vi.fn(async (input: Partial<WhiteboardNode>) => {
      const saved = { ...board.nodes[0]!, ...input, updatedAt: '2026-01-01T00:00:05.000Z' } as WhiteboardNode;
      board.nodes = [saved, ...board.nodes.slice(1)];
      return saved;
    });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('studio', { whiteboard: async () => ({ ...board }), whiteboardFreeLines: async () => [], stepWhiteboard, updateWhiteboardNode });
    onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
    await act(async () => root.render(<WhiteboardView snapshot={snapshot} mutate={action => action()} onOpenCard={vi.fn()} />));
    const button = (name: string) => host.querySelector<HTMLButtonElement>(`.react-flow button[aria-label="${name}"]`)!;
    const press = (target: Element, init: KeyboardEventInit) => act(async () => {
      target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, ...init })); });
    return { host, board, stepWhiteboard, updateWhiteboardNode, button, press };
  }

  it('shows the earlier state without saving the taken back text again', async () => {
    const { host, board, stepWhiteboard, updateWhiteboardNode, button } = await open([makeNode({ shape: 'card', title: 'Neu' })]);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click());
    expect(button('Rückgängig').disabled).toBe(false);
    expect(button('Wiederholen').disabled).toBe(true);
    stepWhiteboard.mockImplementationOnce(async () => {
      board.nodes = [makeNode({ shape: 'card', title: 'Alt', updatedAt: '2026-01-01T00:00:09.000Z' })];
      board.history = { undo: false, redo: true };
    });
    await act(async () => button('Rückgängig').click());
    expect(stepWhiteboard).toHaveBeenCalledWith({ projectId: 'p', direction: 'undo' });
    expect(host.querySelector<HTMLInputElement>('[data-wb-field="title"]')!.value).toBe('Alt');
    expect(button('Rückgängig').disabled).toBe(true);
    expect(button('Wiederholen').disabled).toBe(false);
    await settleAutosave();
    expect(updateWhiteboardNode).not.toHaveBeenCalled();
  });

  it('clears the selection with its box and selects a box that returns', async () => {
    const { host, board, stepWhiteboard, button } = await open([makeNode()]);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click());
    stepWhiteboard.mockImplementationOnce(async () => { board.nodes = []; board.history = { undo: false, redo: true }; });
    await act(async () => button('Rückgängig').click());
    expect(host.querySelector('.wb-selection-bar')).toBeNull();
    stepWhiteboard.mockImplementationOnce(async () => { board.nodes = [makeNode()]; board.history = { undo: true, redo: false }; });
    await act(async () => button('Wiederholen').click());
    expect(stepWhiteboard).toHaveBeenLastCalledWith({ projectId: 'p', direction: 'redo' });
    expect(host.querySelector('.wb-selection-bar')).not.toBeNull();
  });

  it('listens to the usual keys on the canvas and leaves text fields alone', async () => {
    const { host, board, stepWhiteboard, press } = await open([makeNode({ shape: 'card' })], { undo: true, redo: true });
    const canvas = host.querySelector('.wb-canvas')!;
    await press(canvas, { key: 'z' });
    await press(canvas, { key: 'Z', shiftKey: true });
    await press(canvas, { key: 'y' });
    expect(stepWhiteboard.mock.calls.map(([input]) => input.direction)).toEqual(['undo', 'redo', 'redo']);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click());
    await press(host.querySelector('[data-wb-field="title"]')!, { key: 'z' });
    expect(stepWhiteboard).toHaveBeenCalledTimes(3);
  });

  it('keeps listening when the focused element disappears, but not after leaving the whiteboard', async () => {
    const { host, board, stepWhiteboard, press } = await open([makeNode()]);
    const chat = document.createElement('button'); document.body.append(chat);
    onTestFinished(() => chat.remove());
    const canvas = host.querySelector<HTMLElement>('.wb-canvas')!;
    await press(document.body, { key: 'z' });
    expect(stepWhiteboard).not.toHaveBeenCalled();
    canvas.focus(); canvas.blur();
    expect(document.activeElement).toBe(document.body);
    await press(document.body, { key: 'z' });
    expect(stepWhiteboard).toHaveBeenCalledTimes(1);
    canvas.focus(); chat.focus(); chat.blur();
    await press(document.body, { key: 'z' });
    expect(stepWhiteboard).toHaveBeenCalledTimes(1);
  });

  it('waits for text that is not saved yet and offers undo right after', async () => {
    const { host, stepWhiteboard, button, press } = await open([makeNode({ shape: 'card' })], { undo: false, redo: false });
    await act(async () => host.querySelector<HTMLButtonElement>('[data-node-id="n1"]')!.click());
    await act(async () => setText(host.querySelector<HTMLInputElement>('[data-wb-field="title"]')!, 'Neuer Titel'));
    expect(button('Rückgängig').disabled).toBe(true);
    await press(host.querySelector('.wb-canvas')!, { key: 'z' });
    expect(stepWhiteboard).not.toHaveBeenCalled();
    await settleAutosave();
    expect(button('Rückgängig').disabled).toBe(false);
  });

  it('offers undo right after a new note is saved', async () => {
    const { host, button } = await open([], { undo: false, redo: false });
    const created = vi.fn(async (input: Partial<WhiteboardNode>) => makeNode(input));
    Object.assign(window.studio, { createWhiteboardNode: created });
    await act(async () => host.querySelector<HTMLButtonElement>('[data-tool="note"]')!.click());
    await act(async () => setText(host.querySelector<HTMLTextAreaElement>('.wb-unsaved-node .wb-inline-draft-input')!, 'Preis prüfen'));
    await settleAutosave();
    expect(created).toHaveBeenCalledOnce();
    expect(button('Rückgängig').disabled).toBe(false);
  });

  it('explains a step that no longer fits and shows the current state', async () => {
    const { host, board, stepWhiteboard, button } = await open([makeNode({ shape: 'card', title: 'Vorher' })]);
    stepWhiteboard.mockImplementationOnce(async () => {
      board.nodes = [makeNode({ shape: 'card', title: 'Von woanders' })]; board.history = { undo: false, redo: false };
      throw new Error("Error invoking remote method 'studio:stepWhiteboard': Error: " + WHITEBOARD_STEP_CONFLICT);
    });
    await act(async () => button('Rückgängig').click());
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Diese Stelle auf dem Whiteboard wurde inzwischen geändert.');
    expect(host.textContent).toContain('Von woanders');
    expect(button('Rückgängig').disabled).toBe(true);
  });
});
