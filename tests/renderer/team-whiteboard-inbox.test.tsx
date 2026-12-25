// @vitest-environment jsdom
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamWhiteboardOperation, TeamWhiteboardSnapshot, TeamWhiteboardWindowEvent } from '../../src/shared/team-whiteboard';

type Flow = { nodes: Node[]; edges: Edge[]; onNodeClick(event: object, node: Node): void };
const flow = vi.hoisted(() => ({ props: null as unknown, center: null as unknown as ReturnType<typeof vi.fn> }));
vi.mock('@xyflow/react', async importOriginal => {
  const React = await import('react');
  const { NodeChangeset, useNodesState } = await importOriginal<typeof import('@xyflow/react')>();
  flow.center = vi.fn(async () => true);
  return {
    NodeChangeset, useNodesState, Handle: () => null, Background: () => null, Controls: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' }, MarkerType: { ArrowClosed: 'arrow' }, SelectionMode: { Partial: 'partial' },
    useNodesStore: () => '', useViewportStore: () => '',
    ReactFlow: (props: Flow & { children: React.ReactNode; onInit: (api: unknown) => void }) => {
      flow.props = props;
      React.useEffect(() => { props.onInit({ fitView: async () => true, screenToFlowPosition: (point: unknown) => point, flowToScreenPosition: (point: unknown) => point,
        setCenter: flow.center, getZoom: () => 1, getNode: (id: string) => (flow.props as Flow).nodes.find(item => item.id === id) }); }, []);
      return <div className="react-flow">{props.children}</div>;
    },
  };
});

import { UiLanguageContext, type LanguagePreference } from '../../src/renderer/ui-language';
import { TeamSharedWhiteboard } from '../../src/renderer/components/TeamSharedWhiteboard';
import { cardDragType } from '../../src/renderer/components/WhiteboardInbox';
import { StudioStore } from '../../src/main/store';
import { teamBoardSnapshot } from '../../src/main/team-board';
import { applyTeamWhiteboardMutation, readTeamWhiteboard } from '../../src/main/team-whiteboard';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import { createWhiteboardSection } from '../../src/main/whiteboard';

// The canvas is simulated. Everything it saves goes through the real rules of the team host.
let folder: string, store: StudioStore, projectId: string, owner: string, me: string, other: string;
let host: HTMLDivElement, root: Root;
let waiting: Array<{ mutationId: string; operation: TeamWhiteboardOperation; state: string }>, sent: TeamWhiteboardOperation[];
/** What gets lost: one request on its way to the host, or everything. */
let loses: 'nothing' | 'request' | 'connection', older: boolean, width: number, minute: number;
let meanwhile: () => void;
let emit: (payload: object) => Promise<void>;
const teamBoard = vi.fn<() => Promise<CollaborativeTeamBoard>>();
const opened = vi.fn();
const board = (): TeamWhiteboardSnapshot => readTeamWhiteboard(store, { projectId, credential: me, levels: true });
const send = (operation: TeamWhiteboardOperation, credential = other, mutationId: string = randomUUID()) =>
  applyTeamWhiteboardMutation(store, { credential, projectId, operation, mutationId });
const columns = () => store.snapshot(projectId).columns;
const card = (title: string, columnId = columns()[0]!.id) => {
  const { id } = store.createCard({ projectId, title, columnId });
  store.db.prepare('UPDATE cards SET created_at = ? WHERE id = ?').run(new Date(Date.UTC(2026, 11, 1, 8, minute++)).toISOString(), id);
  return id;
};
const place = (cardId: string, extra: object = {}): TeamWhiteboardOperation =>
  ({ kind: 'change-set', changes: [{ kind: 'create-node', id: randomUUID(), title: 'x', cardId, x: 0, y: 0, ...extra }] });
const kanban = () => teamBoardSnapshot(store, projectId, undefined, 1_000) as unknown as CollaborativeTeamBoard;
const linked = () => board().nodes.filter(node => node.reference?.kind === 'card');
const find = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const button = (name: string, within = '') => [...host.querySelectorAll<HTMLButtonElement>(within + ' button')]
  .find(item => item.getAttribute('aria-label') === name || item.textContent?.trim() === name) ?? null;
