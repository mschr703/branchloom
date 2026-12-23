// @vitest-environment jsdom
import { act, useState } from 'react';
import { WhiteboardChat, useWhiteboardChatHost } from '../../src/renderer/components/WhiteboardChat';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectSnapshot, WhiteboardNode } from '../../src/shared/types';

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
    ReactFlow: ({ children, nodes, edges, onInit, onSelectionChange, onNodeClick, selectionOnDrag }: {
      children: React.ReactNode; nodes: Array<{ id: string; selected?: boolean; className?: string }>;
      edges: Array<{ id: string; className?: string }>; onInit: (api: unknown) => void;
      onSelectionChange: (value: { nodes: Array<{ id: string }> }) => void;
      onNodeClick: (event: unknown, node: { id: string }) => void; selectionOnDrag: boolean;
    }) => {
      React.useEffect(() => { onInit({ fitView: () => Promise.resolve(true), screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }) }); }, [onInit]);
      return <div className="fake-flow">{nodes.filter((node) => node.id !== 'whiteboard-unsaved-draft').map((node) => <button type="button" key={`select:${node.id}`} onClick={(event) => onNodeClick(event, node)}>Box {node.id} wählen</button>)}{selectionOnDrag ? <button type="button" onClick={() => onSelectionChange({ nodes: nodes.filter((node) => node.id !== 'whiteboard-unsaved-draft').slice(0, 2) })}>Rechteck um zwei Boxen</button> : null}{nodes.map((node) => <div key={node.id} data-node-id={node.id} data-selected={node.selected ?? false} className={node.className} />)}{edges.map((edge) => <div key={edge.id} data-edge-id={edge.id} className={edge.className} />)}{children}</div>;
    },
    NodeResizer: () => null, Background: () => null, Controls: () => null, MiniMap: () => null, ViewportPortal: ({ children }: { children: React.ReactNode }) => children,
  };
});

import { WhiteboardView } from '../../src/renderer/components/WhiteboardView';
import { planner, workflowAgentSettings } from './whiteboard-planner';

const node = (id: string, x: number): WhiteboardNode => ({ id, projectId: 'p', title: id, description: '', x, y: 80,
  width: 220, height: null, shape: 'card', reference: null, createdAt: '2026-01-01', updatedAt: '2026-01-01' });

