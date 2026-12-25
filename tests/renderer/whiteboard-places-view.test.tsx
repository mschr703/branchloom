// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { StudioAPI } from '../../src/shared/types';

type FlowNode = { id: string; type?: string; className?: string; data: { label?: React.ReactNode; section?: { title: string } } };

const fitView = vi.hoisted(() => vi.fn(async (_: { nodes?: { id: string }[] }) => true));
vi.mock('@xyflow/react', async importOriginal => {
  const React = await import('react');
  const { NodeChangeset, useNodesState } = await importOriginal<typeof import('@xyflow/react')>();
  return {
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
    MarkerType: { ArrowClosed: 'arrowclosed' }, SelectionMode: { Partial: 'partial' },
    useNodesState, NodeChangeset, useNodesStore: () => '', useViewportStore: () => '',
    ReactFlow: ({ children, nodes, onInit, onNodeClick, onNodesChange }: { onNodesChange: (changes: unknown) => void; children: React.ReactNode; nodes: FlowNode[]; onInit: (api: unknown) => void; onNodeClick: (event: unknown, node: FlowNode) => void }) => {
      React.useEffect(() => { onInit({ fitView, setCenter: vi.fn(), getZoom: () => 1, getViewport: () => ({ x: 0, y: 0, zoom: 1 }), setViewport: async () => true,
        getInternalNode: () => ({ measured: { width: 220, height: 90 } }), getNode: (id: string) => ({ id }),
        screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }) }); }, [onInit]);
      // Like the real canvas: it measures every box once it is drawn.
      const ids = nodes.map(node => node.id).join();
      React.useEffect(() => { onNodesChange(new NodeChangeset(ids.split(',').map(id => ({ id, type: 'dimensions' as const, dimensions: { width: 220, height: 90 } })))); }, [ids]);
      return <div className="react-flow">{nodes.map(node => <div key={node.id} data-id={node.id} className={'react-flow__node ' + (node.className ?? '')}
        onClick={event => onNodeClick(event, node)}>{node.data.section?.title ?? node.data.label}</div>)}{children}</div>;
    },
    NodeResizer: () => null, Background: () => null, Controls: ({ children }: { children?: React.ReactNode }) => children ?? null, MiniMap: () => null,
    ViewportPortal: ({ children }: { children: React.ReactNode }) => children, NodeToolbar: ({ children }: { children: React.ReactNode }) => children,
  };
});

import { StudioStore } from '../../src/main/store';
import { createWhiteboardNode, createWhiteboardSection, deleteWhiteboardNode, whiteboardSnapshot } from '../../src/main/whiteboard';
import { hiddenWhiteboardCards, hideWhiteboardCards } from '../../src/main/whiteboard-hidden-cards';
import { applyWhiteboardChanges } from '../../src/main/whiteboard-changes';
import { WhiteboardHistory } from '../../src/main/whiteboard-history';
import { whiteboardFreeLines } from '../../src/main/whiteboard-lines';
import type { SketchRequest } from '../../src/renderer/chat-sketch-layout';
import { WhiteboardView } from '../../src/renderer/components/WhiteboardView';
import type { CardPlacesInput, CardPlacesReply } from '../../src/shared/whiteboard-card-places';
import { recipientChanged } from '../../src/shared/project-chat';
import { planner, workflowAgentSettings } from './whiteboard-planner';

const wait = (ms = 60) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1_200);
  Element.prototype.animate ??= (() => ({ cancel: () => undefined })) as never;
});
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

/** The agent is simulated here. Everything it leads to is saved in a real local database. */
let suggest: (input: CardPlacesInput) => CardPlacesReply | Promise<CardPlacesReply>;

