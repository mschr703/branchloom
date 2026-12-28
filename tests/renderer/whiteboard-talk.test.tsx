// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import { recipientChanged } from '../../src/shared/project-chat';
import type { StudioAPI } from '../../src/shared/types';
import type { WhiteboardChange } from '../../src/shared/whiteboard-changes';
import type { WhiteboardTalkInput, WhiteboardTalkReply } from '../../src/shared/whiteboard-talk';

const flow = vi.hoisted(() => ({ nodes: [] as unknown[], edges: [] as unknown[], fits: [] as Array<{ nodes?: Array<{ id: string }> }> }));
vi.mock('@xyflow/react', async importOriginal => {
  const React = await import('react');
  const { NodeChangeset, useNodesState } = await importOriginal<typeof import('@xyflow/react')>();
  return {
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
    MarkerType: { ArrowClosed: 'arrowclosed' }, SelectionMode: { Partial: 'partial' },
    useNodesState, NodeChangeset, useNodesStore: () => '', useViewportStore: () => '',
    ReactFlow: ({ children, nodes, edges, onInit, onNodeClick }: { children: React.ReactNode; nodes: Node[]; edges: Edge[]; onInit: (api: unknown) => void; onNodeClick: (event: unknown, node: Node) => void }) => {
      flow.nodes = nodes; flow.edges = edges;
      React.useEffect(() => { onInit({ fitView: async (options: typeof flow.fits[number]) => { flow.fits.push(options); return true; },
        getViewport: () => ({ x: 0, y: 0, zoom: 1 }), setViewport: async () => true, getInternalNode: () => ({ measured: { width: 220, height: 90 } }), getNode: (id: string) => ({ id }),
        screenToFlowPosition: (point: object) => point }); }, [onInit]);
      return <div className="react-flow">{nodes.map(node => <div key={node.id} data-id={node.id} className={'react-flow__node ' + (node.className ?? '')} style={node.style}
        onClick={event => onNodeClick(event, node)}>{node.data.label as React.ReactNode}</div>)}{children}</div>;
    },
    NodeResizer: () => null, Background: () => null, Controls: ({ children }: { children?: React.ReactNode }) => children ?? null, MiniMap: () => null,
    ViewportPortal: ({ children }: { children: React.ReactNode }) => children, NodeToolbar: ({ children }: { children: React.ReactNode }) => children,
  };
});

import { StudioStore } from '../../src/main/store';
import { createWhiteboardNode, whiteboardSnapshot } from '../../src/main/whiteboard';
import { applyWhiteboardChanges } from '../../src/main/whiteboard-changes';
import { WhiteboardHistory } from '../../src/main/whiteboard-history';
import { whiteboardFreeLines } from '../../src/main/whiteboard-lines';
import { CardChatLayout } from '../../src/renderer/components/useChatPlacement';
import { useWhiteboardChatHost, WhiteboardChat } from '../../src/renderer/components/WhiteboardChat';
import { WhiteboardView } from '../../src/renderer/components/WhiteboardView';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';
import { planner, workflowAgentSettings } from './whiteboard-planner';

const said = (answer: string, extra: Partial<WhiteboardTalkReply> = {}): WhiteboardTalkReply => ({ answer, cited: [], sources: [], proposal: [], withheld: 0, left: 0, ...extra });
beforeEach(() => { flow.fits = []; vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); });