describe('Whiteboard selected-area discussion', () => {
  it.each(['deselect','preview'])('keeps the conversation private until the user chooses %s', async action => {
    const closeChat = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const ask = vi.fn().mockResolvedValue({
      answer:'Hafen vor Wald', sources:['Harbour','Forest'].map((id,i)=>({
        ...node(id,i*240), cardStatus:null, ideaSource:null, planState:'draft',
      })), connections:[], citedNodeIds:['Harbour'], citedProjectSourceIds:[], projectSources:[],
      suggestedTitle:'Route', suggestedDescription:'Vom Hafen zum Wald', suggestedNodeId:'',
    });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('studio', { workflowAgentSettings,
      whiteboard: async () => ({ nodes: [node('Harbour', 0), node('Forest', 240)].map(n => ({...n, planState:'draft'})), edges: [] }),
      whiteboardFreeLines: async () => [],
      discussWhiteboardSelection: ask,
    });
    function Panel() {
      const [visible, setVisible] = useState(false);
      const chat = useWhiteboardChatHost('p', visible, () => { setVisible(true); return true; }, closeChat);
      return <WhiteboardChat.Provider value={chat.bridge}>
        <WhiteboardView snapshot={{ project: { id: 'p', name:'Demo' }, agents: [planner], cards: [] } as unknown as ProjectSnapshot}
          mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />
        <div className="private" hidden={!chat.active} ref={chat.setSlot} />
      </WhiteboardChat.Provider>;
    }
    const click = async (q: string) => act(async () => host.querySelector<HTMLButtonElement>(q)!.click());
    try {
      await act(async () => root.render(<Panel />));
      await click('.wb-select-all');
      expect(host.querySelector('.private')?.childElementCount).toBe(0);
      await click('.wb-chat-open');
      expect(host.querySelector('.private')?.textContent).toContain('Forest');
      expect(host.querySelector('.private')?.textContent).toContain('Harbour');
      expect(ask).not.toHaveBeenCalled();
      const field = host.querySelector<HTMLTextAreaElement>('.private textarea')!;
      expect(field.value).toBe('');
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field, 'Sortier das bitte');
        field.dispatchEvent(new Event('input',{bubbles:true}));
      });
      await click('.private .wb-discussion > button');
      expect(ask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        projectId:'p',nodeIds:['Harbour','Forest'],question:'Sortier das bitte',
      }));
      expect(field.value).toBe('');
      const evidence = () => host.querySelector('.private .wb-cited-sources button');
      expect(evidence()?.textContent).toContain('Harbour');
      expect(host.querySelector('.private .wb-discussion-answer')?.textContent).toContain('Vorschlag als Notiz');
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field, 'Und dann?');
        field.dispatchEvent(new Event('input',{bubbles:true}));
      });
      expect(evidence()?.textContent).toContain('Harbour');
      await act(async () => { field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); });
      expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({question:'Und dann?',history:[
        {role:'user',text:'Sortier das bitte'}, {role:'assistant',text:'Hafen vor Wald'},
      ]}));
      if (action === 'preview') {
        const preview = '.private .wb-discussion-answer > button.secondary-button';
        expect(host.querySelector<HTMLButtonElement>(preview)?.disabled).toBe(false);
        await click(preview);
        expect(closeChat).toHaveBeenCalledOnce();
        expect(host.querySelector('.wb-inspector')?.textContent).toContain('Vorschlag als Entwurf speichern');
        expect(host.querySelector('.wb-inspector')?.textContent).not.toContain('automatisch als Entwurf gespeichert');
      } else {
        await click('.wb-select-all');
        expect(closeChat).not.toHaveBeenCalled();
      }
      expect(host.querySelector('.private')?.childElementCount).toBe(0);
      expect(host.querySelector<HTMLElement>('.private')?.hidden).toBe(true);
    } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
  });

  it('selects all saved boxes for review, leaves editors alone and requires a separate click for discussion', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const nodes = Array.from({ length: 15 }, (_, i) => node('draft-' + i, 100 + i * 10));
    const ask = vi.fn().mockRejectedValue(new Error('test model offline'));
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('studio', { workflowAgentSettings,
      whiteboard: async () => ({ nodes, edges: [] }),
      whiteboardFreeLines: async () => [],
      discussWhiteboardSelection: ask,
    });
    const key = async (target: Element, value: string, ctrlKey = false) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: value, ctrlKey });
      await act(async () => { target.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    try {
      await act(async () => root.render(<WhiteboardView
        snapshot={{ project: { id: 'p', name: 'Sample' }, agents: [planner], cards: [] } as unknown as ProjectSnapshot}
        mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />));
      const canvas = host.querySelector<HTMLElement>('.wb-canvas')!;
      const all = () => canvas.querySelector<HTMLButtonElement>('.wb-select-all')!;
      expect(all().disabled).toBe(false);
      expect(all().getAttribute('aria-label')).toBe('Alle auswählen');
      await act(async () => all().click());
      expect(all().getAttribute('aria-pressed')).toBe('true');
      expect(all().textContent).toContain('15 / 15');
      await act(async () => all().click());
      expect(host.querySelectorAll('.wb-selected-evidence li')).toHaveLength(0);
      expect(await key(canvas, 'Escape')).toBe(true);
      await act(async () => canvas.querySelector<HTMLButtonElement>('.wb-tool-add')!.click());
      await act(async () => canvas.querySelector<HTMLButtonElement>('.sketch-key-help')!.click());
      expect(host.querySelector('.sketch-palette')).toBeNull();
      expect(host.querySelector<HTMLElement>('.wb-key-list')!.hidden).toBe(false);
      await key(host.querySelector('.wb-key-trigger')!, 'Escape');
      expect(await key(canvas, 'v')).toBe(true);
      expect(canvas.querySelector('.wb-tool-connect')?.getAttribute('aria-pressed')).toBe('true');
      await key(canvas, 'Escape');
      expect(canvas.querySelector('.wb-connector-picker')).toBeNull();
      expect(await key(canvas, '?')).toBe(true);
      expect(host.querySelector<HTMLElement>('.wb-key-list')!.hidden).toBe(false);
      await key(host.querySelector('.wb-key-trigger')!, 'Escape');
      expect(host.querySelector<HTMLElement>('.wb-key-list')!.hidden).toBe(true);
      expect(await key(canvas, 'a', true)).toBe(true);
      expect(host.querySelectorAll('.wb-selected-evidence li')).toHaveLength(15);
      expect(ask).not.toHaveBeenCalled();
      const question = host.querySelector('.wb-discussion textarea')!;
      expect(await key(question, 'a', true)).toBe(false);
      expect(await key(question, 'n')).toBe(false);
      await act(async () => { host.querySelector<HTMLButtonElement>('.wb-discussion > button')!.click(); });
      expect(ask).toHaveBeenCalledWith(expect.objectContaining({ nodeIds: nodes.map(n => n.id) }));
      await act(async () => { host.querySelector<HTMLButtonElement>('.wb-selected-evidence li > button')!.click(); });
      expect(host.querySelector('.wb-selected-evidence')).toBeNull();
      expect(ask).toHaveBeenCalledTimes(1);
    } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
  });

  it.each([{ top: -149, expected: 0 }, { top: 76, expected: 240 }])(
    'reveals the canvas when entering area selection with its top at $top, then leaves scrolling alone',
    async ({ top, expected }) => {
      const host = document.createElement('div');
      host.className = 'view-area';
      document.body.append(host);
      const root = createRoot(host);
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      vi.stubGlobal('studio', { workflowAgentSettings,
        whiteboard: async () => ({ nodes: [node('a', 100)], edges: [] }),
        whiteboardFreeLines: async () => [],
      });
      const choose = (label: string) => [...host.querySelectorAll('button')]
        .find(button => button.textContent?.includes(label))!.click();
      try {
        await act(async () => root.render(<WhiteboardView
          snapshot={{ project: { id: 'p', name: 'Sample' }, agents: [planner], cards: [] } as unknown as ProjectSnapshot}
          mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />));
        const canvas = host.querySelector<HTMLElement>('.wb-canvas')!;
        host.getBoundingClientRect = () => new DOMRect(196, 46, 812, 609);
        canvas.getBoundingClientRect = () => new DOMRect(221, top, 747, 390);
        host.scrollTop = 240;
        await act(async () => choose('Bereich wählen'));
        expect(host.scrollTop).toBe(expected);
        host.scrollTop = 130;
        await act(async () => choose('Auswahl beenden'));
        expect(host.scrollTop).toBe(130);
      } finally {
        act(() => root.unmount());
        host.remove();
        vi.unstubAllGlobals();
      }
    },
  );

  it('automatically saves an edited box before changing context', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const saved = { ...node('a', 100), title: 'Original title', planState: 'draft' as const };
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const updateWhiteboardNode = vi.fn(async (input: Partial<WhiteboardNode>) => ({ ...saved, title: input.title ?? saved.title, updatedAt: '2026-01-02' }));
    let leaveGuard = () => true;
    const registerLeaveGuard = (guard: () => boolean) => { leaveGuard = guard; return () => { leaveGuard = () => true; }; };
    Object.defineProperty(window, 'studio', { configurable: true, value: { workflowAgentSettings,
      whiteboard: vi.fn().mockResolvedValue({ nodes: [saved, node('b', 420)], edges: [] }), whiteboardFreeLines: vi.fn().mockResolvedValue([]), updateWhiteboardNode,
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes(label));
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={{ project: { id: 'p', name: 'Sample' }, agents: [planner], cards: [] } as unknown as ProjectSnapshot}
        mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} registerLeaveGuard={registerLeaveGuard} />); });
      await act(async () => { button('Box a wählen')!.click(); });
      const title = host.querySelector<HTMLInputElement>('.wb-inspector input[data-wb-field="title"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(title, 'My unsaved title');
        title.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => { expect(leaveGuard()).toBe(false); });
      await act(async () => { button('Box b wählen')!.click(); });
      expect(updateWhiteboardNode).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', title: 'My unsaved title' }));
      expect(confirm).not.toHaveBeenCalled();
      await act(async () => { button('Bereich wählen')!.click(); });
      expect(confirm).not.toHaveBeenCalled();
      expect(host.querySelector('.wb-discussion')).not.toBeNull();
    } finally {
      confirm.mockRestore();
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('keeps the AI proposal as an editable note until the user explicitly saves it', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const createWhiteboardNode = vi.fn().mockResolvedValue(node('created', 800));
    const idea = { id: 'idea-1', projectId: 'p', title: 'Source idea', body: 'Original source', updatedAt: '2026-01-01' };
    const ideas = vi.fn().mockImplementation(async () => [idea]);
    const discussWhiteboardSelection = vi.fn().mockResolvedValue({ answer: 'These two boxes need a review note.', citedNodeIds: ['a'], citedProjectSourceIds: [],
      sources: [{ id: 'a', title: 'Current board title', updatedAt: '2026-01-01', planState: 'accepted', cardStatus: 'Unknown column' },
        { id: 'b', title: 'b', updatedAt: '2026-01-01', planState: 'accepted', cardStatus: 'Unknown column',
          ideaSource: { title: 'Source idea', body: 'Original source', updatedAt: '2026-01-01' } }],
      projectSources: [], connections: [{ id: 'a-b', sourceId: 'a', targetId: 'b', label: '', updatedAt: '2026-01-01',
        planState: 'draft', runDependency: null }], suggestedTitle: 'Review the connection', suggestedDescription: 'Check the handoff.' });
    Object.defineProperty(window, 'studio', { configurable: true, value: { workflowAgentSettings,
      whiteboard: vi.fn().mockResolvedValue({ nodes: [{ ...node('a', 100), title: 'Old board title', reference: { kind: 'card', cardId: 'card-1' } }, { ...node('b', 420), reference: { kind: 'card', cardId: 'card-2' }, sourceIdeaId: 'idea-1' }], edges: [{ id: 'a-b', projectId: 'p', sourceId: 'a', targetId: 'b', label: '', lineStyle: 'solid', endMarker: 'none', planState: 'draft', cardId: null, createdAt: '2026-01-01', updatedAt: '2026-01-01' }] }),
      whiteboardFreeLines: vi.fn().mockResolvedValue([]), discussWhiteboardSelection, createWhiteboardNode, ideas,
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes(label));
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={{ project: { id: 'p', name: 'Sample' }, agents: [planner], cards: [{ id: 'card-1', title: 'Current board title', columnId: 'todo' }, { id: 'card-2', title: 'b', columnId: 'todo' }] } as ProjectSnapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      expect(host.querySelector('.wb-connection-index button')?.textContent).toContain('Current board title → b');
      await act(async () => { (host.querySelector('.wb-connection-index button') as HTMLButtonElement).click(); });
      expect(host.querySelector('.wb-inspector > p')?.textContent).toContain('Current board title → b');
      expect(host.querySelector('.wb-inspector > p')?.textContent).not.toContain('Old board title');
      await act(async () => { button('Bereich wählen')!.click(); });
      await act(async () => { button('Rechteck um zwei Boxen')!.click(); });
      expect(host.textContent).toContain('Ausgewählte Quellen · 2');
      expect(host.querySelector('.wb-discussion ol')?.textContent).toContain('Current board title');
      expect(host.querySelector('.wb-discussion ol')?.textContent).not.toContain('Old board title');
      expect(host.querySelector('.wb-discussion-connections summary')?.textContent).toContain('Verbindungen im Bereich · 1');
      expect(host.querySelector('.wb-discussion-connections')?.textContent).toContain('Entwurf');
      const areaFilter = host.querySelector<HTMLInputElement>('.wb-area-list input:not([type="checkbox"])')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(areaFilter, 'Current board');
        areaFilter.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(host.querySelector('.wb-area-list [role="group"]')?.textContent).toContain('Current board title');
      expect(host.querySelector('.wb-area-list [role="group"]')?.textContent).not.toContain('Old board title');
      expect(host.querySelector('[data-node-id="a"]')?.getAttribute('data-selected')).toBe('true');
      expect(host.querySelector('[data-node-id="b"]')?.getAttribute('data-selected')).toBe('true');
      expect(host.querySelector('[data-edge-id="a-b"]')?.classList.contains('wb-edge-selection')).toBe(true);
      await act(async () => { button('Diesen Bereich erklären')!.click(); });
      expect(discussWhiteboardSelection).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p', nodeIds: ['a', 'b'], draft: null }));
      expect(host.querySelector('button[title="Box auf der Arbeitsfläche hervorheben"]')?.textContent).toBe('Current board title');
      await act(async () => { (host.querySelector('button[title="Box auf der Arbeitsfläche hervorheben"]') as HTMLButtonElement).click(); });
      expect(host.querySelector('[data-node-id="a"]')?.classList.contains('wb-node-discussion-focus')).toBe(true);
      await act(async () => { root.render(<WhiteboardView snapshot={{ project: { id: 'p', name: 'Sample' }, agents: [planner], cards: [{ id: 'card-1', title: 'Renamed board title', columnId: 'todo' }, { id: 'card-2', title: 'b', columnId: 'todo' }] } as ProjectSnapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      expect(host.querySelector('.wb-cited-sources')?.textContent).toContain('Current board title · Quelle geändert');
      expect(host.querySelector('.wb-discussion-stale')?.textContent).toContain('Stelle die Frage erneut');
      expect(button('Vorschlag als Notiz entwerfen')?.disabled).toBe(true);
      await act(async () => { root.render(<WhiteboardView snapshot={{ project: { id: 'p', name: 'Sample' }, agents: [planner], cards: [{ id: 'card-1', title: 'Current board title', columnId: 'todo' }, { id: 'card-2', title: 'Renamed b', columnId: 'todo' }] } as ProjectSnapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      expect(host.querySelector('.wb-cited-sources')?.textContent).not.toContain('Quelle geändert');
      expect(host.querySelector('.wb-discussion-stale')?.textContent).toContain('ausgewählte Quelle');
      expect(button('Vorschlag als Notiz entwerfen')?.disabled).toBe(true);
      await act(async () => { root.render(<WhiteboardView snapshot={{ project: { id: 'p', name: 'Sample' }, agents: [planner], cards: [{ id: 'card-1', title: 'Current board title', columnId: 'todo' }, { id: 'card-2', title: 'b', columnId: 'todo' }] } as ProjectSnapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      const question = host.querySelector<HTMLTextAreaElement>('.wb-discussion textarea')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(question, 'What is the next review step?');
        question.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => { button('Nachfrage stellen')!.click(); });
      expect(discussWhiteboardSelection).toHaveBeenLastCalledWith(expect.objectContaining({ question: 'What is the next review step?',
        history: [{ role: 'user', text: 'Wie hängen diese Boxen zusammen, und was ist noch offen?' }, { role: 'assistant', text: 'These two boxes need a review note.' }] }));
      ideas.mockImplementation(async () => [{ ...idea, body: 'Changed source', updatedAt: '2026-01-02' }]);
      await act(async () => { button('Vorschlag als Notiz entwerfen')!.click(); });
      expect(host.querySelector('.wb-discussion-stale')?.textContent).toContain('ausgewählte Quelle');
      expect(createWhiteboardNode).not.toHaveBeenCalled();
      ideas.mockImplementation(async () => [idea]);
      await act(async () => { button('Nachfrage stellen')!.click(); });
      let finishIdeaCheck!: (items: typeof idea[]) => void;
      const lateIdeaCheck = new Promise<typeof idea[]>((resolve) => { finishIdeaCheck = resolve; });
      ideas.mockImplementationOnce(() => lateIdeaCheck);
      await act(async () => { button('Vorschlag als Notiz entwerfen')!.click(); });
      await act(async () => { root.render(<WhiteboardView snapshot={{ project: { id: 'p', name: 'Sample' }, agents: [planner], cards: [{ id: 'card-1', title: 'Renamed during check', columnId: 'todo' }, { id: 'card-2', title: 'b', columnId: 'todo' }] } as ProjectSnapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      await act(async () => { finishIdeaCheck([idea]); await lateIdeaCheck; });
      expect(host.textContent).not.toContain('Notiz · Entwurf');
      await act(async () => { root.render(<WhiteboardView snapshot={{ project: { id: 'p', name: 'Sample' }, agents: [planner], cards: [{ id: 'card-1', title: 'Current board title', columnId: 'todo' }, { id: 'card-2', title: 'b', columnId: 'todo' }] } as ProjectSnapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      await act(async () => { button('Vorschlag als Notiz entwerfen')!.click(); });
      expect(host.textContent).toContain('Notiz · Entwurf');
      expect(host.querySelector<HTMLTextAreaElement>('.wb-inspector textarea[maxlength="2121"]')?.value).toBe('Review the connection\nCheck the handoff.');
      expect(createWhiteboardNode).not.toHaveBeenCalled();
      await act(async () => { button('Vorschlag als Entwurf speichern')!.click(); });
      expect(createWhiteboardNode).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p', shape: 'note', title: 'Review the connection', description: 'Check the handoff.', planState: 'draft' }));
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('lets the person prepare only the cited description before a separate save', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const priorStudio = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const saved = { ...node('a', 100), title: 'Original title', description: 'Original context', planState: 'accepted' as const };
    const updateWhiteboardNode = vi.fn().mockResolvedValue(saved);
    Object.defineProperty(window, 'studio', { configurable: true, value: { workflowAgentSettings,
      whiteboard: vi.fn().mockResolvedValue({ nodes: [saved], edges: [] }), whiteboardFreeLines: vi.fn().mockResolvedValue([]),
      discussWhiteboardSelection: vi.fn().mockResolvedValue({ answer: 'Clarify the context.', citedNodeIds: [saved.id],
        citedProjectSourceIds: [], sources: [{ id: saved.id, shape: saved.shape, title: saved.title,
          description: saved.description, reference: null, cardStatus: null, ideaSource: null,
          updatedAt: saved.updatedAt, planState: 'accepted' }], projectSources: [], connections: [], indexedAt: null,
        suggestedTitle: 'Proposed title', suggestedDescription: 'Proposed context', suggestedNodeId: saved.id }),
      updateWhiteboardNode,
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes(label));
    try {
      await act(async () => { root.render(<WhiteboardView snapshot={{ project: { id: 'p', name: 'Sample' }, agents: [planner], cards: [] } as unknown as ProjectSnapshot}
        mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} />); });
      await act(async () => { button('Bereich wählen')!.click(); });
      await act(async () => { button('Rechteck um zwei Boxen')!.click(); });
      await act(async () => { button('Diesen Bereich erklären')!.click(); });
      const fields = host.querySelectorAll<HTMLInputElement>('.wb-revision-parts input[type="checkbox"]');
      expect(fields).toHaveLength(2);
      expect(host.querySelector('.wb-revision-parts')?.textContent).toContain('Proposed context');
      await act(async () => { fields[0]!.click(); });
      expect(fields[0]?.checked).toBe(false);
      await act(async () => { button('Ausgewählte Änderung vorbereiten')!.click(); });
      expect(host.querySelector<HTMLInputElement>('.wb-inspector input[data-wb-field="title"]')?.value).toBe('Original title');
      expect(host.querySelector<HTMLTextAreaElement>('.wb-inspector textarea')?.value).toBe('Proposed context');
      expect(updateWhiteboardNode).not.toHaveBeenCalled();
      await act(async () => { button('Vorschlag speichern')!.click(); });
      expect(updateWhiteboardNode).toHaveBeenCalledWith(expect.objectContaining({ title: 'Original title', description: 'Proposed context', expectedUpdatedAt: saved.updatedAt }));
    } finally {
      await act(async () => { root.unmount(); });
      if (priorStudio) Object.defineProperty(window, 'studio', priorStudio); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });
});
