// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectSnapshot, WhiteboardNode } from '../../src/shared/types';

const fitView = vi.hoisted(() => vi.fn().mockResolvedValue(true));
vi.mock('@xyflow/react', async () => {
  const React = await import('react');
  return {
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
    MarkerType: { ArrowClosed: 'arrowclosed' }, SelectionMode: { Partial: 'partial' },
    useNodesStore: () => '', useViewportStore: () => '',
    useNodesState: (initial: unknown[]) => {
      const [nodes, setNodes] = React.useState(initial);
      return [nodes, setNodes, () => undefined];
    },
    ReactFlow: ({ children, nodes, onInit }: { children: React.ReactNode; nodes: Array<{ id: string; className?: string }>;
      onInit: (api: unknown) => void }) => {
      React.useEffect(() => { onInit({ fitView, screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }) }); }, [onInit]);
      return <div>{nodes.map((node) => <div key={node.id} data-node-id={node.id} className={node.className} />)}{children}</div>;
    },
    NodeResizer: () => null, Background: () => null, Controls: () => null, MiniMap: () => null,
    ViewportPortal: ({ children }: { children: React.ReactNode }) => children,
  };
});

import { setReduceMotion } from '../../src/renderer/motion';
import { whiteboardFocus } from '../../src/renderer/components/WhiteboardShortcuts';
import { WhiteboardView } from '../../src/renderer/components/WhiteboardView';

const whiteboardNode = (id: string, title: string, reference: WhiteboardNode['reference'] = null): WhiteboardNode => ({
  id, projectId: 'p', title, description: '', x: 100, y: 80, width: 220, height: null, shape: 'card',
  reference, planState: 'draft', createdAt: '2026-01-01', updatedAt: '2026-01-01',
});

describe('Whiteboard box finder', () => {
  it('finds the current linked card title and pans to its draft box without changing the plan', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const updateWhiteboardNode = vi.fn();
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      whiteboard: vi.fn().mockResolvedValue({ nodes: [whiteboardNode('linked', 'Alter Titel', { kind: 'card', cardId: 'card-1' }),
        whiteboardNode('other', 'Anderer Bereich')], edges: [] }),
      whiteboardFreeLines: vi.fn().mockResolvedValue([]), updateWhiteboardNode,
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={{ project: { id: 'p', name: 'Beispiel' },
        cards: [{ id: 'card-1', title: 'Küche planen', columnId: 'todo' }], columns: [{ id: 'todo', name: 'To Do' }],
        queue: { state: 'idle' } } as ProjectSnapshot} mutate={async <T,>(action: () => Promise<T>) => action()}
        onOpenCard={() => undefined} />); });
      fitView.mockClear();
      // The tools of the heading show an icon and still have their names.
      const find = host.querySelector<HTMLElement>('.wb-node-index summary')!;
      expect([find.title, find.textContent]).toEqual(['Box finden', 'Box finden']);
      expect(find.querySelector('svg')).not.toBeNull();
      const area = host.querySelector<HTMLButtonElement>('.wb-select-toggle')!;
      expect([area.title, area.textContent]).toEqual(['Bereich wählen', 'Bereich wählen']);
      await act(async () => find.click());
      const search = host.querySelector<HTMLInputElement>('.wb-node-index input[type="search"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(search, 'kuche');
        search.dispatchEvent(new Event('input', { bubbles: true }));
      });
      const results = [...host.querySelectorAll<HTMLButtonElement>('.wb-node-index-results button')];
      expect(results).toHaveLength(1);
      expect(results[0]?.textContent).toContain('Küche planen');
      expect(results[0]?.textContent).toContain('Entwurf');
      await act(async () => { results[0]!.click(); });
      expect(fitView).toHaveBeenLastCalledWith(expect.objectContaining({ nodes: [{ id: 'linked' }], padding: whiteboardFocus.padding, duration: 180 }));
      setReduceMotion(true);
      await act(async () => { results[0]!.click(); });
      expect(fitView).toHaveBeenLastCalledWith(expect.objectContaining({ nodes: [{ id: 'linked' }], duration: 0 }));
      expect(host.querySelector('[data-node-id="linked"]')?.classList.contains('wb-node-search-focus')).toBe(true);
      expect(host.querySelector<HTMLDetailsElement>('.wb-node-index')?.open).toBe(false);
      expect(document.activeElement).toBe(host.querySelector('.wb-node-index summary'));
      expect(updateWhiteboardNode).not.toHaveBeenCalled();
    } finally {
      setReduceMotion(false);
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });
});
