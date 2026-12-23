// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { StudioAPI } from '../../src/shared/types';

type FlowNode = { id: string; className?: string; data: { label?: React.ReactNode } };

vi.mock('@xyflow/react', async importOriginal => {
  const React = await import('react');
  const { NodeChangeset, useNodesState } = await importOriginal<typeof import('@xyflow/react')>();
  return {
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
    MarkerType: { ArrowClosed: 'arrowclosed' }, SelectionMode: { Partial: 'partial' },
    useNodesState, NodeChangeset, useNodesStore: () => '', useViewportStore: () => '',
    ReactFlow: ({ children, nodes, onInit, onNodeClick }: { children: React.ReactNode; nodes: FlowNode[]; onInit: (api: unknown) => void; onNodeClick: (event: unknown, node: FlowNode) => void }) => {
      React.useEffect(() => { onInit({ fitView: async () => true, setCenter: vi.fn(), getZoom: () => 1, getViewport: () => ({ x: 0, y: 0, zoom: 1 }), setViewport: async () => true,
        getInternalNode: () => ({ measured: { width: 220, height: 90 } }), getNode: (id: string) => ({ id }),
        screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }) }); }, [onInit]);
      return <div className="react-flow">{nodes.map(node => <div key={node.id} data-id={node.id} className={'react-flow__node ' + (node.className ?? '')}
        onClick={event => onNodeClick(event, node)}>{node.data.label}</div>)}{children}</div>;
    },
    NodeResizer: () => null, Background: () => null, Controls: ({ children }: { children?: React.ReactNode }) => children ?? null, MiniMap: () => null,
    ViewportPortal: ({ children }: { children: React.ReactNode }) => children, NodeToolbar: ({ children }: { children: React.ReactNode }) => children,
  };
});

import { StudioStore } from '../../src/main/store';
import { createWhiteboardNode, createWhiteboardSection, deleteWhiteboardNode, whiteboardSnapshot } from '../../src/main/whiteboard';
import { hiddenWhiteboardCards, hideWhiteboardCards } from '../../src/main/whiteboard-hidden-cards';
import { WhiteboardHistory } from '../../src/main/whiteboard-history';
import { whiteboardFreeLines } from '../../src/main/whiteboard-lines';
import { WhiteboardView } from '../../src/renderer/components/WhiteboardView';
import { cardDragType } from '../../src/renderer/components/WhiteboardInbox';

const wait = (ms = 60) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1_200);
  Element.prototype.animate ??= (() => ({ cancel: () => undefined })) as never;
});
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

/** The view on a real local database, so a box and its card really are the same one. */
async function open(fill: (store: StudioStore, projectId: string) => void = () => undefined) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-inbox-view-'));
  mkdirSync(join(root, 'project'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const projectId = store.createProject({ name: 'Beispielprojekt', path: join(root, 'project') }).id;
  fill(store, projectId);
  const steps = new WhiteboardHistory(store);
  const studio: Partial<StudioAPI> = {
    whiteboard: vi.fn(async id => ({ ...whiteboardSnapshot(store, id), history: steps.state(id), hiddenCardIds: hiddenWhiteboardCards(store, id) })),
    whiteboardFreeLines: async id => whiteboardFreeLines(store, id),
    createWhiteboardNode: vi.fn(async input => steps.record(projectId, () => createWhiteboardNode(store, input))),
    hideWhiteboardCards: vi.fn(async input => hideWhiteboardCards(store, input)),
    stepWhiteboard: async input => steps.step(input),
  };
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  const host = document.createElement('div'); document.body.append(host);
  const view = createRoot(host);
  onTestFinished(async () => {
    await act(async () => { view.unmount(); });
    host.remove(); store.close(); rmSync(root, { recursive: true, force: true }); Reflect.deleteProperty(window, 'studio');
  });
  const opened = vi.fn();
  const show = async () => {
    const snapshot = store.snapshot(projectId);
    await act(async () => { view.render(<WhiteboardView snapshot={snapshot} mutate={async action => action()} onOpenCard={opened} />); });
    await wait();
  };
  await show();
  const find = (selector: string) => host.querySelector<HTMLElement>(selector)!;
  const button = (name: string) => [...host.querySelectorAll('button')].find(item => [item.textContent?.trim(), item.getAttribute('aria-label')].includes(name))!;
  const press = async (target: HTMLElement) => { await act(async () => { target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); }); await wait(); };
  const cardId = (title: string) => store.snapshot(projectId).cards.find(card => card.title === title)!.id;
  const drag = async (type: 'dragover' | 'drop' | 'dragleave', id: string, x: number, y: number, on = '.wb-canvas') => {
    const event = Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }), {
      dataTransfer: { types: [cardDragType], files: [], getData: (kind: string) => kind === cardDragType && type === 'drop' ? id : '', dropEffect: 'none' } });
    await act(async () => { find(on).dispatchEvent(event); });
    if (type === 'drop') await wait();
    return event;
  };
  return { host, store, studio, projectId, show, find, button, press, drag, cardId, opened, steps,
    titles: () => [...host.querySelectorAll('.wb-inbox-list > li strong')].map(item => item.textContent),
    linked: () => whiteboardSnapshot(store, projectId).nodes.filter(node => node.reference?.kind === 'card') };
}
const cards = (...titles: string[]) => (store: StudioStore, projectId: string) => {
  const column = store.snapshot(projectId).columns[0]!.id;
  for (const title of titles) store.createCard({ projectId, title, columnId: column });
};