/** A real local database, a chat beside the canvas and an agent that says what the test wants. */
async function open({ beside = true, language = 'de' }: { beside?: boolean; language?: LanguagePreference } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-talk-view-'));
  mkdirSync(join(root, 'project'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const projectId = store.createProject({ name: 'Beispielprojekt', path: join(root, 'project') }).id;
  const add = (title: string, extra: object = {}) => createWhiteboardNode(store, { projectId, title, x: 40, y: 40, planState: 'draft', ...extra }).id;
  const ids = { town: add('Stadt'), machine: add('Automat', { x: 400, subBoard: true }), slot: '' };
  ids.slot = add('Einwurf', { boardId: ids.machine });
  const steps = new WhiteboardHistory(store);
  const asked: WhiteboardTalkInput[] = [];
  let answer = (_input: WhiteboardTalkInput): Promise<WhiteboardTalkReply> => Promise.resolve(said('Gut.'));
  vi.stubGlobal('studio', { workflowAgentSettings,
    whiteboard: async id => ({ ...whiteboardSnapshot(store, id), history: steps.state(id) }), whiteboardFreeLines: async id => whiteboardFreeLines(store, id),
    applyWhiteboardChanges: vi.fn(async input => { steps.record(projectId, () => applyWhiteboardChanges(store, input)); }), stepWhiteboard: async input => steps.step(input),
    discussWhiteboardLevel: input => { asked.push(input); return answer(input); } } satisfies Partial<StudioAPI> as unknown as StudioAPI);
  const snapshot = { ...store.snapshot(projectId), agents: [planner] };
  const layout = { shareFocus: beside };
  function App({ page }: { page: string }) {
    const [visible, setVisible] = useState(false);
    const host = useWhiteboardChatHost(projectId, visible, () => { setVisible(true); return true; }, () => setVisible(false));
    return <WhiteboardChat.Provider value={host.bridge}><CardChatLayout.Provider value={layout}>
      {page === 'whiteboard' && <WhiteboardView snapshot={snapshot} mutate={async action => action()} onOpenCard={() => undefined} />}</CardChatLayout.Provider>
      <dialog open className="project-chat-layer side"><div ref={host.setSlot} /></dialog></WhiteboardChat.Provider>;
  }
  const host = document.createElement('div'); document.body.append(host);
  const view = createRoot(host);
  onTestFinished(async () => { await act(async () => view.unmount()); host.remove(); vi.unstubAllGlobals(); store.close(); rmSync(root, { recursive: true, force: true }); });
  const show = (page = 'whiteboard') => act(async () => { view.render(<UiLanguageContext.Provider value={language}><App page={page} /></UiLanguageContext.Provider>); });
  await show();
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
  await vi.waitFor(() => expect(find('.react-flow__node')).not.toBeNull());
  const button = (name: string, within: Element = host) => [...within.querySelectorAll<HTMLButtonElement>('button')].find(item => [item.textContent?.trim(), item.getAttribute('aria-label')].includes(name));
  const press = (target: HTMLElement | null | undefined) => act(async () => { target!.click(); });
  /** A click as a pointer makes it. */
  const tap = (target: HTMLElement | null | undefined) => act(async () => { target!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); target!.click(); });
  const chat = () => find('.wb-chat-private');
  const field = () => chat()!.querySelector('textarea')!;
  const type = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  const enter = () => act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  return { store, projectId, ids, asked, show, find, button, press, tap, chat, field, type, enter, answers: (next: typeof answer) => { answer = next; },
    drawn: () => (flow.nodes as Node[]).map(node => node.id), saved: () => whiteboardSnapshot(store, projectId).nodes,
    path: () => find('.wb-path')?.textContent ?? null };
}
/** A new whiteboard with two boxes in it, as Main prepares it. */
const [tillId, payId, billId] = [randomUUID(), randomUUID(), randomUUID()];
const till: WhiteboardChange[] = [
  { kind: 'create-node', id: tillId, title: 'Kasse', x: 40, y: 300, subBoard: true },
  { kind: 'create-node', id: payId, title: 'Zahlung', x: 40, y: 40, boardId: tillId },
  { kind: 'create-node', id: billId, title: 'Beleg', x: 340, y: 40, boardId: tillId },
];

describe('talking with an agent about the whiteboard', () => {
  it.each([
    ['de', 'Whiteboard-Chat', 'Besprechen', 'Planen', 'Plan vorschlagen'],
    ['en', 'Whiteboard chat', 'Discuss', 'Plan', 'Suggest a plan'],
    ['fr', 'Chat du tableau', 'Discuter', 'Planifier', 'Proposer un plan'],
    ['zh-CN', '白板对话', '讨论', '规划', '提出计划'],
    ['ru', 'Чат доски', 'Обсудить', 'Планировать', 'Предложить план'],
  ] as const)('offers one private entry, shows the scope of each mode and never sends on a switch (%s)', async (language, entry, discuss, plan, submit) => {
    const { button, press, chat, field, type, asked, find } = await open({ language });
    expect(find('.wb-talk-buttons')!.querySelectorAll('button')).toHaveLength(1);
    await press(button(entry));
    const mode = (name: string) => button(name, chat()!)!;
    const hint = () => document.getElementById(field().getAttribute('aria-describedby')!)!.textContent;
    expect(mode(discuss).getAttribute('aria-pressed')).toBe('true');
    const before = hint();
    expect(before).toBeTruthy();
    expect(chat()!.querySelector('.wb-source-scope')!.textContent).not.toContain('80');
    expect(chat()!.querySelector<HTMLButtonElement>('[type="submit"]')!.disabled).toBe(true);
    await press(mode(plan));
    expect(mode(plan).getAttribute('aria-pressed')).toBe('true');
    expect(hint()).not.toBe(before);
    expect(mode(submit).disabled).toBe(false);
    expect(chat()!.querySelector('.wb-source-scope')!.textContent).toContain('80');
    await type('A → B');
    await press(mode(discuss));
    expect(field().value).toBe('A → B');
    expect(hint()).toBe(before);
    expect(button(submit, chat()!)).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it('keeps the open proposal, its chosen changes and the conversation across both modes', async () => {
    const { button, press, chat, type, enter, asked, answers, saved } = await open();
    answers(async () => said('Die Kasse.', { proposal: till }));
    await press(button('Whiteboard-Chat'));
    await type('Was fehlt?');
    await enter();
    expect(asked[0]).not.toHaveProperty('plan');
    await press(chat()!.querySelector<HTMLInputElement>('.wb-proposal li input[aria-label$="Beleg"]'));
    await type('Zahlung zuerst');
    await press(button('Planen', chat()!));
    expect(chat()!.querySelector('.wb-source-scope')!.textContent).toContain('ausgewählten Änderungen');
    expect(chat()!.querySelector('.wb-talk-hint')!.textContent).toContain('Vorschau');
    expect(button('Übernehmen · 2', chat()!)).toBeDefined();
    expect(asked).toHaveLength(1);
    answers(async () => said('In Ordnung.'));
    await enter();
    expect(asked[1]).toMatchObject({ question: 'Zahlung zuerst', plan: true, proposal: till.slice(0, 2),
      history: [{ role: 'user', text: 'Was fehlt?' }, { role: 'assistant', text: 'Die Kasse.' }] });
    await press(button('Besprechen', chat()!));
    expect(button('Übernehmen · 2', chat()!)).toBeDefined();
    await press(button('Verwerfen', chat()!));
    expect(chat()!.querySelector('.wb-proposal')).toBeNull();
    expect(asked).toHaveLength(2);
    expect(saved()).toHaveLength(3);
  });

  it('plans the open whiteboard without a word, and saves the proposal only after a click', async () => {
    const { button, press, chat, field, asked, answers, projectId, saved, find, drawn } = await open();
    answers(async () => said('Es fehlt die Kasse.', { proposal: till }));
    await press(button('Whiteboard-Chat'));
    await press(button('Planen', chat()!));
    // Nothing is sent before the person has seen who answers.
    expect(asked).toEqual([]);
    expect(document.activeElement).toBe(field());
    expect(chat()!.querySelector('.wb-recipient')!.textContent).toContain('Planer');
    await press(button('Plan vorschlagen', chat()!));
    expect(asked).toEqual([{ projectId, boardId: null, question: '', plan: true, history: [], recipientKey: 'planner-key' }]);
    expect(chat()!.textContent).toContain('Es fehlt die Kasse.');
    // The canvas shows it at once, the tile already with what will be inside.
    expect(drawn()).toContain(tillId);
    const tile = find(`[data-id="${tillId}"]`)!;
    expect(tile.querySelectorAll('.wb-sub-board-map .is-box')).toHaveLength(2);
    expect(tile.textContent).toContain('2 Elemente');
    expect(find('.wb-inspector')).toBeNull();
    expect([...chat()!.querySelectorAll('.wb-proposal legend')].map(item => item.textContent)).toEqual(['Freie Fläche', 'Kasse 2/2']);
    expect(chat()!.querySelector('.wb-proposal')!.textContent).toContain('Neues Whiteboard.');
    expect(saved()).toHaveLength(3);
    await press(button('Übernehmen · 3', chat()!));
    await vi.waitFor(() => expect(saved()).toHaveLength(6));
    expect(saved().filter(node => node.boardId === tillId).map(node => node.title)).toEqual(['Zahlung', 'Beleg']);
    expect(chat()!.querySelector('.wb-proposal')).toBeNull();
    expect(chat()!.querySelector('.wb-talk-thread')!.textContent).toContain('Übernommen.');
  });

  it('takes a plan back and brings it again with the keys, without a click on the canvas first', async () => {
    const { button, press, tap, chat, field, type, answers, saved, find } = await open();
    answers(async () => said('Es fehlt die Kasse.', { proposal: till }));
    const note = () => chat()!.querySelector('.wb-talk-thread')!.textContent!.includes('Übernommen. Rückgängig mit Strg+Z.');
    const key = (target: Element, name: string, more: KeyboardEventInit = {}) => act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more })); });
    const undo = { ctrlKey: true };
    await press(button('Whiteboard-Chat'));
    await press(button('Planen', chat()!));
    await press(button('Plan vorschlagen', chat()!));
    await tap(button('Übernehmen · 3', chat()!));
    await vi.waitFor(() => expect(saved()).toHaveLength(6));
    expect(note()).toBe(true);
    // The button is gone, so the keys go to the page. The conversation was used last.
    await key(document.body, 'z', undo);
    await vi.waitFor(() => expect(saved()).toHaveLength(3));
    await vi.waitFor(() => expect(note()).toBe(false));
    await key(document.body, 'y', undo);
    await vi.waitFor(() => expect(saved()).toHaveLength(6));
    await vi.waitFor(() => expect(note()).toBe(true));
    // A button in the conversation has the focus.
    await key(button('Neues Gespräch', chat()!)!, 'z', undo);
    await vi.waitFor(() => expect(saved()).toHaveLength(3));
    // A click on the text of the answer gives the focus to the whole chat.
    const layer = find('.project-chat-layer')!; layer.tabIndex = -1;
    await tap(chat()!.querySelector<HTMLElement>('.wb-talk-answer p'));
    await act(async () => { layer.focus(); });
    await key(layer, 'y', undo);
    await vi.waitFor(() => expect(saved()).toHaveLength(6));
    // A window in front of everything has its own keys.
    const front = document.body.appendChild(document.createElement('dialog')); front.open = true;
    await key(document.body, 'z', undo);
    front.remove();
    expect(saved()).toHaveLength(6);
    // While writing, the same keys belong to the text. All other keys of the canvas stay there.
    await type('Und dann?');
    const canvas = find('.wb-view')!.innerHTML;
    await key(field(), 'z', undo);
    for (const name of ['n', 't', '?']) await key(document.body, name);
    await key(document.body, 'a', undo);
    for (const name of ['n', '?']) await key(button('Neues Gespräch', chat()!)!, name);
    expect(find('.wb-view')!.innerHTML).toBe(canvas);
    expect(saved()).toHaveLength(6);
    // Somewhere else in the app they mean something else.
    const elsewhere = document.createElement('p'); document.body.append(elsewhere); onTestFinished(() => elsewhere.remove());
    await tap(elsewhere);
    await key(document.body, 'z', undo);
    expect(saved()).toHaveLength(6);
  });

  it('goes on with the conversation and what is still being compared', async () => {
    const { button, press, chat, field, type, enter, asked, answers } = await open();
    answers(async () => said('Vielleicht so.', { proposal: till }));
    await press(button('Whiteboard-Chat'));
    expect(button('Senden', chat()!)!.disabled).toBe(true);
    await enter();
    expect(asked).toEqual([]);
    await type('Was fehlt?');
    await enter();
    expect(field().value).toBe('');
    let finish: (reply: WhiteboardTalkReply) => void = () => undefined;
    answers(() => new Promise(resolve => { finish = resolve; }));
    await type('Ohne Beleg bitte');
    await press(button('Senden', chat()!));
    // A correction is on its way, so the old one cannot be saved, and the conversation cannot be cleared under it.
    expect(button('Übernehmen · 3', chat()!)!.disabled).toBe(true);
    expect(button('Neues Gespräch', chat()!)).toBeUndefined();
    await act(async () => finish(said('Dann ohne Beleg.', { proposal: till.slice(0, 2) })));
    expect(asked[1]).toMatchObject({ question: 'Ohne Beleg bitte', proposal: till, history: [{ role: 'user', text: 'Was fehlt?' }, { role: 'assistant', text: 'Vielleicht so.' }] });
    expect(asked[1]).not.toHaveProperty('plan');
    // The newer proposal takes the place of the older one.
    expect([...chat()!.querySelectorAll('.wb-proposal li')]).toHaveLength(2);
    expect(button('Übernehmen · 2', chat()!)!.disabled).toBe(false);
    await press(button('Verwerfen', chat()!));
    expect(button('Vorschlag ansehen', chat()!)).toBeUndefined();
    answers(async () => said('Gern.'));
    await type('Danke');
    await enter();
    expect(asked[2]).not.toHaveProperty('proposal');
    expect(asked[2]!.history).toHaveLength(4);
  });

  it('asks about the open level and shows a proposal only there', async () => {
    const { button, press, chat, type, enter, asked, answers, ids, path, drawn } = await open();
    await press(button('Öffnen: Automat'));
    await press(button('Whiteboard-Chat'));
    expect(chat()!.querySelector('.wb-chat-context')!.textContent).toContain('Automat');
    let finish: (reply: WhiteboardTalkReply) => void = () => undefined;
    answers(() => new Promise(resolve => { finish = resolve; }));
    await type('Was fehlt hier?');
    await enter();
    expect(asked[0]).toMatchObject({ boardId: ids.machine });
    // Nobody has to wait: another level opens while the agent still reads.
    await press(button('Whiteboard'));
    expect(path()).toBeNull();
    await act(async () => finish(said('Ein Schacht.', { proposal: [{ kind: 'create-node', id: 'shaft', title: 'Schacht', x: 40, y: 200, boardId: ids.machine }], cited: [{ id: ids.slot, title: 'Einwurf' }] })));
    expect(drawn()).toEqual([ids.town, ids.machine]);
    expect(chat()!.querySelector('.is-user')!.textContent).toContain('Automat');
    await press(button('Vorschlag ansehen', chat()!));
    expect(path()).toBe('Whiteboard/Automat');
    expect(drawn()).toEqual([ids.slot, 'shaft']);
    // Looking elsewhere does not lose it.
    await press(button('Whiteboard'));
    expect(chat()!.querySelector('.wb-proposal')).toBeNull();
    await press(button('Einwurf', chat()!));
    expect(path()).toBe('Whiteboard/Automat');
    await vi.waitFor(() => expect(flow.fits.at(-1)?.nodes).toEqual([{ id: ids.slot }]));
    expect(button('Vorschlag ansehen', chat()!)).toBeDefined();
  });

  it('keeps an answer that comes while the conversation or the whole view is closed', async () => {
    const { button, press, chat, type, enter, answers, show, find } = await open();
    let finish: (reply: WhiteboardTalkReply) => void = () => undefined;
    answers(() => new Promise(resolve => { finish = resolve; }));
    await press(button('Whiteboard-Chat'));
    await type('Was fehlt?');
    await enter();
    await press(button('Gespräch schließen'));
    expect(find('[data-wb-talk="ask"]')!.textContent).toBe('Antwortet…');
    await show('board');
    await act(async () => finish(said('Die Kasse.', { proposal: till })));
    await show();
    await vi.waitFor(() => expect(button('Antwort ansehen')).toBeDefined());
    await press(button('Antwort ansehen'));
    expect(chat()!.textContent).toContain('Die Kasse.');
    expect(find('[data-wb-talk="ask"]')!.textContent).toBe('Whiteboard-Chat');
    // Coming back does not put anything on the canvas by itself.
    expect(chat()!.querySelector('.wb-proposal')).toBeNull();
    await press(button('Vorschlag ansehen', chat()!));
    expect(chat()!.querySelector('.wb-proposal')).not.toBeNull();
    await press(button('Neues Gespräch', chat()!));
    expect(chat()!.querySelector('.wb-talk-thread')).toBeNull();
    expect(chat()!.querySelector('.wb-proposal')).toBeNull();
  });

  it('does not interrupt what the person is doing on the canvas', async () => {
    const { button, press, chat, type, enter, answers, drawn } = await open();
    const line = () => button('Linie zeichnen') ?? button('Linie');
    answers(async () => said('Die Kasse.', { proposal: till }));
    await press(button('Whiteboard-Chat'));
    await press(line());
    await type('Was fehlt?');
    await enter();
    expect(chat()!.textContent).toContain('Die Kasse.');
    expect(drawn()).not.toContain(tillId);
    expect(button('Vorschlag ansehen', chat()!)!.disabled).toBe(true);
    expect(chat()!.textContent).toContain('Schließe zuerst ab');
    await press(line());
    await press(button('Vorschlag ansehen', chat()!));
    expect(drawn()).toContain(tillId);
  });

  it('gives the question back when it could not be answered', async () => {
    const { button, press, chat, field, answers } = await open();
    answers(() => Promise.reject(new Error('Die gewählte Codex CLI ist nicht verfügbar.')));
    await press(button('Whiteboard-Chat'));
    await press(button('Planen', chat()!));
    await press(button('Plan vorschlagen', chat()!));
    expect(chat()!.querySelector('[role="alert"]')!.textContent).toBe('Die gewählte Codex CLI ist nicht verfügbar.');
    expect(chat()!.querySelector('.wb-talk-thread')).toBeNull();
    expect(field().placeholder).toContain('Darf leer bleiben');
    expect(button('Plan vorschlagen', chat()!)!.disabled).toBe(false);
  });

  it('takes a conversation to another agent only on request', async () => {
    const { button, press, chat, type, enter, field, asked, answers } = await open();
    await press(button('Whiteboard-Chat'));
    await type('Was fehlt?');
    await enter();
    const settings = await workflowAgentSettings();
    window.studio.workflowAgentSettings = async () => ({ ...settings, recipient: { ...settings.recipient, key: 'second-key' } }) as unknown as Awaited<ReturnType<StudioAPI['workflowAgentSettings']>>;
    answers(() => Promise.reject(new Error(recipientChanged)));
    await type('Und die Kasse?');
    await enter();
    expect(field().value).toBe('Und die Kasse?');
    answers(async () => said('Hier.'));
    await vi.waitFor(() => expect(chat()!.querySelector('.wb-recipient [role="alert"]')).not.toBeNull());
    await enter();
    expect(asked).toHaveLength(2);
    await press(chat()!.querySelector<HTMLElement>('.wb-recipient [role="alert"] button'));
    await enter();
    expect(asked[2]).toMatchObject({ recipientKey: 'second-key', question: 'Und die Kasse?', history: [{ role: 'user', text: 'Was fehlt?' }, { role: 'assistant', text: 'Gut.' }] });
  });

  it('shows a new name for an inner whiteboard on its tile', async () => {
    const { button, press, chat, answers, ids, find, saved } = await open();
    answers(async () => said('Klarer so.', { proposal: [{ kind: 'update-node', id: ids.machine, base: { title: 'Automat' }, title: 'Fahrkartenautomat' }] }));
    await press(button('Whiteboard-Chat'));
    await press(button('Planen', chat()!));
    await press(button('Plan vorschlagen', chat()!));
    const tile = () => find(`[data-id="${ids.machine}"]`)!;
    expect(tile().textContent).toContain('Fahrkartenautomat');
    expect(tile().textContent).toContain('1 Element');
    expect(tile().querySelectorAll('.wb-sub-board-map .is-box')).toHaveLength(1);
    await press(button('Übernehmen · 1', chat()!));
    await vi.waitFor(() => expect(saved().find(node => node.id === ids.machine)!.title).toBe('Fahrkartenautomat'));
  });

  it('keeps a long proposal folded, but never what would go missing', async () => {
    const { button, press, chat, answers, saved } = await open();
    const long: WhiteboardChange[] = [...till, ...['Bon', 'Kunde', 'Lager'].map((title, i): WhiteboardChange => ({ kind: 'create-node', id: randomUUID(), title, x: 40 + i * 300, y: 500 }))];
    answers(async () => said('Viel Neues.', { proposal: long }));
    await press(button('Whiteboard-Chat'));
    await press(button('Planen', chat()!));
    await press(button('Plan vorschlagen', chat()!));
    const list = () => chat()!.querySelector<HTMLDetailsElement>('.wb-proposal-pick');
    expect(list()!.open).toBe(false);
    expect(list()!.querySelector('summary')!.textContent).toBe('Einzeln auswählen');
    expect(list()!.querySelectorAll('li')).toHaveLength(6);
    expect(button('Übernehmen · 6', chat()!)!.closest('details')).toBeNull();
    const town = saved().find(node => node.title === 'Stadt')!;
    answers(async () => said('Ohne Stadt.', { proposal: [...long, { kind: 'delete-node', id: town.id, expectedUpdatedAt: town.updatedAt }] }));
    await press(button('Plan vorschlagen', chat()!));
    expect(list()).toBeNull();
    expect(chat()!.querySelector('.wb-proposal')!.textContent).toContain('EntfernenStadt');
  });

  it('has one button for the open conversation, and it closes it again', async () => {
    const { find, press, chat, button } = await open();
    await press(button('Whiteboard-Chat'));
    expect(find('[data-wb-talk="plan"]')).toBeNull();
    expect(find('[data-wb-talk="ask"]')!.getAttribute('aria-expanded')).toBe('true');
    await press(find('[data-wb-talk="ask"]'));
    expect(chat()).toBeNull();
    expect(find('[data-wb-talk="plan"]')).toBeNull();
  });

  it('says what was left out, and that a proposal was not possible', async () => {
    const { button, press, chat, answers } = await open();
    answers(async () => said('Fast.', { proposalRefused: true, withheld: 2, left: 7, sources: [{ id: 'card:1', title: 'Automat bauen' }] }));
    await press(button('Whiteboard-Chat'));
    await press(button('Planen', chat()!));
    await press(button('Plan vorschlagen', chat()!));
    const text = chat()!.querySelector('.wb-talk-answer')!.textContent!;
    for (const part of ['Zugangsdaten aussieht: 2', 'zu viel für eine Frage ist: 7', 'Aus dem Projekt: Automat bauen', 'nichts vorbereitet']) expect(text).toContain(part);
  });

  it('moves beside the canvas, or steps aside where there is no room', async () => {
    const { button, press, chat, answers, find } = await open({ beside: false });
    answers(async () => said('So.', { proposal: till }));
    await press(button('Whiteboard-Chat'));
    await press(button('Planen', chat()!));
    await press(button('Plan vorschlagen', chat()!));
    await press(button('Auf der Fläche ansehen', chat()!));
    expect(chat()).toBeNull();
    // The decision goes along to the details beside the canvas.
    expect(find('.wb-inspector .wb-proposal')).not.toBeNull();
    await press(button('Verwerfen', find('.wb-inspector')!));
    expect(find('.wb-inspector')).toBeNull();
  });
});
