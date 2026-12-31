// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NodeChangeset, type Edge, type Node } from '@xyflow/react';
import type { TeamWhiteboardAiInput } from '../../src/shared/team-whiteboard-ai';
import type { TeamWhiteboardEdge, TeamWhiteboardNode, TeamWhiteboardSnapshot, TeamWhiteboardWindowEvent } from '../../src/shared/team-whiteboard';
import type { WhiteboardChange } from '../../src/shared/whiteboard-changes';

type Flow = { nodes: Node[]; edges: Edge[]; nodesDraggable: boolean; elementsSelectable?: boolean;
  onNodesChange(changes: NodeChangeset): void; onSelectionChange(value: { nodes: Array<{ id: string }> }): void; onNodeClick(event: object, node: Node): void; onPaneClick(): void };
const flow = vi.hoisted(() => ({ props: null as unknown }));
vi.mock('@xyflow/react', async importOriginal => {
  const React = await import('react');
  const { NodeChangeset, useNodesState } = await importOriginal<typeof import('@xyflow/react')>();
  return {
    NodeChangeset, useNodesState, Handle: () => null, Background: () => null, Controls: () => null,
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' }, MarkerType: { ArrowClosed: 'arrow' }, SelectionMode: { Partial: 'partial' },
    useNodesStore: () => '', useViewportStore: () => '',
    ReactFlow: (props: Flow & { children: React.ReactNode; onInit: (api: unknown) => void }) => {
      flow.props = props;
      const { onInit, onSelectionChange } = props;
      React.useEffect(() => { onInit({ fitView: () => Promise.resolve(true), screenToFlowPosition: (point: unknown) => point,
        getNode: (id: string) => (flow.props as Flow).nodes.find(item => item.id === id) }); }, []);
      // Like the real canvas: it reports what it still shows as selected whenever the handler changes.
      const marked = props.nodes.filter(item => item.selected).map(item => item.id).join();
      React.useEffect(() => { onSelectionChange({ nodes: marked ? marked.split(',').map(id => ({ id })) : [] }); }, [marked, onSelectionChange]);
      return <div className="fake-flow">{props.children}</div>;
    },
  };
});

import { TeamSharedWhiteboard } from '../../src/renderer/components/TeamSharedWhiteboard';
import { useWhiteboardChatHost, WhiteboardChat } from '../../src/renderer/components/WhiteboardChat';
import { CardChatLayout } from '../../src/renderer/components/useChatPlacement';
import { SketchHandoff } from '../../src/renderer/sketch-handoff';
import type { SketchRequest } from '../../src/renderer/chat-sketch-layout';
import { workflowAgentSettings } from './whiteboard-planner';

const at = '2026-01-01';
const node = (id: string, x: number, extra: Partial<TeamWhiteboardNode> = {}): TeamWhiteboardNode => ({ id, projectId: 'p', title: id, description: '', x, y: 80,
  width: null, height: null, shape: 'card', reference: null, planState: 'draft', revision: 1, createdAt: at, updatedAt: at, ...extra });
const line: TeamWhiteboardEdge = { id: 'line', projectId: 'p', sourceId: 'Einwurf', targetId: 'Preis', label: '', lineStyle: 'solid', endMarker: 'none',
  planState: 'draft', cardId: null, revision: 1, createdAt: at, updatedAt: at };
const proposal: WhiteboardChange[] = [
  { kind: 'update-node', id: 'Preis', base: { x: 300, y: 80 }, x: 0, y: 300 },
  { kind: 'create-node', id: 'new', title: 'Rückgeld', description: 'Münzen', x: 300, y: 300, shape: 'step' },
  { kind: 'delete-node', id: 'Ausgabe', expectedUpdatedAt: at },
];