describe('cards from the board on the local whiteboard', () => {
  it('puts a dragged card where it is dropped, as the same card, and gives it back with undo', async () => {
    const { store, projectId, drag, cardId, titles, linked, find, press, button, host } = await open(cards('Startseite', 'Anmeldung'));
    const before = store.snapshot(projectId).cards;
    expect(titles()).toHaveLength(2);
    const id = cardId('Startseite');
    const over = await drag('dragover', id, 700, 400);
    expect(over.defaultPrevented).toBe(true);
    expect(over.dataTransfer.dropEffect).toBe('move');
    await drag('drop', id, 700, 400);
    expect(linked()).toMatchObject([{ title: 'Startseite', x: 700 - 144, y: 350, width: 288, planState: 'draft', reference: { kind: 'card', cardId: id } }]);
    expect(store.snapshot(projectId).cards).toEqual(before);
    expect(titles()).toEqual(['Anmeldung']);
    expect(find('.wb-inbox-note').textContent).toBe('„Startseite“ liegt jetzt auf der Fläche.');
    expect(host.querySelector('.wb-node-search-focus')!.textContent).toContain('Startseite');
    await press(button('Rückgängig'));
    expect(linked()).toEqual([]);
    expect(titles()).toHaveLength(2);
  });

  it('drops into a column, an area and a sub-board', async () => {
    const { drag, cardId, linked, find, host, store, projectId } = await open((store, projectId) => {
      cards('Eins', 'Zwei', 'Drei')(store, projectId);
      createWhiteboardSection(store, { projectId, title: 'Spalte A', layout: 'column', x: 1_000, y: 0 });
      createWhiteboardSection(store, { projectId, title: 'Technik', x: 2_000, y: 0 });
      createWhiteboardNode(store, { projectId, title: 'Shop', x: 100, y: 1_000, subBoard: true });
    });
    const board = whiteboardSnapshot(store, projectId);
    const section = (title: string) => board.sections!.find(item => item.title === title)!.id;
    await drag('dragover', cardId('Eins'), 1_100, 100);
    await drag('drop', cardId('Eins'), 1_100, 100);
    expect(find('.wb-inbox-note').textContent).toBe('„Eins“ liegt jetzt in „Spalte A“.');
    await drag('drop', cardId('Zwei'), 2_160, 200);
    expect(find('.wb-inbox-note').textContent).toBe('„Zwei“ liegt jetzt in „Technik“.');
    await drag('dragover', cardId('Drei'), 150, 1_030);
    expect(host.querySelector('.wb-board-drop')).not.toBeNull();
    await drag('dragleave', cardId('Drei'), 0, 0);
    expect(host.querySelector('.wb-board-drop')).toBeNull();
    await drag('drop', cardId('Drei'), 150, 1_030);
    expect(find('.wb-inbox-note').textContent).toBe('„Drei“ liegt jetzt in „Shop“.');
    expect(linked().map(({ title, width, sectionId, boardId }) => ({ title, width, sectionId: sectionId ?? null, boardId: boardId ?? null }))).toEqual([
      { title: 'Eins', width: 340, sectionId: section('Spalte A'), boardId: null },
      { title: 'Zwei', width: 288, sectionId: section('Technik'), boardId: null },
      { title: 'Drei', width: 288, sectionId: null, boardId: board.nodes[0]!.id },
    ]);
  });

  it('places cards with a button side by side, in the selected area and on the open level', async () => {
    const { button, press, linked, find, host, store, projectId } = await open((store, projectId) => {
      cards('Eins', 'Zwei', 'Drei', 'Vier')(store, projectId);
      createWhiteboardSection(store, { projectId, title: 'Technik', x: 2_000, y: 0, width: 300, height: 400 });
      createWhiteboardNode(store, { projectId, title: 'Shop', x: 100, y: 1_000, subBoard: true });
    });
    const board = whiteboardSnapshot(store, projectId);
    await press(button('Eins auf die Fläche legen'));
    await press(button('Zwei auf die Fläche legen'));
    const [one, two] = linked();
    expect(Math.abs(one!.x - two!.x) >= 288 || Math.abs(one!.y - two!.y) >= 132).toBe(true);
    await press(find(`[data-id="whiteboard-section:${board.sections![0]!.id}"]`));
    await press(button('Drei auf die Fläche legen'));
    // The area is narrow, so the box is as well.
    expect(linked().find(node => node.title === 'Drei')).toMatchObject({ sectionId: board.sections![0]!.id, width: 264 });
    await press(button('Öffnen: Shop'));
    expect(host.querySelector('.wb-board-map')).toBeNull();
    await press(button('Vier auf die Fläche legen'));
    expect(linked().find(node => node.title === 'Vier')!.boardId).toBe(board.nodes[0]!.id);
  });

  it('never makes a second box when another window was faster', async () => {
    const { store, projectId, button, press, cardId, linked, titles, host, studio } = await open((store, projectId) => {
      cards('Eins')(store, projectId);
      createWhiteboardNode(store, { projectId, title: 'Shop', x: 100, y: 1_000, subBoard: true });
    });
    const inner = whiteboardSnapshot(store, projectId).nodes[0]!.id;
    createWhiteboardNode(store, { projectId, title: 'Eins', x: 0, y: 0, boardId: inner, reference: { kind: 'card', cardId: cardId('Eins') }, planState: 'draft' });
    await press(button('Eins auf die Fläche legen'));
    expect(linked()).toHaveLength(1);
    expect(studio.createWhiteboardNode).not.toHaveBeenCalled();
    expect(titles()).toEqual([]);
    expect(host.querySelector('[role=alert]')!.textContent).toContain('hat sich inzwischen geändert');
  });

  it('shows the error and keeps the card waiting when saving fails', async () => {
    const { button, press, titles, linked, host, studio } = await open(cards('Eins'));
    vi.mocked(studio.createWhiteboardNode!).mockRejectedValueOnce(new Error('Synthetic failure'));
    await press(button('Eins auf die Fläche legen'));
    expect(host.querySelector('[role=alert]')!.textContent).toContain('Synthetic failure');
    expect(linked()).toEqual([]);
    expect(titles()).toEqual(['Eins']);
    await press(button('Eins auf die Fläche legen'));
    expect(linked()).toHaveLength(1);
    expect(host.querySelector('[role=alert]')).toBeNull();
  });

  it('brings a card back when its box is removed, and takes new ones up while it is open', async () => {
    const { store, projectId, show, titles, button, press, linked } = await open(cards('Eins'));
    await press(button('Eins auf die Fläche legen'));
    expect(titles()).toEqual([]);
    cards('Neu')(store, projectId);
    await show();
    expect(titles()).toEqual(['Neu']);
    deleteWhiteboardNode(store, { projectId, id: linked()[0]!.id });
    await press(button('Neu auf die Fläche legen'));
    expect(titles()).toEqual(['Eins']);
  });

  it('hides a card from the whiteboard and shows it again', async () => {
    const { store, projectId, cardId, titles, button, press, opened } = await open(cards('Infos', 'Aufgabe'));
    await press(button('Infos ausblenden'));
    expect(hiddenWhiteboardCards(store, projectId)).toEqual([cardId('Infos')]);
    expect(titles()).toEqual(['Aufgabe']);
    await press(button('Infos wieder zeigen'));
    expect(titles()).toHaveLength(2);
    await press(button('Aufgabe öffnen') ?? document.querySelector<HTMLElement>('[title="Aufgabe öffnen"]')!);
    expect(opened).toHaveBeenCalledExactlyOnceWith(cardId('Aufgabe'));
  });

  it('makes room while boxes are being selected', async () => {
    const { host, press, button } = await open((store, projectId) => { cards('Eins')(store, projectId); createWhiteboardNode(store, { projectId, title: 'Stadt', x: 0, y: 0 }); });
    expect(host.querySelector<HTMLElement>('.wb-inbox')!.hidden).toBe(false);
    await press(button('Bereich wählen'));
    expect(host.querySelector('.wb-inbox')).toBeNull();
    await press(button('Auswahl beenden'));
    expect(host.querySelector<HTMLElement>('.wb-inbox')!.hidden).toBe(false);
  });

  it('lets text that is still being written end first', async () => {
    const { drag, cardId, linked, host, find, button, press, store, projectId } = await open(cards('Eins'));
    await press(button('Linie'));
    expect(find('.wb-inbox-note').textContent).toBe('Zuerst die aktuelle Bearbeitung abschließen.');
    expect((await drag('dragover', cardId('Eins'), 700, 400)).dataTransfer.dropEffect).toBe('none');
    await drag('drop', cardId('Eins'), 700, 400);
    expect(linked()).toEqual([]);
    await press(button('Linie'));
    await press(button('Notiz'));
    const title = host.querySelector<HTMLInputElement | HTMLTextAreaElement>('.wb-unsaved-node input, .wb-unsaved-node textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(title), 'value')!.set!.call(title, 'Gedanke');
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await drag('drop', cardId('Eins'), 700, 400);
    expect(store.db.prepare('SELECT title FROM whiteboard_nodes WHERE project_id = ?').pluck().all(projectId)).toEqual(['Gedanke']);
    await drag('drop', cardId('Eins'), 700, 400);
    expect(linked()).toHaveLength(1);
  });

  it('takes a card up once it is a task again', async () => {
    const { store, projectId, cardId, titles, show } = await open(cards('Regeln', 'Aufgabe'));
    store.db.prepare("INSERT INTO card_references (id, stamp, created_at) VALUES (?, 's', '2026-01-01')").run(cardId('Regeln'));
    await show();
    expect(titles()).toEqual(['Aufgabe']);
    store.db.prepare('DELETE FROM card_references').run();
    await show();
    expect(titles()).toHaveLength(2);
  });

  it('stays out of a team project', async () => {
    const { host } = await open((store, projectId) => {
      cards('Eins')(store, projectId);
      store.db.prepare("INSERT INTO team_workspaces (id, name, created_at) VALUES ('w', 'Team', '2026-01-01')").run();
      store.db.prepare("INSERT INTO team_projects (project_id, workspace_id, added_at) VALUES (?, 'w', '2026-01-01')").run(projectId);
    });
    expect(host.querySelector('.wb-inbox, .wb-inbox-toggle')).toBeNull();
  });

  it('does nothing when a card is let go over the tray, and leaves typing there to the tray', async () => {
    const { drag, cardId, linked, host, find, press } = await open(cards(...Array.from({ length: 10 }, (_, i) => 'Karte ' + i)));
    const id = cardId('Karte 1');
    expect((await drag('dragover', id, 100, 100, '.wb-inbox-list')).defaultPrevented).toBe(false);
    await drag('drop', id, 100, 100, '.wb-inbox-list');
    expect(linked()).toEqual([]);
    await act(async () => { find('[data-wb-inbox="hide"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', bubbles: true, cancelable: true })); });
    expect(host.querySelector('.wb-unsaved-node')).toBeNull();
    await press(find('.wb-inbox-list [data-wb-inbox="place"]'));
    expect(linked()).toHaveLength(1);
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })); });
    await act(async () => { await new Promise(done => setTimeout(done, 60)); });
    expect(linked()).toEqual([]);
    await press(find('.wb-inbox-list [data-wb-inbox="place"]'));
    await press(find('.wb-inbox-list [data-wb-inbox="hide"]'));
    await act(async () => { find('.wb-inbox-list [data-wb-inbox="hide"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })); });
    await act(async () => { await new Promise(done => setTimeout(done, 60)); });
    expect(linked()).toHaveLength(1);
  });
});