const click = async (target: HTMLElement | null) => { if (!target) throw new Error('missing control'); await act(async () => target.click()); };
const tray = () => find('.wb-inbox:not([hidden])');
const listed = () => [...host.querySelectorAll('.wb-inbox-list > li strong')].map(item => item.textContent);
const note = () => find('.wb-inbox-note')?.textContent;
const nodeId = (title: string) => board().nodes.find(node => node.title === title)!.id;
const marks = () => {
  const { nodes } = flow.props as Flow;
  return { selected: nodes.filter(node => node.selected).map(node => node.id), arrived: nodes.filter(node => node.className?.includes('wb-arrived')).map(node => node.id) };
};
const choose = async (id: string) => { await act(async () => { const { nodes, onNodeClick } = flow.props as Flow; onNodeClick({}, nodes.find(item => item.id === id)!); }); };
const others = async (operation: TeamWhiteboardOperation) => { send(operation); await arrive(); };
/** Another member's edit, or the regular look at the host. */
const arrive = () => emit({ event: { type: 'revision', revision: board().revision } });
async function drag(type: 'dragover' | 'drop' | 'dragleave', id: string, x = 0, y = 0) {
  const event = Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }), {
    dataTransfer: { types: [cardDragType], getData: (kind: string) => kind === cardDragType && type === 'drop' ? id : '', dropEffect: 'copy' } });
  await act(async () => { find('.team-wb-canvas')!.dispatchEvent(event); });
  return event;
}
async function open(extra: object = {}, language: LanguagePreference = 'de') {
  await act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <TeamSharedWhiteboard workspaceId="w" projectId={projectId} memberId="me" board={kanban()} canEdit projectMembers={null} onOpenCard={opened} {...extra} /></UiLanguageContext.Provider>));
  await emit({ type: 'connected' });
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'branchloom-team-tray-'));
  store = new StudioStore(join(folder, 'test.sqlite'));
  projectId = store.createProject({ name: 'Beispielprojekt', path: folder }).id;
  const workspace = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  owner = workspace.credential;
  [me, other] = ['Ada', 'Ben'].map(name => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner, workspace.workspaceId, 'editor', projectId).secret, name).credential) as [string, string];
  waiting = []; sent = []; loses = 'nothing'; older = false; width = 1_200; minute = 0; meanwhile = () => undefined;
  localStorage.clear(); flow.center.mockClear(); opened.mockReset();
  teamBoard.mockReset(); teamBoard.mockImplementation(async () => kanban());
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 1_000, 600));
  let listener: (event: TeamWhiteboardWindowEvent) => void = () => undefined, watchId = '';
  emit = async payload => { await act(async () => listener({ watchId, ...payload } as TeamWhiteboardWindowEvent)); };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    teamWhiteboard: async () => {
      if (loses === 'connection') throw new Error('Coordinator is unavailable.');
      const { cardInbox, ...rest } = board();
      return older ? rest : { ...rest, cardInbox };
    },
    teamBoard,
    mutateTeamWhiteboard: async ({ mutationId, operation }: { mutationId: string; operation: TeamWhiteboardOperation }) => {
      sent.push(operation); meanwhile();
      const entry = { mutationId, operation, state: 'uncertain' };
      waiting = [...waiting.filter(item => item.mutationId !== mutationId), entry];
      if (loses !== 'nothing') throw new Error('Coordinator is unavailable.');
      try {
        const result = send(operation, me, mutationId);
        waiting = waiting.filter(item => item.mutationId !== mutationId);
        return result;
      } catch (reason) { if (String(reason).includes('changed')) entry.state = 'conflict'; throw reason; }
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
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); store.close(); rmSync(folder, { recursive: true, force: true }); });

