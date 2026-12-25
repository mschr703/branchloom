// @vitest-environment jsdom
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, type ComponentType, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { TeamWhiteboardOperation, TeamWhiteboardSnapshot, TeamWhiteboardWindowEvent } from '../../src/shared/team-whiteboard';

type Camera = { x: number; y: number; zoom: number };
type FlowNode = { id: string; type?: string; className?: string; selected?: boolean; position: { x: number; y: number }; data: object };
type Drag = (event: object, node: { id: string; position: { x: number; y: number } }, dragged: object[]) => void;
type Fit = { nodes?: Array<{ id: string }> };
const flow = vi.hoisted(() => ({ camera: { x: 0, y: 0, zoom: 1 } as Camera, fits: [] as Fit[], centers: [] as Array<{ x: number; y: number }>, nodes: [] as FlowNode[],
  drop: (() => undefined) as Drag, over: (() => undefined) as Drag, choose: (() => undefined) as (ids: string[]) => void }));
vi.mock('@xyflow/react', async importOriginal => {
  const React = await import('react');
  const { NodeChangeset, useNodesState } = await importOriginal<typeof import('@xyflow/react')>();
  return {
    NodeChangeset, useNodesState, Handle: () => null, Background: () => null, Controls: ({ children }: { children?: ReactNode }) => children ?? null,
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' }, MarkerType: { ArrowClosed: 'arrow' }, SelectionMode: { Partial: 'partial' },
    useNodesStore: () => '', useViewportStore: () => '', NodeToolbar: ({ children }: { children: ReactNode }) => children,
    ReactFlow: ({ nodes, nodeTypes, edges, children, onInit, onNodeClick, onPaneClick, onNodeDrag, onNodeDragStop, onSelectionChange, onNodesChange }: { onNodeDrag: Drag; onNodeDragStop: Drag; onSelectionChange: (chosen: { nodes: FlowNode[] }) => void; onNodesChange: (changes: object) => void; nodes: FlowNode[]; edges: Array<{ id: string; className?: string }>; children: ReactNode; nodeTypes: Record<string, ComponentType<{ id: string; data: object }>>;
      onInit: (api: unknown) => void; onNodeClick: (event: unknown, node: FlowNode) => void; onPaneClick: (event: unknown) => void }) => {
      flow.drop = onNodeDragStop; flow.over = onNodeDrag; flow.nodes = nodes;
      flow.choose = ids => onNodesChange(new NodeChangeset(nodes.filter(node => !!node.selected !== ids.includes(node.id)).map(({ id }) => ({ type: 'select' as const, id, selected: ids.includes(id) }))));
      // Like the real canvas: it knows new boxes one turn later, and repeats its selection whenever the handler is a new one.
      const [chosen, setChosen] = React.useState<FlowNode[]>([]);
      React.useEffect(() => { onSelectionChange({ nodes: chosen }); }, [chosen.map(node => node.id).join(), onSelectionChange]);
      React.useEffect(() => { setChosen(nodes.filter(node => node.selected)); }, [nodes.filter(node => node.selected).map(node => node.id).join()]);
      React.useEffect(() => { onInit({
        fitView: async (options: Fit) => { flow.fits.push(options); flow.camera = { x: -1, y: -1, zoom: .5 }; return true; },
        getViewport: () => flow.camera, setViewport: async (next: Camera) => { flow.camera = { x: next.x, y: next.y, zoom: next.zoom }; return true; },
        getInternalNode: () => ({ measured: { width: 220, height: 90 } }), getNode: (id: string) => ({ id }),
        flowToScreenPosition: (point: object) => point, getZoom: () => 1, setCenter: async (x: number, y: number) => { flow.centers.push({ x, y }); return true; },
        screenToFlowPosition: (point: object) => point }); }, []);
      return <div className="react-flow"><div className="react-flow__renderer"><button type="button" data-testid="pane" onClick={onPaneClick} />
        {nodes.map(node => { const Type = nodeTypes[node.type!]!; return <div key={node.id} data-id={node.id} className={'react-flow__node ' + (node.className ?? '') + (node.selected ? ' selected' : '')}
          onClick={event => { flow.choose([node.id]); onNodeClick(event, node); }}><Type id={node.id} data={node.data} /></div>; })}
        {edges.map(edge => <i key={edge.id} data-edge={edge.id} className={edge.className} />)}</div>{children}</div>;
    },
  };
});

import { TeamSharedWhiteboard } from '../../src/renderer/components/TeamSharedWhiteboard';
import { StudioStore } from '../../src/main/store';
import { applyTeamWhiteboardMutation, readTeamWhiteboard } from '../../src/main/team-whiteboard';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import { createWhiteboardNode } from '../../src/main/whiteboard';
import { createWhiteboardFreeLine } from '../../src/main/whiteboard-lines';
import { whiteboardMoveKey, whiteboardMovePlan, type WhiteboardMovePlan } from '../../src/shared/whiteboard-move';

// The canvas is simulated. Everything it reads and saves goes through the real rules of the team host.
let folder: string, store: StudioStore, projectId: string, me: string, other: string, older: boolean;
let host: HTMLDivElement, root: Root;
let waiting: Array<{ mutationId: string; operation: TeamWhiteboardOperation; state: string }>, sent: TeamWhiteboardOperation[];
let emit: (payload: Omit<TeamWhiteboardWindowEvent, 'watchId'> | object) => Promise<void>;
let hold: Promise<void> | null, slowRead: Promise<void> | null;
const reads = vi.fn();

const wait = (ms = 60) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
const board = (): TeamWhiteboardSnapshot => readTeamWhiteboard(store, { projectId, credential: me, levels: true });
const send = (operation: TeamWhiteboardOperation, credential = other, mutationId: string = randomUUID()) =>
  applyTeamWhiteboardMutation(store, { credential, projectId, operation, mutationId });
