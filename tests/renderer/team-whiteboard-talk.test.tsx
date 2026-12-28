// @vitest-environment jsdom
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Edge, Node, NodeProps } from '@xyflow/react';

type Flow = { nodes: Node[]; edges: Edge[]; nodeTypes: Record<string, React.ComponentType<NodeProps>>; onNodeClick(event: object, node: Node): void; onSelectionChange(chosen: { nodes: Node[] }): void };
const flow = vi.hoisted(() => ({ props: null as unknown }));
vi.mock('@xyflow/react', async importOriginal => {
  const React = await import('react');
  const { NodeChangeset, useNodesState } = await importOriginal<typeof import('@xyflow/react')>();
  return {
    NodeChangeset, useNodesState, Handle: () => null, Background: () => null, Controls: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' }, MarkerType: { ArrowClosed: 'arrow' }, SelectionMode: { Partial: 'partial' },
    useNodesStore: () => '', useViewportStore: () => '',
    ReactFlow: (props: Flow & { children: React.ReactNode; onInit: (api: unknown) => void }) => {
      flow.props = props;
      React.useEffect(() => { props.onInit({ fitView: async () => true, screenToFlowPosition: (point: unknown) => point, flowToScreenPosition: (point: unknown) => point, setViewport: async () => true,
        getViewport: () => ({ x: 0, y: 0, zoom: 1 }), setCenter: async () => true, getZoom: () => 1, getInternalNode: () => ({ measured: { width: 220, height: 90 } }),
        getNode: (id: string) => (flow.props as Flow).nodes.find(item => item.id === id) }); }, []);
      return <div className="react-flow">{props.nodes.map(node => { const Box = props.nodeTypes[node.type ?? ''];
        return <div key={node.id} data-id={node.id} className={'react-flow__node ' + (node.className ?? '')}>{Box && <Box {...node as unknown as NodeProps} />}</div>; })}{props.children}</div>;
    },
  };
});

import { StudioStore } from '../../src/main/store';
import { applyTeamWhiteboardMutation, readTeamWhiteboard } from '../../src/main/team-whiteboard';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import { CardChatLayout } from '../../src/renderer/components/useChatPlacement';
import { TeamSharedWhiteboard } from '../../src/renderer/components/TeamSharedWhiteboard';
import { useWhiteboardChatHost, WhiteboardChat } from '../../src/renderer/components/WhiteboardChat';
import { recipientChanged } from '../../src/shared/project-chat';
import type { TeamWhiteboardOperation, TeamWhiteboardSnapshot, TeamWhiteboardWindowEvent } from '../../src/shared/team-whiteboard';
import { whiteboardManagerChanged, type WhiteboardManagerState } from '../../src/shared/team-whiteboard-ai';
import type { StudioAPI } from '../../src/shared/types';
import type { WhiteboardChange } from '../../src/shared/whiteboard-changes';
import type { TeamWhiteboardTalkInput, WhiteboardTalkReply } from '../../src/shared/whiteboard-talk';

const said = (answer: string, extra: Partial<WhiteboardTalkReply> = {}): WhiteboardTalkReply => ({ answer, cited: [], sources: [], proposal: [], withheld: 0, left: 0, ...extra });
const manager: WhiteboardManagerState = { manager: { name: 'Projektleitung', kind: 'codex', model: 'team-model', effort: null, key: 'manager-key' } };
const planner = (key = 'planner-key', name = 'Planer') => ({ recipient: { key, name, kind: 'claude', model: 'plan-model', effort: null } }) as unknown as Awaited<ReturnType<StudioAPI['workflowAgentSettings']>>;

