// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NodeChangeset, type Node } from '@xyflow/react';
import type { ProjectSnapshot, WhiteboardNode } from '../../src/shared/types';

type Flow = { nodes: Node[]; onNodesChange(changes: NodeChangeset): void; onSelectionChange(value: { nodes: Array<{ id: string }> }): void };
const flow = vi.hoisted(() => ({ props: null as unknown, reports: 0, painted: null as (() => void) | null }));
vi.mock('@xyflow/react', async importOriginal => {
  const React = await import('react');
  const { NodeChangeset, useNodesState } = await importOriginal<typeof import('@xyflow/react')>();
  return {
    NodeChangeset, useNodesState,
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
    MarkerType: { ArrowClosed: 'arrowclosed' }, SelectionMode: { Partial: 'partial' },
    useNodesStore: () => '', useViewportStore: () => '',
    ReactFlow: (props: Flow & { children: React.ReactNode; onInit: (api: unknown) => void }) => {
      flow.props = props;
      const { onInit, onSelectionChange } = props;
      React.useEffect(() => { onInit({ fitView: async () => true, getNode: (id: string) => (flow.props as Flow).nodes.find(item => item.id === id) }); }, [onInit]);
      // Like the real canvas: it reports what it shows as selected after every change and again whenever the handler is a new one.
      React.useLayoutEffect(() => { const now = flow.painted; flow.painted = null; now?.(); });
      const marked = props.nodes.filter(item => item.selected).map(item => item.id).join();
      React.useEffect(() => {
        if (++flow.reports > 80) throw new Error('The list and the canvas keep correcting each other.');
        onSelectionChange({ nodes: marked ? marked.split(',').map(id => ({ id })) : [] });
      }, [marked, onSelectionChange]);
      return <div className="fake-flow">{props.children}</div>;
    },
    NodeResizer: () => null, Background: () => null, Controls: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>, MiniMap: () => null,
    ViewportPortal: ({ children }: { children: React.ReactNode }) => children,
  };
});

import { WhiteboardView } from '../../src/renderer/components/WhiteboardView';

const node = (id: string, x: number): WhiteboardNode => ({ id, projectId: 'p', title: id, description: '', x, y: 80, width: null, height: null,
  shape: 'card', reference: null, planState: 'draft', createdAt: '2026-01-01', updatedAt: '2026-01-01' });

let host: HTMLDivElement, root: Root;
const props = () => flow.props as Flow;
const listed = () => [...host.querySelectorAll<HTMLInputElement>('.wb-area-list input[type=checkbox]')];
const box = (title: string) => listed().find(item => item.parentElement!.textContent === title)!;
const inList = () => listed().filter(item => item.checked).map(item => item.parentElement!.textContent);
const onCanvas = () => props().nodes.filter(item => item.selected).map(item => item.id);
const draw = () => act(async () => root.render(<WhiteboardView snapshot={{ project: { id: 'p', name: 'Laden' }, cards: [], columns: [], agents: [], sessions: [], queue: { state: 'off' } } as unknown as ProjectSnapshot}
  mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />));
const mark = (id: string) => new NodeChangeset([{ type: 'select', id, selected: true }]);

beforeEach(async () => {
  flow.reports = 0; flow.painted = null;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { whiteboard: async () => ({ nodes: [node('Kasse', 0), node('Regal', 300)], edges: [], history: { undo: false, redo: false } }), whiteboardFreeLines: async () => [] });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await draw();
  await act(async () => [...host.querySelectorAll('button')].find(item => item.textContent?.includes('Bereich wählen'))!.click());
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it('leaves a box out that is taken out of the list while the canvas still has to repeat its old selection', async () => {
  await act(async () => props().onNodesChange(mark('Kasse')));
  expect([inList(), onCanvas()]).toEqual([['Kasse'], ['Kasse']]);
  // Something else draws the page again. The click comes right after that picture, its report only after the click.
  flow.painted = () => box('Kasse').click();
  await draw();
  expect([inList(), onCanvas()]).toEqual([[], []]);
});

it('shows the same boxes in the list and on the canvas when both change at the same moment', async () => {
  flow.painted = () => box('Regal').click();
  await act(async () => props().onNodesChange(mark('Kasse')));
  expect(inList()).toHaveLength(1);
  expect(onCanvas()).toEqual(inList());
});

it('still follows a new choice on the canvas after the list was used', async () => {
  await act(async () => props().onNodesChange(mark('Kasse')));
  await act(async () => box('Kasse').click());
  await act(async () => props().onNodesChange(mark('Kasse')));
  expect([inList(), onCanvas()]).toEqual([['Kasse'], ['Kasse']]);
  await act(async () => props().onNodesChange(mark('Regal')));
  expect([inList(), onCanvas()]).toEqual([['Kasse', 'Regal'], ['Kasse', 'Regal']]);
});
