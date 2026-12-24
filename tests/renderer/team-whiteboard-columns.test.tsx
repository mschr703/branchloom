// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Node, ReactFlowProps } from '@xyflow/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TeamWhiteboardNode, TeamWhiteboardSnapshot } from '../../src/shared/team-whiteboard';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { TeamSharedWhiteboard } from '../../src/renderer/components/TeamSharedWhiteboard';
import { whiteboardFit } from '../../src/renderer/components/WhiteboardShortcuts';

const flow = vi.hoisted(() => ({ current: {} as ReactFlowProps, fitView: vi.fn() }));
vi.mock('@xyflow/react', async importOriginal => ({
  useNodesState: (await importOriginal<typeof import('@xyflow/react')>()).useNodesState,
  MarkerType: { ArrowClosed: 'arrow' }, Position: { Left: 'left', Right: 'right' }, SelectionMode: { Partial: 'partial' },
  Handle: () => null, Controls: () => null, Background: () => null,
  useNodesStore: () => '', useViewportStore: () => '',
  ReactFlow: (props: ReactFlowProps) => {
    flow.current = props;
    require('react').useEffect(() => {
      props.onInit?.({ fitView: flow.fitView,
        screenToFlowPosition: (point: { x: number; y: number }) => ({ x: point.x / 2, y: point.y / 2 }) } as any);
    }, []);
    return <div>{props.nodes?.map(node => {
      const Surface = props.nodeTypes![node.type!]!;
      return <div className={'react-flow__node ' + node.className} tabIndex={0} key={node.id} data-id={node.id}
        onClick={event => props.onNodeClick?.(event, node)}><Surface {...node as any} /></div>;
    })}</div>;
  },
}));

const common = { projectId: 'p', createdAt: '2026-01-01', updatedAt: '2026-01-02' };
const column = { ...common, id: 'todo', layout: 'column' as const, title: 'Review', x: 0, y: 0, width: 372, height: 300 };
const box = (id: string, y: number, sectionId: string | null = column.id): TeamWhiteboardNode => ({
  ...common, id, revision: 3, title: id, description: '', shape: 'note', reference: null, planState: 'draft',
  x: sectionId ? 75 : 500, y, sectionId, width: null, height: null,
});
const board: TeamWhiteboardSnapshot = {
  projectId: 'p', revision: 8, columnsEnabled: true, sections: [column],
  nodes: [box('first', 52), box('second', 174), box('free', 200, null)], edges: [],
};
const columnId = 'whiteboard-section:todo';
const node = (id: string) => flow.current.nodes!.find(item => item.id === id)!;
const find = <T extends HTMLElement = HTMLButtonElement>(selector: string) => document.querySelector<T>(selector)!;
const click = async (selector: string) => act(async () => find(selector).click());
const move = async (stage: 'onNodeDragStart' | 'onNodeDrag' | 'onNodeDragStop', id: string, x: number, y: number) => {
  const item: Node = { ...node(id), position: { x, y } };
  await act(async () => flow.current[stage]!(new MouseEvent('mousemove', { clientX: x * 2, clientY: y * 2 }), item, [item]));
};

let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  flow.fitView.mockClear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function setup(snapshot = board, canEdit = true, canAcceptPlan = false, cards: CollaborativeTeamBoard | null = null) {
  const load = vi.fn().mockResolvedValue(snapshot);
  const teamBoard = vi.fn().mockResolvedValue(cards);
  const mutate = vi.fn().mockResolvedValue({ projectId: 'p', revision: 9, repeated: false });
  const pending = vi.fn().mockResolvedValue([]);
  let connection = (_type: 'connected' | 'error') => {};
  let watchId = '';
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    teamBoard, teamWhiteboard: load, mutateTeamWhiteboard: mutate, pendingTeamWhiteboardMutations: pending,
    startTeamWhiteboardWatch: async (watch: { watchId: string }) => { watchId = watch.watchId; },
    stopTeamWhiteboardWatch: async () => {},
    onTeamWhiteboardEvent: (listener: (event: unknown) => void) => {
      connection = type => listener({ watchId, type, message: 'Disconnected' });
      return () => {};
    }, setTeamWhiteboardSelection: async () => {},
  });
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const render = async (memberId = 'person', projectId = 'p', workspaceId = 'ws') =>
    act(async () => root.render(<TeamSharedWhiteboard workspaceId={workspaceId} projectId={projectId} memberId={memberId}
    board={cards} projectMembers={[]} canEdit={canEdit} canAcceptPlan={canAcceptPlan} />));
  await render();
  return { load, mutate, pending, teamBoard, render,
    stream: async (type: 'connected' | 'error') => act(async () => connection(type)) };
}

const cards = {
  columns: [{ id: 'todo', name: 'To do' }, { id: 'done', name: 'Done' }],
  cards: [{ id: 'a', title: 'Linked', columnId: 'todo' }, { id: 'b', title: 'New', columnId: 'todo' },
    { id: 'c', title: 'Finished', columnId: 'done' }], truncated: true,
} as CollaborativeTeamBoard;

