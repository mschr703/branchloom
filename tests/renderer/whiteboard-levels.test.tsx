// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { StudioAPI } from '../../src/shared/types';
import { MAX_WHITEBOARD_DEPTH } from '../../src/shared/whiteboard-levels';

type Camera = { x: number; y: number; zoom: number };
type FlowNode = { id: string; className?: string; selected?: boolean; position: { x: number; y: number }; data: { label?: React.ReactNode } };
type Drag = (event: { clientX: number; clientY: number }, node: object) => void;
const flow = vi.hoisted(() => ({ camera: { x: 0, y: 0, zoom: 1 } as Camera, fits: [] as unknown[], centers: [] as Array<{ x: number; y: number }>, drag: null as unknown as { over: Drag; drop: Drag; nodes: FlowNode[] } }));

vi.mock('@xyflow/react', async importOriginal => {
  const React = await import('react');
  const { NodeChangeset, useNodesState } = await importOriginal<typeof import('@xyflow/react')>();
  return {
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
    MarkerType: { ArrowClosed: 'arrowclosed' }, SelectionMode: { Partial: 'partial' },
    useNodesState, NodeChangeset, useNodesStore: () => '', useViewportStore: () => '',
    ReactFlow: ({ children, nodes, onInit, onNodeClick, onPaneClick, onNodeDrag, onNodeDragStop }: { children: React.ReactNode; nodes: FlowNode[]; onInit: (api: unknown) => void; onNodeDrag: Drag; onNodeDragStop: Drag;
      onNodeClick: (event: unknown, node: FlowNode) => void; onPaneClick: (event: unknown) => void }) => {
      flow.drag = { over: onNodeDrag, drop: onNodeDragStop, nodes };
      React.useEffect(() => { onInit({
        fitView: async (options: unknown) => { flow.fits.push(options); flow.camera = { x: -1, y: -1, zoom: .5 }; return true; },
        getViewport: () => flow.camera, setViewport: async (next: Camera) => { flow.camera = { x: next.x, y: next.y, zoom: next.zoom }; return true; },
        getInternalNode: () => ({ measured: { width: 220, height: 90 } }), getNode: (id: string) => ({ id }),
        flowToScreenPosition: (point: object) => point, getZoom: () => 1, setCenter: async (x: number, y: number) => { flow.centers.push({ x, y }); return true; },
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
import { confirmWhiteboardEdgeDependency, createWhiteboardEdge, createWhiteboardNode, createWhiteboardSection, deleteWhiteboardNode, previewWhiteboardEdgeDependency,
  updateWhiteboardNode, whiteboardSnapshot } from '../../src/main/whiteboard';
import { WhiteboardHistory } from '../../src/main/whiteboard-history';
import { createWhiteboardFreeLine, whiteboardFreeLines } from '../../src/main/whiteboard-lines';
import { moveWhiteboardItems } from '../../src/main/whiteboard-move';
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
    moveWhiteboardItems: vi.fn(async input => steps.record(projectId, () => moveWhiteboardItems(store, input))),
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
  it('offers a whiteboard inside the whiteboard right in the rail, by click and by drag', async () => {
    const { host, box, press, nodes, path, button } = await open(add => { add('Stadt'); add('Kino', { x: 800, y: 420 }); });
    const tool = host.querySelector<HTMLButtonElement>('.sketch-shortcuts [data-tool="board"]')!;
    expect(tool.getAttribute('aria-label')).toBe('Whiteboard hinzufügen');
    expect(tool.querySelector('.sketch-name')!.textContent).toBe('Whiteboard');
    await press(tool);
    expect(nodes().filter(node => node.subBoard).map(node => node.title)).toEqual(['Neues Whiteboard']);
    expect(box('Neues Whiteboard') ?? host.querySelector('.wb-node-board')).toBeTruthy();
    await act(async () => { host.querySelector<HTMLTextAreaElement>('.wb-node-board textarea')!.blur(); });
    const event = Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { clientX: 900, clientY: 500,
      dataTransfer: { files: [], types: ['application/x-branchloom-whiteboard-shape'], getData: (type: string) => type.includes('shape') ? 'board' : '' } });
    await act(async () => { host.querySelector('.wb-canvas')!.dispatchEvent(event); }); await wait();
    expect(nodes().filter(node => node.subBoard).map(node => node.title)).toEqual(['Neues Whiteboard', 'Neues Whiteboard 2']);
    // Where it was dropped, even on another box.
    expect(nodes().find(node => node.title === 'Neues Whiteboard 2')).toMatchObject({ x: 768, y: 450 });
    expect(path()).toBeNull();
    expect(button('Rückgängig')).toBeTruthy();
  });

  it('puts a new whiteboard and every other new box beside what is there, and follows it', async () => {
    // The middle of the view is taken.
    const { host, press, nodes } = await open(add => { add('Stadt', { x: 350, y: 190, width: 220, height: 120 }); });
    type Box = { x: number; y: number; width?: number | null; height?: number | null };
    const meet = (a: Box, b: Box) => a.x < b.x + (b.width ?? 264) && b.x < a.x + (a.width ?? 264) && a.y < b.y + (b.height ?? 116) && b.y < a.y + (a.height ?? 116);
    const free = (box: Box, others: Box[]) => others.filter(other => meet(box, other)).length === 0;
    // The canvas has a size here. Otherwise everything would be out of sight.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 900, bottom: 500, width: 900, height: 500, x: 0, y: 0, toJSON: () => null });
    onTestFinished(() => { vi.restoreAllMocks(); });
    const followed = (box: Box) => {
      const { width, height } = { width: box.width ?? 264, height: box.height ?? 116 };
      // Its text is typed on the box. So the view moves as soon as a part of it would be out of sight.
      const hidden = box.x < 100 || box.x + width > 860 || box.y < 0 || box.y + height > 500;
      expect([...new Set(flow.centers.map(({ x, y }) => x + ' ' + y))]).toEqual(hidden ? [(box.x + width / 2) + ' ' + (box.y + height / 2)] : []);
      return hidden;
    };
    const moved: boolean[] = [];
    for (let i = 0; i < 4; i++) {
      const before = nodes(); flow.centers.length = 0;
      await press(host.querySelector<HTMLElement>('.sketch-shortcuts [data-tool="board"]')!);
      const made = nodes().find(node => !before.some(({ id }) => id === node.id))!;
      expect(free(made, before)).toBe(true);
      moved.push(followed(made));
      await act(async () => { host.querySelector<HTMLTextAreaElement>('.wb-node-board textarea')!.blur(); });
    }
    expect(new Set(moved).size).toBe(2);
    flow.centers.length = 0;
    await press(host.querySelector<HTMLElement>('.sketch-shortcuts [data-tool="note"]')!);
    const { position } = flow.drag.nodes.find(node => node.id === 'whiteboard-unsaved-draft')!;
    expect(free({ ...position, width: 222, height: 110 }, nodes())).toBe(true);
    followed({ ...position, width: 222, height: 110 });
  });

  it('puts an image beside what is there too, and a note into the free part of the chosen area', async () => {
    const { host, store, projectId, studio, press } = await open((add, projectId, store) => {
      add('Stadt', { x: -100, y: -40, width: 220, height: 120 });
      const area = createWhiteboardSection(store, { projectId, title: 'Bereich', x: 1000, y: 0 });
      add('Automat', { x: area.x + 18, y: area.y + 64, width: 260, height: 120, sectionId: area.id });
    });
    studio.chooseWhiteboardImage = vi.fn(async () => null);
    await press(host.querySelector<HTMLElement>('.sketch-shortcuts [data-tool="image"]')!);
    const [image] = vi.mocked(studio.chooseWhiteboardImage).mock.calls[0]!;
    // Clear of the box in the middle, with the size of an image.
    expect(image.x >= 120 || image.x + 240 <= -100 || image.y >= 80 || image.y + 300 <= -40).toBe(true);
    // A dropped one stays where it was dropped.
    const file = { type: 'image/png', size: 40, arrayBuffer: async () => new ArrayBuffer(40) };
    await act(async () => { host.querySelector('.wb-canvas')!.dispatchEvent(Object.assign(new MouseEvent('drop', { bubbles: true, cancelable: true, clientX: 10, clientY: 20 }),
      { dataTransfer: { files: [file], types: ['Files'], getData: () => '' } })); }); await wait();
    expect(vi.mocked(studio.chooseWhiteboardImage).mock.calls[1]![0]).toMatchObject({ x: -140, y: -80 });
    await press(host.querySelector<HTMLElement>('[data-id^="whiteboard-section:"]')!);
    await press(host.querySelector<HTMLElement>('.sketch-shortcuts [data-tool="image"]')!);
    // There is no room for an image in this area. It comes to lie next to it and does not belong to it.
    const [beside] = vi.mocked(studio.chooseWhiteboardImage).mock.calls[2]!;
    expect(beside.x >= 1340 || beside.x + 240 <= 1000 || beside.y >= 400 || beside.y + 300 <= 0).toBe(true);
    expect(beside.sectionId ?? null).toBeNull();
    await press(host.querySelector<HTMLElement>('.sketch-shortcuts [data-tool="note"]')!);
    const { position: { x, y } } = flow.drag.nodes.find(node => node.id === 'whiteboard-unsaved-draft')!;
    const area = whiteboardSnapshot(store, projectId).sections![0]!;
    expect(x >= area.x && y >= area.y && x + 222 <= area.x + area.width && y + 110 <= area.y + area.height).toBe(true);
    expect(x >= area.x + 278 || y >= area.y + 184).toBe(true);
  });

  it('shows on the tile what lies inside, and follows every change', async () => {
    const { box, button, press } = await open(add => {
      const machine = add('Automat', { subBoard: true, x: 700, planState: 'accepted' });
      add('Einwurf', { boardId: machine }); add('Zettel', { boardId: machine, x: 400, shape: 'note' }); add('Fach', { boardId: machine, x: 40, y: 300, subBoard: true, planState: 'accepted' });
    });
    const shapes = (title: string) => [...box(title)!.querySelectorAll('.wb-sub-board-map rect')].map(item => item.getAttribute('class')).sort();
    expect(shapes('Automat')).toEqual(['is-board', 'is-box', 'is-note']);
    await press(button('Öffnen: Automat', box('Automat')));
    expect(box('Fach')!.querySelector('.wb-sub-board-map')!.classList.contains('is-empty')).toBe(true);
    expect(box('Einwurf')!.querySelector('.wb-sub-board-map')).toBeNull();
  });

  it('makes a sub-board, opens it, works inside and returns to the same place', async () => {
    const { host, studio, box, button, press, path, nodes, titles } = await open(add => { add('Stadt'); });
    expect(path()).toBeNull();
    await press(host.querySelector<HTMLElement>('.wb-tool-add')!);
    await press(host.querySelector<HTMLElement>('[data-wb-tool="board"]')!);
    // The name is ready to be overwritten.
    const name = host.querySelector<HTMLTextAreaElement>('.wb-node-board textarea')!;
    expect([name.value, name.selectionStart, name.selectionEnd]).toEqual(['Neues Whiteboard', 0, 'Neues Whiteboard'.length]);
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
    await press(button('Linie in der Mitte anlegen'));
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

  it('offers no further whiteboard at the deepest level', async () => {
    const { host, box, button, press } = await open(add => {
      let boardId: string | undefined;
      for (let depth = 1; depth <= MAX_WHITEBOARD_DEPTH; depth++) boardId = add('Ebene ' + depth, { subBoard: true, ...(boardId && { boardId }) });
    }, (store, projectId) => whiteboardSnapshot(store, projectId).nodes.at(-1)!.id);
    const tool = () => host.querySelector<HTMLButtonElement>('.sketch-shortcuts [data-tool="board"]')!;
    expect(tool().disabled).toBe(false);
    await press(button('Öffnen: Ebene ' + MAX_WHITEBOARD_DEPTH, box('Ebene ' + MAX_WHITEBOARD_DEPTH)));
    expect(tool().disabled).toBe(true);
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
    expect(confirm).toHaveBeenLastCalledWith('Whiteboard „Automat“ entfernen? Darin liegen: Boxen 2 · Bereiche 1 · Verbindungen 1. Rückgängig holt alles zurück.');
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
    await press(button('Öffnen: Neues Whiteboard'));
    expect(path()).toBe('Whiteboard/Automat/Neues Whiteboard');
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

  /** A slow window draws late. Until then nothing that waits for a frame has happened. */
  function holdFrames() {
    const held = new Map<number, FrameRequestCallback>();
    let last = 0;
    const ask = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(run => { held.set(++last, run); return last; });
    const drop = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => { held.delete(id); });
    return () => act(async () => { ask.mockRestore(); drop.mockRestore(); for (const run of held.values()) run(0); });
  }

  it('remembers the main board although a click came before its first frame', async () => {
    const draw = holdFrames();
    const { box, button, press } = await open(add => { add('Automat', { subBoard: true }); add('Stadt'); });
    await press(box('Stadt'));
    await draw();
    flow.camera = { x: 120, y: -80, zoom: .7 };
    await press(button('Öffnen: Automat'));
    await press(button('Zurück zu Whiteboard'));
    expect(flow.camera).toEqual({ x: 120, y: -80, zoom: .7 });
  });

  it('fits the main board on the way back when a link led away before its first frame', async () => {
    const draw = holdFrames();
    const { button, press, path } = await open(add => { const inner = add('Automat', { subBoard: true }); add('Münzfach', { boardId: inner }); add('Stadt'); }, (store, projectId) => {
      const read = window.studio.whiteboard;
      let asked = 0;
      // The main board is already there when the answer for the link arrives.
      window.studio.whiteboard = async id => { const late = asked++ > 0; const next = await read(id); if (late) await new Promise(resolve => setTimeout(resolve, 20)); return next; };
      return whiteboardSnapshot(store, projectId).nodes.find(node => node.boardId)!.id;
    });
    expect(path()).toBe('Whiteboard/Automat');
    await draw();
    await wait();
    flow.fits = [];
    await press(button('Zurück zu Whiteboard'));
    expect(flow.fits).toHaveLength(1);
    expect(flow.camera).toEqual({ x: -1, y: -1, zoom: .5 });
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

describe('moving boxes to another level', () => {
  const city = (join: (from: string, to: string, label?: string) => void, add: (title: string, extra?: object) => string) => {
    const [town, slot, price, machine] = [add('Stadt'), add('Einwurf', { x: 300 }), add('Preis', { x: 600 }), add('Automat', { subBoard: true, planState: 'accepted', x: 900 })] as const;
    join(town, slot, 'führt zu'); join(slot, price);
    return { town, slot, price, machine };
  };
  const openCity = async (more: (projectId: string, store: StudioStore) => void = () => undefined) => {
    let ids!: ReturnType<typeof city>;
    const view = await open((add, projectId, store) => { ids = city((sourceId, targetId, label) => { createWhiteboardEdge(store, { projectId, sourceId, targetId, label, planState: 'draft' }); }, add); more(projectId, store); });
    const panel = () => view.host.querySelector<HTMLElement>('.wb-move');
    const choose = async (name: string) => {
      const option = [...panel()!.querySelectorAll('label')].find(item => item.textContent?.includes(name))!.querySelector('input')!;
      await act(async () => { option.click(); });
    };
    const at = (title: string) => view.nodes().find(node => node.title === title)!;
    const level = (title: string) => view.nodes().find(node => node.id === at(title).boardId)?.title ?? null;
    return { ...view, ids, panel, choose, at, level };
  };

  it('shows what happens to the connections before a box goes into a sub-board', async () => {
    const { host, studio, box, button, press, panel, choose, level, titles, ids } = await openCity();
    await press(box('Einwurf'));
    await press(button('Verschieben', host.querySelector('.wb-selection-bar')!));
    expect(panel()).not.toBeNull();
    await choose('Automat');
    // Both connections would end in the sub-board. The person sees where they lead instead.
    const listed = [...panel()!.querySelectorAll('li')].map(item => item.textContent).sort();
    expect(listed).toEqual([expect.stringMatching(/Einwurf → Preis.*Automat → Preis/), expect.stringMatching(/Stadt → Einwurf.*Stadt → Automat/)]);
    expect(level('Einwurf')).toBeNull();
    expect(studio.moveWhiteboardItems).not.toHaveBeenCalled();
    await press(button('Verschieben', panel()!));
    expect(level('Einwurf')).toBe('Automat');
    expect(titles()).not.toContain('Einwurf');
    expect(panel()).toBeNull();
    // The sub-board is marked, so that opening it is one step away.
    expect(box('Automat')!.classList.contains('selected')).toBe(true);
    expect(box('Automat')!.textContent).toContain('1 Element');
    await press(button('Rückgängig'));
    expect(level('Einwurf')).toBeNull();
    expect(titles()).toContain('Einwurf');
    expect(ids.slot).toBe(box('Einwurf')!.dataset.id);
  });

  it('turns a marked group into a new sub-board', async () => {
    const { host, button, press, panel, level, box, titles } = await openCity();
    await press(button('Alle auswählen'));
    expect(host.querySelector('.wb-selection-bar')).not.toBeNull();
    await press(button('Verschieben', host.querySelector('.wb-selection-bar')!));
    // Everything is marked, so nothing is left to lie beside: a new sub-board is the only place.
    const name = panel()!.querySelector<HTMLInputElement>('input:not([type="radio"])')!;
    expect(name.value).toBe('Neues Whiteboard');
    expect(panel()!.textContent).toContain('Kommt mit: Boxen 3 · Whiteboards 1 · Verbindungen 2');
    await act(async () => { setText(name, ''); });
    expect(button('Verschieben', panel()!).disabled).toBe(true);
    await act(async () => { setText(name, 'Straße'); });
    await press(button('Verschieben', panel()!));
    expect(titles()).toEqual(['Straße']);
    expect(['Stadt', 'Einwurf', 'Preis', 'Automat'].map(level)).toEqual(['Straße', 'Straße', 'Straße', 'Straße']);
    expect(box('Straße')!.textContent).toContain('4 Elemente');
  });

  it('brings a box back one level up', async () => {
    const { host, box, button, press, panel, choose, level, path, titles } = await openCity();
    await press(box('Preis')); await press(button('Verschieben', host.querySelector('.wb-selection-bar')!)); await choose('Automat');
    await press(button('Verschieben', panel()!));
    await press(button('Öffnen: Automat'));
    await press(box('Preis')); await press(button('Verschieben', host.querySelector('.wb-selection-bar')!));
    await choose('Eine Ebene höher');
    await press(button('Verschieben', panel()!));
    expect(level('Preis')).toBeNull();
    expect(path()).toBe('Whiteboard/Automat');
    expect(titles()).toEqual([]);
  });

  it('explains why a binding start order keeps a box where it is', async () => {
    const { host, button, press, panel, choose, box, level } = await openCity((projectId, store) => {
      const columnId = store.snapshot(projectId).columns[0]!.id;
      const [first, second] = ['Zuerst', 'Danach'].map(title => { const card = store.createCard({ projectId, columnId, title });
        return createWhiteboardNode(store, { projectId, title, x: 0, y: 500, reference: { kind: 'card', cardId: card.id } }); });
      const edge = createWhiteboardEdge(store, { projectId, sourceId: first!.id, targetId: second!.id });
      const preview = previewWhiteboardEdgeDependency(store, { projectId, edgeId: edge.id, direction: 'source-before-target' });
      confirmWhiteboardEdgeDependency(store, { projectId, edgeId: edge.id, direction: 'source-before-target', previewToken: preview.previewToken });
    });
    await press(box('Einwurf')); await press(box('Zuerst'));
    await press(button('Verschieben', host.querySelector('.wb-selection-bar')!)); await choose('Automat');
    expect(panel()!.querySelector('[role="alert"]')!.textContent).toContain('Zuerst → Danach');
    expect(button('Verschieben', panel()!).disabled).toBe(true);
    await press(button('Abbrechen', panel()!));
    expect(panel()).toBeNull();
    expect(level('Zuerst')).toBeNull();
  });

  it('shows the new preview when the board changed in the meantime', async () => {
    const { host, store, projectId, ids, button, press, panel, choose, box, level } = await openCity();
    await press(box('Preis')); await press(button('Verschieben', host.querySelector('.wb-selection-bar')!)); await choose('Automat');
    expect(panel()!.querySelectorAll('li')).toHaveLength(1);
    createWhiteboardEdge(store, { projectId, sourceId: ids.town, targetId: ids.price, planState: 'draft' });
    await press(button('Verschieben', panel()!));
    expect(level('Preis')).toBeNull();
    expect(host.textContent).toContain('inzwischen geändert');
    expect(panel()!.querySelectorAll('li')).toHaveLength(2);
    await press(button('Verschieben', panel()!));
    expect(level('Preis')).toBe('Automat');
  });

  const drag = async (id: string, to: { x: number; y: number }, drop = true) => {
    const node = { ...flow.drag.nodes.find(item => item.id === id)!, position: to }, event = { clientX: to.x + 10, clientY: to.y + 10 };
    await act(async () => { flow.drag.over(event, node); });
    if (drop) { await act(async () => { flow.drag.drop(event, node); }); await wait(); }
  };

  it('takes a box that is dropped on a sub-board', async () => {
    const { button, box, level, panel, projectId, store, nodes } = await openCity((projectId, store) => { createWhiteboardNode(store, { projectId, title: 'Zettel', x: 40, y: 400, planState: 'draft' }); });
    const note = nodes().find(node => node.title === 'Zettel')!.id;
    await drag(note, { x: 920, y: 60 }, false);
    expect(box('Automat')!.className).toContain('wb-board-drop');
    await drag(note, { x: 500, y: 600 }, false);
    expect(box('Automat')!.className).not.toContain('wb-board-drop');
    await drag(note, { x: 920, y: 60 });
    // Nothing about it needs a decision, so it is simply inside. One step brings it back.
    expect(panel()).toBeNull();
    expect(level('Zettel')).toBe('Automat');
    await act(async () => { button('Rückgängig').click(); }); await wait();
    expect(whiteboardSnapshot(store, projectId).nodes.find(node => node.id === note)).toMatchObject({ x: 40, y: 400 });
    expect(level('Zettel')).toBeNull();
  });

  /** Where the pointer is on the page. The names of the levels lie outside the canvas. */
  const over = (element: () => Element | null) => {
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: element });
    onTestFinished(() => { Reflect.deleteProperty(document, 'elementFromPoint'); });
  };

  it('takes a box out when it is dropped on the name of the level above', async () => {
    const { host, button, press, box, level, at, path } = await openCity((projectId, store) => {
      const { id } = whiteboardSnapshot(store, projectId).nodes.find(node => node.subBoard)!;
      createWhiteboardNode(store, { projectId, title: 'Prospekt', x: 40, y: 40, planState: 'draft', boardId: id });
    });
    let under: Element | null = null;
    over(() => under);
    // The main board has nothing above it.
    await drag(at('Einwurf').id, { x: 500, y: 600 }, false);
    expect(host.querySelector('[data-drop]')).toBeNull();
    await press(button('Öffnen: Automat', box('Automat')));
    const head = () => host.querySelector('.wb-path-head')!, { id } = at('Prospekt');
    await drag(id, { x: 10, y: 10 }, false);
    expect(head().getAttribute('data-drop')).toBe('ready');
    under = head().querySelector('ol button');
    await drag(id, { x: 10, y: -60 }, false);
    expect(head().getAttribute('data-drop')).toBe('over');
    await drag(id, { x: 10, y: -60 });
    expect(head().hasAttribute('data-drop')).toBe(false);
    expect(level('Prospekt')).toBeNull();
    // Who tidies up a level stays in it.
    expect(path()).toBe('Whiteboard/Automat');
    await press(button('Rückgängig'));
    expect(level('Prospekt')).toBe('Automat');
    expect(at('Prospekt')).toMatchObject({ x: 40, y: 40 });
  });

  it('goes up one level only, and keeps a column where it is', async () => {
    const { host, button, press, box, level, at, ids } = await openCity((projectId, store) => {
      const { id: outer } = whiteboardSnapshot(store, projectId).nodes.find(node => node.subBoard)!;
      const { id: inner } = createWhiteboardNode(store, { projectId, title: 'Münzfach', x: 40, y: 40, planState: 'draft', boardId: outer, subBoard: true });
      createWhiteboardNode(store, { projectId, title: 'Feder', x: 40, y: 40, planState: 'draft', boardId: inner });
      createWhiteboardSection(store, { projectId, title: 'Teile', x: 400, y: 0, boardId: inner, layout: 'column' });
    });
    expect(ids.machine).toBeTruthy();
    await press(button('Öffnen: Automat', box('Automat')));
    await press(button('Öffnen: Münzfach', box('Münzfach')));
    over(() => host.querySelector('.wb-path-back'));
    const column = flow.drag.nodes.find(item => item.id.startsWith('whiteboard-section:'))!.id;
    await drag(column, { x: 10, y: -60 }, false);
    expect(host.querySelector('[data-drop]')).toBeNull();
    await drag(at('Feder').id, { x: 10, y: -60 });
    expect(level('Feder')).toBe('Automat');
  });

  it('asks before a box leaves its connections behind on the way up', async () => {
    const { host, button, press, box, level, at, panel, ids } = await openCity((projectId, store) => {
      const { id: boardId } = whiteboardSnapshot(store, projectId).nodes.find(node => node.subBoard)!;
      const [from, to] = ['Schacht', 'Münzfach'].map(title => createWhiteboardNode(store, { projectId, title, x: 40, y: 40, planState: 'draft', boardId }).id);
      createWhiteboardEdge(store, { projectId, sourceId: from!, targetId: to!, planState: 'draft' });
    });
    expect(ids.machine).toBeTruthy();
    await press(button('Öffnen: Automat', box('Automat')));
    over(() => host.querySelector('.wb-path-back'));
    await drag(at('Schacht').id, { x: 10, y: -60 });
    expect(level('Schacht')).toBe('Automat');
    expect(panel()!.querySelector<HTMLInputElement>('input:checked')!.closest('label')!.textContent).toBe('Eine Ebene höher: Whiteboard');
    await press(button('Verschieben', panel()!));
    expect(level('Schacht')).toBeNull();
  });

  it('asks first when connections of the dropped box would change', async () => {
    const { button, press, box, level, panel, ids, at } = await openCity();
    await drag(ids.slot, { x: 920, y: 60 });
    expect(level('Einwurf')).toBeNull();
    expect(at('Einwurf')).toMatchObject({ x: 300, y: 40 });
    expect(flow.drag.nodes.find(node => node.id === ids.slot)).toMatchObject({ position: { x: 300, y: 40 } });
    expect(panel()!.querySelector<HTMLInputElement>('input:checked')!.closest('label')!.textContent).toContain('Automat');
    expect(panel()!.querySelectorAll('li')).toHaveLength(2);
    expect(box('Automat')!.className).not.toContain('wb-board-drop');
    await press(button('Verschieben', panel()!));
    expect(level('Einwurf')).toBe('Automat');
  });
});