let host: HTMLDivElement, root: Root, saved: TeamWhiteboardSnapshot, waiting: object[];
let emit: (payload: object) => Promise<void>;
const load = vi.fn(), ask = vi.fn(), mutate = vi.fn(), drop = vi.fn();
const props = () => flow.props as Flow;
const canvas = () => props().nodes.map(item => item.id);
const find = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const click = async (target: HTMLElement | null) => { if (!target) throw new Error('missing control'); await act(async () => target.click()); };
const button = (text: string, within = '.wb-proposal') => [...host.querySelectorAll<HTMLButtonElement>(within + ' button')].find(item => item.textContent?.includes(text)) ?? null;
const box = (label: string) => find<HTMLInputElement>(`.wb-proposal input[aria-label="${label}"]`);
const answer = (input: TeamWhiteboardAiInput, extra: object = {}) => ({ workspaceId: 'w', projectId: 'p', memberId: 'me', sourceFingerprint: 'f' + saved.revision,
  sources: input.nodeIds.map(id => { const { revision, title, description, planState } = saved.nodes.find(item => item.id === id)!; return { id, revision, title, description, planState }; }),
  connections: saved.edges.map(({ id, revision, sourceId, targetId, label }) => ({ id, revision, sourceId, targetId, label })),
  answer: 'So passt es.', citedNodeIds: [], provider: 'codex', model: 'Codex · Standard', proposal: [], ...extra });
const offer = (changes: WhiteboardChange[], extra: object = {}) => ask.mockImplementation(async (input: TeamWhiteboardAiInput) => answer(input, { proposal: changes, ...extra }));
/** Someone changes the board on the host, and this window hears about it. */
async function board(next: Partial<TeamWhiteboardSnapshot>) {
  saved = { ...saved, revision: saved.revision + 1, ...next };
  await emit({ event: { type: 'revision', revision: saved.revision } });
}
async function question(text: string) {
  const provider = find<HTMLSelectElement>('[data-team-wb-ai="provider"]')!;
  if (provider.value !== 'codex') await act(async () => { provider.value = 'codex'; provider.dispatchEvent(new Event('change', { bubbles: true })); });
  const field = find<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(find('[data-team-wb-ai="review"]'));
  await click(find('[data-team-wb-ai="confirm"]'));
}
const view = (extra: object = {}) => <TeamSharedWhiteboard workspaceId="w" projectId="p" memberId="me" board={null} canEdit projectMembers={null} {...extra} />;
async function open(content = view()) {
  await act(async () => root.render(content));
  await emit({ type: 'connected' });
  await click(find('.team-wb-select-all'));
}