it('previews only missing team cards and ignores the local automatic preference until explicit confirmation', async () => {
  const localSetting = 'branchloom:whiteboard-board-cards:v1:p';
  localStorage.setItem(localSetting, 'on');
  try {
    const snapshot = { ...board, boardMapEnabled: true as const, nodes: [{ ...box('placed', 50, null),
      reference: { kind: 'card' as const, cardId: 'a' } }] };
    const { mutate, load, teamBoard } = await setup(snapshot, true, false, { ...cards, cards: [] });
    teamBoard.mockResolvedValue(cards);
    await click('[data-wb-board-map=preview]');
    expect(teamBoard).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'ws', projectId: 'p', expectedMemberId: 'person' });
    expect(find('[data-wb-board-map=auto]')).toBeNull();
    expect([...document.querySelectorAll('.wb-board-map-list li')].map(item => item.textContent)).toEqual(['New', 'Finished']);
    expect(find('.wb-board-map-panel').textContent).toContain('nur sichtbare Karten');
    expect(mutate).not.toHaveBeenCalled();
    load.mockResolvedValue({ ...snapshot, revision: 9, nodes: cards.cards.map(item => ({
      ...box(item.id, 100, null), reference: { kind: 'card', cardId: item.id },
    })) });
    mutate.mockResolvedValue({ projectId: 'p', revision: 9, added: 2, repeated: false });
    await click('[data-wb-board-map=sync]');
    expect(mutate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      workspaceId: 'ws', projectId: 'p', operation: { kind: 'sync-board-cards', cardIds: ['b', 'c'] },
    }));
    expect(find('.wb-board-map-panel').textContent).toContain('Alle sichtbaren Karten sind verknüpft.');
    expect(find('[data-wb-board-map=sync]')).toBeNull();
    expect(localStorage.getItem(localSetting)).toBe('on');
  } finally { localStorage.removeItem(localSetting); }
});

it('places only the chosen Board columns when the Whiteboard has no room for all of them', async () => {
  const many = { ...cards, truncated: false, cards: [['todo', 460], ['done', 40]].flatMap(([columnId, count]) =>
    Array.from({ length: count as number }, (_, i) => ({ ...cards.cards[0]!, id: columnId + '-' + i, title: 'Karte ' + i, columnId: columnId as string }))) };
  const empty = { ...board, boardMapEnabled: true as const, nodes: [box('own', 0, null)] };
  const { mutate, teamBoard, load } = await setup(empty, true, false, many);
  teamBoard.mockResolvedValue(many);
  await click('[data-wb-board-map=preview]');
  const sync = () => find<HTMLButtonElement>('[data-wb-board-map=sync]');
  const columns = [...document.querySelectorAll<HTMLInputElement>('.wb-board-map-columns input')];
  expect(columns.map(item => [item.closest('label')!.textContent, item.checked])).toEqual([['To do · 460', true], ['Done · 40', true]]);
  expect(sync().disabled).toBe(true);
  expect(find('.wb-board-map-panel').textContent).toContain('Zu wenig Platz für alle Karten. Frei · 499');
  await act(async () => columns[0]!.click());
  expect(find('.wb-board-map-panel').textContent).not.toContain('Zu wenig Platz');
  await act(async () => columns[1]!.click());
  expect(sync().disabled).toBe(true);
  await act(async () => columns[1]!.click());
  expect(sync().textContent).toBe('Als Entwürfe hinzufügen · 40');
  mutate.mockResolvedValue({ projectId: 'p', revision: 9, added: 40, repeated: false });
  load.mockResolvedValue({ ...empty, revision: 9, nodes: [...empty.nodes, ...many.cards.slice(460).map(item => ({ ...box(item.id, 0, null), reference: { kind: 'card' as const, cardId: item.id } }))] });
  await click('[data-wb-board-map=sync]');
  expect(mutate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    operation: { kind: 'sync-board-cards', cardIds: many.cards.slice(460).map(item => item.id) } }));
  // What is left can be placed next, without the earlier choice in the way.
  expect(find('.wb-board-map-list').textContent).toContain('To do · 460');
  expect(find('.wb-board-map-list').textContent).not.toContain('Done');
  expect(sync().textContent).toBe('Als Entwürfe hinzufügen');
  expect(sync().disabled).toBe(true);
  expect(find('.wb-board-map-panel').textContent).toContain('Frei · 459');
});

const teamAuto = '[data-wb-board-map=team-auto]';
const openMap = () => click('[data-wb-board-map=preview]');
const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
const mapped = { ...board, boardMapEnabled: true as const, nodes: [{ ...box('placed', 50, null),
  reference: { kind: 'card' as const, cardId: 'a' } }] };

const projectMap = { ...mapped, boardAutoFill: { enabled: false, version: 3 } };
const projectAuto = '[data-wb-board-map=project-auto]';
const projectSwitch = () => find<HTMLInputElement>(projectAuto);

it('uses the confirmed project policy even if this device previously opted in', async () => {
  vi.useFakeTimers();
  const key = 'branchloom:team-whiteboard-board-cards:v1:["ws","p","person"]';
  localStorage.setItem(key, 'on');
  const { stream, mutate, load, teamBoard } = await setup(projectMap, true, true, cards);
  await stream('connected');
  await tick();
  expect(teamBoard).not.toHaveBeenCalled();
  await openMap();
  expect(find(teamAuto)).toBeNull();
  expect(projectSwitch().checked).toBe(false);
  expect(projectSwitch().disabled).toBe(false);
  expect(find('.wb-project-map-setting').textContent).toContain('geschlossenem Whiteboard');
  const enabled = { ...mapped, revision: 9, boardAutoFill: { enabled: true, version: 4 } };
  load.mockResolvedValue(enabled);
  await click(projectAuto);
  expect(mutate).toHaveBeenCalledExactlyOnceWith({
    workspaceId: 'ws', projectId: 'p', expectedMemberId: 'person', mutationId: expect.any(String),
    operation: { kind: 'set-board-auto-fill', enabled: true, expectedVersion: 3 },
  });
  expect(load).toHaveBeenLastCalledWith({ workspaceId: 'ws', projectId: 'p', expectedMemberId: 'person', levels: true });
  expect(projectSwitch().checked).toBe(true);
  await tick();
  expect(teamBoard).toHaveBeenCalledTimes(1); // Only the explicit preview, never a renderer poll.
  expect(mutate).toHaveBeenCalledTimes(1);
  load.mockResolvedValue({ ...mapped, revision: 10, boardAutoFill: { enabled: false, version: 5 } });
  await click(projectAuto);
  expect(mutate.mock.calls[1]![0].operation).toEqual({ kind: 'set-board-auto-fill', enabled: false, expectedVersion: 4 });
  expect(projectSwitch().checked).toBe(false);
  await tick();
  expect(mutate).toHaveBeenCalledTimes(2);
  expect(localStorage.getItem(key)).toBe('on'); // The legacy preference was never written.
});

