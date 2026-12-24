// @vitest-environment jsdom
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NodeChangeset, type Edge, type Node } from '@xyflow/react';
import type { TeamWhiteboardMove, TeamWhiteboardNode, TeamWhiteboardOperation, TeamWhiteboardSnapshot, TeamWhiteboardWindowEvent } from '../../src/shared/team-whiteboard';

type Flow = { nodes: Node[]; edges: Edge[]; onNodeClick(event: object, node: Node): void; onNodesChange(changes: NodeChangeset): void; onSelectionChange(chosen: { nodes: Node[] }): void;
  onNodeDragStart(event: object, node: Node, dragged: Node[]): void; onNodeDragStop(event: object, node: Node, dragged: Node[]): void };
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
      React.useEffect(() => { props.onInit({ fitView: async () => true, screenToFlowPosition: (point: unknown) => point, flowToScreenPosition: (point: unknown) => point,
        setCenter: async () => true, getZoom: () => 1, getNode: (id: string) => (flow.props as Flow).nodes.find(item => item.id === id) }); }, []);
      return <div className="react-flow">{props.children}</div>;
    },
  };
});

import { TeamSharedWhiteboard } from '../../src/renderer/components/TeamSharedWhiteboard';
import { StudioStore } from '../../src/main/store';
import { applyTeamWhiteboardMutation, readTeamWhiteboard } from '../../src/main/team-whiteboard';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';

// The canvas is simulated. Everything both people save goes through the real rules of the team host.
let folder: string, store: StudioStore, projectId: string, me: string, other: string;
let host: HTMLDivElement, root: Root;
let waiting: Array<{ mutationId: string; operation: TeamWhiteboardOperation; state: string }>, sent: TeamWhiteboardOperation[];
/** A request gets lost on its way. The host can still be read. */
let lost: boolean;
/** What the other person does while a request is on its way to the host. */
let meanwhile: () => void;
let emit: (payload: object) => Promise<void>, say: (payload: object) => void;
const board = (): TeamWhiteboardSnapshot => readTeamWhiteboard(store, { projectId, credential: me, levels: true });
const send = (operation: TeamWhiteboardOperation, credential = other, mutationId: string = randomUUID()) =>
  applyTeamWhiteboardMutation(store, { credential, projectId, operation, mutationId });
const add = (title: string, x = 0, y = 0) => send({ kind: 'create-node', title, x, y }).node!;
const saved = (id: string) => board().nodes.find(node => node.id === id)!;
const shown = (id: string) => (flow.props as Flow).nodes.find(node => node.id === id)!;
const find = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const button = (name: string, within = '') => [...host.querySelectorAll<HTMLButtonElement>(within + ' button')]
  .find(item => item.getAttribute('aria-label') === name || item.textContent?.trim() === name) ?? null;
