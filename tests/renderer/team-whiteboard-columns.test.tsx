// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Node, ReactFlowProps } from '@xyflow/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TeamWhiteboardNode, TeamWhiteboardSnapshot } from '../../src/shared/team-whiteboard';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { TeamSharedWhiteboard } from '../../src/renderer/components/TeamSharedWhiteboard';

const flow = vi.hoisted(() => ({ current: {} as ReactFlowProps, fitView: vi.fn() }));
vi.mock('@xyflow/react', () => ({
  MarkerType: { ArrowClosed: 'arrow' }, Position: { Left: 'left', Right: 'right' }, SelectionMode: { Partial: 'partial' },
  Handle: () => null, Controls: () => null, Background: () => null,
  useNodesState: (initial: unknown[]) => [...require('react').useState(initial), vi.fn()],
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
  vi.unstubAllGlobals();
});

async function setup(snapshot = board, canEdit = true, canAcceptPlan = false, cards: CollaborativeTeamBoard | null = null) {
  const load = vi.fn().mockResolvedValue(snapshot);
  const teamBoard = vi.fn().mockResolvedValue(cards);
  const mutate = vi.fn().mockResolvedValue({ projectId: 'p', revision: 9, repeated: false });
  const pending = vi.fn().mockResolvedValue([]);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    teamBoard, teamWhiteboard: load, mutateTeamWhiteboard: mutate, pendingTeamWhiteboardMutations: pending,
    startTeamWhiteboardWatch: async () => {}, stopTeamWhiteboardWatch: async () => {},
    onTeamWhiteboardEvent: () => () => {}, setTeamWhiteboardSelection: async () => {},
  });
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<TeamSharedWhiteboard workspaceId="ws" projectId="p" memberId="person"
    board={cards} projectMembers={[]} canEdit={canEdit} canAcceptPlan={canAcceptPlan} />));
  return { load, mutate, pending, teamBoard };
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
  await click('.wb-rename-column');
  const input = find<HTMLInputElement>('.wb-column-name');
  input.value = 'Tomorrow';
  await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })); });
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
  expect(find('.team-wb-unsaved').textContent).toContain('Spalte ändern');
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
  expect(flow.fitView).toHaveBeenCalledExactlyOnceWith({ padding: 0.12, maxZoom: 1, duration: 0 });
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