it.each([[false, false], [true, false], [false, true]])('shows the shared status without granting project changes (edit %s, accept %s)', async (edit, accept) => {
  const { stream, load, mutate } = await setup(projectMap, edit, accept, cards);
  await stream('connected');
  await openMap();
  expect(projectSwitch().disabled).toBe(true);
  expect(find('.wb-project-map-setting').textContent).toContain('Projekt-Admins');
  expect(Boolean(find('[data-wb-board-map=sync]'))).toBe(edit);
  expect(find(teamAuto)).toBeNull();
  await click(projectAuto);
  load.mockResolvedValue({ ...mapped, revision: 11, boardAutoFill: { enabled: true, version: 4 } });
  await click('[aria-label="Whiteboard aktualisieren"]');
  expect(projectSwitch().checked).toBe(true);
  expect(projectSwitch().disabled).toBe(true);
  expect(mutate).not.toHaveBeenCalled();
});

it('never accepts a pre-write snapshot as confirmation when a concurrent refresh is pending', async () => {
  const { stream, mutate, load } = await setup(projectMap, true, true, cards);
  await openMap();
  expect(projectSwitch().disabled).toBe(true);
  await stream('connected');
  let release!: () => void;
  load.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(projectMap); }));
  await click('[aria-label="Whiteboard aktualisieren"]');
  await click(projectAuto);
  expect(projectSwitch().checked).toBe(false);
  expect(projectSwitch().disabled).toBe(true);
  await click(projectAuto);
  expect(mutate).toHaveBeenCalledTimes(1);
  load.mockResolvedValue({ ...mapped, revision: 9, boardAutoFill: { enabled: true, version: 4 } });
  await act(async () => release());
  expect(projectSwitch().disabled).toBe(false);
  expect(projectSwitch().checked).toBe(true);
  expect(find('.wb-board-map-panel [role=alert]')).toBeNull();
  await stream('error');
  expect(projectSwitch().disabled).toBe(true);
});

it('re-reads a rejected change and never offers to replay a project setting as a draft', async () => {
  vi.useFakeTimers();
  const { stream, mutate, load } = await setup(projectMap, true, true, cards);
  await stream('connected');
  await openMap();
  load.mockResolvedValue({ ...mapped, revision: 10, boardAutoFill: { enabled: true, version: 6 } });
  mutate.mockRejectedValueOnce(new Error('Conflict'));
  await click(projectAuto);
  expect(projectSwitch().checked).toBe(true);
  expect(find('.wb-board-map-panel [role=alert]').textContent).toContain('nicht bestätigt');
  expect(find('.team-wb-unsaved')).toBeNull();
  expect(find('.team-wb-outbox')).toBeNull();
  await tick();
  expect(mutate).toHaveBeenCalledTimes(1);
  load.mockResolvedValue({ ...mapped, revision: 11, boardAutoFill: { enabled: false, version: 7 } });
  await click(projectAuto);
  expect(mutate.mock.calls[1]![0].operation.expectedVersion).toBe(6);
  expect(find('.wb-board-map-panel [role=alert]')).toBeNull();
});

it('keeps the host decision on stale acknowledgement and isolates pending replies across accounts', async () => {
  const { stream, mutate, load, render } = await setup(projectMap, true, true, cards);
  await stream('connected');
  await openMap();
  await click(projectAuto);
  expect(projectSwitch().checked).toBe(false); // The host still reported version 3.
  expect(find('.wb-board-map-panel [role=alert]').textContent).toContain('nicht bestätigt');
  let release!: () => void;
  mutate.mockImplementationOnce(() => new Promise((_resolve, reject) => {
    release = () => reject(new Error('Late reply'));
  }));
  await click(projectAuto);
  expect(projectSwitch().disabled).toBe(true);
  load.mockResolvedValue({ ...mapped, revision: 10, boardAutoFill: { enabled: true, version: 5 } });
  await render('second');
  await stream('connected');
  await openMap();
  const reads = load.mock.calls.length;
  await act(async () => release());
  expect(load).toHaveBeenCalledTimes(reads);
  expect(projectSwitch().checked).toBe(true);
  expect(projectSwitch().disabled).toBe(false);
  expect(find('.wb-board-map-panel [role=alert]')).toBeNull();
});