beforeEach(() => {
  for (const mock of [load, ask, mutate, drop]) mock.mockReset();
  saved = { projectId: 'p', revision: 1, changeSetsEnabled: true, nodes: [node('Einwurf', 0), node('Preis', 300), node('Ausgabe', 600)], edges: [line] };
  waiting = [];
  load.mockImplementation(async () => saved);
  mutate.mockImplementation(async () => {
    saved = { ...saved, revision: 2, nodes: [saved.nodes[0]!, { ...saved.nodes[1]!, x: 0, y: 300, revision: 2, updatedAt: '2026-01-02' }, node('new', 300, { title: 'Rückgeld', y: 300 })] };
    return { projectId: 'p', revision: 2, repeated: false, changed: 3 };
  });
  drop.mockImplementation(async ({ mutationId }: { mutationId: string }) => { waiting = waiting.filter(item => (item as { mutationId: string }).mutationId !== mutationId); });
  let listener: (event: TeamWhiteboardWindowEvent) => void = () => undefined, watchId = '';
  emit = async payload => { await act(async () => listener({ watchId, ...payload } as TeamWhiteboardWindowEvent)); };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { teamWhiteboard: load, mutateTeamWhiteboard: mutate, workflowAgentSettings, discussTeamWhiteboardSelection: ask,
    pendingTeamWhiteboardMutations: async () => waiting, discardTeamWhiteboardMutation: drop, listTeamPlanRequests: async () => [],
    setTeamWhiteboardSelection: async () => undefined, stopTeamWhiteboardWatch: async () => undefined,
    startTeamWhiteboardWatch: async (input: { watchId: string }) => { watchId = input.watchId; },
    onTeamWhiteboardEvent: (callback: typeof listener) => { listener = callback; return () => undefined; } });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe('comparing proposed edits on the shared Whiteboard', () => {
  it('shows them on this canvas only and saves the chosen ones as one change', async () => {
    await open();
    offer(proposal);
    await question('Sortier es um');
    expect([...host.querySelectorAll('.wb-proposal legend')].map(item => item.textContent)).toEqual(['Verschieben', 'Ergänzen', 'Entfernen']);
    expect(canvas()).toEqual(['proposal-from:Preis', 'Einwurf', 'Preis', 'Ausgabe', 'new']);
    expect(props().nodes.at(-1)).toMatchObject({ type: 'sharedBox', data: { label: 'Rückgeld', description: 'Münzen' } });
    expect(mutate).not.toHaveBeenCalled();
    await click(button('Vorher'));
    expect(canvas()).toEqual(['Einwurf', 'Preis', 'Ausgabe']);

    await click(button('Übernehmen · 3'));
    expect(mutate).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'w', projectId: 'p', expectedMemberId: 'me', mutationId: expect.any(String) as string,
      operation: { kind: 'change-set', changes: proposal } });
    expect(find('.wb-proposal')).toBeNull();
    expect(canvas()).toEqual(['Einwurf', 'Preis', 'new']);
    // The conversation goes on with the result. The new box belongs to it, the removed one does not.
    expect(props().nodes.every(item => item.selected)).toBe(true);
    expect(find('.team-wb-ai-discussion')?.textContent).toContain('Übernommen. Alle im Projekt sehen die Änderung.');
    expect(find('.team-wb-ai-error')).toBeNull();
    offer([]);
    await question('Und jetzt?');
    expect((ask.mock.calls.at(-1)![0] as TeamWhiteboardAiInput).nodeIds).toEqual(['Einwurf', 'Preis', 'new'].sort());
    expect(find('.team-wb-ai-discussion')?.textContent).not.toContain('Übernommen.');
  });

  it('corrects the same proposal and leaves it alone when a question is only answered', async () => {
    await open();
    offer(proposal);
    await question('Sortier es um');
    await click(box('Entfernen: Ausgabe'));
    offer([], { answer: 'Weil der Preis zuerst kommt.' });
    await question('Warum?');
    expect((ask.mock.calls.at(-1)![0] as TeamWhiteboardAiInput).proposal).toEqual(proposal.slice(0, 2));
    expect(find('.wb-proposal')).not.toBeNull();
    offer(proposal.slice(0, 1));
    await question('Ohne neue Box');
    expect(canvas()).toEqual(['proposal-from:Preis', 'Einwurf', 'Preis', 'Ausgabe']);
    offer([], { proposalRefused: true });
    await question('Lösch die Karte');
    expect(find('.team-wb-ai-discussion')?.textContent).toContain('nicht möglich');
  });

  it('holds the canvas and its tools still while comparing', async () => {
    const id = crypto.randomUUID();
    saved = { ...saved, cardBoxesEnabled: true, cardInbox: { waiting: [id], hidden: [] } };
    await open(view({ board: { columns: [{ id: 'todo', name: 'To Do' }], cards: [{ id, title: 'Startseite', columnId: 'todo' }] } }));
    const place = () => find<HTMLButtonElement>('.wb-inbox-list [data-wb-inbox=place]')!.disabled;
    expect(place()).toBe(false);
    offer(proposal);
    await question('Sortier es um');
    expect(props()).toMatchObject({ nodesDraggable: false, elementsSelectable: false });
    expect(props().nodes.some(item => item.draggable)).toBe(false);
    await act(async () => { props().onNodeClick({}, props().nodes[1]!); props().onPaneClick(); props().onSelectionChange({ nodes: [{ id: 'Preis' }] });
      props().onNodesChange(new NodeChangeset([{ type: 'select', id: 'Preis', selected: false }])); });
    expect(find('.wb-proposal')).not.toBeNull();
    expect(find('.wb-selection-bar')).toBeNull();
    expect([...host.querySelectorAll<HTMLButtonElement>('button[data-shape]')].every(item => item.disabled)).toBe(true);
    expect(place()).toBe(true);
    await click(button('Verwerfen'));
    expect(place()).toBe(false);
    expect(canvas()).toEqual(['Einwurf', 'Preis', 'Ausgabe']);
    expect(props().nodes.every(item => item.selected)).toBe(true);
    expect(mutate).not.toHaveBeenCalled();
  });

  it('keeps working beside other members and stops only what they changed meanwhile', async () => {
    await open();
    offer(proposal);
    await question('Sortier es um');
    await board({ nodes: [{ ...saved.nodes[0]!, title: 'Münzeinwurf', revision: 2 }, saved.nodes[1]!, saved.nodes[2]!] });
    expect(button('Übernehmen')?.disabled).toBe(false);
    await board({ nodes: [saved.nodes[0]!, { ...saved.nodes[1]!, x: 420, revision: 2 }, saved.nodes[2]!] });
    expect(button('Übernehmen')?.disabled).toBe(true);
    expect(find('.wb-proposal [role="alert"]')?.textContent).toContain('inzwischen geändert');
    await click(box('Verschieben: Preis'));
    expect(find('.wb-proposal [role="alert"]')).toBeNull();
    await click(button('Übernehmen · 2'));
    expect((mutate.mock.calls[0]![0] as { operation: object }).operation).toEqual({ kind: 'change-set', changes: proposal.slice(1) });
  });

  it('saves nothing on a conflict and keeps the proposal without a second copy', async () => {
    await open();
    offer(proposal);
    await question('Sortier es um');
    mutate.mockImplementation(async (input: object) => { waiting = [{ ...input, state: 'conflict' }]; throw new Error('Team data changed. Reload before retrying.'); });
    await click(button('Übernehmen'));
    expect(drop).toHaveBeenCalledOnce();
    expect(waiting).toEqual([]);
    expect(find('.team-wb-outbox')).toBeNull();
    expect(find('.team-wb-error')?.textContent).toContain('Es wurde nichts übernommen');
    expect(find('.wb-proposal')).not.toBeNull();
  });

  it('keeps an unanswered change once, in the protected list, and sends the same one again', async () => {
    await open();
    offer(proposal);
    await question('Sortier es um');
    mutate.mockImplementationOnce(async (input: object) => { waiting = [{ ...input, state: 'uncertain' }]; throw new Error('Coordinator is unavailable.'); });
    await click(button('Übernehmen'));
    expect(find('.wb-proposal')).toBeNull();
    expect(find('.team-wb-outbox li strong')?.textContent).toBe('Gemeinsame Änderung · 3');
    mutate.mockResolvedValueOnce({ projectId: 'p', revision: 2, repeated: true, changed: 3 });
    await click(button('Erneut senden', '.team-wb-outbox'));
    const [first, second] = mutate.mock.calls.map(([input]) => input as { mutationId: string; operation: object });
    expect(second).toMatchObject({ mutationId: first!.mutationId, operation: first!.operation });
  });

  it('survives a lost connection but ends with the right to see or change the board', async () => {
    await open();
    offer(proposal);
    await question('Sortier es um');
    for (const silence of ['Coordinator is unavailable.', 'Coordinator request failed (HTTP 502).']) {
      load.mockRejectedValueOnce(new Error("Error invoking remote method 'team:whiteboard': Error: " + silence));
      await emit({ event: { type: 'revision', revision: 1 } });
      expect(button('Übernehmen')?.disabled, silence).toBe(true);
      await emit({ event: { type: 'revision', revision: 1 } });
      expect(button('Übernehmen')?.disabled, silence).toBe(false);
    }
    await act(async () => root.render(view({ canEdit: false })));
    expect(find('.wb-proposal')).toBeNull();
    expect(canvas()).toEqual(['Einwurf', 'Preis', 'Ausgabe']);
    await act(async () => root.render(view()));
    expect(find('.wb-proposal')).toBeNull();
    await question('Noch einmal');
    expect(find('.wb-proposal')).not.toBeNull();
    load.mockRejectedValue(new Error('Team access was revoked or is unavailable.'));
    await emit({ event: { type: 'revision', revision: 1 } });
    expect(find('.wb-proposal')).toBeNull();
    expect(canvas()).not.toContain('new');
  });

  it('asks an older host for an explanation only', async () => {
    saved = { ...saved, changeSetsEnabled: undefined };
    waiting = [{ workspaceId: 'w', projectId: 'p', memberId: 'me', mutationId: 'm', state: 'uncertain', operation: { kind: 'change-set', changes: proposal } }];
    await open();
    offer(proposal);
    await question('Sortier es um');
    expect(find('.wb-proposal')).toBeNull();
    expect(button('Erneut senden', '.team-wb-outbox')?.disabled).toBe(true);
  });

  it('docks the floating chat beside the canvas while there is something to compare', async () => {
    const release = vi.fn(), dock = vi.fn(() => release);
    function Shell() {
      const [visible, setVisible] = useState(false);
      const bridge = useWhiteboardChatHost('p', visible, () => { setVisible(true); return true; }, () => setVisible(false));
      return <WhiteboardChat.Provider value={bridge.bridge}><CardChatLayout.Provider value={{ shareFocus: true, dockForCard: dock }}>{view()}</CardChatLayout.Provider>
        <div className="chat" ref={bridge.setSlot} /></WhiteboardChat.Provider>;
    }
    await open(<Shell />);
    await click(find('.wb-chat-open'));
    offer([]);
    await question('Was fehlt?');
    expect(dock).not.toHaveBeenCalled();
    offer(proposal);
    await question('Sortier es um');
    expect(dock).toHaveBeenCalledOnce();
    expect(host.querySelectorAll('.wb-proposal')).toHaveLength(1);
    expect(find('.chat .wb-proposal')).not.toBeNull();
    await click(button('Übernehmen'));
    // Applying does not close the conversation that led to it.
    expect(find('.chat')?.textContent).toContain('Übernommen.');
    expect(release).not.toHaveBeenCalled();
  });
});