/** The canvas and the agent are simulated. Everything that is saved goes through the real rules of the team host. */
async function open({ managed = true, extra = {}, shown = (board: TeamWhiteboardSnapshot) => board }: { managed?: boolean; extra?: object; shown?: (board: TeamWhiteboardSnapshot) => TeamWhiteboardSnapshot } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-talk-view-')), store = new StudioStore(join(root, 'test.sqlite'));
  const projectId = store.createProject({ name: 'Beispielprojekt', path: root }).id;
  const { credential: owner, workspaceId } = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  const [me, other] = ['Ada', 'Ben'].map(name => acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, owner, workspaceId, 'editor', projectId).secret, name).credential) as [string, string];
  const board = (): TeamWhiteboardSnapshot => readTeamWhiteboard(store, { projectId, credential: me, levels: true });
  const send = (operation: TeamWhiteboardOperation, credential = other, mutationId: string = randomUUID()) => applyTeamWhiteboardMutation(store, { credential, projectId, operation, mutationId });
  const add = (title: string, more: object = {}) => send({ kind: 'create-node', title, x: 0, y: 0, ...more }).node!.id;
  const ids = { town: add('Stadt'), machine: add('Automat', { x: 600, subBoard: true }), slot: '' };
  ids.slot = add('Einwurf', { boardId: ids.machine });
  let waiting: Array<{ mutationId: string; operation: TeamWhiteboardOperation; state: string }> = [];
  const sent: TeamWhiteboardOperation[] = [], asked: TeamWhiteboardTalkInput[] = [], lost = { now: false };
  let answer = (_input: TeamWhiteboardTalkInput): Promise<WhiteboardTalkReply> => Promise.resolve(said('Gut.'));
  const whiteboardManager = vi.fn(async () => managed ? manager : { manager: null, missing: 'none' } as unknown as WhiteboardManagerState), workflowAgentSettings = vi.fn(async (_use: string) => planner());
  let listener: (event: TeamWhiteboardWindowEvent) => void = () => undefined, watchId = '';
  const emit = (payload: object) => act(async () => { listener({ watchId, ...payload } as TeamWhiteboardWindowEvent); });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { whiteboardManager, workflowAgentSettings, teamWhiteboard: async () => shown(board()), teamBoard: async () => null,
    discussTeamWhiteboardLevel: (input: TeamWhiteboardTalkInput) => { asked.push(input); return answer(input); },
    mutateTeamWhiteboard: async ({ mutationId, operation }: { mutationId: string; operation: TeamWhiteboardOperation }) => {
      sent.push(operation);
      const entry = { mutationId, operation, state: 'uncertain' };
      waiting = [...waiting.filter(item => item.mutationId !== mutationId), entry];
      if (lost.now) throw new Error('Coordinator is unavailable.');
      const result = send(operation, me, mutationId);
      waiting = waiting.filter(item => item !== entry);
      return result;
    },
    pendingTeamWhiteboardMutations: async () => [...waiting], discardTeamWhiteboardMutation: async () => undefined,
    listTeamPlanRequests: async () => [], setTeamWhiteboardSelection: async () => undefined, stopTeamWhiteboardWatch: async () => undefined,
    startTeamWhiteboardWatch: async (input: { watchId: string }) => { watchId = input.watchId; },
    onTeamWhiteboardEvent: (callback: typeof listener) => { listener = callback; return () => undefined; } });
  function App({ page, memberId }: { page: string; memberId: string }) {
    const [visible, setVisible] = useState(false);
    const chat = useWhiteboardChatHost(projectId, visible, () => { setVisible(true); return true; }, () => setVisible(false));
    return <WhiteboardChat.Provider value={chat.bridge}><CardChatLayout.Provider value={beside}>
      {page === 'whiteboard' && <TeamSharedWhiteboard workspaceId="w" projectId={projectId} memberId={memberId} board={null} canEdit projectMembers={null} {...extra} />}</CardChatLayout.Provider>
      <dialog open className="project-chat-layer side"><div ref={chat.setSlot} /></dialog></WhiteboardChat.Provider>;
  }
  const beside = { shareFocus: true }, host = document.createElement('div'); document.body.append(host);
  const view = createRoot(host);
  onTestFinished(async () => { await act(async () => view.unmount()); host.remove(); vi.unstubAllGlobals(); store.close(); rmSync(root, { recursive: true, force: true }); });
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
  const show = async (page = 'whiteboard', memberId = 'me') => { await act(async () => { view.render(<App page={page} memberId={memberId} />); }); if (page === 'whiteboard') await emit({ type: 'connected' }); };
  await show();
  await vi.waitFor(() => expect(find('.react-flow__node')).not.toBeNull());
  const button = (name: string, within: Element = host) => [...within.querySelectorAll<HTMLButtonElement>('button')].find(item => [item.textContent?.trim(), item.getAttribute('aria-label')].includes(name));
  const press = (target: HTMLElement | null | undefined) => act(async () => { target!.click(); });
  const chat = () => find('.wb-chat-private');
  const field = () => chat()!.querySelector('textarea')!;
  const type = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  const say = async (value: string) => { await type(value); await act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); }); };
  const props = () => flow.props as Flow;
  return { projectId, ids, asked, sent, lost, board, send, show, emit, find, button, press, chat, field, type, say, whiteboardManager, workflowAgentSettings,
    answers: (next: typeof answer) => { answer = next; }, drawn: () => props().nodes.map(node => node.id), titles: () => board().nodes.map(node => node.title),
    choose: (...chosen: string[]) => act(async () => { props().onSelectionChange({ nodes: props().nodes.filter(node => chosen.includes(node.id)) }); }),
    path: () => find('.wb-path')?.textContent ?? null };
}
/** A new whiteboard with two boxes in it, as Main prepares it. */
const plan = () => {
  const id = randomUUID();
  return { id, changes: [{ kind: 'create-node', id, title: 'Kasse', x: 40, y: 300, subBoard: true }, { kind: 'create-node', id: randomUUID(), title: 'Zahlung', x: 40, y: 40, boardId: id },
    { kind: 'create-node', id: randomUUID(), title: 'Beleg', x: 340, y: 40, boardId: id }] satisfies WhiteboardChange[] };
};