it('allows an admin to turn off a paused project policy even if the card preview is unavailable', async () => {
  const { load, mutate, stream, teamBoard } = await setup({ ...mapped,
    boardAutoFill: { enabled: true, version: 1, blocked: 'capacity' } }, true, true, null);
  teamBoard.mockRejectedValue(new Error('Offline'));
  await stream('connected');
  await openMap();
  expect(projectSwitch().checked).toBe(true);
  expect(projectSwitch().disabled).toBe(false);
  expect(find('.wb-board-map-panel').textContent).toContain('fehlt Platz');
  load.mockResolvedValue({ ...mapped, revision: 12, boardAutoFill: { enabled: true, version: 1, blocked: 'error' } });
  await click('[aria-label="Whiteboard aktualisieren"]');
  expect(find('.wb-board-map-panel').textContent).toContain('konnte die Karten nicht ergänzen');
  load.mockResolvedValue({ ...mapped, revision: 13, boardAutoFill: { enabled: false, version: 2 } });
  await click(projectAuto);
  expect(projectSwitch().checked).toBe(false);
  expect(projectSwitch().disabled).toBe(true);
  expect(mutate).toHaveBeenCalledTimes(1);
});

it('discards a legacy in-flight poll as soon as the server advertises project support', async () => {
  const { stream, load, teamBoard, mutate } = await setup(mapped, true, true, cards);
  await stream('connected');
  await openMap();
  let finish!: () => void;
  teamBoard.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(cards); }));
  await click(teamAuto);
  load.mockResolvedValue(projectMap);
  await click('[aria-label="Whiteboard aktualisieren"]');
  await act(async () => finish());
  expect(find(teamAuto)).toBeNull();
  expect(projectSwitch().checked).toBe(false);
  expect(mutate).not.toHaveBeenCalled();
});

it('opts in per team member, project and workspace and reconciles only fresh missing IDs without moving the viewport', async () => {
  vi.useFakeTimers();
  const { render, stream, mutate, teamBoard, load } = await setup(mapped, true, false, cards);
  await stream('connected');
  await tick();
  expect(teamBoard).not.toHaveBeenCalled();
  await openMap();
  expect(find<HTMLInputElement>(teamAuto).checked).toBe(false);
  expect(find('.wb-board-map-panel').textContent).toContain('für alle sichtbar');
  teamBoard.mockResolvedValue({ ...cards, cards: cards.cards.slice(0, 2) });
  mutate.mockResolvedValue({ projectId: 'p', revision: 9, added: 1 });
  await click(teamAuto);
  expect(teamBoard).toHaveBeenLastCalledWith({ workspaceId: 'ws', projectId: 'p', expectedMemberId: 'person' });
  expect(mutate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    workspaceId: 'ws', projectId: 'p', expectedMemberId: 'person', operation: { kind: 'sync-board-cards', cardIds: ['b'] },
  }));
  await tick();
  expect(mutate).toHaveBeenCalledTimes(1); // No repeat while the snapshot is delayed.
  load.mockResolvedValue({ ...mapped, revision: 9, nodes: [...mapped.nodes, {
    ...box('imported', 100), reference: { kind: 'card', cardId: 'b' },
  }] });
  await click('[aria-label="Whiteboard aktualisieren"]');
  teamBoard.mockResolvedValue(cards);
  await tick();
  expect(mutate).toHaveBeenCalledTimes(2);
  expect(mutate.mock.calls[1]![0].operation).toEqual({ kind: 'sync-board-cards', cardIds: ['c'] });
  expect(flow.fitView).not.toHaveBeenCalled();
  for (const [member, project, workspace] of [['other', 'p', 'ws'], ['person', 'p', 'other'], ['person', 'q', 'ws']]) {
    load.mockResolvedValue({ ...mapped, projectId: project });
    await render(member, project, workspace);
    await stream('connected');
    await openMap();
    expect(find<HTMLInputElement>(teamAuto).checked).toBe(false);
    await tick();
  }
  expect(mutate).toHaveBeenCalledTimes(2);
  load.mockResolvedValue(mapped);
  await render();
  await stream('connected');
  expect(mutate).toHaveBeenCalledTimes(3);
  await openMap();
  expect(find<HTMLInputElement>(teamAuto).checked).toBe(true);
  await click(teamAuto);
  const reads = teamBoard.mock.calls.length;
  await tick();
  expect(teamBoard).toHaveBeenCalledTimes(reads);
});

it('drops in-flight reads on opt-out and while a selection or another queued edit is active', async () => {
  vi.useFakeTimers();
  const { stream, mutate, teamBoard, pending } = await setup(mapped, true, false, cards);
  await stream('connected');
  await openMap();
  let finish!: (board: CollaborativeTeamBoard) => void;
  const delayed = () => teamBoard.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  delayed();
  await click(teamAuto);
  await click(teamAuto);
  await act(async () => finish(cards));
  expect(mutate).not.toHaveBeenCalled();
  delayed();
  await click(teamAuto);
  await click('.team-wb-select-all');
  await act(async () => finish(cards));
  await tick();
  expect(mutate).not.toHaveBeenCalled();
  pending.mockResolvedValue([{ mutationId: 'waiting', state: 'uncertain', operation: { kind: 'create-node', title: 'Note' } }]);
  await tick();
  await act(async () => {
    find('.team-shared-whiteboard').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  });
  await tick();
  expect(mutate).not.toHaveBeenCalled();
  pending.mockResolvedValue([]);
  await tick();
  await tick();
  expect(mutate).toHaveBeenCalledTimes(1);
});

it('requires a live, visible session and a successful current member read, and allows opting out after a failure', async () => {
  vi.useFakeTimers();
  const { stream, teamBoard, mutate } = await setup(mapped, true, false, cards);
  await openMap();
  expect(find<HTMLInputElement>(teamAuto).disabled).toBe(true);
  await stream('connected');
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  await click(teamAuto);
  await tick();
  expect(mutate).not.toHaveBeenCalled();
  await stream('error');
  hidden.mockReturnValue(false);
  await tick();
  expect(mutate).not.toHaveBeenCalled();
  teamBoard.mockRejectedValue(new Error('Access revoked'));
  await stream('connected');
  await tick();
  expect(find('.wb-board-map-panel [role=alert]').textContent).toContain('Access revoked');
  expect(find('.wb-board-map-list')).toBeNull();
  await click(teamAuto);
  teamBoard.mockResolvedValue(cards);
  await tick();
  expect(mutate).not.toHaveBeenCalled();
});