describe('cards from the board beside the shared whiteboard', () => {
  it('lists what waits with its column, the newest first, and opens the card', async () => {
    const old = card('Anmeldung'); card('Startseite', columns()[1]!.id);
    await open();
    expect(listed()).toEqual(['Startseite', 'Anmeldung']);
    expect([...host.querySelectorAll('.wb-inbox-list small')].map(item => item.textContent)).toEqual([columns()[1]!.name, columns()[0]!.name]);
    expect(find('[data-wb-inbox=toggle]')!.textContent).toBe('Neu vom Board · 2');
    expect(teamBoard).not.toHaveBeenCalled();
    await click(button('Anmeldung öffnen') ?? find('.wb-inbox-list > li:last-child .wb-inbox-card'));
    expect(opened).toHaveBeenCalledWith(old);
    await click(button('Ablage schließen'));
    expect(tray()).toBeNull();
    expect(document.activeElement).toBe(find('[data-wb-inbox=toggle]'));
  });

  it('stays closed at first where the canvas has no room beside it', async () => {
    width = 500; card('Startseite');
    await open();
    expect(tray()).toBeNull();
    await click(find('[data-wb-inbox=toggle]'));
    expect(listed()).toEqual(['Startseite']);
  });

  it('is only there for members who may edit and for hosts that know it', async () => {
    card('Startseite');
    await open({ canEdit: false });
    expect(find('.wb-inbox, [data-wb-inbox]')).toBeNull();
    expect(find('.team-wb-heading [data-wb-board-map=preview]')).not.toBeNull();
    await act(async () => root.unmount());
    root = createRoot(host); older = true;
    await open();
    expect(find('.wb-inbox, [data-wb-inbox]')).toBeNull();
    expect(find('.team-wb-heading [data-wb-board-map=preview]')!.textContent).toContain('Board-Karten');
  });

  it('puts a dragged card where it is dropped, as the same card, and gives it back with undo', async () => {
    const id = card('Startseite'); card('Anmeldung');
    const before = store.snapshot(projectId).cards;
    await open();
    const over = await drag('dragover', id, 700, 400);
    expect([over.defaultPrevented, over.dataTransfer.dropEffect]).toEqual([true, 'move']);
    await drag('drop', id, 700, 400);
    expect(linked()).toMatchObject([{ title: 'Startseite', x: 700 - 144, y: 355, width: 288, sectionId: null, planState: 'draft', reference: { kind: 'card', cardId: id } }]);
    expect(store.snapshot(projectId).cards).toEqual(before);
    expect(listed()).toEqual(['Anmeldung']);
    expect(note()).toBe('„Startseite“ liegt jetzt auf der Fläche.');
    expect(flow.center).not.toHaveBeenCalled();
    // The details would take room from the canvas, and the next card would land beside its place.
    expect(marks()).toEqual({ selected: [], arrived: [nodeId('Startseite')] });
    expect(find('.team-wb-inspector')).toBeNull();
    await drag('drop', store.snapshot(projectId).cards.find(item => item.title === 'Anmeldung')!.id, 700, 600);
    expect(marks()).toEqual({ selected: [], arrived: [nodeId('Anmeldung')] });
    expect(find('.team-wb-inspector')).toBeNull();
    await click(button('Rückgängig'));
    await choose(nodeId('Startseite'));
    expect(find('.team-wb-inspector')).not.toBeNull();
    await click(button('Rückgängig'));
    expect(linked()).toEqual([]);
    expect(listed()).toEqual(['Anmeldung', 'Startseite']);
    expect(waiting).toEqual([]);
  });

  it('drops into a column and into a sub-board, and freely over an area nobody can change here', async () => {
    const [one, two, three] = ['Eins', 'Zwei', 'Drei'].map(title => card(title)) as [string, string, string];
    const column = send({ kind: 'create-column', title: 'Spalte A', x: 1_000, y: 0 }).section!;
    createWhiteboardSection(store, { projectId, title: 'Technik', x: 2_000, y: 0 });
    const shop = send({ kind: 'create-node', title: 'Shop', x: 100, y: 1_000, subBoard: true }).node!;
    await open();
    const [first] = (flow.props as Flow).nodes.filter(node => node.id === shop.id);
    const target = () => (flow.props as Flow).nodes.find(node => node.id === 'whiteboard-section:' + column.id)!.data;
    await drag('dragover', one, 1_100, 100);
    expect(target()).toHaveProperty('insertAt');
    await drag('dragover', one, 1_100, 900);
    expect(target()).not.toHaveProperty('insertAt');
    await drag('drop', one, 1_100, 100);
    expect(note()).toBe('„Eins“ liegt jetzt in „Spalte A“.');
    await drag('drop', two, 1_100, 100);
    await drag('dragover', three, 150, 1_030);
    expect(first!.className).not.toContain('wb-board-drop');
    expect((flow.props as Flow).nodes.find(node => node.id === shop.id)!.className).toContain('wb-board-drop');
    await drag('dragleave', three);
    expect((flow.props as Flow).nodes.find(node => node.id === shop.id)!.className).not.toContain('wb-board-drop');
    await drag('dragover', three, 150, 1_030);
    await act(async () => { find('.wb-inbox-list > li')!.dispatchEvent(new Event('dragend', { bubbles: true })); });
    expect((flow.props as Flow).nodes.find(node => node.id === shop.id)!.className).not.toContain('wb-board-drop');
    await drag('drop', three, 150, 1_030);
    expect(note()).toBe('„Drei“ liegt jetzt in „Shop“.');
    const boxes = Object.fromEntries(linked().map(node => [node.title, node]));
    expect([boxes.Eins!.sectionId, boxes.Zwei!.sectionId]).toEqual([column.id, column.id]);
    expect(boxes.Zwei!.y).toBeGreaterThan(boxes.Eins!.y);
    expect(boxes.Drei).toMatchObject({ boardId: shop.id, sectionId: null });
    // The sub-board that took the card stands out. The box itself lies on another level.
    expect(marks()).toEqual({ selected: [], arrived: [shop.id] });
    const four = card('Vier'); await arrive();
    await drag('drop', four, 2_160, 200);
    expect(linked().find(node => node.title === 'Vier')).toMatchObject({ x: 2_016, y: 155, sectionId: null });
  });

  it('finds a free place for every card that is placed by its button, and the next button is ready', async () => {
    for (const title of ['Eins', 'Zwei', 'Drei']) card(title);
    createWhiteboardSection(store, { projectId, title: 'Technik', x: 400, y: 200, width: 400, height: 400 });
    await open();
    const next = () => find('.wb-inbox-list [data-wb-inbox=place]')!;
    next().focus();
    await click(next());
    expect(document.activeElement).toBe(next());
    await click(next()); await click(next());
    expect(listed()).toEqual([]);
    const boxes = linked();
    expect(boxes.map(node => node.sectionId)).toEqual([null, null, null]);
    for (const box of boxes) {
      const overlaps = [...boxes.filter(item => item !== box).map(({ x, y }) => ({ x, y, width: 288, height: 132 })), { x: 400, y: 200, width: 400, height: 400 }]
        .some(item => box.x < item.x + item.width && item.x < box.x + 288 && box.y < item.y + item.height && item.y < box.y + 132);
      expect(overlaps, box.title).toBe(false);
    }
    expect(document.activeElement).toBe(button('Ablage schließen'));
  });

  it('brings a box into view that lands outside it, but never moves the view after a drop', async () => {
    card('Startseite'); const second = card('Anmeldung');
    const column = send({ kind: 'create-column', title: 'Spalte A', x: 5_000, y: 0 }).section!;
    await open();
    await drag('drop', second, 4_000, 90);
    expect(flow.center).not.toHaveBeenCalled();
    await act(async () => { const { nodes, onNodeClick } = flow.props as Flow; onNodeClick({}, nodes.find(item => item.id === 'whiteboard-section:' + column.id)!); });
    await click(button('Startseite auf die Fläche legen'));
    expect(linked().find(node => node.title === 'Startseite')!.sectionId).toBe(column.id);
    expect(flow.center).toHaveBeenCalledOnce();
  });

  it('places and shows a card beside the tray where the tray lies on the canvas', async () => {
    card('Startseite'); width = 500;
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
      return this.matches('.wb-inbox') ? new DOMRect(0, 0, 320, 600) : this.matches('.sketch-tools') ? new DOMRect(10, 100, 46, 400) : new DOMRect(0, 0, 600, 600);
    });
    await open();
    await click(find('[data-wb-inbox=toggle]'));
    await click(button('Startseite auf die Fläche legen'));
    // Half way between the tray and the right edge.
    expect(linked()).toMatchObject([{ x: 460 - 144 }]);
    expect(flow.center).not.toHaveBeenCalled();
    const column = send({ kind: 'create-column', title: 'Spalte A', x: 100, y: 5_000 }).section!;
    card('Anmeldung'); await arrive();
    await act(async () => { const { nodes, onNodeClick } = flow.props as Flow; onNodeClick({}, nodes.find(item => item.id === 'whiteboard-section:' + column.id)!); });
    await click(button('Anmeldung auf die Fläche legen'));
    const box = linked().find(node => node.title === 'Anmeldung')!;
    expect(flow.center).toHaveBeenCalledWith(box.x + box.width! / 2 - 160, expect.any(Number), expect.anything());
  });

  it('places a card on the level that is open', async () => {
    card('Startseite');
    const shop = send({ kind: 'create-node', title: 'Shop', x: 0, y: 0, subBoard: true }).node!;
    await open();
    await choose(shop.id);
    await click(button('Öffnen'));
    expect(tray()).not.toBeNull();
    expect(find('.wb-inbox [data-wb-board-map]')).toBeNull();
    await click(button('Startseite auf die Fläche legen'));
    expect(linked()).toMatchObject([{ title: 'Startseite', boardId: shop.id }]);
    expect((flow.props as Flow).nodes.map(node => node.data.label)).toEqual(['Startseite']);
  });

  it('keeps the chosen column, so that several cards in a row go into it', async () => {
    for (const title of ['Eins', 'Zwei']) card(title);
    const column = send({ kind: 'create-column', title: 'Spalte A', x: 0, y: 0 }).section!;
    await open();
    await choose('whiteboard-section:' + column.id);
    expect(find('.team-wb-inspector')).not.toBeNull();
    for (const _ of [1, 2]) await click(find('.wb-inbox-list [data-wb-inbox=place]'));
    expect(linked().map(node => node.sectionId)).toEqual([column.id, column.id]);
    expect(find('.team-wb-inspector')).not.toBeNull();
    expect(marks().selected).toEqual([]);
  });

  it('sends nothing for a card that someone has placed by now, even on another level', async () => {
    const id = card('Startseite');
    const shop = send({ kind: 'create-node', title: 'Shop', x: 0, y: 0, subBoard: true }).node!;
    await open();
    send(place(id, { boardId: shop.id }));
    expect(listed()).toEqual(['Startseite']);
    await click(button('Startseite auf die Fläche legen'));
    expect(sent).toEqual([]);
    expect(linked()).toHaveLength(1);
    expect(listed()).toEqual([]);
    expect(find('.team-wb-notice')!.textContent).toBe('Die Karte oder das Whiteboard hat sich inzwischen geändert. Du siehst jetzt den neuen Stand.');
  });

  it('leaves nothing behind when the host refuses the place', async () => {
    const id = card('Startseite');
    await open();
    meanwhile = () => { meanwhile = () => undefined; send(place(id)); };
    await drag('drop', id, 700, 400);
    expect(sent).toHaveLength(1);
    expect(linked()).toMatchObject([{ x: 0, y: 0 }]);
    expect(waiting).toEqual([]);
    expect(find('.team-wb-outbox')).toBeNull();
    expect(find('.team-wb-notice')!.textContent).toContain('inzwischen geändert');
    expect(note()).toBe('');
  });

  it('keeps an unconfirmed place in the local list and does not offer the card twice', async () => {
    const id = card('Startseite'), other = card('Impressum'); card('Anmeldung');
    await open();
    await drag('drop', other, 100, 100);
    expect(button('Rückgängig')!.disabled).toBe(false);
    loses = 'request';
    await drag('drop', id, 700, 400);
    expect(find('[role=alert]')!.textContent).toContain('noch nicht gespeichert');
    expect(find('.team-wb-outbox strong')!.textContent).toBe('Neue Box: Startseite');
    expect(listed()).toEqual(['Anmeldung']);
    expect(button('Rückgängig')!.disabled).toBe(true);
    loses = 'nothing';
    await click(button('Erneut senden'));
    expect(linked()).toHaveLength(2);
    expect(find('.team-wb-outbox')).toBeNull();
  });

  it('sends nothing when the host no longer answers, and says nothing about a change', async () => {
    const id = card('Startseite');
    await open();
    loses = 'connection';
    await drag('drop', id, 700, 400);
    expect(sent).toEqual([]);
    expect(listed()).toEqual(['Startseite']);
    expect(host.textContent).not.toContain('inzwischen geändert');
  });

  it('keeps hidden cards of an unconfirmed request in the list, and never sends them to an older host', async () => {
    waiting = [{ mutationId: randomUUID(), operation: { kind: 'hide-cards', cardIds: [card('Startseite')], hidden: true }, state: 'uncertain' }];
    older = true;
    await open();
    expect(find('.team-wb-outbox strong')!.textContent).toBe('Karten für alle ausblenden · 1');
    const again = button('Erneut senden');
    expect(!again || again.disabled).toBe(true);
    older = false;
    await arrive();
    await click(button('Erneut senden'));
    expect(board().cardInbox!.hidden).toHaveLength(1);
  });

  it('leaves the level alone that someone opens while a card is being placed', async () => {
    card('Startseite');
    const shop = send({ kind: 'create-node', title: 'Shop', x: 200, y: 5_000, subBoard: true }).node!;
    for (const x of [-100, 600]) send({ kind: 'create-node', title: 'Voll', x, y: -100, width: 700, height: 700 });
    await open();
    await choose(shop.id);
    const enter = button('Öffnen')!;
    meanwhile = () => enter.click();
    await click(button('Startseite auf die Fläche legen'));
    expect(linked().map(node => node.boardId ?? null)).toEqual([null]);
    expect((flow.props as Flow).nodes).toEqual([]);
    expect(find('.wb-selection-bar')).toBeNull();
    expect(flow.center).not.toHaveBeenCalled();
  });

  it('hides cards for everybody, keeps the last own step and shows them again', async () => {
    const first = card('Startseite'), second = card('Anmeldung'), third = card('Impressum');
    await open();
    await drag('drop', third, 700, 400);
    await click(button('Startseite für alle ausblenden'));
    expect(board().cardInbox).toEqual({ waiting: [second], hidden: [first] });
    expect(listed()).toEqual(['Anmeldung']);
    expect(note()).toBe('Zieh eine Karte auf die Fläche, in eine Spalte oder auf ein inneres Whiteboard.');
    expect(find('.wb-inbox-hidden p')!.textContent).toBe('Für alle im Projekt ausgeblendet. Auf dem Kanban bleiben diese Karten sichtbar.');
    expect(button('Rückgängig')!.disabled).toBe(false);
    await click(button('Startseite wieder zeigen'));
    expect(listed()).toEqual(['Anmeldung', 'Startseite']);
    await click(button('Rückgängig'));
    expect(listed()).toEqual(['Impressum', 'Anmeldung', 'Startseite']);
  });

  it('takes a placed card back with the keyboard while the focus is still in the tray', async () => {
    card('Startseite'); card('Anmeldung');
    await open();
    await click(find('.wb-inbox-list [data-wb-inbox=place]'));
    const press = (key: string, ctrlKey: boolean) => act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true, cancelable: true }));
    });
    expect(tray()!.contains(document.activeElement)).toBe(true);
    await press('n', false);
    expect(find('.team-wb-new-draft, .team-wb-inline-input')).toBeNull();
    await press('z', true);
    expect(listed()).toEqual(['Anmeldung', 'Startseite']);
    expect(note()).toContain('Zieh eine Karte');

    // Hiding is not a step on the canvas. The box placed before must not go away for it.
    await click(find('.wb-inbox-list [data-wb-inbox=place]'));
    await click(find('.wb-inbox-list [data-wb-inbox=hide]'));
    expect(tray()!.contains(document.activeElement)).toBe(true);
    await press('z', true);
    expect(linked()).toHaveLength(1);
  });

  it('hides many matches in portions the host accepts', async () => {
    store.db.transaction(() => { for (let i = 0; i < 620; i++) card('Info ' + i); card('Startseite'); })();
    await open();
    const field = find<HTMLInputElement>('.wb-inbox-search input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'info');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(button('620 Treffer für alle ausblenden'));
    expect(sent.map(item => item.kind === 'hide-cards' && item.cardIds.length)).toEqual([500, 120]);
    expect(listed()).toEqual(['Startseite']);
  });

  it('names a card that arrived later and asks the board only once for it', async () => {
    card('Anmeldung');
    await open();
    const fresh = card('Startseite');
    teamBoard.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
    await arrive();
    expect(teamBoard).toHaveBeenCalledTimes(1);
    expect(listed()).toEqual(['Anmeldung']);
    expect(find('[role=alert]')).toBeNull();
    await arrive();
    expect(teamBoard).toHaveBeenCalledTimes(2);
    expect(listed()).toEqual(['Startseite', 'Anmeldung']);
    await arrive();
    expect(teamBoard).toHaveBeenCalledTimes(2);
    await others(place(fresh));
    expect(listed()).toEqual(['Anmeldung']);
    // A board that no longer shares the card must not be asked forever.
    teamBoard.mockResolvedValue({ ...kanban(), cards: [] });
    card('Impressum');
    await arrive(); await arrive();
    expect(teamBoard).toHaveBeenCalledTimes(3);
  });

  it('looks at current titles when it is opened again', async () => {
    const id = card('Startseite');
    await open();
    await click(button('Ablage schließen'));
    store.db.prepare("UPDATE cards SET title = 'Neuer Titel' WHERE id = ?").run(id);
    await click(find('[data-wb-inbox=toggle]'));
    expect(listed()).toEqual(['Neuer Titel']);
  });

  it('waits while the host is away or something else is being edited', async () => {
    const id = card('Startseite');
    const box = send({ kind: 'create-node', title: 'Preis', x: 0, y: 900 }).node!;
    send({ kind: 'create-node', title: 'Ausgabe', x: 400, y: 900 });
    await open();
    await choose(box.id);
    await click(button('Verbinden', '.wb-selection-bar') ?? button('Verbinden'));
    expect(note()).toBe('Zuerst die aktuelle Bearbeitung abschließen.');
    const over = await drag('dragover', id, 700, 400);
    expect(over.dataTransfer.dropEffect).toBe('none');
    await drag('drop', id, 700, 400);
    expect(sent).toEqual([]);
    await act(async () => { find('.team-wb-canvas')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    loses = 'connection';
    await arrive();
    expect(note()).toBe('Zum Ändern erneut verbinden.');
    expect(find<HTMLButtonElement>('.wb-inbox-list [data-wb-inbox=place]')!.disabled).toBe(true);
    await click(button('Startseite für alle ausblenden'));
    await drag('drop', id, 700, 400);
    expect(sent).toEqual([]);
  });

  it('keeps the placement by columns and its setting in the tray, without the hidden cards', async () => {
    const first = card('Startseite'), second = card('Anmeldung');
    send({ kind: 'hide-cards', cardIds: [first], hidden: true });
    await open({ canAcceptPlan: true });
    expect(find('.team-wb-heading [data-wb-board-map]')).toBeNull();
    const trigger = find('.wb-inbox [data-wb-board-map=preview]')!;
    expect(trigger.textContent).toBe('Alle nach Spalten ablegen');
    await click(trigger);
    expect(find('[data-wb-board-map=project-auto]')).not.toBeNull();
    await click(find('[data-wb-board-map=sync]'));
    expect(sent).toEqual([{ kind: 'sync-board-cards', cardIds: [second] }]);
    expect(linked().map(node => node.title)).toEqual(['Anmeldung']);
  });

  it.each([['en', 'Hide AB for everyone'], ['fr', 'Masquer AB pour tous'], ['ru', 'Скрыть для всех: AB'], ['zh-CN', '对所有人隐藏AB']] as const)('speaks %s and says that hiding counts for everybody', async (language, label) => {
    card('AB'); card('CD');
    await open({}, language);
    await click(button(label));
    expect(board().cardInbox!.hidden).toHaveLength(1);
    expect(tray()!.textContent).not.toMatch(/Karten|Fläche|Ablage|ausblenden/);
  });
});