describe('comparing a sketch from the conversation', () => {
  const sketch: SketchRequest = { projectId: 'p', title: 'Ablauf', body: '', replyId: '11111111-2222-4333-8444-555555555555',
    sketch: { boxes: [{ title: 'Münze', text: '', shape: 'step' }, { title: 'Dose', text: 'Mit Geräusch.', shape: 'step' }], lines: [{ from: 0, to: 1, label: 'reicht' }] } };
  const ids = [6, 7, 8].map(end => sketch.replyId!.slice(0, -1) + end), close = vi.fn(), show = vi.fn();
  const drawn = (request: SketchRequest | null = sketch, extra: object = {}) => <SketchHandoff.Provider value={{ sketch: request, show, close }}>{view(extra)}</SketchHandoff.Provider>;
  const start = async (content = drawn()) => { await act(async () => root.render(content)); await emit({ type: 'connected' }); };
  const note = () => find('.team-wb-notice')?.textContent;
  beforeEach(() => { close.mockReset(); saved = { ...saved, nodes: saved.nodes.slice(0, 2) }; });

  it('shows it below what is there and saves it as one change', async () => {
    const onSaved = vi.fn();
    await start(drawn({ ...sketch, onSaved }));
    expect(canvas()).toEqual(['Einwurf', 'Preis', ...ids]);
    expect(props().nodes.slice(2).every(item => item.position.y > 180)).toBe(true);
    expect(props().nodesDraggable).toBe(false);
    expect(mutate).not.toHaveBeenCalled();
    expect(find('.wb-proposal')!.textContent).toContain('Nach dem Übernehmen sehen ihn alle im Projekt.');
    expect(find('.wb-proposal')!.textContent).not.toContain('Kartenbeschreibungen');
    mutate.mockImplementation(async () => {
      saved = { ...saved, revision: 2, nodes: [...saved.nodes, ...ids.map((id, i) => node(id, 0, { y: 400 + i * 200 }))] };
      return { projectId: 'p', revision: 2, repeated: false, changed: 4 };
    });
    await click(button('Übernehmen · 4'));
    const { changes } = (mutate.mock.calls[0]![0] as { operation: { changes: WhiteboardChange[] } }).operation;
    expect(changes.map(change => [change.kind, 'title' in change ? change.title : ''])).toEqual([['create-node', 'Ablauf'], ['create-node', 'Münze'], ['create-node', 'Dose'], ['create-edge', '']]);
    expect(find('.wb-proposal')).toBeNull();
    expect(close).toHaveBeenCalledOnce();
    expect(onSaved).toHaveBeenCalledOnce();
    // Many new boxes at once are no selection that someone made.
    expect(props().nodes.some(item => item.selected)).toBe(false);
    expect(note()).toContain('Übernommen. Alle im Projekt sehen die Änderung.');
  });

  it('says where the text may come from before everyone can read it', async () => {
    await start(drawn({ ...sketch, describes: true }));
    expect(find('.wb-proposal [role=note]')!.textContent).toBe('Die Boxen können Text aus Kartenbeschreibungen enthalten.');
    expect(find('.wb-proposal [role=note] ~ footer')).not.toBeNull();
  });

  it('is gone after discarding, without a trace', async () => {
    await start();
    await click(button('Verwerfen'));
    expect(close).toHaveBeenCalledOnce();
    expect(canvas()).toEqual(['Einwurf', 'Preis']);
    await board({});
    expect(find('.wb-proposal')).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
  });

  it('takes the place of a selection and of another proposal', async () => {
    await open(drawn(null));
    offer(proposal);
    await question('Sortier es um');
    expect(canvas()).toContain('new');
    await act(async () => root.render(drawn()));
    expect(canvas()).toEqual(['Einwurf', 'Preis', ...ids]);
    expect(find('.team-wb-ai-discussion')).toBeNull();
  });

  it('opens on the top level', async () => {
    saved = { ...saved, levelsEnabled: true, nodes: [...saved.nodes, node('Tafel', 600, { subBoard: true }), node('Tief', 0, { boardId: 'Tafel' })] };
    await start(drawn(null, { openNodeId: 'Tief' }));
    expect(canvas()).toEqual(['Tief']);
    // The canvas lets go of its boxes first and then reports the click.
    await act(async () => { props().onNodesChange(new NodeChangeset([{ type: 'select', id: 'Tief', selected: false }])); props().onPaneClick(); });
    expect(find('.wb-selection-bar')).toBeNull();
    await act(async () => root.render(drawn(sketch, { openNodeId: 'Tief' })));
    expect(canvas()).toEqual(['Einwurf', 'Preis', 'Tafel', ...ids]);
  });

  it('waits for a change that is still being saved, and for the connection before it saves itself', async () => {
    await open(drawn(null));
    offer(proposal);
    await question('Sortier es um');
    let finish = (_value: object) => {};
    mutate.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await click(button('Übernehmen · 2'));
    await act(async () => root.render(drawn()));
    expect(canvas()).not.toContain(ids[0]);
    await act(async () => finish({ projectId: 'p', revision: 1, repeated: false, changed: 2 }));
    expect(canvas()).toEqual(expect.arrayContaining(ids));
    load.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
    await emit({ event: { type: 'revision', revision: 1 } });
    expect(button('Übernehmen')?.disabled).toBe(true);
    await emit({ event: { type: 'revision', revision: 1 } });
    expect(button('Übernehmen')?.disabled).toBe(false);
  });

  it('shows the saved boxes instead of offering the same drawing again', async () => {
    saved = { ...saved, nodes: [...saved.nodes, node(ids[2]!, 900)] };
    await start();
    expect(find('.wb-proposal')).toBeNull();
    expect(note()).toBe('Diese Skizze liegt schon auf dem Whiteboard.');
    expect(props().nodes.find(item => item.selected)?.id).toBe(ids[2]);
    expect(close).toHaveBeenCalledOnce();
  });

  it.each([
    ['without the right to edit', { canEdit: false }, {}, 'Für dieses Projekt hast du Leserechte.'],
    ['on an older team server', {}, { changeSetsEnabled: undefined }, 'Dieser Team-Server kann noch keine Skizze übernehmen. Er braucht zuerst eine neuere Version.'],
  ])('says why it cannot be compared %s', async (_name, extra, state, reason) => {
    saved = { ...saved, ...state };
    await start(drawn(sketch, extra));
    expect(find('.wb-proposal')).toBeNull();
    expect(note()).toBe(reason);
    expect(close).toHaveBeenCalledOnce();
  });

  it('ignores the sketch of another project and waits for a board that is still loading', async () => {
    await start(drawn({ ...sketch, projectId: 'other' }));
    expect(find('.wb-proposal')).toBeNull();
    expect(close).not.toHaveBeenCalled();
    load.mockRejectedValue(new Error('Coordinator is unavailable.'));
    await act(async () => root.unmount());
    root = createRoot(host);
    await start();
    expect(close).not.toHaveBeenCalled();
    load.mockImplementation(async () => saved);
    await emit({ type: 'connected' });
    expect(canvas()).toEqual(['Einwurf', 'Preis', ...ids]);
  });

  describe('with cards that exist', () => {
    const teamBoard = vi.fn(), linked = (cardId: string, extra: object = {}) => node('Box ' + cardId, 900, { reference: { kind: 'card', cardId }, ...extra });
    const plan = (...cards: string[]): SketchRequest => ({ ...sketch, sketch: { boxes: [{ title: 'Start', text: '', shape: 'step' }, ...cards.map(cardId => ({ title: 'Früher ' + cardId, text: '', shape: 'card' as const, cardId }))],
      lines: cards.map((_, i) => ({ from: 0, to: i + 1, label: '' })) } });
    const boxes = () => [...host.querySelectorAll('.wb-proposal li')].map(item => item.textContent);
    const sent = () => (mutate.mock.calls[0]![0] as { operation: { changes: WhiteboardChange[] } }).operation.changes;
    beforeEach(() => {
      saved = { ...saved, cardBoxesEnabled: true };
      teamBoard.mockReset().mockResolvedValue({ cards: [{ id: 'c1', title: 'Münzschlitz bauen' }], columns: [], truncated: false });
      Object.assign(window.studio, { teamBoard });
    });

    it('places the card itself, with the title it has now', async () => {
      await start(drawn(plan('c1')));
      expect(teamBoard).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'w', projectId: 'p', expectedMemberId: 'me' });
      expect(boxes()).toEqual(['Ablauf', 'Start', 'Münzschlitz bauenVorhandene Karte', 'Start → Münzschlitz bauenNeu']);
      await click(button('Übernehmen · 4'));
      expect(sent()[2]).toMatchObject({ kind: 'create-node', title: 'Münzschlitz bauen', description: '', shape: 'card', cardId: 'c1' });
      expect(sent()[1]).not.toHaveProperty('cardId');
    });

    it('reads no cards for the sketch of another project', async () => {
      await start(drawn({ ...plan('c1'), projectId: 'other' }));
      expect(teamBoard).not.toHaveBeenCalled();
    });

    it('draws an ordinary box for a card that is no longer open', async () => {
      await start(drawn(plan('c1', 'gone')));
      expect(boxes().slice(1, 4)).toEqual(['Start', 'Münzschlitz bauenVorhandene Karte', 'Früher gone']);
    });

    it.each([['the board is longer than what the server sends', { cards: [], columns: [], truncated: true }], ['the board cannot be read', null]])('leaves the check to the server when %s', async (_name, result) => {
      if (result) teamBoard.mockResolvedValue(result); else teamBoard.mockRejectedValue(new Error('Coordinator is unavailable.'));
      await start(drawn(plan('c1')));
      expect(boxes()[2]).toBe('Früher c1Vorhandene Karte');
    });

    it('waits for the cards, and only for those of the sketch that is open', async () => {
      const first = Promise.withResolvers<object>();
      teamBoard.mockReturnValueOnce(first.promise);
      await start(drawn(plan('c1')));
      expect(find('.wb-proposal')).toBeNull();
      const second = { ...plan('c1'), title: 'Zweiter' };
      await act(async () => root.render(drawn(second)));
      expect(boxes().slice(0, 3)).toEqual(['Zweiter', 'Start', 'Münzschlitz bauenVorhandene Karte']);
      await act(async () => first.resolve({ cards: [], columns: [], truncated: false }));
      expect(boxes()[2]).toBe('Münzschlitz bauenVorhandene Karte');
      // What was read for the one before may be out of date by now.
      const third = Promise.withResolvers<object>();
      teamBoard.mockReturnValueOnce(third.promise);
      await act(async () => root.render(drawn({ ...second, title: 'Dritter' })));
      expect(boxes()[0]).toBe('Zweiter');
      await act(async () => third.resolve({ cards: [{ id: 'c1', title: 'Münzeinwurf' }], columns: [], truncated: false }));
      expect([boxes()[0], boxes()[2]]).toEqual(['Dritter', 'MünzeinwurfVorhandene Karte']);
    });

    it('does without the cards on an older team server, and does not send them there later either', async () => {
      saved = { ...saved, cardBoxesEnabled: undefined };
      const change: WhiteboardChange = { kind: 'create-node', id: 'n', title: 'Karte', x: 0, y: 0, cardId: 'c1' };
      waiting = [{ mutationId: 'm1', state: 'uncertain', operation: { kind: 'change-set', changes: [change] } }, { mutationId: 'm2', state: 'uncertain', operation: { kind: 'change-set', changes: [{ ...change, cardId: undefined }] } }];
      await start(drawn(plan('c1')));
      expect(boxes()[2]).toBe('Früher c1');
      const again = () => [...host.querySelectorAll<HTMLButtonElement>('.team-wb-outbox button')].filter(item => item.textContent === 'Erneut senden').map(item => item.disabled);
      expect(again()).toEqual([true, false]);
      saved = { ...saved, cardBoxesEnabled: true };
      await board({});
      expect(again()).toEqual([false, false]);
    });

    it('leads the lines to the boxes that are there, and shows them when nothing is missing', async () => {
      const both = { ...plan('c1', 'c2'), sketch: { ...plan('c1', 'c2').sketch, boxes: plan('c1', 'c2').sketch.boxes.slice(1), lines: [{ from: 0, to: 1, label: '' }] } };
      saved = { ...saved, nodes: [...saved.nodes, { ...linked('c1', { boardId: 'inside' }), id: 'deeper' }, linked('c1'), linked('c2', { y: 400 })] };
      mutate.mockResolvedValue({ projectId: 'p', revision: 1, repeated: false, changed: 1 });
      await start(drawn(both));
      expect(boxes()).toHaveLength(1);
      await click(button('Übernehmen · 1'));
      expect(sent()).toMatchObject([{ kind: 'create-edge', sourceId: 'Box c1', targetId: 'Box c2' }]);
      saved = { ...saved, edges: [{ ...line, id: 'there', sourceId: 'Box c1', targetId: 'Box c2' }] };
      await board({});
      close.mockReset();
      await act(async () => root.render(drawn({ ...both })));
      expect(find('.wb-proposal')).toBeNull();
      expect(note()).toBe('Diese Skizze liegt schon auf dem Whiteboard.');
      expect(props().nodes.find(item => item.selected)?.id).toBe('Box c1');
      expect(close).toHaveBeenCalledOnce();
    });
  });
});