it('does not retry a failed automatic mutation or import a subset while the canvas is full', async () => {
  vi.useFakeTimers();
  const { stream, teamBoard, load, mutate, pending } = await setup(mapped, true, false, cards);
  await stream('connected');
  await openMap();
  const nearlyFull = { ...mapped, nodes: Array.from({ length: 499 }, (_, i) => box(String(i), 50, null)) };
  load.mockResolvedValue(nearlyFull);
  await click('[aria-label="Whiteboard aktualisieren"]');
  expect(find<HTMLInputElement>(teamAuto).disabled).toBe(true);
  load.mockResolvedValue(mapped);
  await click('[aria-label="Whiteboard aktualisieren"]');
  teamBoard.mockResolvedValue({ ...cards, cards: [] });
  await click(teamAuto);
  teamBoard.mockResolvedValue(cards);
  load.mockResolvedValue(nearlyFull);
  await click('[aria-label="Whiteboard aktualisieren"]');
  await tick();
  expect(mutate).not.toHaveBeenCalled();
  expect(find('.wb-board-map-panel [role=alert]').textContent).toContain('Frei · 1');
  load.mockResolvedValue(mapped);
  await click('[aria-label="Whiteboard aktualisieren"]');
  mutate.mockImplementationOnce(async input => {
    pending.mockResolvedValue([{ ...input, state: 'uncertain' }]);
    throw new Error('Dropped receipt');
  });
  await tick();
  expect(find('.team-wb-outbox').textContent).toContain('Board-Karten verknüpfen');
  teamBoard.mockResolvedValue({ ...cards, cards: cards.cards.slice(0, 2) });
  await tick();
  expect(mutate).toHaveBeenCalledTimes(1);
});

it('fails closed if the preference cannot be persisted', async () => {
  const { stream, mutate } = await setup(mapped, true, false, cards);
  await stream('connected');
  await openMap();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage unavailable'); });
  await click(teamAuto);
  expect(find<HTMLInputElement>(teamAuto).checked).toBe(false);
  expect(find('.wb-board-map-panel [role=alert]').textContent).toContain('nicht gespeichert');
  expect(mutate).not.toHaveBeenCalled();
});

it.each([true, false])('hides team card sync without host support or edit access (legacy %s)', async legacy => {
  const { mutate } = await setup({ ...board, boardMapEnabled: legacy ? undefined : true }, legacy, false, cards);
  expect(find('[data-wb-board-map=preview]')).toBeNull();
  expect(mutate).not.toHaveBeenCalled();
});

it('does not present or submit stale card titles when the active member cannot reload the board', async () => {
  const { teamBoard, mutate } = await setup({ ...board, boardMapEnabled: true }, true, false, cards);
  teamBoard.mockRejectedValue(new Error('Access revoked'));
  await click('[data-wb-board-map=preview]');
  expect(find('.wb-board-map-panel [role=alert]').textContent).toContain('Access revoked');
  expect(find('.wb-board-map-list')).toBeNull();
  expect(find('[data-wb-board-map=sync]')).toBeNull();
  expect(mutate).not.toHaveBeenCalled();
});

it('blocks repeat card batches while one is queued and explains a host conflict', async () => {
  const { mutate, pending } = await setup({ ...board, boardMapEnabled: true }, true, false, cards);
  await click('[data-wb-board-map=preview]');
  mutate.mockImplementationOnce(async input => {
    pending.mockResolvedValue([{ ...input, state: 'conflict' }]);
    throw new Error('Card archived on the host');
  });
  await click('[data-wb-board-map=sync]');
  expect(find('.team-wb-outbox').textContent).toContain('Kartenauswahl ist nicht mehr aktuell');
  expect(find('[data-wb-board-map=sync]').disabled).toBe(true);
  expect(mutate).toHaveBeenCalledTimes(1);
});

it('creates a team column with the shared tools, then renames and removes just the column', async () => {
  const { mutate, load } = await setup({ ...board, nodes: [], sections: [] });
  mutate.mockResolvedValueOnce({ revision: 9, section: column });
  load.mockResolvedValue(board);
  await click('[data-tool=column]');
  expect(mutate.mock.calls[0]![0].operation).toEqual({ kind: 'create-column', title: 'Neue Spalte', x: -36, y: 10 });
  expect(find('.team-wb-column-details').textContent).toContain('Review');
  await pressKey('Escape');
  await click('.wb-rename-column');
  await typeName('Tomorrow');
  await pressKey('Enter');
  expect(mutate.mock.calls[1]![0].operation).toEqual({
    kind: 'update-column', id: column.id, expectedUpdatedAt: column.updatedAt, title: 'Tomorrow',
  });
  await click('.team-wb-column-details .team-wb-danger');
  expect(find('.team-wb-column-details').textContent).toContain('Die Inhalte bleiben auf der Fläche.');
  expect(mutate).toHaveBeenCalledTimes(2);
  load.mockResolvedValue({ ...board, sections: [], nodes: board.nodes.map(item => ({ ...item, sectionId: null })) });
  await click('.team-wb-remove .team-wb-danger');
  expect(mutate.mock.calls[2]![0].operation).toEqual({ kind: 'delete-column', id: column.id, expectedUpdatedAt: column.updatedAt });
  expect(flow.current.nodes?.map(item => item.id)).toEqual(['first', 'second', 'free']);
});

