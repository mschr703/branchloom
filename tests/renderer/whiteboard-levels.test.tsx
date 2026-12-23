// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { StudioAPI } from '../../src/shared/types';

type Camera = { x: number; y: number; zoom: number };
type FlowNode = { id: string; className?: string; selected?: boolean; data: { label?: React.ReactNode } };
const flow = vi.hoisted(() => ({ camera: { x: 0, y: 0, zoom: 1 } as Camera, fits: [] as unknown[] }));

vi.mock('@xyflow/react', async importOriginal => {
  const React = await import('react');
  const { NodeChangeset, useNodesState } = await importOriginal<typeof import('@xyflow/react')>();
  return {
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
    MarkerType: { ArrowClosed: 'arrowclosed' }, SelectionMode: { Partial: 'partial' },
    useNodesState, NodeChangeset, useNodesStore: () => '', useViewportStore: () => '',
    ReactFlow: ({ children, nodes, onInit, onNodeClick, onPaneClick }: { children: React.ReactNode; nodes: FlowNode[]; onInit: (api: unknown) => void;
      onNodeClick: (event: unknown, node: FlowNode) => void; onPaneClick: (event: unknown) => void }) => {
      React.useEffect(() => { onInit({
        fitView: async (options: unknown) => { flow.fits.push(options); flow.camera = { x: -1, y: -1, zoom: .5 }; return true; },
        getViewport: () => flow.camera, setViewport: async (next: Camera) => { flow.camera = { x: next.x, y: next.y, zoom: next.zoom }; return true; },
        getInternalNode: () => ({ measured: { width: 220, height: 90 } }), getNode: (id: string) => ({ id }),
        screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }) }); }, [onInit]);
      return <div className="react-flow"><div className="react-flow__renderer">
        <button type="button" data-testid="pane" onClick={onPaneClick} />
        {nodes.map(node => <div key={node.id} data-id={node.id} className={'react-flow__node ' + (node.className ?? '') + (node.selected ? ' selected' : '')}
          onClick={event => onNodeClick(event, node)}>{node.data.label}</div>)}</div>{children}</div>;
    },
    NodeResizer: () => null, Background: () => null, Controls: ({ children }: { children?: React.ReactNode }) => children ?? null, MiniMap: () => null,
    ViewportPortal: ({ children }: { children: React.ReactNode }) => children, NodeToolbar: ({ children }: { children: React.ReactNode }) => children,
  };
});

import { StudioStore } from '../../src/main/store';
import { createWhiteboardEdge, createWhiteboardNode, createWhiteboardSection, deleteWhiteboardNode, updateWhiteboardNode, whiteboardSnapshot } from '../../src/main/whiteboard';
import { WhiteboardHistory } from '../../src/main/whiteboard-history';
import { createWhiteboardFreeLine, whiteboardFreeLines } from '../../src/main/whiteboard-lines';
import { WhiteboardView } from '../../src/renderer/components/WhiteboardView';
import { setReduceMotion } from '../../src/renderer/motion';
import type { SketchRequest } from '../../src/renderer/chat-sketch-layout';

const wait = (ms = 60) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
const setText = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field) as object, 'value')?.set?.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
};
/** Only what happens to the canvas. The details beside it fade on their own. */
let moves: Array<Array<{ transform?: string }>> = [];
beforeEach(() => {
  flow.camera = { x: 0, y: 0, zoom: 1 }; flow.fits = []; moves = [];
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value(this: Element, frames: typeof moves[number]) {
    if (this.matches('.react-flow__renderer')) moves.push(frames);
  } });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => { setReduceMotion(false); vi.restoreAllMocks(); });