describe('talking with an agent about the shared whiteboard', () => {
  it('switches modes with the same member, canvas selection, question and history without sharing anything', async () => {
    const { ids, choose, button, press, chat, asked, sent, find, type, field, say, show } = await open();
    expect(find('.wb-talk-buttons')!.querySelectorAll('button')).toHaveLength(1);
    await choose(ids.town, ids.machine);
    await press(button('Whiteboard-Chat'));
    expect(button('Besprechen', chat()!)!.getAttribute('aria-pressed')).toBe('true');
    expect(chat()!.querySelector('.wb-source-scope')!.textContent).toContain('gemeinsamen Boxen');
    await say('Wo fehlt etwas?');
    expect(asked[0]).not.toHaveProperty('plan');
    await type('Kasse prüfen');
    await press(button('Planen', chat()!));
    expect(asked).toHaveLength(1);
    expect(find('.team-wb-inspector')).not.toBeNull();
    expect(field().value).toBe('Kasse prüfen');
    expect(chat()!.querySelector('.wb-talk-hint')!.textContent).toContain('offener Kanban-Karten');
    expect(chat()!.querySelector('.wb-source-scope')!.textContent).toContain('letzten drei Fragen');
    await press(button('Plan vorschlagen', chat()!));
    expect(asked[1]).toMatchObject({ managerKey: 'manager-key', expectedMemberId: 'me', question: 'Kasse prüfen', plan: true,
      history: [{ role: 'user', text: 'Wo fehlt etwas?' }, { role: 'assistant', text: 'Gut.' }] });
    await press(button('Besprechen', chat()!));
    await say('Und jetzt?');
    expect(asked[2]).not.toHaveProperty('plan');
    expect(asked[2]?.history).toHaveLength(4);
    await press(button('Planen', chat()!));
    await type('Privater Wunsch');
    await press(button('Gespräch schließen'));
    await press(button('Whiteboard-Chat'));
    expect(button('Planen', chat()!)!.getAttribute('aria-pressed')).toBe('true');
    expect(field().value).toBe('Privater Wunsch');
    await show('board');
    await show('whiteboard', 'other');
    await press(button('Whiteboard-Chat'));
    expect(button('Besprechen', chat()!)!.getAttribute('aria-pressed')).toBe('true');
    expect(field().value).toBe('');
    expect(chat()!.textContent).not.toContain('Kasse prüfen');
    expect(asked).toHaveLength(3);
    expect(sent).toEqual([]);
  });

  it('asks the manager of the project, saves the whole plan in one step and takes it back in one step', async () => {
    const { projectId, button, press, chat, asked, answers, find, drawn, sent, titles, whiteboardManager, workflowAgentSettings } = await open(), till = plan();
    answers(async () => said('Es fehlt die Kasse.', { proposal: till.changes }));
    await press(button('Whiteboard-Chat'));
    await press(button('Planen', chat()!));
    // Nothing is sent before the member has seen who answers.
    expect(asked).toEqual([]);
    expect(whiteboardManager).toHaveBeenCalledWith({ workspaceId: 'w', projectId, memberId: 'me' });
    expect(workflowAgentSettings).not.toHaveBeenCalled();
    expect(chat()!.querySelector('.wb-recipient')!.textContent).toMatch(/Empfänger · Projektleitung.*team-model/);
    expect(chat()!.textContent).toContain('Das Gespräch siehst nur du');
    await press(button('Plan vorschlagen', chat()!));
    expect(asked).toEqual([{ workspaceId: 'w', projectId, expectedMemberId: 'me', boardId: null, question: '', plan: true, history: [], managerKey: 'manager-key' }]);
    // The canvas shows it at once, the tile already with what will be inside.
    expect(drawn()).toContain(till.id);
    const tile = find(`[data-id="${till.id}"]`)!;
    expect(tile.classList).toContain('team-wb-sub-board');
    expect(tile.querySelectorAll('.wb-sub-board-map .is-box')).toHaveLength(2);
    expect(tile.textContent).toContain('2 Elemente');
    expect(find('.team-wb-inspector')).toBeNull();
    expect(chat()!.querySelector('.wb-proposal')!.textContent).toContain('Bleibt ein Entwurf');
    expect(sent).toEqual([]);
    await act(async () => { button('Übernehmen · 3', chat()!)!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); });
    await press(button('Übernehmen · 3', chat()!));
    await vi.waitFor(() => expect(chat()!.querySelector('.wb-proposal')).toBeNull());
    expect(sent).toEqual([{ kind: 'change-set', changes: till.changes }]);
    expect(titles()).toEqual(['Stadt', 'Automat', 'Einwurf', 'Kasse', 'Zahlung', 'Beleg']);
    expect(chat()!.querySelector('.wb-talk-thread')!.textContent).toContain('Alle im Projekt sehen die Änderung.');
    // Once is enough.
    expect(find('.team-shared-whiteboard')!.textContent).not.toContain('Alle im Projekt sehen die Änderung.');
    // The keys work right away, without a click on the canvas first.
    const key = (name: string) => act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: name, ctrlKey: true, bubbles: true, cancelable: true })); });
    await key('z');
    await vi.waitFor(() => expect(titles()).toEqual(['Stadt', 'Automat', 'Einwurf']));
    await vi.waitFor(() => expect(chat()!.querySelector('.wb-talk-thread')!.textContent).not.toContain('Alle im Projekt sehen die Änderung.'));
    await key('y');
    await vi.waitFor(() => expect(titles()).toHaveLength(6));
    await vi.waitFor(() => expect(chat()!.querySelector('.wb-talk-thread')!.textContent).toContain('Alle im Projekt sehen die Änderung.'));
  });

  it('asks the own agent without a manager, and takes a conversation to another one only on request', async () => {
    const { button, press, chat, say, field, asked, answers, workflowAgentSettings } = await open({ managed: false });
    await press(button('Whiteboard-Chat'));
    expect(workflowAgentSettings).toHaveBeenCalledWith('private');
    await say('Was fehlt?');
    expect(asked.at(-1)).toMatchObject({ question: 'Was fehlt?', recipientKey: 'planner-key' });
    expect(asked.at(-1)).not.toHaveProperty('managerKey');
    for (const [message, key, name] of [[recipientChanged, 'second-key', 'Zweiter'], [whiteboardManagerChanged, 'third-key', 'Dritter']] as const) {
      workflowAgentSettings.mockResolvedValue(planner(key, name));
      answers(async () => { throw new Error(message); });
      await say('Und die Kasse?');
      expect(field().value).toBe('Und die Kasse?');
      expect(chat()!.querySelector('[role="alert"]')).not.toBeNull();
      expect(chat()!.querySelector('.wb-recipient')!.textContent).toContain(name);
      const before = asked.length;
      answers(async () => said('Hier.'));
      await say('Und die Kasse?');
      expect(asked).toHaveLength(before);
      await press(chat()!.querySelector<HTMLElement>('.wb-recipient .text-button'));
      await say('Und die Kasse?');
      expect(asked.at(-1)).toMatchObject({ recipientKey: key, question: 'Und die Kasse?' });
      expect(asked.at(-1)!.history![0]).toEqual({ role: 'user', text: 'Was fehlt?' });
    }
  });

  it('keeps the proposal with its whiteboard and leaves a selection of several boxes alone', async () => {
    const { ids, button, press, chat, say, asked, answers, drawn, find, choose, path } = await open(), till = plan();
    await press(button('Whiteboard-Chat'));
    await choose(ids.town, ids.machine);
    answers(async () => said('So vielleicht.', { proposal: till.changes }));
    await say('Was fehlt?');
    expect(drawn()).not.toContain(till.id);
    expect(find('.team-wb-inspector')).not.toBeNull();
    await press(button('Vorschlag ansehen', chat()!));
    expect(drawn()).toContain(till.id);
    expect(find('.team-wb-inspector')).toBeNull();
    // A click on the canvas changes nothing while it is compared.
    await act(async () => { (flow.props as Flow).onNodeClick({ detail: 2, target: null }, { id: ids.machine } as Node); });
    expect(path()).toBeNull();
    await press(button('Verwerfen', chat()!));
    await act(async () => { (flow.props as Flow).onNodeClick({ detail: 2, target: null }, { id: ids.machine } as Node); });
    expect(path()).toContain('Automat');
    expect(button('Vorschlag ansehen', chat()!)).toBeUndefined();
    const coin = randomUUID();
    answers(async () => said('Hier fehlt die Münze.', { proposal: [{ kind: 'create-node', id: coin, title: 'Münze', x: 400, y: 0, boardId: ids.machine }] }));
    await say('Und hier?');
    expect(asked.at(-1)).toMatchObject({ boardId: ids.machine, question: 'Und hier?' });
    expect(drawn()).toEqual([ids.slot, coin]);
    // Leaving the level does not lose it.
    await press(find('.wb-path button'));
    expect(path()).toBeNull();
    expect(drawn()).toEqual([ids.town, ids.machine]);
    await press(button('Vorschlag ansehen', chat()!));
    await vi.waitFor(() => expect(drawn()).toEqual([ids.slot, coin]));
  });

  it('keeps the answer for a member who closed the conversation or left the page', async () => {
    const { button, press, chat, say, answers, show, find, drawn } = await open(), till = plan();
    let finish = (_reply: WhiteboardTalkReply) => {};
    answers(() => new Promise(resolve => { finish = resolve; }));
    await press(button('Whiteboard-Chat'));
    await say('Was fehlt?');
    await press(button('Gespräch schließen'));
    await show('board');
    await act(async () => finish(said('Die Kasse.', { proposal: till.changes })));
    await show();
    await vi.waitFor(() => expect(button('Antwort ansehen')).toBeDefined());
    await press(button('Antwort ansehen'));
    expect(chat()!.textContent).toContain('Die Kasse.');
    await press(button('Vorschlag ansehen', chat()!));
    expect(drawn()).toContain(till.id);
    // Without the conversation the proposal is decided beside the canvas.
    await press(button('Gespräch schließen'));
    await press(button('Verwerfen', find('.team-wb-inspector')!));
    expect(drawn()).not.toContain(till.id);
    await press(button('Whiteboard-Chat'));
    expect(button('Vorschlag ansehen', chat()!)).toBeUndefined();
    // Another account on the same computer sees nothing of it.
    await show('board');
    await show('whiteboard', 'other');
    await press(await vi.waitFor(() => { const found = button('Whiteboard-Chat'); expect(found).toBeDefined(); return found; }));
    expect(chat()!.textContent).not.toContain('Die Kasse.');
  });

  it('asks and saves nothing without a connection, and says when a change has not arrived', async () => {
    const { button, press, chat, say, type, emit, answers, asked, sent, lost, find } = await open(), till = plan();
    answers(async () => said('So.', { proposal: till.changes }));
    await press(button('Whiteboard-Chat'));
    await say('Was fehlt?');
    await emit({ type: 'error', message: 'offline' });
    expect(button('Übernehmen · 3', chat()!)!.disabled).toBe(true);
    await type('Und jetzt?');
    expect(button('Senden', chat()!)!.disabled).toBe(true);
    expect(asked).toHaveLength(1);
    await emit({ type: 'connected' });
    lost.now = true;
    await press(button('Übernehmen · 3', chat()!));
    await vi.waitFor(() => expect(find('.team-wb-outbox')).not.toBeNull());
    expect(sent).toHaveLength(1);
    expect(chat()!.querySelector('.wb-proposal')).toBeNull();
    expect(chat()!.querySelector('.wb-talk-thread')!.textContent).not.toContain('Übernommen');
  });

  it('does not send new whiteboards again to a host that does not know them as part of a change', async () => {
    let older = false;
    const { button, press, chat, say, answers, lost, emit, find, board } = await open({ shown: ({ boardSetsEnabled, ...rest }) => older ? rest : { ...rest, boardSetsEnabled } });
    answers(async () => said('So.', { proposal: plan().changes }));
    await press(button('Whiteboard-Chat'));
    await say('Was fehlt?');
    lost.now = true;
    await press(button('Übernehmen · 3', chat()!));
    await vi.waitFor(() => expect(find('.team-wb-outbox')).not.toBeNull());
    expect(button('Erneut senden')!.disabled).toBe(false);
    older = true;
    await emit({ event: { type: 'revision', revision: board().revision } });
    await vi.waitFor(() => expect(find('.team-wb-outbox')!.textContent).toContain('Der Team-Server kennt diese Änderung noch nicht.'));
    expect(button('Erneut senden')!.disabled).toBe(true);
  });

  it('answers somebody who only reads', async () => {
    const { ids, button, press, chat, say, answers, asked, find } = await open({ extra: { canEdit: false } });
    answers(async () => said('In der Stadt.', { cited: [{ id: ids.slot, title: 'Einwurf' }], withheld: 1 }));
    await press(button('Whiteboard-Chat'));
    await say('Wo steht er?');
    expect(asked).toHaveLength(1);
    expect(chat()!.textContent).toContain('nur auf diesem Gerät liegt: 1');
    // A box the answer refers to opens, on whatever level it lies.
    await press(button('Einwurf', chat()!));
    await vi.waitFor(() => expect(find('.wb-path')!.textContent).toContain('Automat'));
  });
});