const nameField = () => find<HTMLInputElement>('.wb-section-name');
const typeName = async (title: string) => act(async () => { nameField().value = title; });
const pressKey = async (key: string) => act(async () => { nameField().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key })); });
/** What a click with the mouse does in this order: the field loses the focus first, the button hears of it last. */
const pressWithMouse = async (selector: string) => {
  const button = find(selector);
  await act(async () => { button.dispatchEvent(new Event('pointerdown', { bubbles: true })); nameField().blur(); });
  await act(async () => { button.dispatchEvent(new Event('pointerup', { bubbles: true })); button.click(); });
  await act(async () => { await new Promise(done => setTimeout(done)); });
};
async function newColumn() {
  const kit = await setup({ ...board, nodes: [], sections: [] });
  kit.mutate.mockResolvedValueOnce({ revision: 9, section: column });
  kit.load.mockResolvedValue({ ...board, nodes: [] });
  await click('[data-tool=column]');
  return kit;
}

it('lets the name of a new column be typed at once', async () => {
  const { mutate, load } = await newColumn();
  expect(document.activeElement).toBe(nameField());
  expect([nameField().selectionStart, nameField().selectionEnd]).toEqual([0, column.title.length]);
  await typeName('Material');
  load.mockResolvedValue({ ...board, nodes: [], sections: [{ ...column, title: 'Material' }] });
  await pressKey('Enter');
  expect(mutate).toHaveBeenLastCalledWith(expect.objectContaining({ operation: {
    kind: 'update-column', id: column.id, expectedUpdatedAt: column.updatedAt, title: 'Material' } }));
  expect(nameField()).toBeNull();
  expect(find('.wb-column-heading strong').textContent).toBe('Material');
  // The next key moves the column or adds something. It does not get lost on the page.
  expect((document.activeElement as HTMLElement).dataset.id).toBe(columnId);
});

it('keeps the given name of a new column with Escape', async () => {
  const { mutate, load, stream } = await newColumn();
  await typeName('Material');
  await pressKey('Escape');
  expect(nameField()).toBeNull();
  expect(mutate).toHaveBeenCalledTimes(1);
  expect(find('.wb-column-heading strong').textContent).toBe('Review');
  // Drawn again later, for example after a look into a sub-board, it is a column like any other.
  load.mockResolvedValueOnce({ ...board, revision: 10, nodes: [], sections: [] });
  await stream('connected');
  expect(find('.wb-column-heading')).toBeNull();
  await stream('connected');
  expect(find('.wb-column-heading')).toBeTruthy();
  expect(nameField()).toBeNull();
});

it('counts the click on the next tool that ends the typing, and saves the name after it', async () => {
  const { mutate } = await newColumn();
  await typeName('Material');
  let confirm = (_result: unknown) => {};
  mutate.mockImplementationOnce(() => new Promise(done => { confirm = done; }));
  await pressWithMouse('[data-tool=note]');
  expect(find('.team-wb-new-draft')).toBeTruthy();
  expect(mutate).toHaveBeenLastCalledWith(expect.objectContaining({ operation: expect.objectContaining({ kind: 'update-column', title: 'Material' }) }));
  // The name shows at once, not only after the answer.
  expect(find('.wb-column-heading strong').textContent).toBe('Material');
  await act(async () => confirm({ projectId: 'p', revision: 10, repeated: false }));
  expect(find('.team-wb-new-draft')).toBeTruthy();
});

it('saves both names when the next column is started while the first name is still open', async () => {
  const { mutate, load } = await newColumn();
  const next = { ...column, id: 'next', title: 'Spalte 2', x: 420 };
  await typeName('Material');
  mutate.mockResolvedValueOnce({ revision: 10, section: next });
  load.mockResolvedValue({ ...board, nodes: [], sections: [column, next] });
  await pressWithMouse('[data-tool=column]');
  expect(mutate.mock.calls.slice(1).map(([call]) => [call.operation.kind, call.operation.title])).toEqual([
    ['create-column', 'Spalte 2'], ['update-column', 'Material']]);
  // The first name is saved on the side. The new column keeps the field and stays the chosen one.
  expect(nameField().value).toBe('Spalte 2');
  expect(document.activeElement).toBe(nameField());
  expect(find('.team-wb-column-details').textContent).toContain('Spalte 2');
  await typeName('Zeitplan');
  await pressKey('Enter');
  expect(mutate).toHaveBeenLastCalledWith(expect.objectContaining({ operation: expect.objectContaining({ id: 'next', title: 'Zeitplan' }) }));
});

it('keeps a typed name until the next column is saved for good', async () => {
  const { mutate } = await newColumn();
  await typeName('Material');
  mutate.mockRejectedValueOnce(new Error('Offline'));
  await pressWithMouse('[data-tool=column]');
  expect(find('.team-wb-unsaved')).toBeTruthy();
  expect(mutate).toHaveBeenCalledTimes(2);
  expect(find('.wb-column-heading strong').textContent).toBe('Material');
  mutate.mockResolvedValueOnce({ revision: 10, section: { ...column, id: 'next', title: 'Spalte 2' } });
  await click('.team-wb-unsaved button');
  expect(mutate).toHaveBeenLastCalledWith(expect.objectContaining({ operation: expect.objectContaining({ kind: 'update-column', title: 'Material' }) }));
});