const add = (title: string, boardId?: string, x = 0) => send({ kind: 'create-node', title, x, y: 0, ...(boardId && { boardId }) }).node!;
const machine = (title = 'Automat', boardId?: string) => send({ kind: 'create-node', title, x: 600, y: 0, subBoard: true, ...(boardId && { boardId }) }).node!;
const saved = (title: string) => board().nodes.find(node => node.title === title);
const others = async (operation: TeamWhiteboardOperation) => { const { revision } = send(operation); await emit({ event: { type: 'revision', revision } }); await wait(); };
const find = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const box = (title: string) => [...host.querySelectorAll<HTMLElement>('.team-wb-node')].find(node => node.textContent?.includes(title));
const titles = () => [...host.querySelectorAll('.team-wb-node strong')].map(node => node.textContent).sort();
const path = () => find('.wb-path')?.textContent ?? null;
const button = (name: string | RegExp, within: Element = host) => [...within.querySelectorAll<HTMLButtonElement>('button')]
  .find(item => [item.textContent?.trim(), item.getAttribute('aria-label')].some(text => text != null && (typeof name === 'string' ? text === name : name.test(text))));
const press = async (target: Element | null | undefined, detail = 1) => {
  if (!target) throw new Error('missing control');
  await act(async () => { target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail })); });
  await wait();
};
const write = async (field: HTMLInputElement | HTMLTextAreaElement | null, value: string) => {
  if (!field) throw new Error('missing field');
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field) as object, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const drag = async (id: string, x: number, y: number, all = [id]) => {
  await act(async () => flow.drop({ clientX: x, clientY: y }, { id, position: { x, y } }, all.map(item => ({ id: item }))));
  await wait();
};
const mark = async (...nodes: Array<{ id: string }>) => { await act(async () => flow.choose(nodes.map(node => node.id))); await wait(); };
const panel = () => find<HTMLFormElement>('.team-wb-inspector .wb-move');
const choice = (name: string) => [...panel()!.querySelectorAll('label')].find(label => label.querySelector('span')?.textContent === name)?.querySelector('input');
const confirm = () => press(button('Verschieben', panel()!));
const tool = async (name: string) => { await press(find('.team-wb-tool-add')); await press(button(name, find('.sketch-palette')!)); };
async function open(extra: object = {}) {
  await act(async () => root.render(<TeamSharedWhiteboard workspaceId="w" projectId={projectId} memberId="me" board={null} canEdit projectMembers={null} {...extra} />));
  await emit({ type: 'connected' });
  await wait();
}

beforeEach(() => {
  flow.camera = { x: 0, y: 0, zoom: 1 }; flow.fits = []; flow.centers = [];
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value() {} });
  folder = mkdtempSync(join(tmpdir(), 'branchloom-team-levels-view-'));
  store = new StudioStore(join(folder, 'test.sqlite'));
  projectId = store.createProject({ name: 'Beispielprojekt', path: folder }).id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  [me, other] = ['Ada', 'Ben'].map(name => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor', projectId).secret, name).credential) as [string, string];
  waiting = []; sent = []; older = false; hold = null; slowRead = null; reads.mockReset();
  let listener: (event: object) => void = () => undefined, watchId = '';
  emit = payload => act(async () => { listener({ watchId, ...payload }); });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    teamWhiteboard: async (input: { levels?: boolean }) => { reads(input); const state = readTeamWhiteboard(store, { projectId, credential: me, levels: !older && input.levels }); await slowRead; return state; },
    mutateTeamWhiteboard: async ({ mutationId, operation }: { mutationId: string; operation: TeamWhiteboardOperation }) => {
      sent.push(operation);
      const entry = { mutationId, operation, state: 'pending' };
      waiting.push(entry);
      await hold;
      try { const result = send(operation, me, mutationId); waiting = waiting.filter(item => item !== entry); return result; }
      catch (reason) { entry.state = 'conflict'; throw reason; }
    },
    pendingTeamWhiteboardMutations: async () => [...waiting],
    discardTeamWhiteboardMutation: async ({ mutationId }: { mutationId: string }) => { waiting = waiting.filter(item => item.mutationId !== mutationId); },
    listTeamPlanRequests: async () => [], setTeamWhiteboardSelection: async () => undefined, stopTeamWhiteboardWatch: async () => undefined,
    startTeamWhiteboardWatch: async (input: { watchId: string }) => { watchId = input.watchId; },
    onTeamWhiteboardEvent: (callback: typeof listener) => { listener = callback; return () => undefined; } });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); store.close(); rmSync(folder, { recursive: true, force: true }); });

