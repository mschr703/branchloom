// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NodeChangeset, type Edge, type Node } from '@xyflow/react';
import type { ProjectSnapshot, WhiteboardEdge, WhiteboardNode, WhiteboardSnapshot } from '../../src/shared/types';
import { WHITEBOARD_CHANGES_CONFLICT, type WhiteboardChange } from '../../src/shared/whiteboard-changes';

type Flow = { nodes: Node[]; edges: Edge[]; selectionOnDrag: boolean; elementsSelectable?: boolean; nodesDraggable: boolean;
  onNodesChange(changes: NodeChangeset): void; onSelectionChange(value: { nodes: Array<{ id: string }> }): void };
const flow = vi.hoisted(() => ({ props: null as unknown }));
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
      React.useEffect(() => { onInit({ fitView: () => Promise.resolve(true), getNode: (id: string) => (flow.props as Flow).nodes.find(item => item.id === id) }); }, [onInit]);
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

import { WhiteboardView } from '../../src/renderer/components/WhiteboardView';
import { planner, workflowAgentSettings } from './whiteboard-planner';
import { useWhiteboardChatHost, WhiteboardChat } from '../../src/renderer/components/WhiteboardChat';
import { CardChatLayout } from '../../src/renderer/components/useChatPlacement';

const at = '2026-01-01';
const node = (id: string, x: number): WhiteboardNode => ({ id, projectId: 'p', title: id, description: '', x, y: 80, width: null, height: null,
  shape: 'card', reference: null, planState: 'draft', createdAt: at, updatedAt: at });
const line: WhiteboardEdge = { id: 'line', projectId: 'p', sourceId: 'Einwurf', targetId: 'Preis', label: '', lineStyle: 'solid', endMarker: 'none',
  planState: 'draft', cardId: null, createdAt: at, updatedAt: at };
const proposal: WhiteboardChange[] = [
  { kind: 'update-node', id: 'Preis', base: { x: 300, y: 80 }, x: 0, y: 300 },
  { kind: 'create-node', id: 'new', title: 'Rückgeld', description: 'Münzen', x: 300, y: 300, shape: 'card' },
  { kind: 'delete-node', id: 'Ausgabe', expectedUpdatedAt: at },
];

let host: HTMLDivElement, root: Root, saved: WhiteboardSnapshot;
const ask = vi.fn(), apply = vi.fn(), step = vi.fn();
const props = () => flow.props as Flow;
const canvas = () => props().nodes.map(item => item.id);
const answer = (extra: object = {}) => ({ answer: 'So passt es.', sources: saved.nodes.map(item => ({ ...item, cardStatus: null, ideaSource: null })),
  connections: saved.edges.map(({ id, sourceId, targetId, label, updatedAt, planState }) => ({ id, sourceId, targetId, label, updatedAt, planState, runDependency: null })),
  citedNodeIds: [], citedProjectSourceIds: [], projectSources: [], indexedAt: null, suggestedTitle: '', suggestedDescription: '', suggestedNodeId: '', proposal: [], ...extra });