it('leaves the text that is being written alone when a name cannot be saved', async () => {
  const { mutate, pending } = await newColumn();
  await typeName('Material');
  let refuse = () => {};
  mutate.mockImplementationOnce(({ mutationId, operation }) => new Promise((_, fail) => { refuse = () => {
    pending.mockResolvedValue([{ workspaceId: 'ws', projectId: 'p', memberId: 'person', mutationId, operation, state: 'uncertain' }]);
    fail(new Error('Offline'));
  }; }));
  await pressWithMouse('[data-tool=note]');
  const note = find<HTMLTextAreaElement>('.team-wb-new-draft textarea');
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(note, 'Preise fragen');
    note.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => refuse());
  expect(find('.team-wb-outbox')).toBeTruthy();
  expect(find<HTMLTextAreaElement>('.team-wb-new-draft textarea').value).toBe('Preise fragen');
});

it('keeps the chosen box when a column gets another name', async () => {
  const { mutate } = await setup();
  await click('[data-id="free"]');
  const title = () => find<HTMLInputElement>('.team-wb-inspector input').value;
  expect(title()).toBe('free');
  await click('.wb-rename-column');
  await typeName('Material');
  await pressKey('Enter');
  expect(mutate).toHaveBeenCalledTimes(1);
  expect(title()).toBe('free');
});

it('saves a name for a column that was filled meanwhile, but not over the name of somebody else', async () => {
  const { mutate, load, stream } = await setup();
  const rename = async (title: string) => {
    await click('.wb-rename-column');
    await typeName(title);
  };
  await rename('Material');
  load.mockResolvedValue({ ...board, revision: 9, sections: [{ ...column, height: 420, updatedAt: '2026-01-05' }] });
  await stream('connected');
  await pressKey('Enter');
  expect(mutate).toHaveBeenLastCalledWith(expect.objectContaining({ operation: expect.objectContaining({ title: 'Material', expectedUpdatedAt: '2026-01-05' }) }));
  await rename('Zeitplan');
  load.mockResolvedValue({ ...board, revision: 10, sections: [{ ...column, title: 'Einkauf', updatedAt: '2026-01-06' }] });
  await stream('connected');
  await pressKey('Enter');
  expect(mutate).toHaveBeenLastCalledWith(expect.objectContaining({ operation: expect.objectContaining({ title: 'Zeitplan', expectedUpdatedAt: '2026-01-05' }) }));
});

it('previews a group drag in absolute coordinates, stores once and retries with the original ID', async () => {
  const { mutate } = await setup();
  mutate.mockRejectedValueOnce(new Error('Offline'));
  expect(node(columnId)).toMatchObject({ dragHandle: '.wb-column-heading', draggable: true, selectable: false });
  expect(node('first')).toMatchObject({ width: 222, height: 110 });
  await move('onNodeDragStart', columnId, 0, 0);
  await move('onNodeDrag', columnId, 10, 70);
  await move('onNodeDrag', columnId, 100, 30);
  expect(node('first').position).toEqual({ x: 175, y: 82 });
  expect(node('second').position).toEqual({ x: 175, y: 204 });
  expect(node('free').position).toEqual({ x: 500, y: 200 });
  expect(mutate).not.toHaveBeenCalled();
  await move('onNodeDragStop', columnId, 100, 30);
  expect(mutate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    operation: { kind: 'update-column', id: column.id, x: 100, y: 30, expectedUpdatedAt: column.updatedAt },
  }));
  expect(node('first').position).toEqual({ x: 75, y: 52 });
  expect(find('.team-wb-unsaved').textContent).toContain('Spalte verschieben');
  await click('.team-wb-unsaved button');
  expect(mutate.mock.calls[1]![0]).toEqual(mutate.mock.calls[0]![0]);
});

it('shows the insertion line and binds placement, reordering and release to the visible revision', async () => {
  const { mutate } = await setup();
  await move('onNodeDrag', 'free', 30, 130);
  expect(find('.wb-column-target').style.top).toBe('168px');
  await move('onNodeDragStop', 'free', 30, 130);
  expect(find('.wb-column-target')).toBeNull();
  const version = { kind: 'place-node', expectedBoardRevision: 8, expectedRevision: 3 };
  expect(mutate.mock.calls[0]![0].operation).toEqual({ ...version, id: 'free', sectionId: 'todo', x: 16, y: 174 });
  await move('onNodeDragStop', 'second', 30, 55);
  expect(mutate.mock.calls[1]![0].operation).toEqual({ ...version, id: 'second', sectionId: 'todo', x: 16, y: 52 });
  await move('onNodeDragStop', 'second', 570, 65);
  expect(mutate.mock.calls[2]![0].operation).toEqual({ ...version, id: 'second', sectionId: null, x: 570, y: 65 });
  await click('[data-id=first]');
  expect(find('.team-wb-coordinates')).toBeNull();
  await click('.team-wb-placement button:last-child');
  expect(mutate.mock.calls[3]![0].operation).toEqual({ ...version, id: 'first', sectionId: 'todo', x: 75, y: 175 });
});

it('leaves a dropped box where it was released until the host answers', async () => {
  const { mutate, load } = await setup();
  let answer = (_error?: Error) => {};
  mutate.mockImplementation(() => new Promise((resolve, reject) => {
    answer = error => error ? reject(error) : resolve({ projectId: 'p', revision: 9, repeated: false });
  }));
  const { NodeChangeset } = await vi.importActual<typeof import('@xyflow/react')>('@xyflow/react');
  await act(async () => flow.current.onNodesChange!(new NodeChangeset([{ id: 'free', type: 'position', position: { x: 30, y: 130 } }])));
  await move('onNodeDragStop', 'free', 30, 130);
  expect(node('free').position).toEqual({ x: 30, y: 130 });
  await act(async () => answer(new Error('Offline')));
  expect(node('free').position).toEqual({ x: 500, y: 200 });
  load.mockResolvedValue({ ...board, revision: 9, nodes: board.nodes.map(item => item.id === 'free' ? { ...item, sectionId: 'todo', x: 75, y: 174 } : item) });
  await click('.team-wb-unsaved button');
  await act(async () => answer());
  expect(node('free').position).toEqual({ x: 75, y: 174 });
});