async function open(fill: (store: StudioStore, projectId: string) => void = () => undefined) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-places-view-'));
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
    applyWhiteboardChanges: vi.fn(async input => { steps.record(projectId, () => applyWhiteboardChanges(store, input)); }),
    workflowAgentSettings: workflowAgentSettings as never,
    suggestCardPlaces: vi.fn(async input => suggest(input)),
    stepWhiteboard: async input => steps.step(input),
  };
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  const host = document.createElement('div'); document.body.append(host);
  const view = createRoot(host);
  onTestFinished(async () => {
    await act(async () => { view.unmount(); });
    host.remove(); store.close(); rmSync(root, { recursive: true, force: true }); Reflect.deleteProperty(window, 'studio');
  });
  const show = async (id = projectId, sketch?: SketchRequest) => {
    const snapshot = { ...store.snapshot(id), agents: [planner] };
    await act(async () => { view.render(<WhiteboardView snapshot={snapshot} mutate={async action => action()} onOpenCard={() => undefined} sketch={sketch} />); });
    await wait();
  };
  await show();
  const find = (selector: string) => host.querySelector<HTMLElement>(selector)!;
  const button = (name: string) => [...host.querySelectorAll('button')].find(item => [item.textContent?.trim(), item.getAttribute('aria-label')].includes(name))!;
  const press = async (target: HTMLElement) => { await act(async () => { target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); }); await wait(); };
  const cardId = (title: string) => store.snapshot(projectId).cards.find(card => card.title === title)!.id;
  return { host, store, studio, projectId, show, find, button, press, cardId, steps,
    titles: () => [...host.querySelectorAll('.wb-inbox-list > li strong')].map(item => item.textContent),
    linked: () => whiteboardSnapshot(store, projectId).nodes.filter(node => node.reference?.kind === 'card') };
}
const cards = (...titles: string[]) => (store: StudioStore, projectId: string) => {
  const column = store.snapshot(projectId).columns[0]!.id;
  for (const title of titles) store.createCard({ projectId, title, columnId: column });
};

/** Opens the form and waits until the agent on this device is known. */
async function form(view: Awaited<ReturnType<typeof open>>) {
  await view.press(view.button('Plätze vorschlagen lassen'));
  await wait();
}
const group = (cardIds: string[], title: string, reason = 'Gehört zusammen.') => ({ place: { kind: 'new' as const, title }, reason, cardIds });
const asked = (groups: CardPlacesReply['groups'], more: Partial<CardPlacesReply> = {}): CardPlacesReply => ({ groups, asked: groups.flatMap(item => item.cardIds).length, withheld: 0, ...more });

