// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NodeChangeset, type Edge, type Node } from '@xyflow/react';
import type { ProjectSnapshot, WhiteboardNode, WhiteboardSnapshot } from '../../src/shared/types';
import type { WhiteboardChange } from '../../src/shared/whiteboard-changes';

type Flow = { fitViewOptions?: unknown; edgeTypes?: object; nodes: Node[]; edges: Edge[]; selectionOnDrag: boolean; elementsSelectable?: boolean; nodesDraggable: boolean;
  onNodesChange(changes: NodeChangeset): void; onSelectionChange(value: { nodes: Array<{ id: string }> }): void };
const flow = vi.hoisted(() => ({ props: null as unknown }));
const fitView = vi.hoisted(() => vi.fn().mockResolvedValue(true));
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
      const { onInit } = props;
      React.useEffect(() => { onInit({ fitView, getNode: (id: string) => (flow.props as Flow).nodes.find(item => item.id === id) }); }, [onInit]);
      // Like the real canvas: it reports what it still shows as selected whenever the handler changes, one step behind the board.
      const { onSelectionChange } = props;
      const marked = props.nodes.filter(item => item.selected).map(item => item.id).join();
      React.useEffect(() => { onSelectionChange({ nodes: marked ? marked.split(',').map(id => ({ id })) : [] }); }, [marked, onSelectionChange]);
      return <div className="fake-flow">{props.children}</div>;
    },
    NodeResizer: () => null, Background: () => null, Controls: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>, MiniMap: () => null,
    ViewportPortal: ({ children }: { children: React.ReactNode }) => children,
  };
});

import { whiteboardFocus } from '../../src/renderer/components/WhiteboardShortcuts';
import { WhiteboardView } from '../../src/renderer/components/WhiteboardView';
import type { SketchRequest } from '../../src/renderer/chat-sketch-layout';

const at = '2026-01-01';
const node = (id: string, x: number): WhiteboardNode => ({ id, projectId: 'p', title: id, description: '', x, y: 80, width: null, height: null,
  shape: 'card', reference: null, planState: 'draft', createdAt: at, updatedAt: at });
const request = (title: string, projectId = 'p'): SketchRequest => ({ projectId, title, body: '', onSaved: vi.fn(),
  sketch: { boxes: [{ title: 'Einwurf', text: '', shape: 'step' }, { title: 'Ausgabe', text: 'Mit Geräusch', shape: 'step' }], lines: [{ from: 0, to: 1, label: 'dann' }] } });

let host: HTMLDivElement, root: Root, saved: WhiteboardSnapshot, freeLines: unknown[];
const apply = vi.fn(), closed = vi.fn(), create = vi.fn();
const props = () => flow.props as Flow;
const titles = () => [...host.querySelectorAll('.wb-proposal li button')].map(item => item.textContent);
const find = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const button = (text: string, within = '') => [...host.querySelectorAll<HTMLButtonElement>(within + ' button')].find(item => item.textContent?.includes(text)) ?? null;
const click = async (target: HTMLElement | null) => { if (!target) throw new Error('missing control'); await act(async () => target.click()); };
const show = (sketch?: SketchRequest, cards: object[] = []) => act(async () => root.render(<WhiteboardView snapshot={{ project: { id: 'p', name: 'Automat' }, cards, columns: [], agents: [], sessions: [], queue: { state: 'off' } } as unknown as ProjectSnapshot}
  mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} sketch={sketch} onSketchClosed={closed} />));