it('adds a draft at the bottom, pauses after a remote column deletion and lets the author save the text on the canvas', async () => {
  const { load, mutate } = await setup();
  await click('.wb-column-heading button:last-child');
  expect(node('team-whiteboard-new-draft').position).toMatchObject({ x: 75, y: 296 });
  const input = find<HTMLTextAreaElement>('.team-wb-inline-input');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'Review notes');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  load.mockResolvedValue({ ...board, sections: [] });
  await click('[aria-label="Whiteboard aktualisieren"]');
  expect(find('.team-wb-inspector [role=alert]').textContent).toContain('nicht mehr verfügbar');
  expect(input.value).toBe('Review notes');
  await act(async () => { find('form').dispatchEvent(new Event('submit', { bubbles: true })); });
  expect(mutate).not.toHaveBeenCalled();
  await click('.team-wb-inspector [role=alert] button');
  await act(async () => { find('form').dispatchEvent(new Event('submit', { bubbles: true })); });
  expect(mutate.mock.calls[0]![0].operation).toEqual({ kind: 'create-node', shape: 'note', title: 'Review notes', description: '', x: 75, y: 296 });
});

it('appends a dropped new draft with the host column ID even when dropped above a saved member', async () => {
  const { mutate } = await setup();
  await act(async () => {
    find('.team-wb-canvas').dispatchEvent(Object.assign(new MouseEvent('drop', { bubbles: true, clientX: 48, clientY: 120 }),
      { dataTransfer: { getData: () => 'note' } }));
  });
  const input = find<HTMLTextAreaElement>('.team-wb-inline-input');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'Review notes');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { find('form').dispatchEvent(new Event('submit', { bubbles: true })); });
  expect(mutate.mock.calls[0]![0].operation).toEqual({ kind: 'create-node', shape: 'note', title: 'Review notes',
    description: '', sectionId: 'todo', x: 75, y: 296 });
});

it('cancels a drop when the board changed mid-drag', async () => {
  const { load, mutate } = await setup();
  await move('onNodeDragStart', 'free', 500, 200);
  load.mockResolvedValue({ ...board, revision: 9 });
  await click('[aria-label="Whiteboard aktualisieren"]');
  await move('onNodeDragStop', 'free', 30, 80);
  expect(mutate).not.toHaveBeenCalled();
  expect(find('.team-wb-error').textContent).toContain('Reihenfolge');
});

it('preserves the current zoom until a resize leaves the entire column out of view', async () => {
  let resize!: () => void;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback; }
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => { callback(); return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  await setup();
  const bounds = vi.spyOn(find('.team-wb-canvas'), 'getBoundingClientRect');
  vi.spyOn(find('.wb-column-heading'), 'getBoundingClientRect').mockReturnValue(new DOMRect(450, 110, 372, 46));
  bounds.mockReturnValue(new DOMRect(0, 0, 1024, 600));
  resize();
  bounds.mockReturnValue(new DOMRect(0, 0, 700, 500));
  resize();
  expect(flow.fitView).not.toHaveBeenCalled();
  bounds.mockReturnValue(new DOMRect(0, 0, 320, 500));
  resize();
  expect(flow.fitView).toHaveBeenCalledExactlyOnceWith({ ...whiteboardFit, duration: 0 });
});

it('draws every connection as a line that ends at both boxes', async () => {
  await setup({ ...board, edges: [{ ...common, id: 'back', sourceId: 'free', targetId: 'first', label: '', lineStyle: 'dashed', endMarker: 'arrow', revision: 1, planState: 'draft', cardId: null }] });
  expect(flow.current.edges!.map(edge => [edge.id, edge.type])).toEqual([['back', 'boxLine']]);
  expect(flow.current.edgeTypes).toHaveProperty('boxLine');
});

it.each([false, true])('respects protected siblings and never moves accepted boxes directly (reviewer %s)', async canAcceptPlan => {
  const { mutate } = await setup({ ...board, nodes: board.nodes.map(item => item.id === 'second'
    ? { ...item, planState: 'accepted' } : item) }, true, canAcceptPlan);
  expect(node(columnId).draggable).toBe(canAcceptPlan);
  expect(node('second').draggable).toBe(false);
  await move('onNodeDragStop', 'free', 16, 52);
  expect(mutate).toHaveBeenCalledTimes(canAcceptPlan ? 1 : 0);
  await move('onNodeDragStop', 'free', 16, 290);
  expect(mutate).toHaveBeenCalledTimes(canAcceptPlan ? 2 : 1);
});

it.each([false, true])('keeps columns read-only on legacy servers or without edit rights (legacy %s)', async legacy => {
  const { mutate } = await setup(legacy ? { ...board, columnsEnabled: undefined } : board, legacy);
  expect(node(columnId).draggable).toBe(false);
  expect(node('first').draggable).toBe(false);
  expect(find('.wb-rename-column').disabled).toBe(true);
  if (legacy) expect(find('[data-tool=column]')).toBeNull();
  else expect(find('[data-tool=column]').disabled).toBe(true);
  await move('onNodeDragStop', columnId, 400, 400);
  await move('onNodeDragStop', 'first', 400, 400);
  expect(mutate).not.toHaveBeenCalled();
});
