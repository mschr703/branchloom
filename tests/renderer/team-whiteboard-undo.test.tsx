// @vitest-environment jsdom
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NodeChangeset, type Edge, type Node } from '@xyflow/react';
import type { TeamWhiteboardAiInput } from '../../src/shared/team-whiteboard-ai';
import type { TeamWhiteboardOperation, TeamWhiteboardSnapshot, TeamWhiteboardWindowEvent } from '../../src/shared/team-whiteboard';
import type { WhiteboardChange } from '../../src/shared/whiteboard-changes';

type Flow = { nodes: Node[]; edges: Edge[]; onNodeClick(event: object, node: Node): void; onNodesChange(changes: NodeChangeset): void };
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
      React.useEffect(() => { props.onInit({ fitView: () => Promise.resolve(true), screenToFlowPosition: (point: unknown) => point,
        getNode: (id: string) => (flow.props as Flow).nodes.find(item => item.id === id) }); }, []);
      return <div className="fake-flow">{props.children}</div>;
    },
  };
});

import { TeamSharedWhiteboard } from '../../src/renderer/components/TeamSharedWhiteboard';
import { StudioStore } from '../../src/main/store';
import { applyTeamWhiteboardMutation, readTeamWhiteboard } from '../../src/main/team-whiteboard';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import { workflowAgentSettings } from './whiteboard-planner';

// The canvas is simulated. Everything it saves goes through the real rules of the team host.
let folder: string, store: StudioStore, projectId: string, me: string, other: string;
let host: HTMLDivElement, root: Root;
let waiting: Array<{ mutationId: string; operation: TeamWhiteboardOperation; state: string }>, sent: TeamWhiteboardOperation[];
let loses: 'nothing' | 'answer', older: boolean;
let emit: (payload: object) => Promise<void>;
const ask = vi.fn();
const board = (): TeamWhiteboardSnapshot => readTeamWhiteboard(store, { projectId, credential: me });
const send = (operation: TeamWhiteboardOperation, credential = other, mutationId: string = randomUUID()) =>
  applyTeamWhiteboardMutation(store, { credential, projectId, operation, mutationId });
const add = (title: string, x: number) => send({ kind: 'create-node', title, x, y: 0 }).node!;
const titles = () => board().nodes.map(item => item.title).sort();
const canvas = () => (flow.props as Flow).nodes.map(item => String(item.data.label)).sort();
const find = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const button = (name: string, within = '') => [...host.querySelectorAll<HTMLButtonElement>(within + ' button')]
  .find(item => item.getAttribute('aria-label') === name || item.textContent === name) ?? null;
const click = async (target: HTMLElement | null) => { if (!target) throw new Error('missing control'); await act(async () => target.click()); };
const press = async (key: string, shiftKey = false, target: Element = find('.team-shared-whiteboard')!) => {
  await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, shiftKey, bubbles: true, cancelable: true })); });
};
const choose = async (id: string) => { await act(async () => { const { nodes, onNodeClick } = flow.props as Flow; onNodeClick({}, nodes.find(item => item.id === id)!); }); };
const others = async (operation: TeamWhiteboardOperation) => {
  const { revision } = send(operation);
  await emit({ event: { type: 'revision', revision } });
};
const removeChosen = async () => { await click(button('Entfernen')); await click(button('Für alle löschen')); };
async function open(extra: object = {}) {
  await act(async () => root.render(<TeamSharedWhiteboard workspaceId="w" projectId={projectId} memberId="me" board={null} canEdit projectMembers={null} {...extra} />));
  await emit({ type: 'connected' });
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'branchloom-team-undo-'));
  store = new StudioStore(join(folder, 'test.sqlite'));
  projectId = store.createProject({ name: 'Automat', path: folder }).id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  [me, other] = ['Ada', 'Ben'].map(name => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor', projectId).secret, name).credential) as [string, string];
  waiting = []; sent = []; loses = 'nothing'; older = false; ask.mockReset();
  let listener: (event: TeamWhiteboardWindowEvent) => void = () => undefined, watchId = '';
  emit = async payload => { await act(async () => listener({ watchId, ...payload } as TeamWhiteboardWindowEvent)); };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    teamWhiteboard: async () => { const { changeSetsEnabled, ...rest } = board(); return older ? rest : { ...rest, changeSetsEnabled }; },
    mutateTeamWhiteboard: async ({ mutationId, operation }: { mutationId: string; operation: TeamWhiteboardOperation }) => {
      sent.push(operation);
      const entry = { mutationId, operation, state: 'uncertain' };
      waiting = [...waiting.filter(item => item.mutationId !== mutationId), entry];
      try {
        const result = send(operation, me, mutationId);
        if (loses === 'answer') throw new Error('Coordinator is unavailable.');
        waiting = waiting.filter(item => item.mutationId !== mutationId);
        return result;
      } catch (reason) { if (String(reason).includes('changed')) entry.state = 'conflict'; throw reason; }
    },
    workflowAgentSettings, discussTeamWhiteboardSelection: ask, pendingTeamWhiteboardMutations: async () => [...waiting],
    discardTeamWhiteboardMutation: async ({ mutationId }: { mutationId: string }) => { waiting = waiting.filter(item => item.mutationId !== mutationId); },
    listTeamPlanRequests: async () => [], setTeamWhiteboardSelection: async () => undefined, stopTeamWhiteboardWatch: async () => undefined,
    startTeamWhiteboardWatch: async (input: { watchId: string }) => { watchId = input.watchId; },
    onTeamWhiteboardEvent: (callback: typeof listener) => { listener = callback; return () => undefined; } });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); store.close(); rmSync(folder, { recursive: true, force: true }); });