beforeEach(() => {
  for (const mock of [apply, closed, create, fitView]) mock.mockReset();
  freeLines = [];
  saved = { nodes: [node('Alt', 0), node('Rand', 300)], edges: [], history: { undo: false, redo: false } };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { whiteboard: async () => saved, whiteboardFreeLines: async () => freeLines, applyWhiteboardChanges: apply, createWhiteboardNode: create });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe('a sketch from the project chat on the whiteboard', () => {
  it('appears as a proposal below the saved boxes, and only applying it saves', async () => {
    const sketch = request('Ablauf');
    await show(sketch);
    expect(titles()).toEqual(['Ablauf', 'Einwurf', 'Ausgabe', 'Einwurf → Ausgabe']);
    expect(props().nodes).toHaveLength(5);
    expect(props().nodes.slice(2).every(item => item.position.y > 190)).toBe(true);
    expect(apply).not.toHaveBeenCalled();
    apply.mockImplementation(async ({ changes }: { changes: WhiteboardChange[] }) => {
      saved = { ...saved, nodes: [...saved.nodes, ...changes.flatMap(change => change.kind === 'create-node' ? [{ ...node(change.id, change.x), title: change.title }] : [])], history: { undo: true, redo: false } };
    });
    await click(button('Übernehmen · 4'));
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply.mock.calls[0]![0].changes.map((change: WhiteboardChange) => change.kind)).toEqual(['create-node', 'create-node', 'create-node', 'create-edge']);
    expect(sketch.onSaved).toHaveBeenCalledTimes(1);
    expect(closed).toHaveBeenCalledTimes(1);
    expect(find('.wb-proposal')).toBeNull();
    expect(host.textContent).toContain('Übernommen. Rückgängig mit Strg+Z.');
    // The same request does not come back after it was saved.
    await show(sketch);
    expect(find('.wb-proposal')).toBeNull();
  });

  it('is gone without a trace after discarding it', async () => {
    const sketch = request('Ablauf');
    await show(sketch);
    await click(button('Verwerfen', '.wb-proposal'));
    expect([find('.wb-proposal'), props().nodes.length, apply.mock.calls.length, vi.mocked(sketch.onSaved!).mock.calls.length, closed.mock.calls.length]).toEqual([null, 2, 0, 0, 1]);
  });

  it('keeps the draft and the reason when saving fails', async () => {
    const sketch = request('Ablauf');
    await show(sketch);
    apply.mockRejectedValue(new Error('Synthetic failure'));
    await click(button('Übernehmen · 4'));
    expect(host.textContent).toContain('Synthetic failure');
    expect(titles()).toHaveLength(4);
    expect(sketch.onSaved).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
  });

  it('replaces an older sketch and leaves the selection of an area first', async () => {
    await show();
    await click(find('.wb-select-all'));
    expect(find('.wb-select-active')).not.toBeNull();
    await show(request('Erster'));
    expect(find('.wb-select-active')).toBeNull();
    expect(titles()[0]).toBe('Erster');
    await show(request('Zweiter'));
    expect(titles()).toEqual(['Zweiter', 'Einwurf', 'Ausgabe', 'Einwurf → Ausgabe']);
  });

  it('offers no second way to change the canvas while a sketch is compared', async () => {
    await show(request('Ablauf'));
    expect(props().nodesDraggable).toBe(false);
    expect(props().elementsSelectable).toBe(false);
    expect([...host.querySelectorAll<HTMLButtonElement>('.wb-select-all, .wb-heading-actions .secondary-button')].filter(item => !item.disabled && /auswählen|wählen/i.test(item.textContent ?? ''))).toEqual([]);
    await act(async () => { find('.wb-canvas')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true, cancelable: true })); });
    expect(props().nodes.some(item => item.id === 'whiteboard-unsaved-draft')).toBe(false);
    expect(titles()).toHaveLength(4);
  });

  it('opens on the new boxes with room around them, and leaves the view alone afterwards', async () => {
    const frame = () => act(() => new Promise<void>(done => { requestAnimationFrame(() => requestAnimationFrame(() => done())); }));
    await show(request('Ablauf'));
    await frame();
    const drawn = props().nodes.slice(2).map(item => ({ id: item.id }));
    expect(drawn).toHaveLength(3);
    // A plain number would mean pixels on this canvas.
    expect(fitView).toHaveBeenLastCalledWith(expect.objectContaining({ nodes: drawn, padding: whiteboardFocus.padding }));
    expect(props().fitViewOptions).toMatchObject({ nodes: drawn, padding: whiteboardFocus.padding });
    fitView.mockClear();
    await click(button('Verwerfen', '.wb-proposal'));
    await frame();
    expect(fitView).not.toHaveBeenCalled();
  });

  it('draws saved and proposed connections alike, ending at both boxes', async () => {
    saved = { ...saved, edges: [{ id: 'alt', projectId: 'p', sourceId: 'Rand', targetId: 'Alt', label: '', lineStyle: 'solid', endMarker: 'arrow', planState: 'draft', cardId: null, createdAt: at, updatedAt: at }] };
    await show(request('Ablauf'));
    expect(props().edges).toHaveLength(2);
    expect(new Set(props().edges.map(item => item.type))).toEqual(new Set(['boxLine']));
    expect(props().edgeTypes).toHaveProperty('boxLine');
  });

  it('puts the note for an empty whiteboard away while a sketch is compared', async () => {
    saved = { ...saved, nodes: [] };
    await show();
    expect(find('.wb-welcome')).not.toBeNull();
    await show(request('Automat'));
    expect(titles()).toContain('Einwurf');
    expect(find('.wb-welcome')).toBeNull();
    await click(button('Verwerfen', '.wb-proposal'));
    expect(find('.wb-welcome')).not.toBeNull();
  });

  it('stays clear of lines that were drawn by hand', async () => {
    freeLines = [{ id: 'line', projectId: 'p', x1: 10, y1: 900, x2: 200, y2: 640, label: '', lineStyle: 'solid', endMarker: 'none', planState: 'draft', createdAt: at, updatedAt: at }];
    await show(request('Ablauf'));
    expect(Math.min(...props().nodes.slice(2).map(item => item.position.y))).toBeGreaterThan(900);
  });

  it('ignores the sketch of another project', async () => {
    await show(request('Fremd', 'other'));
    expect(find('.wb-proposal')).toBeNull();
  });

  describe('with cards that exist', () => {
    const open = { id: 'c1', title: 'Münzschlitz bauen' }, frame = () => act(() => new Promise<void>(done => { requestAnimationFrame(() => requestAnimationFrame(() => done())); }));
    const linked = (cardId: string, y = 400) => ({ ...node('Box ' + cardId, 0), y, reference: { kind: 'card' as const, cardId } });
    const plan = (...cards: string[]): SketchRequest => ({ ...request('Plan'), sketch: { boxes: cards.map(cardId => ({ title: 'Früher ' + cardId, text: '', shape: 'card', cardId })), lines: [{ from: 0, to: 1, label: '' }] } });
    const boxes = () => [...host.querySelectorAll('.wb-proposal li')].map(item => item.textContent);

    it('places open cards and draws an ordinary box for an archived one', async () => {
      await show(plan('c1', 'gone'), [open, { id: 'gone', title: 'Alt', archivedAt: at }]);
      expect(boxes()).toEqual(['Plan', 'Münzschlitz bauenVorhandene Karte', 'Früher gone', 'Münzschlitz bauen → Früher goneNeu']);
      await click(button('Übernehmen · 4'));
      expect(apply.mock.calls[0]![0].changes.map((change: { cardId?: string }) => change.cardId)).toEqual([undefined, 'c1', undefined, undefined]);
    });

    it('marks a card that is archived while someone still compares', async () => {
      const sketch = plan('c1', 'c2'), other = { id: 'c2', title: 'Preisschild' };
      await show(sketch, [open, other]);
      expect(button('Übernehmen')!.disabled).toBe(false);
      await show(sketch, [open]);
      expect(boxes()[2]).toContain('Inzwischen geändert');
      expect(button('Übernehmen')!.disabled).toBe(true);
    });

    it('opens on the boxes that a new line joins, and says when nothing is missing', async () => {
      saved = { ...saved, nodes: [...saved.nodes, linked('c1'), linked('c2', 700)] };
      await show(plan('c1', 'c2'), [open]);
      await frame();
      expect(boxes()).toHaveLength(1);
      expect(props().fitViewOptions).toMatchObject({ nodes: [{ id: 'Box c1' }, { id: 'Box c2' }] });
      saved = { ...saved, edges: [{ id: 'there', projectId: 'p', sourceId: 'Box c1', targetId: 'Box c2', label: '', lineStyle: 'solid', endMarker: 'arrow', planState: 'draft', cardId: null, createdAt: at, updatedAt: at }] };
      await act(async () => root.unmount());
      root = createRoot(host);
      await show(plan('c1', 'c2'), [open]);
      expect(find('.wb-proposal')).toBeNull();
      expect(host.textContent).toContain('Diese Skizze liegt schon auf dem Whiteboard.');
      expect(props().nodes.filter(item => item.selected).map(item => item.id)).toEqual(['Box c1']);
      expect(closed).toHaveBeenCalledTimes(1);
    });
  });
});