describe('sub-boards in the team view', () => {
  it('opens a sub-board, shows only what lies there and returns to the same place', async () => {
    const city = add('Stadt'), automat = machine();
    const slot = add('Einwurf', automat.id), price = add('Preis', automat.id, 300);
    send({ kind: 'create-edge', sourceId: city.id, targetId: automat.id });
    const inner = send({ kind: 'create-edge', sourceId: slot.id, targetId: price.id }).edge!;
    send({ kind: 'create-column', title: 'Teile', x: 0, y: 400, boardId: automat.id });
    await open();
    expect(reads).toHaveBeenLastCalledWith(expect.objectContaining({ levels: true }));
    expect(titles()).toEqual(['Automat', 'Stadt']);
    expect(path()).toBeNull();
    expect(host.textContent).not.toContain('Teile');
    expect(box('Automat')!.textContent).toContain('3 Elemente');

    flow.camera = { x: 120, y: -80, zoom: .7 };
    await press(button('Öffnen: Automat', box('Automat')));
    expect(path()).toBe('Whiteboard/Automat');
    expect(titles()).toEqual(['Einwurf', 'Preis']);
    expect(host.textContent).toContain('Teile');
    expect([...host.querySelectorAll('[data-edge]')].map(edge => edge.getAttribute('data-edge'))).toEqual([inner.id]);
    expect(flow.camera).toEqual({ x: -1, y: -1, zoom: .5 });
    expect(host.querySelector('[aria-live]')?.textContent).toContain('Automat geöffnet');

    flow.camera = { x: 33, y: 44, zoom: 1.5 };
    await press(button('Zurück zu Whiteboard'));
    expect(path()).toBeNull();
    expect(flow.camera).toEqual({ x: 120, y: -80, zoom: .7 });
    expect(box('Automat')!.classList.contains('selected')).toBe(true);
    await press(box('Automat'), 2);
    expect(flow.camera).toEqual({ x: 33, y: 44, zoom: 1.5 });
    expect(sent).toEqual([]);
  });

  it('puts a new whiteboard and every other new box beside what is there, and follows it', async () => {
    // The middle of the view is taken.
    const town = send({ kind: 'create-node', title: 'Stadt', x: 200, y: 160, width: 220, height: 120 }).node!;
    await open();
    // The canvas has a size here. Otherwise nothing could be out of sight.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 600, bottom: 400, width: 600, height: 400, x: 0, y: 0, toJSON: () => null });
    onTestFinished(() => { vi.restoreAllMocks(); });
    type Box = { x: number; y: number; width?: number | null; height?: number | null };
    const meet = (a: Box, b: Box) => a.x < b.x + (b.width ?? 264) && b.x < a.x + (a.width ?? 264) && a.y < b.y + (b.height ?? 116) && b.y < a.y + (a.height ?? 116);
    const free = (box: Box) => board().nodes.filter(other => !('id' in box && box.id === other.id) && meet(box, other)).length === 0;
    const moved: boolean[] = [];
    for (const name of ['Neues Whiteboard', 'Neues Whiteboard 2', 'Neues Whiteboard 3', 'Neues Whiteboard 4']) {
      flow.centers = [];
      await tool('Whiteboard');
      const made = saved(name)!;
      expect(free(made)).toBe(true);
      // Its name is typed on the tile. So the view moves as soon as a part of it would be out of sight.
      const hidden = made.x < 40 || made.x + 264 > 560 || made.y < 0 || made.y + 116 > 400;
      expect(new Set(flow.centers.map(center => JSON.stringify(center)))).toEqual(new Set(hidden ? [JSON.stringify({ x: made.x + 132, y: made.y + 58 })] : []));
      moved.push(hidden);
      await act(async () => { find<HTMLInputElement>('.team-wb-node input,.team-wb-node textarea')!.blur(); });
    }
    expect(moved).toContain(true);
    await tool('Notiz');
    const { position } = flow.nodes.find(node => node.id === 'team-whiteboard-new-draft')!;
    expect(free({ ...position, width: 200, height: 90 })).toBe(true);
    expect(saved('Stadt')).toMatchObject({ x: town.x, y: town.y });
  });

  it('leaves a new whiteboard where it was dropped, even on another box', async () => {
    send({ kind: 'create-node', title: 'Stadt', x: 200, y: 160, width: 220, height: 120 });
    await open();
    const drop = Object.assign(new MouseEvent('drop', { bubbles: true, cancelable: true, clientX: 310, clientY: 220 }),
      { dataTransfer: { types: ['application/x-branchloom-team-whiteboard-shape'], getData: (type: string) => type.includes('shape') ? 'board' : '' } });
    await act(async () => { find('.team-wb-canvas')!.dispatchEvent(drop); }); await wait();
    expect(saved('Neues Whiteboard')).toMatchObject({ x: 178, y: 175 });
  });

  it('makes a sub-board at once, with its name ready to be typed over, and works inside it', async () => {
    await open();
    await tool('Whiteboard');
    expect(sent).toMatchObject([{ kind: 'create-node', title: 'Neues Whiteboard', subBoard: true }]);
    const name = box('')!.querySelector<HTMLInputElement>('input,textarea')!;
    expect([name.value, name.selectionStart, name.selectionEnd]).toEqual(['Neues Whiteboard', 0, 'Neues Whiteboard'.length]);
    await write(name, 'Automat');
    await wait(760);
    expect(saved('Automat')).toMatchObject({ subBoard: true });
    expect(find('.team-wb-inspector h4')!.textContent).toContain('Whiteboard');
    expect(find('.team-wb-inspector')!.textContent).not.toContain('Freigegeben');

    await press(button('Öffnen', find('.team-wb-inspector')!));
    expect(path()).toBe('Whiteboard/Automat');
    expect(find('.team-wb-canvas')!.textContent).toContain('Automat ist noch leer.');
    await press(find('[data-tool="note"]'));
    await write(find<HTMLTextAreaElement>('.team-wb-new-draft textarea'), 'Einwurf');
    await wait(760);
    const inside = saved('Automat')!.id;
    expect(saved('Einwurf')).toMatchObject({ boardId: inside });
    // Moving a box before it is saved leaves it on this level.
    await press(find('[data-testid="pane"]'));
    await tool('Notiz');
    await drag('team-whiteboard-new-draft', 40, 700);
    await write(find<HTMLInputElement>('.team-wb-inspector input'), 'Merkzettel');
    await wait(760);
    expect(saved('Merkzettel')).toMatchObject({ boardId: inside, x: 40, y: 700 });
    await press(find('[data-testid="pane"]'));
    await tool('Spalte');
    expect(board().sections).toMatchObject([{ boardId: inside }]);
    await press(find('[data-testid="pane"]'));
    await tool('Whiteboard');
    expect(saved('Neues Whiteboard')).toMatchObject({ boardId: inside, subBoard: true });
    expect(waiting).toEqual([]);
  });

  it('offers it right in the rail, and shows on the tile what lies inside', async () => {
    const automat = machine();
    add('Einwurf', automat.id); send({ kind: 'create-node', title: 'Zettel', x: 300, y: 0, shape: 'note', boardId: automat.id });
    await open();
    const map = (title: string) => box(title)!.querySelector('.wb-sub-board-map')!;
    expect([...map('Automat').querySelectorAll('rect')].map(item => item.getAttribute('class')).sort()).toEqual(['is-box', 'is-note']);
    await others({ kind: 'create-node', title: 'Fach', x: 0, y: 300, subBoard: true, boardId: automat.id });
    expect(map('Automat').querySelectorAll('rect')).toHaveLength(3);
    const tool = find<HTMLButtonElement>('.sketch-shortcuts [data-tool="board"]')!;
    expect(tool.getAttribute('aria-label')).toBe('Whiteboard hinzufügen');
    await press(tool);
    expect(saved('Neues Whiteboard')).toMatchObject({ subBoard: true });
  });

  it('saves text first, then the other level opens by itself', async () => {
    const automat = machine(), city = add('Stadt');
    add('Einwurf', automat.id);
    await open();
    await press(box('Stadt'));
    await write(find<HTMLInputElement>('.team-wb-inspector input'), 'Innenstadt');
    let release = () => {};
    hold = new Promise(resolve => { release = resolve; });
    await press(button('Öffnen: Automat'));
    expect(path()).toBeNull();
    await act(async () => release());
    await wait();
    expect(board().nodes.find(node => node.id === city.id)!.title).toBe('Innenstadt');
    expect(path()).toBe('Whiteboard/Automat');
    expect(titles()).toEqual(['Einwurf']);
    expect(sent).toHaveLength(1);
  });

  it('stays where it is while an entry has no title to save', async () => {
    machine(); add('Stadt');
    await open();
    await press(box('Stadt'));
    await write(find<HTMLInputElement>('.team-wb-inspector input'), '');
    await press(button('Öffnen: Automat'));
    expect(path()).toBeNull();
    expect(host.textContent).toContain('nicht gespeicherten Entwurf');
    expect(sent).toEqual([]);
  });

  it('names what lies in a sub-board before it is removed for everyone', async () => {
    const automat = machine(), inner = machine('Münzfach', automat.id);
    const slot = add('Einwurf', automat.id), price = add('Preis', inner.id);
    send({ kind: 'create-edge', sourceId: slot.id, targetId: inner.id });
    await open();
    await press(box('Automat'));
    const inspector = find('.team-wb-inspector')!;
    await press(button('Inneres Whiteboard löschen', inspector));
    expect(inspector.textContent).toContain('Boxen 2 · Whiteboards 1 · Verbindungen 1');
    expect(inspector.textContent).toContain('Das gilt für alle im Projekt. Rückgängig holt alles zurück.');
    await press(button('Abbrechen', inspector));
    expect(sent).toEqual([]);

    // Somebody adds a box while the question is open. Its number is new, so it is asked again.
    await press(button('Inneres Whiteboard löschen', inspector));
    await others({ kind: 'create-node', title: 'Rückgeld', x: 0, y: 300, boardId: inner.id });
    expect(button('Für alle löschen', inspector)).toBeUndefined();
    await press(button('Inneres Whiteboard löschen', inspector));
    expect(inspector.textContent).toContain('Boxen 3');
    await press(button('Für alle löschen', inspector));
    expect(board().nodes).toEqual([]);
    expect(sent).toMatchObject([{ kind: 'delete-board', id: automat.id, contents: 5 }]);
    expect(price.id).toBeTruthy();
  });

  it('keeps a change that nobody has seen yet, and explains the conflict', async () => {
    const automat = machine();
    await open();
    await press(box('Automat'));
    const inspector = find('.team-wb-inspector')!;
    await press(button('Inneres Whiteboard löschen', inspector));
    add('Einwurf', automat.id);
    await press(button('Für alle löschen', inspector));
    expect(saved('Einwurf')).toBeDefined();
    expect(find('.team-wb-outbox')!.textContent).toContain('Whiteboard löschen');
    expect(find('.team-wb-outbox')!.textContent).toContain('Inhalt dieses Whiteboards');
  });

  it('says why a sub-board stays while it holds accepted work or things a member can only read', async () => {
    const automat = machine();
    const slot = add('Einwurf', automat.id);
    store.db.prepare("UPDATE whiteboard_nodes SET plan_state = 'accepted' WHERE id = ?").run(slot.id);
    await open();
    await press(box('Automat'));
    const inspector = find('.team-wb-inspector')!;
    expect(button('Inneres Whiteboard löschen', inspector)).toBeUndefined();
    expect(inspector.textContent).toContain('freigegebene');
    store.db.prepare("UPDATE whiteboard_nodes SET plan_state = 'draft' WHERE id = ?").run(slot.id);
    createWhiteboardFreeLine(store, { projectId, x1: 0, y1: 0, x2: 50, y2: 50, boardId: automat.id });
    await others({ kind: 'create-node', title: 'Stadt', x: 0, y: 0 });
    expect(button('Inneres Whiteboard löschen', inspector)).toBeUndefined();
    await open({ canAcceptPlan: true });
    expect(button('Inneres Whiteboard löschen', inspector)).toBeDefined();
  });

  it('goes up to the nearest level when somebody removes the open one, and keeps an unsaved box', async () => {
    const automat = machine(), inner = machine('Münzfach', automat.id);
    add('Einwurf', automat.id);
    await open();
    await press(button('Öffnen: Automat'));
    await press(button('Öffnen: Münzfach'));
    expect(path()).toBe('Whiteboard/Automat/Münzfach');
    await press(find('[data-tool="note"]'));
    await others({ kind: 'delete-board', id: inner.id, expectedRevision: inner.revision, contents: 0 });
    expect(path()).toBe('Whiteboard/Automat');
    expect(titles()).toEqual(['Einwurf']);
    await write(find<HTMLInputElement>('.team-wb-inspector input'), 'Rückgeld');
    await wait(760);
    // It is not saved somewhere else without asking.
    expect(sent).toEqual([]);
    expect(find('.team-wb-inspector [role="alert"]')!.textContent).toContain('Dieses Whiteboard ist nicht mehr verfügbar');
    await press(button('Auf dieser Ebene behalten'));
    await wait(760);
    expect(saved('Rückgeld')).toMatchObject({ boardId: automat.id });
  });

  it('opens the level of a box that was opened from somewhere else', async () => {
    const automat = machine(), inner = machine('Münzfach', automat.id);
    add('Stadt'); add('Preis', inner.id);
    const slot = add('Einwurf', inner.id);
    await open({ openNodeId: slot.id });
    expect(path()).toBe('Whiteboard/Automat/Münzfach');
    expect(box('Einwurf')!.classList.contains('selected')).toBe(true);
    expect(flow.fits.at(-1)).toMatchObject({ nodes: [{ id: slot.id }] });
    expect(find<HTMLInputElement>('.team-wb-inspector input')!.value).toBe('Einwurf');
    await press(button('Zurück zu Automat'));
    expect(titles()).toEqual(['Münzfach']);
    // The same box can be looked up again.
    await open({ openNodeId: slot.id, openRequest: 2 });
    expect(path()).toBe('Whiteboard/Automat/Münzfach');
    expect(box('Einwurf')!.classList.contains('selected')).toBe(true);
  });

  it('shows the level where an undone step changed something', async () => {
    const automat = machine();
    add('Einwurf', automat.id);
    await open();
    await press(button('Öffnen: Automat'));
    await press(box('Einwurf'));
    await press(button('Entwurf löschen', find('.team-wb-inspector')!));
    await press(button('Für alle löschen'));
    expect(saved('Einwurf')).toBeUndefined();
    await press(button('Zurück zu Whiteboard'));
    await press(button('Rückgängig'));
    expect(saved('Einwurf')).toMatchObject({ boardId: automat.id });
    expect(path()).toBe('Whiteboard/Automat');
    expect(box('Einwurf')!.classList.contains('selected')).toBe(true);

    await write(find<HTMLInputElement>('.team-wb-inspector input'), 'Münzeinwurf');
    await wait(760);
    await press(button('Zurück zu Whiteboard'));
    await press(button('Rückgängig'));
    expect(saved('Einwurf')).toBeDefined();
    expect(path()).toBe('Whiteboard/Automat');
  });

  it('shows on which level others are working and leads there', async () => {
    const automat = machine(), city = add('Stadt');
    const slot = add('Einwurf', automat.id);
    await open();
    const watching = (nodeIds: string[]) => emit({ event: { type: 'selection', members: [{ memberId: 'other', clientId: 'x', displayName: 'Ben', nodeIds }] } });
    await watching([slot.id]);
    const chip = () => find<HTMLButtonElement>('button.team-wb-presence-person')!;
    expect(chip().textContent).toContain('Automat');
    await press(chip());
    expect(path()).toBe('Whiteboard/Automat');
    expect(flow.fits.at(-1)).toMatchObject({ nodes: [{ id: slot.id }] });
    expect(box('Einwurf')!.classList.contains('remote-selected')).toBe(true);
    await watching([city.id]);
    expect(chip().textContent).toContain('Whiteboard');
    await press(chip());
    expect(path()).toBeNull();
  });

  it('lets an editor sort a column around a sub-board, which nobody has to approve', async () => {
    const column = send({ kind: 'create-column', title: 'Teile', x: 0, y: 400 }).section!;
    send({ kind: 'create-node', title: 'Automat', x: 0, y: 0, subBoard: true, sectionId: column.id });
    const slot = send({ kind: 'create-node', title: 'Einwurf', x: 0, y: 0, sectionId: column.id }).node!;
    await open();
    await press(box('Einwurf'));
    const up = button('Nach oben')!;
    expect(up.disabled).toBe(false);
    await press(up);
    expect(saved('Automat')!.y).toBeGreaterThan(board().nodes.find(node => node.id === slot.id)!.y);
  });

  it('does not offer a board card again that already lies on a sub-board', async () => {
    const automat = machine(), { columns } = store.snapshot(projectId);
    const card = store.createCard({ projectId, columnId: columns[0]!.id, title: 'Münzfach bauen' } as never);
    const linked = add('Münzfach', automat.id);
    store.db.prepare("UPDATE whiteboard_nodes SET reference_kind = 'card', card_id = ?, plan_state = 'accepted' WHERE id = ?").run(card.id, linked.id);
    const cards = { projectId, columns: columns.map(({ id, name }) => ({ id, name })), cards: [{ id: card.id, columnId: columns[0]!.id, title: 'Münzfach bauen' }] };
    vi.stubGlobal('studio', { ...window.studio, teamBoard: async () => cards });
    await open({ board: cards });
    await press(find('.wb-board-map > button'));
    expect(find('.wb-board-map-panel')!.textContent).toContain('Alle aktiven Karten sind verknüpft');
  });

  it('holds back a waiting change that the host does not know any more', async () => {
    const automat = machine();
    older = true;
    waiting = [{ mutationId: randomUUID(), state: 'uncertain', operation: { kind: 'delete-board', id: automat.id, expectedRevision: automat.revision, contents: 0 } }];
    await open();
    expect(find('.team-wb-outbox')!.textContent).toContain('kennt diese Änderung noch nicht');
    expect(button('Erneut senden', find('.team-wb-outbox')!)!.disabled).toBe(true);
  });

  it('keeps board-wide actions on the main board and lets only editors build', async () => {
    const automat = machine();
    await open({ canEdit: false });
    expect(box('Automat')!.textContent).toContain('Leer');
    await press(box('Automat'));
    expect(button('Inneres Whiteboard löschen')).toBeUndefined();
    expect(find<HTMLInputElement>('.team-wb-inspector input')!.disabled).toBe(true);
    await press(button('Öffnen: Automat'));
    expect(path()).toBe('Whiteboard/Automat');
    await open({ board: { projectId, columns: [{ id: 'c', name: 'To-do' }], cards: [] }, canAcceptPlan: true });
    expect(find('.wb-board-map')).toBeNull();
    await press(button('Zurück zu Whiteboard'));
    expect(find('.wb-board-map')).not.toBeNull();
    expect(automat.id).toBeTruthy();
  });

  it('offers nothing new where the team host does not know levels', async () => {
    const automat = machine();
    add('Einwurf', automat.id); add('Stadt');
    older = true;
    await open();
    expect(titles()).toEqual(['Automat', 'Stadt']);
    expect(button('Öffnen: Automat')).toBeUndefined();
    await press(find('.team-wb-tool-add'));
    expect(button('Whiteboard', find('.sketch-palette')!)).toBeUndefined();
    expect(find('.sketch-shortcuts [data-tool="board"]')).toBeNull();
    await press(box('Automat'), 2);
    expect(path()).toBeNull();
    expect(find('.team-wb-inspector')!.textContent).toContain('Zum Öffnen Branchloom aktualisieren');
  });

  it('stops nesting where nobody would find the way back', async () => {
    let at: string | undefined;
    for (let depth = 1; depth <= 8; depth++) at = machine('E' + depth, at).id;
    const deepest = add('Ganz unten', at);
    await open({ openNodeId: deepest.id });
    await press(find('[data-testid="pane"]'));
    await press(find('.team-wb-tool-add'));
    expect(button('Whiteboard', find('.sketch-palette')!)!.disabled).toBe(true);
    expect(find<HTMLButtonElement>('.sketch-shortcuts [data-tool="board"]')!.disabled).toBe(true);
  });
});