describe('taking back own edits in the team view', () => {
  it('returns a removed box with its connection and removes it again', async () => {
    const price = add('Preis', 0), output = add('Ausgabe', 300);
    send({ kind: 'create-edge', sourceId: price.id, targetId: output.id, label: 'dann' });
    await open();
    expect(button('Rückgängig')?.disabled).toBe(true);
    await choose(output.id);
    const softened = vi.fn();
    find('.team-wb-inspector')!.animate = softened;
    await choose(price.id);
    expect(softened).toHaveBeenCalledOnce();
    await removeChosen();
    expect(titles()).toEqual(['Ausgabe']);
    // The canvas already shows a normal save. It is said once for screen readers and moves nothing.
    expect(find('.team-wb-notice')).toBeNull();
    expect(find('.sr-only[role="status"]')?.textContent).toContain('bestätigt');
    expect(button('Rückgängig')?.disabled).toBe(false);
    await press('z');
    expect(canvas()).toEqual(['Ausgabe', 'Preis']);
    expect(board().edges).toMatchObject([{ sourceId: price.id, targetId: output.id, label: 'dann' }]);
    // The box that returned is the one to go on with.
    expect(find<HTMLInputElement>('.team-wb-inspector input')?.value).toBe('Preis');
    expect(button('Rückgängig')?.disabled).toBe(true);
    await click(button('Wiederholen'));
    expect(canvas()).toEqual(['Ausgabe']);
    await press('z');
    expect(titles()).toEqual(['Ausgabe', 'Preis']);
    await press('y');
    await press('z');
    await press('z', true);
    expect(titles()).toEqual(['Ausgabe']);
    expect(waiting).toEqual([]);
  });

  it('keeps boxes and lines in view while a saved change arrives', async () => {
    const price = add('Preis', 0);
    await open();
    const size = { width: 160, height: 62 };
    await act(async () => (flow.props as Flow).onNodesChange(new NodeChangeset([{ id: price.id, type: 'dimensions', dimensions: size }])));
    await others({ kind: 'create-node', title: 'Ausgabe', x: 300, y: 0 });
    // The canvas hides a box, and every line at it, for as long as its size is unknown.
    expect((flow.props as Flow).nodes.map(item => [item.data.label, item.measured])).toEqual([['Preis', size], ['Ausgabe', undefined]]);
  });

  it('takes an applied proposal back as one step and says so', async () => {
    const price = add('Preis', 0), output = add('Ausgabe', 300);
    const changes: WhiteboardChange[] = [{ kind: 'update-node', id: price.id, base: { x: 0 }, x: 80 },
      { kind: 'create-node', id: randomUUID(), title: 'Rückgeld', x: 0, y: 300 }, { kind: 'delete-node', id: output.id, expectedUpdatedAt: output.updatedAt }];
    ask.mockImplementation(async (input: TeamWhiteboardAiInput) => ({ workspaceId: 'w', projectId, memberId: 'me', sourceFingerprint: 'f' + board().revision,
      sources: input.nodeIds.map(id => { const { revision, title, description, planState } = board().nodes.find(item => item.id === id)!; return { id, revision, title, description, planState }; }),
      connections: [], answer: 'So passt es.', citedNodeIds: [], provider: 'codex', model: 'Codex · Standard', proposal: changes }));
    await open();
    await click(find('.team-wb-select-all'));
    await act(async () => { const provider = find<HTMLSelectElement>('[data-team-wb-ai="provider"]')!; provider.value = 'codex'; provider.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => {
      const field = find<HTMLTextAreaElement>('[data-team-wb-ai="question"]')!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Sortier es um');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(find('[data-team-wb-ai="review"]'));
    await click(find('[data-team-wb-ai="confirm"]'));
    // While a proposal is open the canvas shows something that is not saved.
    expect(button('Rückgängig')?.disabled).toBe(true);
    await click(button('Übernehmen · 3', '.wb-proposal'));
    expect(titles()).toEqual(['Preis', 'Rückgeld']);
    expect(find('.team-wb-ai-discussion')?.textContent).toContain('Alle im Projekt sehen die Änderung. Rückgängig mit Strg+Z.');
    find('.team-wb-canvas')!.removeAttribute('data-gliding');
    await press('z');
    expect(sent.map(item => item.kind)).toEqual(['change-set', 'change-set']);
    expect(find('.team-wb-canvas')!.hasAttribute('data-gliding')).toBe(true);
    expect(titles()).toEqual(['Ausgabe', 'Preis']);
    expect(board().nodes.find(item => item.id === price.id)).toMatchObject({ x: 0 });
    expect(host.textContent).not.toContain('Übernommen.');
  });

  it('stops at the newer work of someone else without leaving anything behind', async () => {
    const price = add('Preis', 0), output = add('Ausgabe', 300);
    await open();
    await choose(output.id);
    await removeChosen();
    await choose(price.id);
    await removeChosen();
    await press('z');
    await others({ kind: 'update-node', id: price.id, expectedRevision: 0, title: 'Betrag' });
    await press('z', true);
    expect(titles()).toEqual(['Betrag']);
    // It floats over the top of the canvas and does not push it down.
    expect(find('.team-wb-heading > .team-wb-notice')?.textContent).toContain('inzwischen geändert');
    expect(button('Rückgängig')?.disabled).toBe(true);
    expect(button('Wiederholen')?.disabled).toBe(true);
    expect(waiting).toEqual([]);
    expect(sent).toHaveLength(3);
  });

  it('asks the host again when this window has not heard of the change yet', async () => {
    const price = add('Preis', 0);
    await open();
    await choose(price.id);
    await removeChosen();
    await press('z');
    send({ kind: 'update-node', id: price.id, expectedRevision: 0, title: 'Betrag' });
    await press('z', true);
    expect(sent).toHaveLength(3);
    expect(titles()).toEqual(['Betrag']);
    expect(canvas()).toEqual(['Betrag']);
    expect(find('.team-wb-notice')?.textContent).toContain('inzwischen geändert');
    expect(waiting).toEqual([]);
  });

  it('waits for the connection and hands an open answer to the waiting list', async () => {
    const price = add('Preis', 0);
    await open();
    await choose(price.id);
    await removeChosen();
    await emit({ type: 'error', message: 'Verbindung getrennt' });
    expect(button('Rückgängig')?.disabled).toBe(true);
    await press('z');
    expect(titles()).toEqual([]);
    await emit({ type: 'connected' });
    loses = 'answer';
    await press('z');
    expect(titles()).toEqual(['Preis']);
    expect(waiting).toHaveLength(1);
    expect(find('.team-wb-outbox')?.textContent).toContain('Gemeinsame Änderung · 1');
    // Nobody knows yet whether it was saved, so an earlier step must not go past it.
    expect(button('Rückgängig')?.disabled).toBe(true);
    expect(button('Wiederholen')?.disabled).toBe(true);
    loses = 'nothing';
    await click(button('Erneut senden', '.team-wb-outbox'));
    expect(waiting).toEqual([]);
    expect(titles()).toEqual(['Preis']);
  });

  it('is absent for readers and older hosts and leaves the keys in a text field alone', async () => {
    const price = add('Preis', 0);
    older = true;
    await open();
    expect(button('Rückgängig')).toBeNull();
    older = false;
    await emit({ event: { type: 'revision', revision: 9 } });
    expect(button('Rückgängig')).not.toBeNull();
    await choose(price.id);
    await removeChosen();
    await press('z');
    await press('y', false, find('.team-wb-inspector input')!);
    expect(titles()).toEqual(['Preis']);
    await open({ canEdit: false });
    expect(button('Rückgängig')).toBeNull();
  });
});