const click = async (target: HTMLElement | null) => { if (!target) throw new Error('missing control'); await act(async () => target.click()); };
const notice = () => find('.team-wb-notice')?.textContent;
const pick = async (id: string) => { await act(async () => { (flow.props as Flow).onNodeClick({}, shown(id)); }); };
async function drag(id: string, x: number, y: number) {
  await act(async () => { const node = shown(id); (flow.props as Flow).onNodeDragStart({}, node, [node]); });
  await act(async () => (flow.props as Flow).onNodesChange(new NodeChangeset([{ id, type: 'position', position: { x, y }, dragging: true }])));
  await act(async () => { const node = { ...shown(id), position: { x, y } }; (flow.props as Flow).onNodeDragStop({ clientX: x, clientY: y }, node, [node]); });
}
/** The other person puts the box somewhere else. */
const push = (id: string, x: number, y: number): TeamWhiteboardMove => {
  const { revision, title: _title, ...now } = saved(id);
  send({ kind: 'update-node', id, expectedRevision: revision, x, y, base: { x: now.x, y: now.y } });
  return { nodeId: id, memberId: 'ben', displayName: 'Ben', x, y };
};
const told = (moved?: TeamWhiteboardMove) => emit({ event: { type: 'revision', revision: board().revision, ...(moved && { moved }) } });
const requests = async (count: number) => { await act(async () => { await vi.waitFor(() => expect(sent).toHaveLength(count)); }); };
async function type(selector: string, value: string) {
  const field = find<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function open() {
  await act(async () => root.render(<TeamSharedWhiteboard workspaceId="w" projectId={projectId} memberId="me" board={null} canEdit projectMembers={null} />));
  await emit({ type: 'connected' });
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'branchloom-team-together-'));
  store = new StudioStore(join(folder, 'test.sqlite'));
  projectId = store.createProject({ name: 'Beispielprojekt', path: folder }).id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  [me, other] = ['Ada', 'Ben'].map(name => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor', projectId).secret, name).credential) as [string, string];
  waiting = []; sent = []; lost = false; meanwhile = () => undefined;
  let listener: (event: TeamWhiteboardWindowEvent) => void = () => undefined, watchId = '';
  say = payload => listener({ watchId, ...payload } as TeamWhiteboardWindowEvent);
  emit = async payload => { await act(async () => say(payload)); };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    teamWhiteboard: async () => board(),
    mutateTeamWhiteboard: async ({ mutationId, operation }: { mutationId: string; operation: TeamWhiteboardOperation }) => {
      sent.push(operation); meanwhile(); meanwhile = () => undefined;
      const entry = { mutationId, operation, state: 'uncertain' };
      waiting = [...waiting.filter(item => item.mutationId !== mutationId), entry];
      if (lost) throw new Error('Coordinator is unavailable.');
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
afterEach(() => { vi.useRealTimers(); act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); store.close(); rmSync(folder, { recursive: true, force: true }); });

describe('two people at the same shared whiteboard', () => {
  it('takes over the newer place before anything is sent, and says who was faster', async () => {
    const box = add('Versand');
    await open();
    await drag(box.id, 300, 200);
    expect(shown(box.id).position).toEqual({ x: 300, y: 200 });
    await told(push(box.id, 40, 500));
    expect(shown(box.id).position).toEqual({ x: 40, y: 500 });
    expect(notice()).toBe('Ben hat die Box gerade verschoben.');
    // The box can be moved again at once, and only that is sent.
    await drag(box.id, 600, 10);
    expect(notice()).toBeUndefined();
    await requests(1);
    expect(saved(box.id)).toMatchObject({ x: 600, y: 10 });
    expect(find('.team-wb-outbox, .team-wb-error')).toBeNull();
  });

  it('leaves nothing to solve when the host refuses a move, and the box stays selected', async () => {
    const box = add('Versand');
    await open();
    await drag(box.id, 300, 200);
    let moved!: TeamWhiteboardMove;
    meanwhile = () => { moved = push(box.id, 40, 500); };
    // Not even for a moment: the list would push the canvas down and up again.
    let go!: () => void;
    const gate = new Promise<void>(resolve => { go = resolve; }), { discardTeamWhiteboardMutation } = window.studio;
    window.studio.discardTeamWhiteboardMutation = vi.fn(async input => { await gate; return discardTeamWhiteboardMutation(input); });
    await requests(1);
    await vi.waitFor(() => expect(window.studio.discardTeamWhiteboardMutation).toHaveBeenCalled());
    await act(async () => undefined);
    expect(waiting).toMatchObject([{ state: 'conflict' }]);
    expect(find('.team-wb-outbox, .team-wb-error, .team-wb-status-dot.is-conflict')).toBeNull();
    await act(async () => go());
    await vi.waitFor(() => expect(notice()).toBe('Die Box wurde gerade verschoben.'));
    expect(waiting).toEqual([]);
    expect(find('.team-wb-outbox, .team-wb-error, .team-wb-unsaved')).toBeNull();
    expect(shown(box.id)).toMatchObject({ position: { x: 40, y: 500 }, draggable: true });
    expect(find<HTMLInputElement>('.team-wb-inspector input')?.value).toBe('Versand');
    // The message about the move can take longer than the refusal.
    await told(moved);
    expect(notice()).toBe('Ben hat die Box gerade verschoben.');
    expect(sent).toHaveLength(1);
  });

  it('only names a person who really put the box where it lies now', async () => {
    const box = add('Versand');
    await open();
    await drag(box.id, 300, 200);
    const early = push(box.id, 40, 500);
    push(box.id, 80, 700);
    await told(early);
    expect(shown(box.id).position).toEqual({ x: 80, y: 700 });
    expect(notice()).toBe('Die Box wurde gerade verschoben.');
    await drag(box.id, 300, 200);
    await told({ ...push(box.id, 10, 10), memberId: 'me', displayName: 'Ada' });
    expect(notice()).toBe('Die Box wurde gerade verschoben.');
  });

  it('says nothing about moves of others when nothing was moved here', async () => {
    const box = add('Versand');
    await open();
    await pick(box.id);
    await told(push(box.id, 40, 500));
    expect(shown(box.id).position).toEqual({ x: 40, y: 500 });
    expect(notice()).toBeUndefined();
    await drag(box.id, 300, 200);
    // Something else arrives before the own move is saved.
    await told();
    expect(shown(box.id).position).toEqual({ x: 300, y: 200 });
    expect(notice()).toBeUndefined();
    await requests(1);
    await told();
    expect(saved(box.id)).toMatchObject({ x: 300, y: 200 });
    expect(notice()).toBeUndefined();
  });

  it('takes the message away again after a short while', async () => {
    const box = add('Versand');
    await open();
    await drag(box.id, 300, 200);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await told(push(box.id, 40, 500));
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(notice()).toBe('Ben hat die Box gerade verschoben.');
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(notice()).toBeUndefined();
  });

  it('saves the text that was written while someone else moved the box', async () => {
    const box = add('Versand');
    await open();
    await drag(box.id, 300, 200);
    await type('.team-wb-inspector form textarea', 'Mit Sendungsnummer');
    meanwhile = () => { push(box.id, 40, 500); };
    await requests(1);
    expect(sent[0]).toMatchObject({ x: 300, y: 200, description: 'Mit Sendungsnummer' });
    await requests(2);
    expect(sent[1]).toMatchObject({ description: 'Mit Sendungsnummer', base: { description: '' } });
    expect(sent[1]).not.toHaveProperty('x');
    expect(saved(box.id)).toMatchObject({ x: 40, y: 500, description: 'Mit Sendungsnummer' });
    expect(notice()).toBe('Die Box wurde gerade verschoben.');
    expect(find('.team-wb-outbox')).toBeNull();
  });

  it('keeps a real conflict in the text visible, with the own version and without technical words', async () => {
    const box = add('Versand');
    await open();
    await act(async () => (flow.props as Flow).onSelectionChange({ nodes: [shown(box.id)] }));
    await told();
    expect(shown(box.id).selected).toBe(true);
    await drag(box.id, 300, 200);
    await type('.team-wb-inspector form textarea', 'Mit Sendungsnummer');
    meanwhile = () => { push(box.id, 40, 500); send({ kind: 'update-node', id: box.id, expectedRevision: saved(box.id).revision, description: 'Nur per Post' }); };
    await requests(1);
    await vi.waitFor(() => expect(find('.team-wb-outbox')).not.toBeNull());
    expect(saved(box.id)).toMatchObject({ x: 40, y: 500, description: 'Nur per Post' });
    expect(sent).toHaveLength(1);
    // One place says what happened, and no empty details stay open beside it.
    expect(find('.team-wb-error')).toBeNull();
    expect(find('[role=alert]')!.className).toBe('sr-only');
    expect(find('.team-wb-inspector')).toBeNull();
    expect(shown(box.id).selected).toBe(false);
    expect(find('.team-wb-outbox strong')!.textContent).toBe('Box ändern: Versand');
    expect(find('.team-wb-outbox-state')!.textContent).toBe('Inzwischen anders geändert');
    expect(find<HTMLTextAreaElement>('.team-wb-outbox-review textarea')!.value).toBe('Mit Sendungsnummer');
    expect(button('Noch einmal versuchen', '.team-wb-outbox')).not.toBeNull();
    expect(host.textContent).not.toMatch(/Host|Original-ID|Warteliste|[0-9a-f]{8}/);
    await click(button('Verwerfen…', '.team-wb-outbox'));
    await click(button('Endgültig verwerfen', '.team-wb-outbox'));
    expect(waiting).toEqual([]);
    expect(find('.team-wb-outbox, .team-wb-error, [role=alert]')).toBeNull();
  });

  const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it('keeps the canvas still for a change that is only just on its way, and lists it once it has waited a few seconds', async () => {
    const box = add('Versand');
    waiting = [{ mutationId: 'sent-before', operation: { kind: 'update-node', id: box.id, expectedRevision: 1, x: 5 }, state: 'pending' }];
    vi.useFakeTimers();
    await open();
    expect(find('.team-wb-outbox')).toBeNull();
    expect(find('.team-wb-connection')!.textContent).toBe('Live verbunden');
    await later(5_100);
    expect(find('.team-wb-outbox strong')!.textContent).toBe('Box verschieben: Versand');
    expect(find('.team-wb-connection')!.textContent).toContain('Ausstehend: 1');
    waiting = [];
    await later(5_000);
    expect(find('.team-wb-outbox')).toBeNull();
  });

  it('says that it looks for own changes without moving the canvas while the whiteboard opens', async () => {
    vi.stubGlobal('studio', { ...window.studio, pendingTeamWhiteboardMutations: () => new Promise(() => undefined) });
    await open();
    const looking = [...host.querySelectorAll('[role=status]')].find(item => item.textContent === 'Lokale Änderungen werden geprüft…');
    expect(looking!.className).toBe('sr-only');
  });

  it.each(['uncertain', 'conflict'])('lists a change at once when it needs a decision (%s)', async state => {
    const box = add('Versand');
    waiting = [{ mutationId: 'sent-before', operation: { kind: 'update-node', id: box.id, expectedRevision: 1, x: 5 }, state }];
    await open();
    expect(find('.team-wb-outbox strong')!.textContent).toBe('Box verschieben: Versand');
  });

  /** From now on every look at the list waits until the test lets the oldest one through. */
  function slowList() {
    const looks: Array<() => void> = [];
    vi.stubGlobal('studio', { ...window.studio, pendingTeamWhiteboardMutations: () => new Promise(resolve => { looks.push(() => resolve([...waiting])); }) });
    return () => act(async () => { looks.shift()!(); });
  }

  it('does not let the regular look at the list get ahead of a request that just failed', async () => {
    const box = add('Versand');
    vi.useFakeTimers();
    await open();
    const answer = slowList();
    lost = true;
    await drag(box.id, 300, 200);
    await later(1_000);
    expect(sent).toHaveLength(1);
    // Reading the list takes longer than the time to the next regular look.
    await later(6_000);
    await answer();
    expect(find('.team-wb-error')?.textContent ?? '').not.toContain('Dein Entwurf bleibt hier');
    expect(find('.team-wb-outbox strong')!.textContent).toBe('Box verschieben: Versand');
  });

  it('does not let the regular look get ahead of a move that is sent again either', async () => {
    const box = add('Versand');
    waiting = [{ mutationId: randomUUID(), operation: { kind: 'update-node', id: box.id, expectedRevision: saved(box.id).revision, x: 300, y: 200, base: { x: 0, y: 0 } }, state: 'uncertain' }];
    push(box.id, 40, 500);
    vi.useFakeTimers();
    await open();
    const answer = slowList();
    await click(button('Erneut senden', '.team-wb-outbox'));
    expect(sent).toHaveLength(1);
    await later(6_000);
    await answer();
    expect(waiting).toEqual([]);
    await answer();
    expect(notice()).toBe('Die Box wurde gerade verschoben.');
    expect(find('.team-wb-error')).toBeNull();
  });

  it('gives way too when a move is sent again after the connection was gone', async () => {
    const box = add('Versand');
    await open();
    await drag(box.id, 300, 200);
    lost = true;
    await requests(1);
    await vi.waitFor(() => expect(find('.team-wb-outbox strong')?.textContent).toBe('Box verschieben: Versand'));
    expect(find('.team-wb-outbox-state')!.textContent).toBe('Antwort unklar');
    lost = false;
    const moved = push(box.id, 40, 500);
    await emit({ type: 'connected' });
    await told(moved);
    expect(find('.team-wb-outbox')).not.toBeNull();
    await click(button('Erneut senden', '.team-wb-outbox'));
    expect(waiting).toEqual([]);
    expect(find('.team-wb-outbox, .team-wb-error')).toBeNull();
    expect(notice()).toBe('Ben hat die Box gerade verschoben.');
    expect(saved(box.id)).toMatchObject({ x: 40, y: 500 });
  });

  it('keeps a refused move in the list as long as the new state cannot be read', async () => {
    const box = add('Versand');
    await open();
    await drag(box.id, 300, 200);
    meanwhile = () => { push(box.id, 40, 500); };
    const read = vi.spyOn(window.studio, 'teamWhiteboard').mockRejectedValue(new Error('Coordinator is unavailable.'));
    await requests(1);
    await vi.waitFor(() => expect(find('.team-wb-outbox strong')?.textContent).toBe('Box verschieben: Versand'));
    expect(waiting).toHaveLength(1);
    read.mockRestore();
  });

  it('does not ask anybody to solve a move into a column that came too late', async () => {
    const box = add('Versand', 600, 0), second = add('Rechnung', 900, 0);
    const column = send({ kind: 'create-column', title: 'Ablauf', x: 0, y: 0 }).section!;
    await open();
    // Something else changed on the whiteboard. The box itself is where it was.
    meanwhile = () => { push(second.id, 900, 300); };
    await drag(box.id, 40, 100);
    expect(sent).toMatchObject([{ kind: 'place-node', sectionId: column.id }]);
    expect(waiting).toEqual([]);
    expect(find('.team-wb-outbox, .team-wb-error')).toBeNull();
    expect(notice()).toBe('Das Whiteboard hat sich inzwischen geändert. Prüfe die Reihenfolge und ziehe die Box erneut.');
    expect(shown(box.id).position).toEqual({ x: 600, y: 0 });
    // The same box: the other place counts.
    let moved!: TeamWhiteboardMove;
    meanwhile = () => { moved = push(box.id, 700, 700); };
    await drag(box.id, 40, 100);
    await told(moved);
    expect(notice()).toBe('Ben hat die Box gerade verschoben.');
    expect(shown(box.id).position).toEqual({ x: 700, y: 700 });
    await drag(box.id, 40, 100);
    expect(saved(box.id).sectionId).toBe(column.id);
    expect(find('.team-wb-outbox')).toBeNull();
  });

  it('says who moved the box within its column at the same time', async () => {
    const column = send({ kind: 'create-column', title: 'Ablauf', x: 0, y: 0 }).section!;
    const [first, second, third] = ['Versand', 'Rechnung', 'Mail'].map(title => send({ kind: 'create-node', title, x: 0, y: 0, sectionId: column.id }).node!) as [TeamWhiteboardNode, TeamWhiteboardNode, TeamWhiteboardNode];
    await open();
    meanwhile = () => {
      const node = send({ kind: 'place-node', id: first.id, expectedRevision: saved(first.id).revision, expectedBoardRevision: board().revision,
        sectionId: column.id, x: 0, y: saved(third.id).y + 1 }).node!;
      say({ event: { type: 'revision', revision: board().revision, moved: { nodeId: first.id, memberId: 'ben', displayName: 'Ben', x: node.x, y: node.y } } });
    };
    await drag(first.id, saved(first.id).x + 20, saved(second.id).y + 100);
    expect(sent).toHaveLength(1);
    expect(waiting).toEqual([]);
    expect(notice()).toBe('Ben hat die Box gerade verschoben.');
    expect(shown(first.id).position.y).toBeGreaterThan(shown(third.id).position.y);
  });

  it('takes over the newer place of a column, but keeps a refused name', async () => {
    const column = send({ kind: 'create-column', title: 'Ablauf', x: 0, y: 0 }).section!;
    const updated = () => board().sections!.find(item => item.id === column.id)!;
    await open();
    meanwhile = () => { send({ kind: 'update-column', id: column.id, expectedUpdatedAt: updated().updatedAt, x: 500, y: 500 }); };
    await drag('whiteboard-section:' + column.id, 200, 100);
    expect(sent).toHaveLength(1);
    expect(waiting).toEqual([]);
    expect(find('.team-wb-outbox, .team-wb-error')).toBeNull();
    expect(notice()).toBe('Die Spalte hat sich inzwischen geändert. Prüfe den neuen Stand und verschiebe sie erneut.');
    expect(shown('whiteboard-section:' + column.id).position).toEqual({ x: 500, y: 500 });
    waiting = [{ mutationId: randomUUID(), state: 'conflict', operation: { kind: 'update-column', id: column.id, expectedUpdatedAt: column.updatedAt, title: 'Weg' } }];
    await emit({ type: 'connected' });
    await act(async () => root.render(<TeamSharedWhiteboard key="again" workspaceId="w" projectId={projectId} memberId="me" board={null} canEdit projectMembers={null} />));
    expect(find('.team-wb-outbox strong')!.textContent).toBe('Spalte ändern: Weg');
  });

  it('forgets a move of a box that someone has deleted', async () => {
    const box = add('Versand');
    await open();
    await drag(box.id, 300, 200);
    meanwhile = () => { send({ kind: 'delete-node', id: box.id, expectedRevision: saved(box.id).revision }); };
    await requests(1);
    await vi.waitFor(() => expect(notice()).toBe('Die Box wurde gerade gelöscht.'));
    expect(waiting).toEqual([]);
    expect(find('.team-wb-outbox, .team-wb-error, .team-wb-inspector')).toBeNull();
    expect((flow.props as Flow).nodes).toEqual([]);
  });

  it('names what a waiting change is about, also when it is gone', async () => {
    const from = add('Versand'), to = add('Rechnung', 300), gone = randomUUID();
    const column = send({ kind: 'create-column', title: 'Ablauf', x: 0, y: 300 }).section!;
    const line = send({ kind: 'create-edge', sourceId: from.id, targetId: to.id }).edge!;
    const entry = (operation: object) => ({ mutationId: randomUUID(), operation: operation as TeamWhiteboardOperation, state: 'conflict' });
    waiting = [
      { kind: 'delete-node', id: from.id, expectedRevision: 0 }, { kind: 'delete-node', id: gone, expectedRevision: 0 },
      { kind: 'delete-edge', id: line.id, expectedRevision: 0 }, { kind: 'delete-edge', id: gone, expectedRevision: 0 },
      { kind: 'delete-column', id: column.id, expectedUpdatedAt: column.updatedAt }, { kind: 'update-column', id: column.id, expectedUpdatedAt: column.updatedAt, x: 5, y: 5 },
      { kind: 'place-node', id: to.id, expectedRevision: 0, expectedBoardRevision: 0, sectionId: column.id, x: 0, y: 0 },
    ].map(entry);
    await open();
    expect([...host.querySelectorAll('.team-wb-outbox strong')].map(item => item.textContent)).toEqual([
      'Box löschen: Versand', 'Box löschen: nicht mehr da', 'Verbindung löschen: Versand → Rechnung', 'Verbindung löschen: nicht mehr da',
      'Spalte entfernen: Ablauf', 'Spalte verschieben: Ablauf', 'Box in Spalte verschieben: Rechnung']);
    expect(find('.team-wb-outbox')!.textContent).not.toMatch(/[0-9a-f]{8}/);
  });
});