describe('moving boxes between levels in the team view', () => {
  it('puts marked boxes into a new sub-board after a preview, and takes it back as a whole', async () => {
    const city = add('Stadt', undefined, -400), slot = add('Einwurf'), price = add('Preis', undefined, 300);
    const outer = send({ kind: 'create-edge', sourceId: city.id, targetId: slot.id, label: 'führt zu' }).edge!;
    const inner = send({ kind: 'create-edge', sourceId: slot.id, targetId: price.id }).edge!;
    await open();
    await mark(slot, price);
    await press(button('Verschieben'));
    expect(panel()!.textContent).toContain('Kommt mit: Boxen 2 · Verbindungen 1');
    expect(panel()!.textContent).toContain('Stadt → Einwurf danach Stadt → Neues Whiteboard');
    expect(find(`[data-edge="${outer.id}"]`)!.className).toContain('wb-edge-changing');
    expect(find(`[data-edge="${inner.id}"]`)!.className).not.toContain('wb-edge-changing');
    await write(panel()!.querySelector('.wb-move-name'), 'Automat');
    expect(sent).toEqual([]);
    await confirm();
    expect(sent).toMatchObject([{ kind: 'move-items', nodeIds: [slot.id, price.id].sort(), newBoard: 'Automat' }]);
    expect(panel()).toBeNull();
    expect(titles()).toEqual(['Automat', 'Stadt']);
    expect(box('Automat')!.classList).toContain('selected');
    expect(find<HTMLInputElement>('.team-wb-inspector form input')!.value).toBe('Automat');
    expect(saved('Einwurf')).toMatchObject({ boardId: saved('Automat')!.id });
    expect(board().edges.find(edge => edge.id === outer.id)).toMatchObject({ targetId: saved('Automat')!.id });

    await press(button('Rückgängig'));
    expect(titles()).toEqual(['Einwurf', 'Preis', 'Stadt']);
    expect(board().edges.find(edge => edge.id === outer.id)).toMatchObject({ sourceId: city.id, targetId: slot.id, label: 'führt zu' });
    await press(button('Wiederholen'));
    expect(titles()).toEqual(['Automat', 'Stadt']);
    expect(waiting).toEqual([]);
  });

  it('moves a box one level up and shows the level again where a step changed something', async () => {
    const automat = machine(), slot = add('Einwurf', automat.id);
    machine('Kasse');
    await open();
    await press(button('Öffnen: Automat', box('Automat')));
    await press(box('Einwurf'));
    await press(button('Verschieben'));
    await press(choice('Eine Ebene höher: Whiteboard'));
    await confirm();
    expect(titles()).toEqual([]);
    expect(path()).toBe('Whiteboard/Automat');
    expect(saved('Einwurf')!.boardId).toBeUndefined();
    await press(button('Zurück zu Whiteboard'));
    expect(titles()).toEqual(['Automat', 'Einwurf', 'Kasse']);
    // It leaves this level again, so there is something to see here.
    await press(button('Rückgängig'));
    expect(saved('Einwurf')).toMatchObject({ id: slot.id, boardId: automat.id });
    expect(path()).toBeNull();
    expect(titles()).toEqual(['Automat', 'Kasse']);
    await press(button('Öffnen: Kasse', box('Kasse')));
    await press(button('Wiederholen'));
    expect(path()).toBeNull();
    expect(titles()).toEqual(['Automat', 'Einwurf', 'Kasse']);
  });

  it('does not go by a read that began before the step', async () => {
    const automat = machine(), slot = add('Einwurf');
    await open();
    await press(box('Einwurf'));
    await press(button('Verschieben'));
    await press(choice('Automat'));
    await confirm();
    expect(titles()).toEqual(['Automat']);
    let answer = () => {};
    slowRead = new Promise(resolve => { answer = resolve; });
    await emit({ event: { type: 'revision', revision: board().revision } });
    await press(button('Rückgängig'));
    expect(saved('Einwurf')).toMatchObject({ id: slot.id });
    expect(saved('Einwurf')!.boardId).toBeUndefined();
    slowRead = null;
    answer();
    await wait();
    expect(path()).toBeNull();
    expect(titles()).toEqual(['Automat', 'Einwurf']);

    slowRead = new Promise(resolve => { answer = resolve; });
    await emit({ event: { type: 'revision', revision: board().revision } });
    await press(button('Wiederholen'));
    slowRead = null;
    answer();
    await wait();
    expect(saved('Einwurf')).toMatchObject({ boardId: automat.id });
    expect(path()).toBeNull();
    expect(titles()).toEqual(['Automat']);
  });

  it('puts a box into the sub-board it is dropped on, and asks first when a connection would change', async () => {
    const automat = machine(), slot = add('Einwurf'), price = add('Preis', undefined, 300), city = add('Stadt', undefined, -400);
    send({ kind: 'create-edge', sourceId: price.id, targetId: city.id });
    await open();
    await act(async () => flow.over({ clientX: 640, clientY: 20 }, { id: slot.id, position: { x: 620, y: 10 } }, [{ id: slot.id }]));
    expect(box('Automat')!.classList).toContain('wb-board-drop');
    await drag(slot.id, 640, 20);
    expect(box('Automat')!.classList).not.toContain('wb-board-drop');
    expect(sent).toMatchObject([{ kind: 'move-items', nodeIds: [slot.id], boardId: automat.id }]);
    expect(saved('Einwurf')).toMatchObject({ boardId: automat.id });

    await drag(price.id, 640, 20);
    expect(sent).toHaveLength(1);
    expect(choice('Automat')!.checked).toBe(true);
    expect(panel()!.textContent).toContain('Preis → Stadt');
    await press(button('Abbrechen', panel()!));
    expect(panel()).toBeNull();
    expect(saved('Preis')).toMatchObject({ x: 300, y: 0 });
    // Somewhere else on the canvas it is an ordinary move.
    await drag(price.id, 320, 500);
    await wait(800);
    expect(saved('Preis')).toMatchObject({ x: 320, y: 500 });
  });

  it('takes boxes out when they are dropped on the name of the level above', async () => {
    const automat = machine(), slot = add('Einwurf', automat.id), price = add('Preis', automat.id, 300), city = add('Stadt');
    let under: Element | null = null;
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => under });
    try {
      await open();
      const over = (id: string, y: number) => act(async () => flow.over({ clientX: 40, clientY: y }, { id, position: { x: 30, y } }, [{ id }]));
      await over(city.id, 300);
      expect(find('[data-drop]')).toBeNull();
      await press(button('Öffnen: Automat'));
      const head = () => find('.wb-path-head')!;
      await over(slot.id, 300);
      expect(head().dataset.drop).toBe('ready');
      under = head().querySelector('ol button');
      await over(slot.id, -60);
      expect(head().dataset.drop).toBe('over');
      await drag(slot.id, 40, -60, [slot.id, price.id]);
      expect(head().dataset.drop).toBeUndefined();
      expect(sent).toMatchObject([{ kind: 'move-items', nodeIds: [slot.id, price.id], boardId: null }]);
      expect(['Einwurf', 'Preis'].map(title => saved(title)!.boardId ?? null)).toEqual([null, null]);
      // Who tidies up a level stays in it.
      expect(path()).toBe('Whiteboard/Automat');
    } finally { Reflect.deleteProperty(document, 'elementFromPoint'); }
  });

  it('goes up one level only, and keeps a column where it is', async () => {
    const automat = machine(), inner = machine('Münzfach', automat.id), spring = add('Feder', inner.id);
    const column = 'whiteboard-section:' + send({ kind: 'create-column', title: 'Teile', x: 400, y: 0, boardId: inner.id }).section!.id;
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => find('.wb-path-back') });
    try {
      await open();
      await press(button('Öffnen: Automat')); await press(button('Öffnen: Münzfach'));
      await act(async () => flow.over({ clientX: 40, clientY: -60 }, { id: column, position: { x: 30, y: -60 } }, [{ id: column }]));
      expect(find('[data-drop]')).toBeNull();
      await drag(spring.id, 40, -60);
      expect(sent).toMatchObject([{ kind: 'move-items', nodeIds: [spring.id], boardId: automat.id }]);
      expect(saved('Feder')).toMatchObject({ boardId: automat.id });
    } finally { Reflect.deleteProperty(document, 'elementFromPoint'); }
  });

  it('takes all dragged boxes along, and a box out of a column', async () => {
    const automat = machine(), slot = add('Einwurf'), price = add('Preis', undefined, 300);
    const column = send({ kind: 'create-column', title: 'Teile', x: 0, y: 400 }).section!;
    const [spring, coil] = ['Feder', 'Spule'].map(title => send({ kind: 'create-node', title, x: 0, y: 0, sectionId: column.id }).node!);
    await open();
    await drag(slot.id, 640, 20, [slot.id, price.id]);
    expect(['Einwurf', 'Preis'].map(title => saved(title)!.boardId)).toEqual([automat.id, automat.id]);
    await drag(spring!.id, 640, 20);
    expect(saved('Feder')).toMatchObject({ boardId: automat.id });
    expect(saved('Feder')!.sectionId).toBeFalsy();
    expect(saved('Spule')).toMatchObject({ id: coil!.id, sectionId: column.id, y: spring!.y });
  });

  it('moves a whole column with its boxes', async () => {
    const automat = machine(), column = send({ kind: 'create-column', title: 'Teile', x: 0, y: 400 }).section!;
    send({ kind: 'create-node', title: 'Feder', x: 0, y: 0, sectionId: column.id });
    await open();
    await press(find(`[data-id="whiteboard-section:${column.id}"]`));
    await press(button('Verschieben', find('.team-wb-inspector')!));
    await press(choice('Automat'));
    expect(panel()!.textContent).toContain('Kommt mit: Boxen 1 · Bereiche 1');
    await confirm();
    expect(board().sections).toMatchObject([{ id: column.id, boardId: automat.id }]);
    expect(saved('Feder')).toMatchObject({ sectionId: column.id, boardId: automat.id });
  });

  it('keeps the preview open with the new state when someone else was faster', async () => {
    const slot = add('Einwurf'), price = add('Preis', undefined, 300), automat = machine();
    await open();
    await mark(slot);
    await press(box('Einwurf'));
    await press(button('Verschieben'));
    await press(choice('Automat'));
    send({ kind: 'create-edge', sourceId: slot.id, targetId: price.id, label: 'dann' });
    await confirm();
    expect(saved('Einwurf')!.boardId).toBeUndefined();
    expect(waiting).toEqual([]);
    expect(find('.team-wb-notice')?.textContent).toContain('inzwischen geändert');
    expect(panel()!.textContent).toContain('Einwurf → Preis danach Automat → Preis');
    await confirm();
    expect(saved('Einwurf')).toMatchObject({ boardId: automat.id });
    expect(host.textContent).not.toContain('inzwischen geändert');
  });

  it('shows the preview when the board changed under a dropped box', async () => {
    const slot = add('Einwurf'), price = add('Preis', undefined, 300), automat = machine();
    await open();
    send({ kind: 'create-edge', sourceId: slot.id, targetId: price.id, label: 'dann' });
    await drag(slot.id, 640, 20);
    expect(saved('Einwurf')!.boardId).toBeUndefined();
    expect(waiting).toEqual([]);
    expect(panel()!.textContent).toContain('Einwurf → Preis danach Automat → Preis');
    expect(choice('Automat')!.checked).toBe(true);
    await confirm();
    expect(saved('Einwurf')).toMatchObject({ boardId: automat.id });
  });

  it('keeps a move without an answer in the list of pending changes', async () => {
    const slot = add('Einwurf'), automat = machine();
    await open();
    const real = window.studio.mutateTeamWhiteboard;
    window.studio.mutateTeamWhiteboard = async ({ mutationId, operation }) => {
      waiting.push({ mutationId, operation, state: 'uncertain' }); throw new Error('Coordinator is unavailable.');
    };
    await drag(slot.id, 640, 20);
    expect(saved('Einwurf')!.boardId).toBeUndefined();
    expect(find('.team-wb-outbox')!.textContent).toContain('Auf eine andere Ebene verschieben · 1');
    window.studio.mutateTeamWhiteboard = real;
    // The same decision is sent again. By now it no longer fits.
    send({ kind: 'delete-board', id: automat.id, expectedRevision: 0, contents: 0 });
    waiting = waiting.map(item => ({ ...item, state: 'conflict' }));
    await wait(5_100);
    expect(find('.team-wb-outbox')!.textContent).toContain('verschiebe dann noch einmal');
  }, 12_000);

  it('does not move what is approved or lies on the computer of the host', async () => {
    const automat = machine(), slot = add('Einwurf');
    const plan = createWhiteboardNode(store, { projectId, title: 'Bestätigt', x: 300, y: 0 });
    await open();
    await press(box('Bestätigt'));
    expect(button('Verschieben')).toBeUndefined();
    await mark(slot, plan);
    await press(button('Verschieben'));
    await press(choice('Automat'));
    expect(panel()!.querySelector('[role=alert]')!.textContent).toContain('geschützt');
    expect(button('Verschieben', panel()!)!.disabled).toBe(true);
    await press(button('Abbrechen', panel()!));
    await drag(plan.id, 640, 20);
    expect(sent).toEqual([]);

    await open({ canAcceptPlan: true });
    await mark(slot, plan);
    await press(button('Verschieben'));
    await press(choice('Automat'));
    expect(panel()!.querySelector('[role=alert]')).toBeNull();
    expect(automat.id).toBeTruthy();
  });

  it('does not close a gap above an approved box', async () => {
    machine();
    const column = send({ kind: 'create-column', title: 'Teile', x: 0, y: 400 }).section!;
    const [, coil] = ['Feder', 'Spule'].map(title => send({ kind: 'create-node', title, x: 0, y: 0, sectionId: column.id }).node!) as [{ id: string }, { id: string }];
    store.db.prepare("UPDATE whiteboard_nodes SET plan_state = 'accepted' WHERE id = ?").run(coil.id);
    await open();
    await press(box('Feder'));
    await press(button('Verschieben'));
    await press(choice('Automat'));
    expect(panel()!.querySelector('[role=alert]')!.textContent).toContain('geschützt');
    expect(button('Verschieben', panel()!)!.disabled).toBe(true);
  });

  it('offers no move to a reader or to a host without levels', async () => {
    add('Einwurf'); machine();
    await open({ canEdit: false });
    await press(box('Einwurf'));
    expect(button('Verschieben')).toBeUndefined();
    older = true;
    await open();
    await press(box('Einwurf'));
    expect(button('Verschieben')).toBeUndefined();
  });

  it('lets a person go on writing when someone moves their box to another level', async () => {
    const slot = add('Einwurf'), automat = machine();
    const column = send({ kind: 'create-column', title: 'Teile', x: 0, y: 400 }).section!;
    await open();
    await press(box('Einwurf'));
    const text = find<HTMLTextAreaElement>('.team-wb-inspector textarea')!;
    // A typed place on this level means nothing on the next one.
    await write(find<HTMLInputElement>('.team-wb-coordinates input'), '-777');
    text.focus();
    await write(text, 'Nur');
    const items = { nodeIds: [slot.id], boardId: automat.id };
    await others({ kind: 'move-items', ...items, expected: whiteboardMoveKey(whiteboardMovePlan(board(), items) as WhiteboardMovePlan) });
    expect(titles()).toEqual(['Automat']);
    const inspector = find('.team-wb-inspector')!;
    expect(inspector.textContent).toContain('liegt jetzt in „Automat“');
    expect(document.activeElement).toBe(text);
    await write(text, 'Nur Münzen');
    await wait(900);
    expect(saved('Einwurf')).toMatchObject({ description: 'Nur Münzen', boardId: automat.id });
    expect(saved('Einwurf')!.x).not.toBe(-777);
    // The columns of this level are not a place for it.
    expect(inspector.querySelector(`option[value="${column.id}"]`)).toBeNull();
    await write(text, 'Nur Münzen, keine Scheine');
    await press(button('Öffnen: Automat', inspector));
    await wait();
    expect(path()).toBe('Whiteboard/Automat');
    expect(box('Einwurf')!.classList).toContain('selected');
    expect(find<HTMLTextAreaElement>('.team-wb-inspector textarea')!.value).toBe('Nur Münzen, keine Scheine');
    expect(find('.team-wb-inspector')!.textContent).not.toContain('liegt jetzt');
    await wait(900);
    expect(saved('Einwurf')).toMatchObject({ description: 'Nur Münzen, keine Scheine' });
    expect(waiting).toEqual([]);
  });

  it('goes on in the details when someone moves the box that is being written in on the canvas', async () => {
    const slot = add('Einwurf'), automat = machine();
    await open();
    await press(box('Einwurf'), 2);
    const label = find<HTMLTextAreaElement>('.team-wb-node .sketch-text-editor')!;
    label.focus();
    await write(label, 'Einwurf und Rückgabe');
    const items = { nodeIds: [slot.id], boardId: automat.id };
    await others({ kind: 'move-items', ...items, expected: whiteboardMoveKey(whiteboardMovePlan(board(), items) as WhiteboardMovePlan) });
    const title = find<HTMLInputElement>('.team-wb-inspector input')!;
    expect(title.value).toBe('Einwurf und Rückgabe');
    expect(document.activeElement).toBe(title);
    await wait(900);
    expect(saved('Einwurf und Rückgabe')).toMatchObject({ id: slot.id, boardId: automat.id });
    // A click on the canvas closes it, like every other box.
    await press(find('[data-testid="pane"]'));
    expect(find('.team-wb-inspector')).toBeNull();
    expect(waiting).toEqual([]);
  });

  it('brings a removed sub-board back with its contents', async () => {
    const automat = machine();
    add('Einwurf', automat.id);
    await open();
    await press(box('Automat'));
    await press(button('Inneres Whiteboard löschen', find('.team-wb-inspector')!));
    expect(find('.team-wb-inspector .team-wb-remove')!.textContent).toContain('Rückgängig holt alles zurück.');
    await press(button('Für alle löschen', find('.team-wb-inspector')!));
    expect(titles()).toEqual([]);
    await press(button('Rückgängig'));
    expect(titles()).toEqual(['Automat']);
    expect(saved('Einwurf')).toMatchObject({ boardId: automat.id });
  });
});