describe('places the agent suggests for waiting cards', () => {
  it('shows the suggestion by topic, saves only what is confirmed, and takes it back in one step', async () => {
    const view = await open((store, projectId) => {
      cards('Rechnung', 'Anmeldung', 'Passwort vergessen', 'Unklar')(store, projectId);
      createWhiteboardSection(store, { projectId, title: 'Bezahlen', x: 0, y: 0, layout: 'column' });
    });
    const { store, studio, projectId, find, button, press, host, cardId, linked, titles } = view;
    const pay = whiteboardSnapshot(store, projectId).sections![0]!.id, before = store.snapshot(projectId).cards;
    suggest = () => asked([{ place: { kind: 'section', id: pay }, reason: 'Rund ums Geld.', cardIds: [cardId('Rechnung')] },
      group([cardId('Anmeldung'), cardId('Passwort vergessen')], 'Konto', 'Alles zum Zugang.')], { asked: 4 });
    expect(studio.suggestCardPlaces).not.toHaveBeenCalled();
    await form(view);
    expect(find('.wb-places').textContent).toContain('Beschreibungen gehen nicht mit.');
    expect(find('.wb-places').textContent).toContain('plan-model');
    const wish = find('.wb-places textarea') as HTMLTextAreaElement;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(wish, 'Nach Themen'); wish.dispatchEvent(new Event('input', { bubbles: true })); });
    await press(button('Vorschlag holen · 4'));
    expect(studio.suggestCardPlaces).toHaveBeenCalledWith({ projectId, cardIds: expect.arrayContaining(before.map(card => card.id)), wish: 'Nach Themen', recipientKey: 'planner-key' });

    // Nothing is saved yet. The canvas shows it, and the tray makes room for the choice.
    expect(linked()).toEqual([]);
    expect(host.querySelector('.wb-inbox')).toBeNull();
    const list = () => [...host.querySelectorAll('.wb-proposal fieldset')].map(item => item.textContent);
    expect(list()).toEqual([expect.stringMatching(/^Bezahlen.*Rund ums Geld\..*Rechnung/), expect.stringMatching(/^Konto.*2\/2.*Neue Spalte\. Alles zum Zugang\..*Anmeldung.*Passwort vergessen/)]);
    expect(find('.wb-proposal').textContent).toContain('Ohne klaren Platz, wartet weiter: 1');
    expect([...host.querySelectorAll('.wb-column-node')].map(item => item.textContent)).toEqual(['Bezahlen', 'Konto']);
    const { name } = store.snapshot(projectId).columns[0]!;
    expect([...host.querySelectorAll('.wb-column-member')].map(item => item.textContent)).toEqual(['Rechnung', 'Anmeldung', 'Passwort vergessen'].map(title => `Entwurf${title}Board · ${name}`));
    // A new column is marked once. In one that exists, every new card is.
    expect([...host.querySelectorAll('.wb-proposed-add')].map(item => item.textContent)).toEqual(['Konto', expect.stringContaining('Rechnung')]);

    await press(find('.wb-proposal input[aria-label$="Passwort vergessen"]'));
    await press(button('Übernehmen · 2'));
    const { nodes, sections } = whiteboardSnapshot(store, projectId);
    const account = sections!.find(item => item.title === 'Konto')!;
    expect(account.layout).toBe('column');
    expect(nodes.map(node => [node.title, node.sectionId, node.planState]).sort()).toEqual([['Anmeldung', account.id, 'draft'], ['Rechnung', pay, 'draft']]);
    expect(store.snapshot(projectId).cards).toEqual(before);
    expect(titles().sort()).toEqual(['Passwort vergessen', 'Unklar']);
    expect(host.querySelector('.wb-proposal')).toBeNull();
    expect(host.textContent).toContain('Übernommen.');
    // The question is done as well.
    expect(find('.wb-places').textContent).toBe('Plätze vorschlagen lassen');

    await press(button('Rückgängig'));
    expect(linked()).toEqual([]);
    expect(whiteboardSnapshot(store, projectId).sections).toHaveLength(1);
    expect(titles()).toHaveLength(4);
  });

  it('asks about the found cards while a search is open', async () => {
    const view = await open(cards(...Array.from({ length: 9 }, (_, i) => 'Aufgabe ' + i), 'Anmeldung'));
    suggest = () => asked([]);
    await form(view);
    const search = view.find('.wb-inbox-search input') as HTMLInputElement;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'anmeld'); search.dispatchEvent(new Event('input', { bubbles: true })); });
    await view.press(view.button('Vorschlag holen · 1'));
    expect(vi.mocked(view.studio.suggestCardPlaces!).mock.calls[0]![0].cardIds).toEqual([view.cardId('Anmeldung')]);
    expect(view.find('.wb-places').textContent).toContain('Kein passendes Thema gefunden. Die Karten warten weiter.');
  });

  it('sends at most as many cards as one answer holds and says so', async () => {
    const view = await open(cards(...Array.from({ length: 85 }, (_, i) => 'Aufgabe ' + i)));
    suggest = () => asked([]);
    await form(view);
    expect(view.find('.wb-places').textContent).toContain('Höchstens 80 auf einmal, die neuesten zuerst.');
    await view.press(view.button('Vorschlag holen · 80'));
    expect(vi.mocked(view.studio.suggestCardPlaces!).mock.calls[0]![0].cardIds).toHaveLength(80);
  });

  it('keeps an answer until the person has finished what they are doing', async () => {
    const view = await open((store, projectId) => { cards('Anmeldung')(store, projectId); createWhiteboardNode(store, { projectId, title: 'Notiz', x: 0, y: 0 }); });
    let answer!: (reply: CardPlacesReply) => void;
    suggest = () => new Promise(resolve => { answer = resolve; });
    await form(view);
    await view.press(view.button('Vorschlag holen · 1'));
    expect(view.button('Karten werden sortiert…')).toBeTruthy();
    await view.press(view.button('Bereich wählen'));
    await act(async () => { answer(asked([group([view.cardId('Anmeldung')], 'Konto')])); });
    await wait();
    expect(view.host.querySelector('.wb-proposal')).toBeNull();
    await view.press(view.button('Auswahl beenden'));
    expect(view.host.querySelector('.wb-proposal')).toBeNull();
    await view.press(view.button('Vorschlag ansehen'));
    expect(view.find('.wb-proposal').textContent).toContain('Konto');
    // Turned down, it is gone, and the cards wait as before.
    await view.press(view.button('Verwerfen'));
    expect(view.host.querySelector('.wb-proposal')).toBeNull();
    expect(view.button('Vorschlag ansehen')).toBeUndefined();
    expect(view.titles()).toEqual(['Anmeldung']);
    expect(view.studio.applyWhiteboardChanges).not.toHaveBeenCalled();
  });

  it('drops an answer that comes back after a change of project', async () => {
    const view = await open(cards('Anmeldung'));
    let answer!: (reply: CardPlacesReply) => void;
    suggest = () => new Promise(resolve => { answer = resolve; });
    await form(view);
    await view.press(view.button('Vorschlag holen · 1'));
    const path = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-places-other-'));
    onTestFinished(() => rmSync(path, { recursive: true, force: true }));
    const other = view.store.createProject({ name: 'Anderes Projekt', path }).id;
    cards('Farbe')(view.store, other);
    await view.show(other);
    await act(async () => { answer(asked([group([view.cardId('Anmeldung')], 'Konto')])); });
    await wait();
    expect(view.host.querySelector('.wb-proposal')).toBeNull();
    expect(view.titles()).toEqual(['Farbe']);
    expect(view.find('.wb-places').textContent).toBe('Plätze vorschlagen lassen');
  });

  it('says so when none of its cards wait any more', async () => {
    const view = await open(cards('Anmeldung', 'Rechnung'));
    let answer!: (reply: CardPlacesReply) => void;
    suggest = () => new Promise(resolve => { answer = resolve; });
    await form(view);
    await view.press(view.button('Vorschlag holen · 2'));
    await view.press(view.button('Anmeldung ausblenden'));
    await act(async () => { answer(asked([group([view.cardId('Anmeldung')], 'Konto')], { asked: 2 })); });
    await wait();
    expect(view.host.querySelector('.wb-proposal')).toBeNull();
    expect(view.button('Vorschlag ansehen')).toBeUndefined();
    expect(view.find('.wb-places').textContent).toContain('Inzwischen passt der Vorschlag zu keiner wartenden Karte mehr.');
  });

  it('makes way for a sketch from the chat', async () => {
    const view = await open(cards('Anmeldung'));
    suggest = () => asked([group([view.cardId('Anmeldung')], 'Konto')]);
    await form(view);
    await view.press(view.button('Vorschlag holen · 1'));
    expect(view.find('.wb-proposal').textContent).toContain('Konto');
    await view.show(view.projectId, { projectId: view.projectId, title: 'Ablauf', body: '', onSaved: vi.fn(),
      sketch: { boxes: [{ title: 'Formular', text: '', shape: 'step' }], lines: [] } } as unknown as SketchRequest);
    expect(view.find('.wb-proposal').textContent).toContain('Formular');
    expect(view.find('.wb-proposal').textContent).not.toContain('Konto');
  });

  it('saves nothing when another window gave a card its place first', async () => {
    const view = await open(cards('Anmeldung', 'Rechnung'));
    const { store, projectId, cardId } = view;
    suggest = () => asked([group([cardId('Anmeldung'), cardId('Rechnung')], 'Konto')]);
    await form(view);
    await view.press(view.button('Vorschlag holen · 2'));
    const shop = createWhiteboardNode(store, { projectId, title: 'Shop', x: 0, y: 0, subBoard: true });
    createWhiteboardNode(store, { projectId, title: 'x', x: 0, y: 0, boardId: shop.id, reference: { kind: 'card', cardId: cardId('Rechnung') }, planState: 'draft' });
    await view.press(view.button('Übernehmen · 2'));
    expect(view.linked()).toHaveLength(1);
    expect(view.host.querySelector('.wb-error, [role="alert"]')!.textContent).toContain('Es wurde nichts übernommen');
    // The other one can still go.
    expect(view.find('.wb-proposal-outdated').closest('li')!.textContent).toContain('Rechnung');
    await view.press(view.find('.wb-proposal input[aria-label$="Rechnung"]'));
    await view.press(view.button('Übernehmen · 1'));
    expect(view.linked().map(node => node.title).sort()).toEqual(['Anmeldung', 'Rechnung']);
  });

  it('explains a failure, a changed recipient and a withheld title', async () => {
    const view = await open(cards('Anmeldung'));
    suggest = () => { throw new Error('Der Vorschlag war nicht lesbar. Es wurde nichts verändert. Versuche es noch einmal.'); };
    await form(view);
    await view.press(view.button('Vorschlag holen · 1'));
    expect(view.find('.wb-places [role="alert"]').textContent).toBe('Der Vorschlag war nicht lesbar. Es wurde nichts verändert. Versuche es noch einmal.');
    suggest = () => { throw new Error(recipientChanged); };
    await view.press(view.button('Vorschlag holen · 1'));
    expect(view.find('.wb-places [role="alert"]').textContent).toContain('Das Profil hat sich geändert. Es wurde nichts gesendet.');
    await wait();
    suggest = () => asked([group([view.cardId('Anmeldung')], 'Konto')], { withheld: 2 });
    await view.press(view.button('Vorschlag holen · 1'));
    expect(view.find('.wb-proposal').textContent).toContain('Nicht gesendet, weil der Titel wie ein Passwort oder Schlüssel aussieht: 2');
  });

  it('points to the sub-board for a card that goes one level down', async () => {
    vi.stubGlobal('ResizeObserver', class { constructor(private readonly seen: () => void) {} observe() { this.seen(); } unobserve() {} disconnect() {} });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const view = await open((store, projectId) => { cards('Anmeldung')(store, projectId); createWhiteboardNode(store, { projectId, title: 'Shop', x: 0, y: 0, subBoard: true }); });
    const shop = whiteboardSnapshot(view.store, view.projectId).nodes[0]!.id;
    suggest = () => asked([{ place: { kind: 'board', id: shop }, reason: 'Teil vom Shop.', cardIds: [view.cardId('Anmeldung')] }]);
    await form(view);
    await view.press(view.button('Vorschlag holen · 1'));
    expect(view.find('.wb-proposal legend').textContent).toContain('Shop');
    // The card itself is not drawn on this level, but the sub-board says that something comes in.
    expect([...view.host.querySelectorAll<HTMLElement>('.react-flow .wb-proposed-add')].map(item => item.dataset.id)).toEqual([shop]);
    expect(fitView.mock.lastCall![0].nodes).toEqual([{ id: shop }]);
    await view.press(view.button('Übernehmen · 1'));
    expect(view.linked()).toMatchObject([{ boardId: shop, title: 'Anmeldung' }]);
  });
});