/** The view on a real local database, so that both sides agree on what a level holds. */
async function open(fill: (add: (title: string, extra?: object) => string, projectId: string, store: StudioStore) => void = () => undefined, openNodeId?: (store: StudioStore, projectId: string) => string) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-levels-view-'));
  mkdirSync(join(root, 'project'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const projectId = store.createProject({ name: 'Beispielprojekt', path: join(root, 'project') }).id;
  fill((title, extra = {}) => createWhiteboardNode(store, { projectId, title, x: 40, y: 40, planState: 'draft', ...extra }).id, projectId, store);
  const steps = new WhiteboardHistory(store);
  const studio: Partial<StudioAPI> = {
    whiteboard: async id => ({ ...whiteboardSnapshot(store, id), history: steps.state(id) }), whiteboardFreeLines: async id => whiteboardFreeLines(store, id),
    createWhiteboardNode: vi.fn(async input => steps.record(projectId, () => createWhiteboardNode(store, input))),
    updateWhiteboardNode: vi.fn(async input => steps.record(projectId, () => updateWhiteboardNode(store, input))),
    deleteWhiteboardNode: vi.fn(async input => steps.record(projectId, () => deleteWhiteboardNode(store, input), [input.id])),
    createWhiteboardSection: async input => steps.record(projectId, () => createWhiteboardSection(store, input)),
    createWhiteboardFreeLine: async input => steps.record(projectId, () => createWhiteboardFreeLine(store, input)),
    stepWhiteboard: async input => steps.step(input),
  };
  const prior = Object.getOwnPropertyDescriptor(window, 'studio');
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  const host = document.createElement('div'); document.body.append(host);
  const view = createRoot(host);
  onTestFinished(async () => {
    await act(async () => { view.unmount(); });
    host.remove(); store.close(); rmSync(root, { recursive: true, force: true });
    if (prior) Object.defineProperty(window, 'studio', prior); else Reflect.deleteProperty(window, 'studio');
  });
  const snapshot = store.snapshot(projectId);
  const target = openNodeId?.(store, projectId);
  const show = async (sketch?: SketchRequest) => {
    await act(async () => { view.render(<WhiteboardView snapshot={snapshot} mutate={async action => action()} onOpenCard={() => undefined} openNodeId={target} sketch={sketch} />); });
    await wait();
  };
  await show();
  const box = (title: string) => [...host.querySelectorAll<HTMLElement>('.react-flow__node')].find(node => node.textContent?.includes(title));
  const button = (name: string | RegExp, within: Element = host) => [...within.querySelectorAll<HTMLButtonElement>('button')]
    .find(item => [item.textContent?.trim(), item.getAttribute('aria-label')].some(text => text != null && (typeof name === 'string' ? text === name : name.test(text))))!;
  const press = async (target: HTMLElement | undefined, detail = 1) => {
    await act(async () => { target!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail })); });
    await wait();
  };
  return { host, store, studio, projectId, show, box, button, press, path: () => host.querySelector('.wb-path')?.textContent ?? null,
    nodes: () => whiteboardSnapshot(store, projectId).nodes, titles: () => [...host.querySelectorAll('.react-flow__node strong')].map(node => node.textContent) };
}