const find = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const click = async (target: HTMLElement | null) => { if (!target) throw new Error('missing control'); await act(async () => target.click()); };
const button = (text: string, within = '.wb-proposal') => [...host.querySelectorAll<HTMLButtonElement>(within + ' button')].find(item => item.textContent?.includes(text)) ?? null;
const box = (label: string) => find<HTMLInputElement>(`.wb-proposal input[aria-label="${label}"]`);
async function question(text: string) {
  const field = find<HTMLTextAreaElement>('.wb-chat-question textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(find('.wb-chat-submit'));
}

beforeEach(async () => {
  for (const mock of [ask, apply, step]) mock.mockReset();
  saved = { nodes: [node('Einwurf', 0), node('Preis', 300), node('Ausgabe', 600)], edges: [line], history: { undo: false, redo: false } };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { workflowAgentSettings, whiteboard: async () => saved, whiteboardFreeLines: async () => [], discussWhiteboardSelection: ask,
    applyWhiteboardChanges: apply, stepWhiteboard: step });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<WhiteboardView snapshot={{ project: { id: 'p', name: 'Automat' }, agents: [planner], cards: [] } as unknown as ProjectSnapshot}
    mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />));
  await click(find('.wb-select-all'));
  ask.mockResolvedValue(answer({ proposal }));
  await question('Sortier es um');
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe('comparing proposed Whiteboard edits', () => {
  it('reads out a proposed connection with the titles at its ends', async () => {
    ask.mockResolvedValue(answer({ proposal: [...proposal, { kind: 'create-edge', id: 'to-new', sourceId: 'Einwurf', targetId: 'new', label: '', lineStyle: 'solid', endMarker: 'arrow' }] }));
    await question('Verbinde es');
    expect(props().edges.map(item => [item.id, item.ariaLabel])).toEqual([
      ['line', 'Verbindung von „Einwurf“ nach „Preis“'], ['to-new', 'Verbindung von „Einwurf“ nach „Rückgeld“']]);
  });

  it('shows moves, new and removed boxes apart and saves only the chosen ones', async () => {
    expect([...host.querySelectorAll('.wb-proposal legend')].map(item => item.textContent)).toEqual(['Verschieben', 'Ergänzen', 'Entfernen']);
    expect(canvas()).toEqual(['proposal-from:Preis', 'Einwurf', 'Preis', 'Ausgabe', 'new']);
    expect(props().nodes.find(item => item.id === 'Preis')?.position).toEqual({ x: 0, y: 300 });
    expect(apply).not.toHaveBeenCalled();

    find('.wb-canvas')!.removeAttribute('data-gliding');
    await click(button('Vorher'));
    expect(find('.wb-canvas')!.hasAttribute('data-gliding')).toBe(true);
    expect(canvas()).toEqual(['Einwurf', 'Preis', 'Ausgabe']);
    expect(props().nodes.find(item => item.id === 'Preis')?.position).toEqual({ x: 300, y: 80 });
    await click(box('Entfernen: Ausgabe'));
    expect(canvas()).toContain('proposal-from:Preis');
    expect(props().nodes.find(item => item.id === 'Ausgabe')?.className).not.toContain('wb-proposed');

    apply.mockImplementation(async () => {
      saved = { ...saved, nodes: [saved.nodes[0]!, { ...saved.nodes[1]!, x: 0, y: 300, updatedAt: '2026-01-02' }, saved.nodes[2]!, { ...node('new', 300), title: 'Rückgeld' }], history: { undo: true, redo: false } };
    });
    await click(button('Übernehmen · 2'));
    expect(apply).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', changes: proposal.slice(0, 2) });
    expect(find('.wb-proposal')).toBeNull();
    expect(canvas()).toEqual(['Einwurf', 'Preis', 'Ausgabe', 'new']);
    expect(props().nodes.every(item => item.selected)).toBe(true);
    expect(find('.wb-discussion')?.textContent).toContain('Übernommen. Rückgängig mit Strg+Z.');
    expect(find('.wb-discussion')?.textContent).toContain('Sortier es um');

    step.mockImplementation(async () => { saved = { ...saved, nodes: [node('Einwurf', 0), node('Preis', 300), node('Ausgabe', 600)], history: { undo: false, redo: true } }; });
    await act(async () => { find('.wb-canvas')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })); });
    expect(step).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', direction: 'undo' });
    expect(canvas()).toEqual(['Einwurf', 'Preis', 'Ausgabe']);
    expect(find('.wb-canvas')!.hasAttribute('data-gliding')).toBe(true);
    expect(find('.wb-select-all')?.textContent).toContain('3 / 3');
    expect(find('.wb-discussion')?.textContent).toContain('Sortier es um');
    expect(find('.wb-discussion')?.textContent).not.toContain('Übernommen');
  });

  it('keeps the boxes of the conversation selected through applying and taking back', async () => {
    ask.mockResolvedValue(answer({ proposal }));
    await question('Bitte sortieren');
    const before = saved;
    const after = { ...saved, edges: [], nodes: [node('Einwurf', 0), node('Preis', 300), { ...node('new', 300), title: 'Rückgeld' }], history: { undo: true, redo: false } };
    apply.mockImplementation(async () => { saved = after; });
    step.mockImplementation(async () => { saved = before; });
    const marked = () => props().nodes.filter(item => item.selected).map(item => item.id).sort();
    await click(button('Übernehmen'));
    expect(marked()).toEqual(['Einwurf', 'Preis', 'new']);
    expect(find('.wb-discussion h4')?.textContent).toContain('3');
    await click(find('.wb-step'));
    expect(step).toHaveBeenCalledWith({ projectId: 'p', direction: 'undo' });
    expect(marked()).toEqual(['Ausgabe', 'Einwurf', 'Preis']);
  });

  describe('in the chat', () => {
    const release = vi.fn(), dock = vi.fn(() => release), closed = vi.fn();
    async function chat(fits: boolean) {
      for (const mock of [release, dock, closed]) mock.mockClear();
      const layout = fits ? { shareFocus: true, dockForCard: dock } : { shareFocus: false };
      function Shell() {
        const [visible, setVisible] = useState(false);
        const bridge = useWhiteboardChatHost('p', visible, () => { setVisible(true); return true; }, () => { closed(); setVisible(false); });
        return <WhiteboardChat.Provider value={bridge.bridge}><CardChatLayout.Provider value={layout}>
          <WhiteboardView snapshot={{ project: { id: 'p', name: 'Automat' }, agents: [planner], cards: [] } as unknown as ProjectSnapshot}
            mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} /></CardChatLayout.Provider>
          <div className="chat" ref={bridge.setSlot} /></WhiteboardChat.Provider>;
      }
      await act(async () => root.render(<Shell />));
      await click(find('.wb-select-all'));
      await click(find('.wb-chat-open'));
    }

    it('moves beside the canvas for a proposal and stays there until that conversation ends', async () => {
      await chat(true);
      ask.mockResolvedValue(answer());
      await question('Was fehlt?');
      expect(dock).not.toHaveBeenCalled();
      ask.mockResolvedValue(answer({ proposal }));
      await question('Bitte sortieren');
      expect(dock).toHaveBeenCalledOnce();
      expect(button('Auf der Fläche ansehen')).toBeNull();
      await click(button('Verwerfen'));
      expect(release).not.toHaveBeenCalled();
      await click(find('.wb-chat-context .icon-button'));
      expect(release).toHaveBeenCalledOnce();
    });

    it('can make way for the canvas in a narrow window without losing the proposal', async () => {
      await chat(false);
      ask.mockResolvedValue(answer({ proposal }));
      await question('Bitte sortieren');
      expect(find('.chat .wb-proposal')).not.toBeNull();
      expect(host.querySelectorAll('.wb-proposal')).toHaveLength(1);
      await click(button('Auf der Fläche ansehen'));
      expect(closed).toHaveBeenCalledOnce();
      expect(find('.chat .wb-proposal')).toBeNull();
      expect(host.querySelectorAll('.wb-proposal')).toHaveLength(1);
      expect(canvas()).toContain('new');
      apply.mockResolvedValue(undefined);
      await click(button('Übernehmen'));
      expect(apply).toHaveBeenCalledOnce();
      expect(find('.wb-inspector [role="status"]')?.textContent).toContain('Übernommen');
    });
  });

  it('keeps the known size of a box when the board is read again', async () => {
    const size = { width: 222, height: 96 };
    await click(button('Vorher'));
    await act(async () => props().onNodesChange(new NodeChangeset([{ type: 'dimensions', id: 'Preis', dimensions: size }])));
    apply.mockImplementation(async () => { saved = { ...saved, nodes: saved.nodes.map(item => ({ ...item, updatedAt: '2026-01-02' })) }; });
    await click(button('Übernehmen · 3'));
    // Without it the canvas would hide the box and its lines until the size is measured again.
    expect(props().nodes.find(item => item.id === 'Preis')?.measured).toEqual(size);
    expect(props().nodes.find(item => item.id === 'Einwurf')?.measured).toBeUndefined();
  });

  it('corrects the same proposal and keeps it when an answer brings no edits', async () => {
    await click(box('Entfernen: Ausgabe'));
    ask.mockResolvedValue(answer({ answer: 'Weil der Preis zuerst kommt.' }));
    await question('Warum so?');
    expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ proposal: proposal.slice(0, 2) }));
    expect(find('.wb-discussion')?.textContent).toContain('Weil der Preis zuerst kommt.');
    expect(box('Verschieben: Preis')?.checked).toBe(true);
    expect(box('Entfernen: Ausgabe')?.checked).toBe(false);

    ask.mockResolvedValue(answer({ proposal: [{ ...proposal[0]!, y: -200 }, ...proposal.slice(1)] }));
    await question('Preis bitte nach oben');
    expect(props().nodes.find(item => item.id === 'Preis')?.position).toEqual({ x: 0, y: -200 });
    expect(box('Entfernen: Ausgabe')?.checked).toBe(false);
  });

  it('keeps the proposal and shows the newer board when saving no longer fits', async () => {
    apply.mockImplementation(async () => {
      saved = { ...saved, nodes: saved.nodes.map(item => item.id === 'Preis' ? { ...item, x: 420, updatedAt: '2026-01-03' } : item) };
      throw new Error(WHITEBOARD_CHANGES_CONFLICT);
    });
    await click(button('Übernehmen · 3'));
    expect(find('.error-banner')?.textContent).toContain('Es wurde nichts übernommen');
    expect(find('.wb-proposal')).not.toBeNull();
    expect(button('Übernehmen · 3')?.disabled).toBe(true);
    await click(button('Vorher'));
    expect(props().nodes.find(item => item.id === 'Preis')?.position).toEqual({ x: 420, y: 80 });
  });

  it('holds the canvas still while comparing and leaves no trace after discarding', async () => {
    expect(props()).toMatchObject({ selectionOnDrag: false, elementsSelectable: false, nodesDraggable: false });
    await act(async () => props().onNodesChange(new NodeChangeset(props().nodes.map(item => ({ type: 'select', id: item.id, selected: false })))));
    expect(props().nodes.find(item => item.id === 'Einwurf')?.selected).toBe(true);
    await act(async () => props().onNodesChange(new NodeChangeset([{ type: 'dimensions', id: 'new', dimensions: { width: 222, height: 96 } }])));
    expect(props().nodes.find(item => item.id === 'new')?.measured).toEqual({ width: 222, height: 96 });
    await click(button('Verwerfen'));
    expect(find('.wb-proposal')).toBeNull();
    expect(canvas()).toEqual(['Einwurf', 'Preis', 'Ausgabe']);
    expect(props()).toMatchObject({ selectionOnDrag: true });
    expect(apply).not.toHaveBeenCalled();
  });

  it('ends with the selection it was made for and says when a proposal was refused', async () => {
    await click(find('.wb-select-all'));
    await click(find('.wb-select-all'));
    expect(find('.wb-proposal')).toBeNull();
    ask.mockResolvedValue(answer({ proposalRefused: true }));
    await question('Mach daraus Karten');
    expect(find('.wb-proposal')).toBeNull();
    expect(find('.wb-discussion-answer')?.textContent).toContain('nicht möglich ist');
  });
});