describe('sub-boards on the local Whiteboard', () => {
  it('makes a sub-board, opens it, works inside and returns to the same place', async () => {
    const { host, studio, box, button, press, path, nodes, titles } = await open(add => { add('Stadt'); });
    expect(path()).toBeNull();
    await press(host.querySelector<HTMLElement>('.wb-tool-add')!);
    await press(host.querySelector<HTMLElement>('[data-wb-tool="board"]')!);
    // The name is ready to be overwritten.
    const name = host.querySelector<HTMLTextAreaElement>('.wb-node-board textarea')!;
    expect([name.value, name.selectionStart, name.selectionEnd]).toEqual(['Unterboard', 0, 'Unterboard'.length]);
    await act(async () => { setText(name, 'Automat'); });
    await wait(720);
    await act(async () => { name.blur(); });
    const board = nodes().find(node => node.subBoard)!;
    expect(board).toMatchObject({ title: 'Automat', planState: 'accepted' });
    expect(box('Automat')!.textContent).toContain('Leer');

    flow.camera = { x: 120, y: -80, zoom: .7 };
    await press(button('Öffnen: Automat', box('Automat')));
    expect(path()).toBe('Whiteboard/Automat');
    expect(titles()).toEqual([]);
    expect(host.querySelector('.wb-welcome')!.textContent).toContain('Automat ist noch leer.');
    expect(flow.camera).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(host.querySelector('.wb-heading h2')!.textContent).toBe('Automat');

    await press(button('Notiz beginnen'));
    await act(async () => { setText(host.querySelector<HTMLTextAreaElement>('.wb-unsaved-node textarea')!, 'Münzfach'); });
    await wait(720);
    expect(studio.createWhiteboardNode).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Münzfach', boardId: board.id }));
    expect(titles()).toEqual([]);
    expect(box('')).toBeDefined();
    flow.camera = { x: 33, y: 44, zoom: 1.5 };
    await press(host.querySelector<HTMLElement>('[data-testid="pane"]')!);
    await press(button('Zurück zu Whiteboard'));
    expect(path()).toBeNull();
    expect(flow.camera).toEqual({ x: 120, y: -80, zoom: .7 });
    expect(titles()).toEqual(['Stadt', 'Automat']);
    expect(box('Automat')!.classList.contains('selected')).toBe(true);
    expect(box('Automat')!.textContent).toContain('1 Element');

    // Inside, the last place is remembered as well. A double click opens too.
    await press(box('Automat'), 2);
    expect(path()).toBe('Whiteboard/Automat');
    expect(flow.camera).toEqual({ x: 33, y: 44, zoom: 1.5 });
    expect(titles()).toEqual(['Münzfach']);
    await press(button('Whiteboard'));
    expect(flow.camera).toEqual({ x: 120, y: -80, zoom: .7 });
  });

  it('puts areas and lines on the open level and offers board-wide actions only on the main board', async () => {
    const { host, store, projectId, box, button, press } = await open(add => { add('Automat', { subBoard: true }); add('Stadt'); });
    const inner = whiteboardSnapshot(store, projectId).nodes[0]!.id;
    expect(button('Git-Struktur ansehen')).toBeDefined();
    expect(host.querySelector('.wb-board-map')).not.toBeNull();
    await press(button('Öffnen: Automat'));
    expect(button('Git-Struktur ansehen')).toBeUndefined();
    expect(host.querySelector('.wb-board-map')).toBeNull();
    await press(host.querySelector<HTMLElement>('.wb-tool-add')!);
    await press(host.querySelector<HTMLElement>('[data-wb-tool="section"]')!);
    expect(whiteboardSnapshot(store, projectId).sections).toMatchObject([{ boardId: inner }]);
    await press(host.querySelector<HTMLElement>('[data-testid="pane"]')!);
    await press(host.querySelector<HTMLElement>('[data-tool="line"]')!);
    await press(button('Linie in der Mitte entwerfen'));
    await press(button('Linie übernehmen'));
    expect(whiteboardFreeLines(store, projectId)).toMatchObject([{ boardId: inner }]);
    await press(button('Zurück zu Whiteboard'));
    expect(host.querySelectorAll('.wb-free-line')).toHaveLength(0);
    expect(box('Automat')!.textContent).toContain('2 Elemente');
  });

  it('keeps typed text when another level is opened', async () => {
    const { host, box, button, press, path, nodes } = await open(add => { add('Automat', { subBoard: true }); add('Notizzettel', { shape: 'note' }); });
    await press(box('Notizzettel'), 2);
    await act(async () => { setText(host.querySelector<HTMLTextAreaElement>('.react-flow__node textarea')!, 'Notizzettel mit Text'); });
    await press(button('Öffnen: Automat'));
    // Nothing typed is thrown away. The level opens by itself once the text is saved.
    expect(nodes()[1]).toMatchObject({ title: 'Notizzettel mit Text' });
    expect(path()).toBe('Whiteboard/Automat');
  });

  it('finds a box on another level and goes there', async () => {
    const { host, box, button, press, path, titles } = await open(add => {
      const inner = add('Automat', { subBoard: true });
      const deeper = add('Technik', { subBoard: true, boardId: inner });
      add('Münzprüfer', { boardId: deeper }); add('Stadt');
    });
    await press(host.querySelector<HTMLElement>('.wb-node-index summary')!);
    await act(async () => { setText(host.querySelector<HTMLInputElement>('.wb-node-index input')!, 'münz'); });
    const found = host.querySelector<HTMLButtonElement>('.wb-node-index-results button')!;
    expect(found.textContent).toContain('Automat / Technik');
    await press(found);
    expect(path()).toBe('Whiteboard/Automat/Technik');
    expect(titles()).toEqual(['Münzprüfer']);
    // The box counts what opening it shows, not everything below.
    await press(button('Whiteboard'));
    expect(box('Automat')!.textContent).toContain('1 Element');
    await press(host.querySelector<HTMLElement>('.wb-node-index summary')!);
    await press(host.querySelector<HTMLButtonElement>('.wb-node-index-results button')!);
    expect(flow.fits.at(-1)).toMatchObject({ nodes: [{ id: host.querySelector('.react-flow__node')!.getAttribute('data-id') }] });
    await press(button('Zurück zu Automat'));
    expect(titles()).toEqual(['Technik']);
  });

  it('opens the level of a box that another view points to', async () => {
    const { path, box } = await open(add => { add('Münzfach', { boardId: add('Automat', { subBoard: true }) }); },
      (store, projectId) => whiteboardSnapshot(store, projectId).nodes.find(node => node.boardId)!.id);
    expect(path()).toBe('Whiteboard/Automat');
    expect(box('Münzfach')!.classList.contains('selected')).toBe(true);
  });

  it('names the contents before a sub-board is removed, and undo brings them back', async () => {
    const { studio, box, button, press, nodes, titles } = await open((add, projectId, store) => {
      const inner = add('Automat', { subBoard: true });
      const [left, right] = [add('Einwurf', { boardId: inner }), add('Ausgabe', { boardId: inner })];
      createWhiteboardEdge(store, { projectId, sourceId: left, targetId: right, planState: 'draft' });
      createWhiteboardSection(store, { projectId, title: 'Bereich', x: 0, y: 0, boardId: inner });
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await press(box('Automat'));
    await press(button('Entfernen'));
    expect(confirm).toHaveBeenLastCalledWith('Unterboard „Automat“ entfernen? Darin liegen: Boxen 2 · Bereiche 1 · Verbindungen 1. Rückgängig holt alles zurück.');
    expect(studio.deleteWhiteboardNode).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await press(button('Entfernen'));
    expect(studio.deleteWhiteboardNode).toHaveBeenLastCalledWith(expect.objectContaining({ contents: 4 }));
    expect(nodes()).toEqual([]);
    await press(button('Rückgängig'));
    expect(titles()).toEqual(['Automat']);
    // A line between two boxes is not a third thing inside.
    expect(box('Automat')!.textContent).toContain('3 Elemente');
  });

  it('shows what undo changed, also on another level', async () => {
    const { host, box, button, press, path, titles } = await open(add => { add('Münzfach', { boardId: add('Automat', { subBoard: true }) }); });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await press(button('Öffnen: Automat'));
    await press(box('Münzfach'));
    await press(button('Entfernen'));
    await press(button('Zurück zu Whiteboard'));
    await press(button('Rückgängig'));
    expect(path()).toBe('Whiteboard/Automat');
    expect(titles()).toEqual(['Münzfach']);
    // Taking back a sub-board while it is open leads to the level above.
    await press(host.querySelector<HTMLElement>('[data-testid="pane"]')!);
    await press(host.querySelector<HTMLElement>('.wb-tool-add')!);
    await press(host.querySelector<HTMLElement>('[data-wb-tool="board"]')!);
    await act(async () => { host.querySelector<HTMLTextAreaElement>('.wb-node-board textarea')!.blur(); });
    await press(button('Öffnen: Unterboard'));
    expect(path()).toBe('Whiteboard/Automat/Unterboard');
    await press(button('Rückgängig'));
    expect(path()).toBe('Whiteboard/Automat');
  });

  it('compares a sketch from the project chat on the main board', async () => {
    const { host, show, projectId, button, press, path, titles } = await open(add => { const board = add('Automat', { subBoard: true }); add('Münzfach', { boardId: board }); });
    await press(button('Öffnen: Automat'));
    await show({ projectId, title: 'Ablauf', body: '', sketch: { boxes: [{ title: 'Einwurf', text: '', shape: 'step' }], lines: [] } });
    expect(path()).toBeNull();
    expect(host.querySelector('.wb-proposal')).not.toBeNull();
    expect(titles()).toEqual(expect.arrayContaining(['Automat', 'Einwurf']));
    expect(titles()).not.toContain('Münzfach');
  });

  it('is back at the same place at once, even in a window that draws slowly', async () => {
    const { button, press } = await open(add => { add('Automat', { subBoard: true }); add('Stadt'); });
    flow.camera = { x: 120, y: -80, zoom: .7 };
    await press(button('Öffnen: Automat'));
    vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
    await press(button('Zurück zu Whiteboard'));
    expect(flow.camera).toEqual({ x: 120, y: -80, zoom: .7 });
  });

  it('shows the direction of the change, and rests with reduced motion', async () => {
    const { button, press } = await open(add => { add('Automat', { subBoard: true }); add('Stadt'); });
    const scale = () => Number(/scale\(([\d.]+)\)/.exec(moves.at(-1)![0]!.transform!)![1]);
    await press(button('Öffnen: Automat'));
    expect(moves).toHaveLength(1);
    expect(scale()).toBeLessThan(1);
    await press(button('Zurück zu Whiteboard'));
    expect(moves).toHaveLength(2);
    expect(scale()).toBeGreaterThan(1);
    setReduceMotion(true);
    await press(button('Öffnen: Automat'));
    expect(moves).toHaveLength(2);
    expect(document.querySelector('[data-level-change]')).toBeNull();
  });
});
