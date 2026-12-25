// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamSharedWhiteboard } from '../../src/renderer/components/TeamSharedWhiteboard';
import { whiteboardFit, whiteboardFocus } from '../../src/renderer/components/WhiteboardShortcuts';
import type { TeamPlanRequest, TeamWhiteboardSnapshot, TeamWhiteboardWindowEvent } from '../../src/shared/team-whiteboard';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../src/main/team-remote-client';

const fitView = vi.hoisted(() => vi.fn().mockResolvedValue(true));
const initialFit = vi.hoisted(() => vi.fn());
const controlsFit = vi.hoisted(() => vi.fn());

const dropped = { x: 340, y: 180 };
vi.mock('@xyflow/react', () => ({
  MarkerType: { ArrowClosed: 'arrow' }, Position: { Left: 'left', Right: 'right' }, SelectionMode: { Partial: 'partial' },
  Background: () => null, Handle: () => null,
  Controls: ({ fitViewOptions }: { fitViewOptions?: unknown }) => { controlsFit(fitViewOptions); return null; },
  useNodesStore: () => '', useViewportStore: () => '',
  useNodesState: (initial: unknown[]) => { const React = require('react'); const [nodes, setNodes] = React.useState(initial); return [nodes, setNodes, vi.fn()]; },
  ReactFlow: ({ nodes, edges, onInit, onNodeClick, onNodeDragStop, onEdgeClick, onSelectionChange, onPaneClick,
    fitView: fitOnMount, fitViewOptions, children }: {
    fitView?: boolean; fitViewOptions?: unknown;
    nodes: Array<{ id: string; className?: string; selected?: boolean; data: { label: string; editor?: unknown }; position: { x: number; y: number } }>;
    onInit: (api: unknown) => void;
    edges: Array<{ id: string }>; onNodeClick: (event: unknown, node: unknown) => void;
    onNodeDragStop: (event: unknown, node: unknown) => void; onEdgeClick: (event: unknown, edge: unknown) => void;
    onSelectionChange: (selection: { nodes: Array<{ id: string }> }) => void; onPaneClick: () => void;
    children: ReactNode;
  }) => {
    const React = require('react');
    React.useEffect(() => {
      if (fitOnMount) initialFit(fitViewOptions);
      onInit({ fitView, screenToFlowPosition: (point: unknown) => point });
    }, []);
    return <div data-testid="flow">{nodes.map((node) => <button key={node.id} type="button" data-node={node.id} className={node.className} data-x={node.position.x} data-selected={node.selected ? 'true' : 'false'}
    onClick={() => onNodeClick({}, node)} onDoubleClick={() => onNodeDragStop({}, { ...node, position: { ...dropped } })}>{node.data.label}</button>)}
    {edges.map((edge) => <button key={edge.id} type="button" data-edge={edge.id} onClick={() => onEdgeClick({}, edge)}>{edge.id}</button>)}
    {nodes.map((node) => node.data.editor ? <div key={`editor:${node.id}`}>{node.data.editor as ReactNode}</div> : null)}
    <button type="button" data-pane onClick={onPaneClick}>Canvas background</button>
    <button type="button" data-select-pair onClick={() => onSelectionChange({ nodes: [{ id: 'draft' }, { id: 'other' }] })}>Select pair</button>{children}</div>;
  },
}));

async function waitForAutoSave() { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 850)); }); }

const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
const previousHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
afterEach(() => { if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
  if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  if (previousHidden) Object.defineProperty(document, 'hidden', previousHidden); else Reflect.deleteProperty(document, 'hidden');
  fitView.mockClear();
  initialFit.mockClear();
  controlsFit.mockClear();
  Object.assign(dropped, { x: 340, y: 180 });
  vi.useRealTimers(); });

const node = (id: string, planState: 'draft' | 'accepted' = 'draft') => ({ id, projectId: 'p', title: id, description: '', x: 80, y: 70,
  width: null, height: null, shape: 'card' as const, reference: null, createdAt: '', updatedAt: '', revision: 1, planState });
function submittedRequest(input: { mutationId: string; existingCardId?: string | null }): TeamPlanRequest {
  return { id: 'r', projectId: 'p', nodeId: 'draft', sourceRevision: 1, requestMutationId: input.mutationId,
    previewToken: 'request-token', targetColumnId: 'c', existingCardId: input.existingCardId ?? null, title: 'draft', description: '',
    requesterId: 'owner-member', requesterName: 'Alex', status: 'pending', createdAt: '2026-11-29T00:00:00.000Z',
    decidedById: null, decidedByName: null, decidedAt: null, reason: null, cardId: null };
}
function setup(snapshot: TeamWhiteboardSnapshot = { projectId: 'p', revision: 1, nodes: [node('draft'), node('accepted', 'accepted')], edges: [] },
  cards: Array<{ id: string; title: string; description: string; columnId: string; archivedAt: string | null }> = []) {
  let listener: ((event: TeamWhiteboardWindowEvent) => void) | null = null;
  const start = vi.fn().mockResolvedValue(undefined);
  const load = vi.fn().mockResolvedValue(snapshot);
  const mutate = vi.fn().mockResolvedValue({ projectId: 'p', revision: 2, repeated: false });
  const listOutbox = vi.fn().mockResolvedValue([]);
  const discardOutbox = vi.fn().mockResolvedValue(undefined);
  const selection = vi.fn().mockResolvedValue(undefined);
  const previewValue = (input: { existingCardId?: string | null }) => ({ projectId: 'p', nodeId: 'draft', sourceRevision: 1,
    targetColumnId: 'c', mode: input.existingCardId ? 'link' : 'create', cardId: input.existingCardId ?? null,
    cardTitle: input.existingCardId ? cards.find((card) => card.id === input.existingCardId)?.title : 'draft',
    columnName: 'To Do', archived: false, title: 'draft', description: '', previewToken: 'token' });
  const preview = vi.fn().mockImplementation(async (input: { existingCardId?: string | null }) => previewValue(input));
  const previewRequest = vi.fn().mockImplementation(async (input: { existingCardId?: string | null }) => ({ ...previewValue(input), previewToken: 'request-token' }));
  const accept = vi.fn().mockResolvedValue({ projectId: 'p', nodeId: 'draft', cardId: '12345678-1234-4234-8234-123456789abc', revision: 2, repeated: false });
  const listRequests = vi.fn().mockResolvedValue([]);
  const submitRequest = vi.fn().mockImplementation(async input => ({ request: submittedRequest(input), repeated: false }));
  const onOpenCard = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWhiteboard: load, mutateTeamWhiteboard: mutate, setTeamWhiteboardSelection: selection,
    pendingTeamWhiteboardMutations: listOutbox, discardTeamWhiteboardMutation: discardOutbox,
    previewTeamWhiteboardPromotion: preview, acceptTeamWhiteboardPromotion: accept,
    listTeamPlanRequests: listRequests, previewTeamPlanRequest: previewRequest,
    submitTeamPlanRequest: submitRequest,
    startTeamWhiteboardWatch: start, stopTeamWhiteboardWatch: vi.fn().mockResolvedValue(undefined),
    onTeamWhiteboardEvent: (callback: (event: TeamWhiteboardWindowEvent) => void) => { listener = callback; return () => { listener = null; }; },
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const board = { columns: [{ id: 'c', name: 'To Do' }], cards } as unknown as CollaborativeTeamBoard;
  const render = async (canEdit = true, canAcceptPlan = false, canProposePlan = false, memberId = 'owner-member',
    projectMembers?: TeamProjectMember[], projectId = 'p', openNodeId?: string,
    registerLeaveGuard?: (guard: () => boolean) => () => void) => { await act(async () => {
    root.render(<TeamSharedWhiteboard workspaceId="w" projectId={projectId} memberId={memberId} board={board} openNodeId={openNodeId}
      canEdit={canEdit} canAcceptPlan={canAcceptPlan} canProposePlan={canProposePlan} projectMembers={projectMembers} onOpenCard={onOpenCard} registerLeaveGuard={registerLeaveGuard} />);
  }); };
  const emit = (payload: Omit<TeamWhiteboardWindowEvent, 'watchId'>) => { const watchId = start.mock.calls[0]?.[0].watchId;
    if (!watchId || !listener) throw new Error('watch missing'); listener({ watchId, ...payload } as TeamWhiteboardWindowEvent); };
  const cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  return { host, render, emit, cleanup, load, mutate, listOutbox, discardOutbox, selection,
    preview, previewRequest, accept, listRequests, submitRequest, onOpenCard, start };
}

it('offers selection to viewers but keeps a large selection local and connecting disabled', async () => {
  const view = setup({ projectId: 'p', revision: 1, nodes: Array.from({ length: 21 }, (_, i) => node('box' + i)), edges: [] });
  try {
    await view.render(false);
    await act(async () => view.emit({ type: 'connected' }));
    const all = view.host.querySelector<HTMLButtonElement>('.team-wb-toolbar .team-wb-select-all')!;
    expect(all.disabled).toBe(false);
    await act(async () => all.click());
    expect(all.getAttribute('aria-pressed')).toBe('true');
    expect(all.textContent).toContain('21 / 21');
    expect(view.selection).toHaveBeenLastCalledWith(expect.objectContaining({ nodeIds: [] }));
    expect(view.host.querySelector<HTMLButtonElement>('.team-wb-tool-connect')!.disabled).toBe(true);
    await act(async () => all.click());
    expect(all.getAttribute('aria-pressed')).toBe('false');
    expect(view.mutate).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('uses the same proportional margin for F and the fit control on a read-only team canvas', async () => {
  const view = setup();
  try {
    await view.render(false);
    const canvas = view.host.querySelector<HTMLElement>('.team-wb-canvas')!;
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'f' });
    await act(async () => { canvas.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    expect(controlsFit).toHaveBeenLastCalledWith(whiteboardFit);
    expect(initialFit).toHaveBeenLastCalledWith(controlsFit.mock.lastCall![0]);
    expect(fitView).toHaveBeenLastCalledWith(controlsFit.mock.lastCall![0]);
    expect(view.mutate).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('gives the canvas the whole width until something is marked, and says who may only look', async () => {
  const view = setup();
  try {
    await view.render(false);
    expect(view.host.querySelector('.team-wb-inspector')).toBeNull();
    expect(view.host.querySelector('.team-wb-workspace')!.classList.contains('has-details')).toBe(false);
    expect(view.host.querySelector('.team-wb-heading')!.textContent).toContain('Für dieses Projekt hast du Leserechte.');
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-wb-select-all')!.click());
    expect(view.host.querySelector('.team-wb-workspace')!.classList.contains('has-details')).toBe(true);
    expect(view.host.querySelector('.team-wb-inspector')!.textContent).not.toBe('');
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-wb-select-all')!.click());
    expect(view.host.querySelector('.team-wb-inspector')).toBeNull();
    await view.render();
    expect(view.host.querySelector('.team-wb-heading')!.textContent).not.toContain('Leserechte');
  } finally { await view.cleanup(); }
});

it('explains on request why select all is unavailable on an empty canvas', async () => {
  const view = setup({ projectId: 'p', revision: 1, nodes: [], edges: [] });
  try {
    await view.render();
    const all = view.host.querySelector<HTMLButtonElement>('.team-wb-select-all')!;
    // Natively disabled buttons cannot be focused, so the reason would never reach a keyboard.
    expect(all.disabled).toBe(false);
    expect(all.getAttribute('aria-disabled')).toBe('true');
    expect(all.getAttribute('aria-description')).toContain('Box');
    expect(view.host.querySelector('.sketch-rail-hint')).toBeNull();
    await act(async () => all.click());
    expect(view.host.querySelector('.sketch-rail-hint')?.textContent).toBe('Füge zuerst eine Box hinzu.');
    expect(all.getAttribute('aria-pressed')).toBe('false');
    await act(async () => { all.focus(); all.blur(); });
    expect(view.host.querySelector('.sketch-rail-hint')).toBeNull();
  } finally { await view.cleanup(); }
});

it('tells an outdated, disconnected or conflicting state apart from a live board', async () => {
  const view = setup();
  const status = () => view.host.querySelector('.team-wb-connection')!;
  try {
    await view.render();
    await act(async () => view.emit({ type: 'connected' }));
    expect(status().querySelector('.is-live')).not.toBeNull();
    view.load.mockRejectedValueOnce(new Error('Host antwortet nicht'));
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-wb-status > button')!.click());
    expect(status().querySelector('.is-live')).toBeNull();
    expect(status().textContent).toBe('Stand veraltet');
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-wb-status > button')!.click());
    expect(status().querySelector('.is-live')).not.toBeNull();
  } finally { await view.cleanup(); }
});

it('counts waiting and conflicting changes in the status, also without a connection', async () => {
  const view = setup();
  const status = () => view.host.querySelector('.team-wb-connection')!;
  view.listOutbox.mockResolvedValue((['conflict', 'pending', 'uncertain'] as const).map((state, index) =>
    ({ mutationId: 'm' + index, state, operation: { kind: 'delete-node', id: 'draft', expectedRevision: 1 } })));
  try {
    vi.useFakeTimers();
    await view.render();
    await act(async () => view.emit({ type: 'connected' }));
    // The one that is only just on its way joins in once it has waited a few seconds.
    expect(status().textContent).toBe('Konflikte: 1 · Ausstehend: 1');
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(status().textContent).toBe('Konflikte: 1 · Ausstehend: 2');
    expect(status().querySelector('.is-conflict')).not.toBeNull();
    await act(async () => view.emit({ type: 'error', message: 'Verbindung weg' }));
    expect(status().textContent).toBe('Verbindung unterbrochen · Konflikte: 1 · Ausstehend: 2');
  } finally { vi.useRealTimers(); await view.cleanup(); }
});

it('shows shared drafts and accepted objects separately, and blocks edits to accepted objects', async () => {
  const view = setup();
  try { await view.render();
    expect(view.host.textContent).toContain('Entwürfe fließen erst nach separater Freigabe');
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="accepted"]')!.click());
    expect(view.host.textContent).toContain('Freigegeben');
    expect(view.host.querySelector<HTMLButtonElement>('button[type="submit"]')).toBeNull();
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    expect(view.host.textContent).toContain('Alle Änderungen gespeichert');
  } finally { await view.cleanup(); }
});

it('confirms removal of the selected shared draft and forgets the prompt after changing cards', async () => {
  const view = setup();
  const click = async (target: string) => act(async () => view.host.querySelector<HTMLButtonElement>(target)!.click());
  try {
    await view.render();
    await click('[data-node="draft"]');
    await click('.team-wb-actions .team-wb-danger');
    expect(view.host.querySelector('.team-wb-remove')?.textContent).toContain('Für alle löschen');
    await click('.team-wb-remove button');
    expect(view.host.querySelector('.team-wb-remove')).toBeNull();
    await click('.team-wb-actions .team-wb-danger');
    await click('[data-node="accepted"]');
    await click('[data-node="draft"]');
    expect(view.host.querySelector('.team-wb-remove')).toBeNull();
    expect(view.mutate).not.toHaveBeenCalled();
    view.mutate.mockResolvedValue({ projectId: 'p', revision: 2, repeated: false, deletedId: 'draft' });
    await click('.team-wb-actions .team-wb-danger');
    await click('.team-wb-remove .team-wb-danger');
    expect(view.mutate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      operation: expect.objectContaining({ kind: 'delete-node', id: 'draft' }),
    }));
  } finally { await view.cleanup(); }
});

it('shows the compact tool palette, drops an empty canvas draft and automatically creates a filled one', async () => {
  const view = setup({ projectId: 'p', revision: 1, nodes: [], edges: [] });
  try {
    await view.render();
    expect(view.host.querySelector('.team-wb-tool-add')).toBeTruthy();
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-wb-tool-add')!.click());
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-wb-tool-palette button[data-shape="card"]')!.click());
    expect(view.host.querySelector<HTMLInputElement>('[aria-label="Box beschriften"]')).toBeTruthy();
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-pane]')!.click());
    expect(view.host.querySelector<HTMLInputElement>('[aria-label="Box beschriften"]')).toBeNull();
    expect(view.mutate).not.toHaveBeenCalled();
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-wb-tool-add')!.click());
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-wb-tool-palette button[data-shape="card"]')!.click());
    const title = view.host.querySelector<HTMLInputElement>('[aria-label="Box beschriften"]')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'Shared direction');
      title.dispatchEvent(new Event('input', { bubbles: true })); });
    await waitForAutoSave();
    expect(view.mutate).toHaveBeenCalledWith(expect.objectContaining({ operation: expect.objectContaining({
      kind: 'create-node', shape: 'card', title: 'Shared direction' }) }));
  } finally { await view.cleanup(); }
});

it('creates notes directly from the shared rail and continues typing on the acknowledged draft', async () => {
  const view = setup({ projectId: 'p', revision: 1, nodes: [], edges: [] });
  try {
    await view.render();
    const tool = view.host.querySelector<HTMLButtonElement>('.team-wb-toolbar [data-tool="note"]')!;
    expect(tool.draggable).toBe(true);
    const transfer = { setData: vi.fn() };
    tool.dispatchEvent(Object.assign(new Event('dragstart', { bubbles: true }), { dataTransfer: transfer }));
    expect(transfer.setData).toHaveBeenCalledWith('application/x-branchloom-team-whiteboard-shape', 'note');
    await act(async () => tool.click());
    const editor = view.host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Notiz schreiben"]')!;
    const set = (field: HTMLTextAreaElement, value: string) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    await act(async () => set(editor, 'Review\nMore details'));
    const saved = { ...node('saved'), title: 'Review', description: 'More details', shape: 'note' };
    view.mutate.mockResolvedValue({ projectId: 'p', revision: 2, repeated: false, node: saved });
    view.load.mockResolvedValue({ projectId: 'p', revision: 2, nodes: [saved], edges: [] });
    editor.setSelectionRange(3, 5);
    await waitForAutoSave();
    const next = view.host.querySelector<HTMLTextAreaElement>('.sketch-text-editor')!;
    expect(document.activeElement).toBe(next);
    expect([next.selectionStart, next.selectionEnd]).toEqual([3, 5]);
    expect(next.value).toBe('Review\nMore details');
    await act(async () => set(next, 'Review\nMore details added'));
    await waitForAutoSave();
    expect(view.mutate).toHaveBeenLastCalledWith(expect.objectContaining({
      operation: expect.objectContaining({ kind: 'update-node', id: 'saved', description: 'More details added' }),
    }));
  } finally { await view.cleanup(); }
});

it('opens a linked draft in the inspector and frames only its selected box on the initial canvas', async () => {
  const view = setup({ projectId: 'p', revision: 1, nodes: [node('other'), { ...node('linked'), x: 7000 }], edges: [] });
  try {
    await view.render(true, false, false, 'owner-member', undefined, 'p', 'linked');
    expect(view.host.querySelector<HTMLInputElement>('.team-wb-inspector form input')?.value).toBe('linked');
    expect(view.host.querySelector('[data-node="linked"]')?.getAttribute('data-selected')).toBe('true');
    expect(view.host.querySelector('[data-node="other"]')?.getAttribute('data-selected')).toBe('false');
    expect(view.host.querySelector('.team-wb-ai-discussion')).not.toBeNull();
    expect(initialFit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ nodes: [{ id: 'linked' }], padding: whiteboardFocus.padding }));
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="other"]')!.click());
    await act(async () => view.emit({ type: 'connected' }));
    expect(view.host.querySelector('[data-node="other"]')?.getAttribute('data-selected')).toBe('true');
    expect(view.host.querySelector('[data-node="linked"]')?.getAttribute('data-selected')).toBe('false');
    expect(initialFit).toHaveBeenCalledOnce();
    expect(fitView).not.toHaveBeenCalled();
    expect(view.mutate).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('reports a missing linked draft without selecting a different box', async () => {
  const view = setup();
  try {
    await view.render(false, false, false, 'member', undefined, 'p', 'missing');
    expect(view.host.textContent).toContain('nicht mehr verfügbar');
    expect(view.host.querySelector('[data-selected="true"]')).toBeNull();
    expect(view.host.querySelector('.team-wb-inspector form')).toBeNull();
    expect(view.mutate).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('keeps a selected saved box selected across a coordinator snapshot refresh', async () => {
  const view = setup();
  try {
    await view.render();
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    await act(async () => view.emit({ type: 'connected' }));
    expect(view.load).toHaveBeenCalledTimes(2);
    expect(view.host.querySelector('[data-node="draft"]')?.getAttribute('data-selected')).toBe('true');
    expect(view.host.querySelector('.team-wb-ai-discussion')).not.toBeNull();
  } finally { await view.cleanup(); }
});

it('keeps a local text edit while rebasing an unrelated live position change', async () => {
  const view = setup();
  try {
    await view.render();
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    const description = view.host.querySelector<HTMLTextAreaElement>('.team-wb-inspector form textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(description, 'Local context');
      description.dispatchEvent(new Event('input', { bubbles: true }));
    });
    view.load.mockResolvedValueOnce({ projectId: 'p', revision: 2,
      nodes: [{ ...node('draft'), x: 220, revision: 2 }, node('accepted', 'accepted')], edges: [] });
    await act(async () => view.emit({ type: 'connected' }));
    expect(view.host.querySelector<HTMLInputElement>('.team-wb-coordinates input')?.value).toBe('220');
    expect(description.value).toBe('Local context');
    await waitForAutoSave();
    expect(view.mutate).toHaveBeenCalledWith(expect.objectContaining({ operation: {
      kind: 'update-node', id: 'draft', expectedRevision: 1,
      description: 'Local context', base: { description: '' },
    } }));
  } finally { await view.cleanup(); }
});

it('keeps typing queued before the live refresh paints', async () => {
  const view = setup();
  try {
    await view.render();
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    const description = view.host.querySelector<HTMLTextAreaElement>('.team-wb-inspector form textarea')!;
    view.load.mockResolvedValueOnce({ projectId: 'p', revision: 2,
      nodes: [{ ...node('draft'), x: 220, revision: 2 }, node('accepted', 'accepted')], edges: [] });
    await act(async () => {
      view.emit({ type: 'connected' });
      await Promise.resolve();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(description, 'Queued typing');
      description.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(description.value).toBe('Queued typing');
    expect(view.host.querySelector<HTMLInputElement>('.team-wb-coordinates input')?.value).toBe('220');
    expect(view.host.querySelector('[data-node="draft"]')?.getAttribute('data-x')).toBe('220');
    await waitForAutoSave();
    expect(view.mutate).toHaveBeenCalledWith(expect.objectContaining({ operation: {
      kind: 'update-node', id: 'draft', expectedRevision: 2,
      description: 'Queued typing', base: { description: '' },
    } }));
  } finally { await view.cleanup(); }
});

/** Answers like the host, which rounds places to two decimals and drops spaces at the ends of a text. */
function hostKeeps(view: ReturnType<typeof setup>) {
  let saved = node('draft');
  const snapshot = () => ({ projectId: 'p', revision: saved.revision, nodes: [saved, node('accepted', 'accepted')], edges: [] });
  const round = (value: number) => Math.round(value * 100) / 100;
  view.load.mockImplementation(async () => snapshot());
  view.mutate.mockImplementation(async ({ operation }: { operation: Partial<typeof saved> & { base?: Partial<typeof saved> } }) => {
    for (const [field, value] of Object.entries(operation.base ?? {}))
      if (saved[field as keyof typeof saved] !== value) throw new Error('409 revision conflict');
    saved = { ...saved, revision: saved.revision + 1,
      ...(operation.title !== undefined && { title: operation.title.trim() }),
      ...(operation.description !== undefined && { description: operation.description.trim() }),
      ...(operation.x !== undefined && { x: round(operation.x) }), ...(operation.y !== undefined && { y: round(operation.y) }) };
    return { projectId: 'p', revision: saved.revision, repeated: false, node: saved };
  });
  return () => saved;
}

it('takes a moved box as saved although the host rounds its place', async () => {
  const view = setup(), saved = hostKeeps(view);
  try {
    await view.render();
    Object.assign(dropped, { x: 639.590312, y: 352.684119 });
    await act(async () => { view.host.querySelector('[data-node="draft"]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
    await waitForAutoSave();
    expect(saved()).toMatchObject({ x: 639.59, y: 352.68 });
    await waitForAutoSave();
    expect(view.mutate).toHaveBeenCalledTimes(1);
    expect(view.host.querySelector<HTMLInputElement>('.team-wb-coordinates input')?.value).toBe('639.59');
    // The next move starts from the place the host kept.
    Object.assign(dropped, { x: 100.004999, y: 352.68 });
    await act(async () => { view.host.querySelector('[data-node="draft"]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
    await waitForAutoSave(); await waitForAutoSave();
    expect(view.mutate).toHaveBeenCalledTimes(2);
    expect(view.mutate).toHaveBeenLastCalledWith(expect.objectContaining({ operation: {
      kind: 'update-node', id: 'draft', expectedRevision: 2, x: 100.004999, base: { x: 639.59 },
    } }));
    expect(saved()).toMatchObject({ x: 100, y: 352.68 });
  } finally { await view.cleanup(); }
});

it('saves a text ending in a space once and leaves the space to the person typing', async () => {
  const view = setup(), saved = hostKeeps(view);
  const type = (field: HTMLTextAreaElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  try {
    await view.render();
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    const description = () => view.host.querySelector<HTMLTextAreaElement>('.team-wb-inspector form textarea')!;
    await type(description(), 'Open at nine ');
    await waitForAutoSave(); await waitForAutoSave();
    expect(view.mutate).toHaveBeenCalledTimes(1);
    expect(saved().description).toBe('Open at nine');
    expect(description().value).toBe('Open at nine ');
    await type(description(), 'Open at nine o\u2019clock');
    await waitForAutoSave(); await waitForAutoSave();
    expect(view.mutate).toHaveBeenCalledTimes(2);
    expect(saved().description).toBe('Open at nine o\u2019clock');
  } finally { await view.cleanup(); }
});

it('does not rebase a local Whiteboard text edit over a colleague edit to the same field', async () => {
  const view = setup();
  view.mutate.mockRejectedValueOnce(new Error('409 revision conflict'));
  try {
    await view.render();
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    const description = view.host.querySelector<HTMLTextAreaElement>('.team-wb-inspector form textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(description, 'Local context');
      description.dispatchEvent(new Event('input', { bubbles: true }));
    });
    view.load.mockResolvedValueOnce({ projectId: 'p', revision: 2,
      nodes: [{ ...node('draft'), description: 'Colleague context', revision: 2 }, node('accepted', 'accepted')], edges: [] });
    await act(async () => view.emit({ type: 'connected' }));
    expect(description.value).toBe('Local context');
    await waitForAutoSave();
    expect(view.mutate).toHaveBeenCalledWith(expect.objectContaining({ operation: {
      kind: 'update-node', id: 'draft', expectedRevision: 1,
      description: 'Local context', base: { description: '' },
    } }));
    expect(description.value).toBe('Local context');
    expect(view.host.textContent).toContain('Dein Entwurf bleibt hier');
  } finally { await view.cleanup(); }
});

it('drops a selected AI source when the coordinator snapshot cannot be authorized', async () => {
  const view = setup();
  try {
    await view.render();
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    expect(view.host.querySelector('.team-wb-ai-discussion')).not.toBeNull();
    view.load.mockRejectedValueOnce(new Error('403 project access revoked'));
    await act(async () => view.emit({ type: 'connected' }));
    expect(view.host.querySelector('.team-wb-ai-discussion')).toBeNull();
    expect(view.host.querySelector('[data-node="draft"]')?.getAttribute('data-selected')).toBe('false');
  } finally { await view.cleanup(); }
});

it('clears a Whiteboard selection when the signed-in member changes', async () => {
  const view = setup();
  try {
    await view.render();
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    expect(view.host.querySelector('.team-wb-ai-discussion')).not.toBeNull();
    await view.render(true, false, false, 'different-member');
    expect(view.host.querySelector('.team-wb-ai-discussion')).toBeNull();
  } finally { await view.cleanup(); }
});

it('opens the two-box plan composer only for an explicit pair selection', async () => {
  const second = node('other');
  const first = node('draft');
  const edge = { id: 'between', projectId: 'p', sourceId: 'draft', targetId: 'other', label: '', lineStyle: 'solid' as const,
    endMarker: 'arrow' as const, createdAt: '', updatedAt: '', revision: 1, planState: 'draft' as const };
  const view = setup({ projectId: 'p', revision: 1, nodes: [first, second], edges: [edge] });
  try {
    await view.render(true, false, true);
    expect(view.host.textContent).not.toContain('Gemeinsam planen');
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-select-pair]')!.click());
    expect(view.host.textContent).toContain('Gemeinsam planen');
    expect(view.host.textContent).toContain('Verbindung wählen');
  } finally { await view.cleanup(); }
});

it('retains an uncertain mutation ID for deliberate retry and refreshes from coordinator', async () => {
  const view = setup(); view.mutate.mockRejectedValueOnce(new Error('Network lost')).mockResolvedValueOnce({ revision: 2, repeated: true });
  try { await view.render();
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    const description = view.host.querySelector<HTMLTextAreaElement>('.team-wb-inspector form textarea')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(description, 'Unsent edit');
      description.dispatchEvent(new Event('input', { bubbles: true })); });
    await waitForAutoSave();
    expect(view.host.textContent).toContain('Dein Entwurf bleibt hier');
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="accepted"]')!.click());
    expect(view.host.textContent).toContain('Änderung nicht bestätigt. Sende sie noch einmal');
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(view.host.textContent).toContain('Änderung nicht bestätigt');
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-wb-unsaved button')!.click());
    expect(view.mutate).toHaveBeenCalledTimes(2);
    expect(view.mutate.mock.calls[1][0].mutationId).toBe(view.mutate.mock.calls[0][0].mutationId);
    expect(view.load.mock.calls.length).toBeGreaterThan(1);
  } finally { await view.cleanup(); }
});

it('restores a protected uncertain mutation after remount and retries only on an explicit click', async () => {
  const stored: Array<{ workspaceId: string; projectId: string; mutationId: string; operation: unknown; state: string }> = [];
  const first = setup();
  first.listOutbox.mockImplementation(async () => [...stored]);
  first.mutate.mockImplementationOnce(async (input) => { stored.push({ ...input, state: 'uncertain' }); throw new Error('Network lost'); });
  try { await first.render();
    await act(async () => first.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    const description = first.host.querySelector<HTMLTextAreaElement>('.team-wb-inspector form textarea')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(description, 'Unsent edit');
      description.dispatchEvent(new Event('input', { bubbles: true })); });
    await waitForAutoSave();
    expect(stored).toHaveLength(1);
    expect(first.host.textContent).toContain('Antwort unklar');
    expect(first.host.textContent).toContain('Deine Änderung ist noch nicht gespeichert');
  } finally { await first.cleanup(); }

  const second = setup();
  second.listOutbox.mockImplementation(async () => [...stored]);
  second.mutate.mockImplementation(async () => { stored.length = 0; return { projectId: 'p', revision: 2, repeated: true }; });
  try { await second.render();
    expect(second.host.textContent).toContain('Antwort unklar');
    expect(second.mutate).not.toHaveBeenCalled();
    await act(async () => second.emit({ type: 'connected' }));
    await act(async () => second.host.querySelector<HTMLButtonElement>('.team-wb-outbox-actions button')!.click());
    expect(second.mutate).toHaveBeenCalledWith(expect.objectContaining({ mutationId: first.mutate.mock.calls[0][0].mutationId }));
    expect(second.host.textContent).toContain('Host hat die Änderung bestätigt');
    expect(second.host.textContent).not.toContain('Antwort unklar');
  } finally { await second.cleanup(); }
});

it('keeps a conflicting mutation local until explicit retry or two-step discard', async () => {
  const item = { workspaceId: 'w', projectId: 'p', mutationId: '4b19a70c-01e2-4e4a-8c11-9acd3a62b1b2',
    operation: { kind: 'update-node' as const, id: 'draft', expectedRevision: 1, title: 'New title', description: 'Unsent local context' }, state: 'conflict' as const };
  const view = setup();
  view.listOutbox.mockResolvedValue([item]);
  view.mutate.mockRejectedValue(new Error('409 revision conflict'));
  try { await view.render();
    expect(view.host.textContent).toContain('Inzwischen anders geändert');
    expect(view.mutate).not.toHaveBeenCalled();
    await act(async () => view.host.querySelector<HTMLElement>('.team-wb-outbox-review summary')!.click());
    expect(view.host.querySelector<HTMLInputElement>('.team-wb-outbox-review input')?.value).toBe('New title');
    expect(view.host.querySelector<HTMLTextAreaElement>('.team-wb-outbox-review textarea')?.value).toBe('Unsent local context');
    expect(view.host.querySelector<HTMLTextAreaElement>('.team-wb-outbox-review textarea')?.readOnly).toBe(true);
    expect(view.mutate).not.toHaveBeenCalled();
    await act(async () => view.emit({ type: 'connected' }));
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-wb-outbox-actions button')!.click());
    expect(view.mutate).toHaveBeenCalledWith({ workspaceId: 'w', projectId: 'p', expectedMemberId: 'owner-member',
      mutationId: item.mutationId, operation: item.operation });
    expect(view.host.textContent).toContain('Inzwischen anders geändert');
    expect(view.host.textContent).not.toContain('Host hat die Änderung bestätigt');
    const discard = [...view.host.querySelectorAll<HTMLButtonElement>('.team-wb-outbox-actions button')].find((button) => button.textContent === 'Verwerfen…')!;
    await act(async () => discard.click());
    expect(view.discardOutbox).not.toHaveBeenCalled();
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-wb-outbox-actions .team-wb-danger')!.click());
    expect(view.discardOutbox).toHaveBeenCalledWith({ workspaceId: 'w', projectId: 'p', mutationId: item.mutationId });
  } finally { await view.cleanup(); }
});

it('does not starve a slow initial snapshot when polling happens before it resolves', async () => {
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  const view = setup();
  let resolveFirst!: (value: TeamWhiteboardSnapshot) => void;
  const first = new Promise<TeamWhiteboardSnapshot>((resolve) => { resolveFirst = resolve; });
  const data: TeamWhiteboardSnapshot = { projectId: 'p', revision: 1, nodes: [node('slow')], edges: [] };
  view.load.mockReset().mockReturnValueOnce(first).mockResolvedValue(data);
  try {
    vi.useFakeTimers();
    await view.render();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_100); });
    expect(view.load).toHaveBeenCalledTimes(1);
    await act(async () => { resolveFirst(data); await Promise.resolve(); });
    expect(view.host.textContent).toContain('slow');
    expect(view.load).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); await view.cleanup(); }
});

it('shows explicit admin preview and confirmation, while an editor has no promotion control', async () => {
  const editor = setup();
  try { await editor.render(true, false);
    await act(async () => editor.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    expect(editor.host.textContent).not.toContain('Als Aufgabe übernehmen');
  } finally { await editor.cleanup(); }
  const admin = setup();
  try { await admin.render(true, true);
    await act(async () => admin.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    const target = admin.host.querySelector<HTMLSelectElement>('.team-wb-promotion label:nth-of-type(2) select')!;
    await act(async () => { target.value = 'c'; target.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => admin.host.querySelector<HTMLButtonElement>('.team-wb-preview-button')!.click());
    expect(admin.preview).toHaveBeenCalledWith({ workspaceId: 'w', projectId: 'p', nodeId: 'draft', targetColumnId: 'c', existingCardId: null });
    expect(admin.accept).not.toHaveBeenCalled();
    await act(async () => admin.host.querySelector<HTMLButtonElement>('.team-wb-promotion-preview button')!.click());
    expect(admin.accept).toHaveBeenCalledTimes(1);
    expect(admin.host.textContent).toContain('Kein Agent wurde gestartet');
  } finally { await admin.cleanup(); }
});

it('retries an uncertain admin acceptance using the same mutation ID', async () => {
  const view = setup(); view.accept.mockRejectedValueOnce(new Error('Coordinator unavailable'))
    .mockResolvedValueOnce({ projectId: 'p', nodeId: 'draft', cardId: '12345678-1234-4234-8234-123456789abc', revision: 2, repeated: true });
  try { await view.render(true, true);
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    const target = view.host.querySelector<HTMLSelectElement>('.team-wb-promotion label:nth-of-type(2) select')!;
    await act(async () => { target.value = 'c'; target.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-wb-preview-button')!.click());
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-wb-promotion-preview button')!.click());
    expect(view.host.textContent).toContain('Kartenfreigabe noch ungeklärt');
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="accepted"]')!.click());
    expect(view.host.textContent).toContain('nicht gespeicherten Entwurf');
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-wb-promotion-preview button')!.click());
    expect(view.accept).toHaveBeenCalledTimes(2);
    expect(view.accept.mock.calls[1][0].mutationId).toBe(view.accept.mock.calls[0][0].mutationId);
  } finally { await view.cleanup(); }
});

it('lets a member request admin review without creating a card or starting an agent', async () => {
  const view = setup();
  try { await view.render(true, false, true);
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    expect(view.host.textContent).toContain('Als Aufgabe vorschlagen');
    expect(view.host.textContent).not.toContain('Als Karte übernehmen');
    const target = view.host.querySelector<HTMLSelectElement>('[aria-label="Skizze zur Freigabe einreichen"] label:nth-of-type(2) select')!;
    await act(async () => { target.value = 'c'; target.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => view.host.querySelector<HTMLButtonElement>('[aria-label="Skizze zur Freigabe einreichen"] .team-wb-preview-button')!.click());
    expect(view.previewRequest).toHaveBeenCalledWith({ workspaceId: 'w', projectId: 'p',
      nodeId: 'draft', targetColumnId: 'c', existingCardId: null });
    expect(view.submitRequest).not.toHaveBeenCalled();
    await act(async () => view.host.querySelector<HTMLButtonElement>('[aria-label="Skizze zur Freigabe einreichen"] .team-wb-promotion-preview button')!.click());
    expect(view.submitRequest).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'w', projectId: 'p',
      nodeId: 'draft', targetColumnId: 'c', sourceRevision: 1, previewToken: 'request-token' }));
    expect(view.accept).not.toHaveBeenCalled();
    expect(view.host.textContent).toContain('noch keine Karte und kein Agentenstart');
  } finally { await view.cleanup(); }
});

async function submitForReview(view: ReturnType<typeof setup>) {
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  vi.useFakeTimers();
  await view.render(true, false, true);
  await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
  const form = view.host.querySelector<HTMLElement>('[aria-label="Skizze zur Freigabe einreichen"]')!;
  const target = form.querySelector<HTMLSelectElement>('label:nth-of-type(2) select')!;
  await act(async () => { target.value = 'c'; target.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => form.querySelector<HTMLButtonElement>('.team-wb-preview-button')!.click());
  await act(async () => form.querySelector<HTMLButtonElement>('.team-wb-promotion-preview button')!.click());
  return submittedRequest(view.submitRequest.mock.calls[0]![0]);
}
const pollRequests = () => act(async () => { await vi.advanceTimersByTimeAsync(5_000); });

it('replaces the submitted notice with the exact rejection and clears it on a fresh proposal', async () => {
  const view = setup();
  try {
    const request = await submitForReview(view);
    expect(view.listRequests).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'w', projectId: 'p', expectedMemberId: request.requesterId });
    expect(view.host.textContent).toContain('Antrag eingereicht');
    const decision = { ...request, status: 'rejected', reason: 'Bitte Umfang eingrenzen.' };
    view.listRequests.mockResolvedValue([decision]);
    await pollRequests();
    expect(view.host.textContent).not.toContain('Antrag eingereicht');
    expect(view.host.querySelector('.team-wb-request-feedback')?.textContent).toContain('abgelehnt');
    expect(view.host.textContent).toContain(decision.reason);
    expect(view.host.querySelector('.team-wb-request-feedback button')).toBeNull();
    const form = view.host.querySelector<HTMLElement>('[aria-label="Skizze zur Freigabe einreichen"]')!;
    await act(async () => form.querySelector<HTMLButtonElement>('.team-wb-preview-button')!.click());
    await act(async () => form.querySelector<HTMLButtonElement>('.team-wb-promotion-preview button')!.click());
    expect(view.submitRequest.mock.calls[1]![0].mutationId).not.toBe(request.requestMutationId);
    expect(view.host.textContent).toContain('Antrag eingereicht');
    expect(view.host.textContent).not.toContain(decision.reason);
    expect(view.accept).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('shows only a confirmed approval and opens the returned card even after the sketch revision changes', async () => {
  const view = setup();
  try {
    const request = await submitForReview(view);
    view.listRequests.mockResolvedValue([{ ...request, status: 'approved', cardId: 'result', reason: null }]);
    await pollRequests();
    expect(view.host.querySelector('[aria-label="Skizze zur Freigabe einreichen"]')).toBeNull();
    view.load.mockResolvedValue({ projectId: 'p', revision: 2, nodes: [{ ...node('draft', 'accepted'), revision: 2 }], edges: [] });
    await pollRequests();
    const feedback = view.host.querySelector<HTMLElement>('.team-wb-request-feedback')!;
    expect(feedback.textContent).toContain('freigegeben');
    expect(view.host.textContent).not.toContain('Antrag eingereicht');
    expect(view.onOpenCard).not.toHaveBeenCalled();
    await act(async () => feedback.querySelector('button')!.click());
    expect(view.onOpenCard).toHaveBeenCalledExactlyOnceWith('result');
  } finally { await view.cleanup(); }
});

it('does not infer a decision from missing or unrelated requests for the same sketch', async () => {
  const view = setup();
  try {
    const request = await submitForReview(view);
    view.listRequests.mockResolvedValue([]);
    await pollRequests();
    expect(view.host.querySelector('.team-wb-request-feedback')).toBeNull();
    const other = [{ id: 'another' }, { requestMutationId: 'earlier' }, { requesterId: 'other' }, { projectId: 'elsewhere' },
      { nodeId: 'other' }, { sourceRevision: 2 }, { targetColumnId: 'next' }, { existingCardId: 'link' }, { previewToken: 'changed' }];
    view.listRequests.mockResolvedValue(other.map(change => ({ ...request, ...change, status: 'rejected', reason: 'Unrelated review' })));
    await pollRequests();
    expect(view.host.querySelector('.team-wb-request-feedback')).toBeNull();
    expect(view.host.textContent).not.toContain('Unrelated review');
  } finally { await view.cleanup(); }
});

it('recovers the exact uncertain proposal on polling, then hides its decision when access cannot be confirmed', async () => {
  const view = setup();
  view.submitRequest.mockRejectedValueOnce(new Error('Network lost'));
  try {
    const request = await submitForReview(view);
    expect(view.host.textContent).toContain('Antrag noch ungeklärt');
    view.listRequests.mockResolvedValue([{ ...request, status: 'rejected', reason: 'Check the plan' }]);
    await pollRequests();
    expect(view.host.textContent).not.toContain('Antrag noch ungeklärt');
    expect(view.host.textContent).toContain('Check the plan');
    view.listRequests.mockRejectedValueOnce(new Error('Team access was revoked'));
    await pollRequests();
    expect(view.host.textContent).not.toContain('Check the plan');
    expect(view.host.querySelector('.team-wb-request-feedback')).toBeNull();
    expect(view.submitRequest).toHaveBeenCalledOnce();
  } finally { await view.cleanup(); }
});

it.each(['member', 'project', 'rights'] as const)('drops a late request decision after a %s change', async change => {
  const view = setup();
  try {
    const request = await submitForReview(view);
    let finish!: (value: TeamPlanRequest[]) => void;
    view.listRequests.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await pollRequests();
    await view.render(true, false, change !== 'rights', change === 'member' ? 'other' : request.requesterId,
      undefined, change === 'project' ? 'elsewhere' : 'p');
    await act(async () => finish([{ ...request, status: 'rejected', reason: 'Old review' }]));
    expect(view.host.textContent).not.toContain('Old review');
    expect(view.host.querySelector('.team-wb-request-feedback')).toBeNull();
  } finally { await view.cleanup(); }
});

it.each(['a decision', 'lost access'])('ignores a delayed pending reply after a poll confirms %s', async outcome => {
  const view = setup();
  let finish!: (value: { request: TeamPlanRequest; repeated: boolean }) => void;
  view.submitRequest.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  try {
    const request = await submitForReview(view);
    if (outcome === 'lost access') view.listRequests.mockRejectedValueOnce(new Error('Access revoked'));
    else view.listRequests.mockResolvedValue([{ ...request, status: 'rejected', reason: 'Please revise' }]);
    await pollRequests();
    await act(async () => finish({ request, repeated: false }));
    if (outcome === 'lost access') expect(view.host.querySelector('.team-wb-request-feedback')).toBeNull();
    else expect(view.host.textContent).toContain('Please revise');
    expect(view.host.textContent).not.toContain('Antrag eingereicht');
  } finally { await view.cleanup(); }
});

it('shows a sourced existing-card choice and sends its ID only after member confirmation', async () => {
  const cardId = '12345678-1234-4234-8234-123456789abc';
  const view = setup(undefined, [{ id: cardId, title: 'Board source', description: 'Canonical work order',
    columnId: 'c', archivedAt: null }]);
  try {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    vi.useFakeTimers();
    await view.render(true, false, true);
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    const section = view.host.querySelector<HTMLElement>('[aria-label="Skizze zur Freigabe einreichen"]')!;
    const mode = section.querySelector<HTMLSelectElement>('label:first-of-type select')!;
    await act(async () => { mode.value = 'link'; mode.dispatchEvent(new Event('change', { bubbles: true })); });
    const card = section.querySelector<HTMLSelectElement>('label:nth-of-type(2) select')!;
    await act(async () => { card.value = cardId; card.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => section.querySelector<HTMLButtonElement>('.team-wb-preview-button')!.click());
    expect(view.previewRequest).toHaveBeenCalledWith({ workspaceId: 'w', projectId: 'p',
      nodeId: 'draft', targetColumnId: 'c', existingCardId: cardId });
    expect(section.textContent).toContain(`Bestehende Karte · #${cardId.slice(0, 8)}`);
    expect(section.textContent).not.toContain('Canonical work order');
    expect(view.submitRequest).not.toHaveBeenCalled();
    await act(async () => section.querySelector<HTMLButtonElement>('.team-wb-promotion-preview button')!.click());
    expect(view.submitRequest).toHaveBeenCalledWith(expect.objectContaining({
      existingCardId: cardId, targetColumnId: 'c', previewToken: 'request-token' }));
    expect(view.accept).not.toHaveBeenCalled();
    expect(view.host.textContent).toContain('Verknüpfung beantragt');
    const request = submittedRequest(view.submitRequest.mock.calls[0]![0]);
    view.listRequests.mockResolvedValue([{ ...request, status: 'approved', cardId: 'other' }]);
    await pollRequests();
    expect(view.host.querySelector('.team-wb-request-feedback button')).toBeNull();
    view.listRequests.mockResolvedValue([{ ...request, status: 'approved', cardId }]);
    await pollRequests();
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-wb-request-feedback button')!.click());
    expect(view.onOpenCard).toHaveBeenCalledExactlyOnceWith(cardId);
  } finally { await view.cleanup(); }
});

it('invalidates an admin link preview when the selected existing card changes', async () => {
  const first = '12345678-1234-4234-8234-123456789abc';
  const second = '22345678-1234-4234-8234-123456789abc';
  const view = setup(undefined, [first, second].map((id) => ({ id, title: `Card ${id.slice(0, 2)}`,
    description: 'Canonical work order', columnId: 'c', archivedAt: null })));
  try {
    await view.render(true, true);
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    const section = view.host.querySelector<HTMLElement>('[aria-label="Skizze als Aufgabe freigeben"]')!;
    const mode = section.querySelector<HTMLSelectElement>('label:first-of-type select')!;
    await act(async () => { mode.value = 'link'; mode.dispatchEvent(new Event('change', { bubbles: true })); });
    const card = section.querySelector<HTMLSelectElement>('label:nth-of-type(2) select')!;
    await act(async () => { card.value = first; card.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => section.querySelector<HTMLButtonElement>('.team-wb-preview-button')!.click());
    expect(section.querySelector('.team-wb-promotion-preview')).not.toBeNull();
    await act(async () => { card.value = second; card.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(section.querySelector('.team-wb-promotion-preview')).toBeNull();
    await act(async () => section.querySelector<HTMLButtonElement>('.team-wb-preview-button')!.click());
    await act(async () => section.querySelector<HTMLButtonElement>('.team-wb-promotion-preview button')!.click());
    expect(view.accept).toHaveBeenCalledWith(expect.objectContaining({ existingCardId: second,
      targetColumnId: 'c', previewToken: 'token' }));
  } finally { await view.cleanup(); }
});

it('shows only a host-confirmed member preview and removes it when submission races with an edit', async () => {
  const view = setup();
  view.previewRequest.mockResolvedValueOnce({ projectId: 'p', nodeId: 'draft', sourceRevision: 2,
    targetColumnId: 'c', mode: 'create', cardId: null, cardTitle: 'Changed by colleague',
    columnName: 'To Do', archived: false, title: 'Changed by colleague', description: 'New text', previewToken: 'stale' })
    .mockResolvedValueOnce({ projectId: 'p', nodeId: 'draft', sourceRevision: 1,
      targetColumnId: 'c', mode: 'create', cardId: null, cardTitle: 'Host-confirmed text',
      columnName: 'To Do', archived: false, title: 'Host-confirmed text', description: 'Reviewed source',
      previewToken: 'confirmed-token' });
  view.submitRequest.mockRejectedValueOnce(new Error('Coordinator request failed (HTTP 409).'));
  try { await view.render(true, false, true);
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    const target = view.host.querySelector<HTMLSelectElement>('[aria-label="Skizze zur Freigabe einreichen"] label:nth-of-type(2) select')!;
    await act(async () => { target.value = 'c'; target.dispatchEvent(new Event('change', { bubbles: true })); });
    const previewButton = view.host.querySelector<HTMLButtonElement>(
      '[aria-label="Skizze zur Freigabe einreichen"] .team-wb-preview-button')!;
    await act(async () => previewButton.click());
    expect(view.host.textContent).toContain('Die Skizze wurde geändert');
    expect(view.host.querySelector('.team-wb-promotion-preview')).toBeNull();
    expect(view.submitRequest).not.toHaveBeenCalled();
    await act(async () => previewButton.click());
    expect(view.host.querySelector('.team-wb-promotion-preview')?.textContent).toContain('Host-confirmed text');
    expect(view.host.querySelector('.team-wb-promotion-preview')?.textContent).toContain('Reviewed source');
    expect(view.host.querySelector('.team-wb-promotion-preview')?.textContent).toContain('Host-Stand');
    await act(async () => view.host.querySelector<HTMLButtonElement>(
      '[aria-label="Skizze zur Freigabe einreichen"] .team-wb-promotion-preview button')!.click());
    expect(view.submitRequest).toHaveBeenCalledWith(expect.objectContaining({ sourceRevision: 1,
      previewToken: 'confirmed-token' }));
    expect(view.host.querySelector('.team-wb-promotion-preview')).toBeNull();
    expect(view.host.textContent).toContain('Stand neu laden und Antrag erneut prüfen');
  } finally { await view.cleanup(); }
});

it('retries an uncertain member request with the original mutation ID', async () => {
  const view = setup(); view.submitRequest.mockRejectedValueOnce(new Error('Network lost'));
  try { await view.render(true, false, true);
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    const target = view.host.querySelector<HTMLSelectElement>('[aria-label="Skizze zur Freigabe einreichen"] label:nth-of-type(2) select')!;
    await act(async () => { target.value = 'c'; target.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => view.host.querySelector<HTMLButtonElement>('[aria-label="Skizze zur Freigabe einreichen"] .team-wb-preview-button')!.click());
    const button = view.host.querySelector<HTMLButtonElement>('[aria-label="Skizze zur Freigabe einreichen"] .team-wb-promotion-preview button')!;
    await act(async () => button.click());
    expect(view.host.textContent).toContain('Antrag noch ungeklärt');
    expect(view.host.querySelector<HTMLButtonElement>('[aria-label="Skizze zur Freigabe einreichen"] .team-wb-preview-button')?.disabled).toBe(true);
    await act(async () => button.click());
    expect(view.submitRequest).toHaveBeenCalledTimes(2);
    expect(view.submitRequest.mock.calls[1][0].mutationId).toBe(view.submitRequest.mock.calls[0][0].mutationId);
  } finally { await view.cleanup(); }
});

it('does not mistake an older rejected request for confirmation of a new uncertain submission', async () => {
  const view = setup();
  view.listRequests.mockResolvedValue([{ id: 'old', projectId: 'p', nodeId: 'draft', sourceRevision: 1,
    targetColumnId: 'c', requestMutationId: 'old-mutation', title: 'draft', description: '', requesterId: 'member', requesterName: 'Alex',
    status: 'rejected', createdAt: '2026-11-28T00:00:00.000Z', decidedById: 'owner', decidedByName: 'Owner',
    decidedAt: '2026-11-28T01:00:00.000Z', reason: 'Revise it', cardId: null }]);
  view.submitRequest.mockRejectedValueOnce(new Error('Network lost'));
  try { await view.render(true, false, true);
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    const target = view.host.querySelector<HTMLSelectElement>('[aria-label="Skizze zur Freigabe einreichen"] label:nth-of-type(2) select')!;
    await act(async () => { target.value = 'c'; target.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => view.host.querySelector<HTMLButtonElement>('[aria-label="Skizze zur Freigabe einreichen"] .team-wb-preview-button')!.click());
    await act(async () => view.host.querySelector<HTMLButtonElement>('[aria-label="Skizze zur Freigabe einreichen"] .team-wb-promotion-preview button')!.click());
    expect(view.host.textContent).toContain('Antrag noch ungeklärt');
    expect(view.host.textContent).toContain('Network lost');
    expect(view.host.textContent).not.toContain('Der Koordinator bestätigt den Antrag');
  } finally { await view.cleanup(); }
});

it('centers a colleague’s current boxes without changing my draft, selecting their boxes or sending an update', async () => {
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  vi.useFakeTimers();
  const view = setup({ projectId: 'p', revision: 1, nodes: [node('draft'), node('right'), node('left')], edges: [] });
  try {
    await view.render();
    await act(async () => view.emit({ type: 'connected' }));
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    const description = view.host.querySelector<HTMLTextAreaElement>('.team-wb-inspector form textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(description, 'Keep this draft');
      description.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const sent = view.selection.mock.calls.length;
    expect(view.selection.mock.lastCall?.[0].nodeIds).toEqual(['draft']);
    await act(async () => view.emit({ event: { type: 'selection', members: [
      { memberId: 'owner-member', clientId: 'my-other-device', displayName: 'Me', nodeIds: ['draft'] },
      { memberId: 'peer', clientId: 'phone', displayName: 'Alex', nodeIds: ['left', 'removed'] },
      { memberId: 'peer', clientId: 'pc', displayName: 'Alex', nodeIds: ['left', 'right'] },
      { memberId: 'visitor', clientId: 'tablet', displayName: 'Sam', nodeIds: [] },
    ] } }));
    const panel = view.host.querySelector('.team-wb-presence')!;
    expect(panel.querySelectorAll('button')).toHaveLength(1);
    expect(panel.textContent).not.toContain('Me');
    expect(panel.textContent).toContain('Sam am Whiteboard');
    const jump = panel.querySelector('button')!;
    expect(jump.getAttribute('aria-label')).toBe('Auswahl von Alex anzeigen · 2 Boxen');
    expect(view.host.querySelectorAll('.remote-selected')).toHaveLength(2);
    expect(view.host.querySelector('.team-wb-editing')).toBeNull();
    expect(fitView).not.toHaveBeenCalled();
    await act(async () => jump.click());
    expect(fitView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ nodes: [{ id: 'left' }, { id: 'right' }], padding: whiteboardFocus.padding }));
    expect(view.host.querySelector<HTMLTextAreaElement>('.team-wb-inspector form textarea')?.value).toBe('Keep this draft');
    expect(view.selection).toHaveBeenCalledTimes(sent);
    expect(view.mutate).not.toHaveBeenCalled();
    expect(view.submitRequest).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('limits viewport jumps to fresh live selections, including read-only viewers and revised snapshots', async () => {
  const visibility = (value: boolean) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  visibility(false);
  vi.useFakeTimers();
  const view = setup();
  const pulse = () => view.emit({ event: { type: 'selection', members: [
    { memberId: 'peer', clientId: 'window', displayName: 'Alex', nodeIds: ['draft', 'accepted'] },
  ] } });
  const jump = () => view.host.querySelector<HTMLButtonElement>('button.team-wb-presence-person');
  try {
    await view.render(false);
    await act(async () => { view.emit({ type: 'connected' }); pulse(); });
    expect(jump()).not.toBeNull();
    view.load.mockResolvedValue({ projectId: 'p', revision: 2, nodes: [node('draft')], edges: [] });
    await act(async () => view.emit({ event: { type: 'revision', revision: 2 } }));
    expect(jump()?.textContent).toContain('1 Box ausgewählt');
    expect(view.host.querySelector('.remote-selected')?.getAttribute('data-node')).toBe('draft');
    await act(async () => jump()!.click());
    expect(fitView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ nodes: [{ id: 'draft' }] }));
    expect(view.selection.mock.lastCall?.[0].nodeIds).toEqual([]);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); pulse(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5_001); });
    expect(jump()).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(jump()).toBeNull();
    expect(view.host.querySelector('.remote-selected')).toBeNull();
    await act(async () => { pulse(); visibility(true); pulse(); visibility(false); });
    expect(jump()).toBeNull();
    await act(async () => pulse());
    expect(jump()).not.toBeNull();
    await act(async () => view.emit({ type: 'error', message: 'Network unavailable' }));
    expect(jump()).toBeNull();
    await act(async () => view.emit({ type: 'connected' }));
    expect(jump()).toBeNull();
    await act(async () => pulse());
    expect(jump()).not.toBeNull();
    view.load.mockRejectedValueOnce(new Error('403 project access revoked'));
    await act(async () => view.emit({ event: { type: 'revision', revision: 3 } }));
    expect(jump()).toBeNull();
    expect(view.host.querySelector('.remote-selected')).toBeNull();
    expect(view.mutate).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('never sends the previous project’s selected boxes to a new project during a visible switch', async () => {
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  const view = setup();
  try {
    await view.render();
    await act(async () => view.emit({ type: 'connected' }));
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    await act(async () => view.emit({ event: { type: 'selection', members: [
      { memberId: 'peer', clientId: 'window', displayName: 'Alex', nodeIds: ['draft'] },
    ] } }));
    expect(view.selection.mock.lastCall?.[0].nodeIds).toEqual(['draft']);
    expect(view.host.querySelector('.team-wb-presence-person')).not.toBeNull();
    view.load.mockResolvedValue({ projectId: 'q', revision: 1, nodes: [], edges: [] });
    await view.render(true, false, false, 'owner-member', undefined, 'q');
    expect(view.selection).not.toHaveBeenCalledWith(expect.objectContaining({ projectId: 'q', nodeIds: ['draft'] }));
    expect(view.host.querySelector('.team-wb-presence-person')).toBeNull();
    expect(view.host.querySelector('.remote-selected')).toBeNull();
  } finally { await view.cleanup(); }
});

it('keeps live remote selection visible and heartbeats a stationary selection', async () => {
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  const view = setup();
  try { vi.useFakeTimers(); await view.render(true, false, false, 'owner-member', [{ id: 'other', displayName: 'Alex', role: 'editor', roleRevision: 0,
    projectAccess: 'edit', canEditDraft: true, canManageTask: false, canStartAgent: false, colorKey: 'amber', colorRevision: 1 }]);
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    await act(async () => view.emit({ type: 'connected' }));
    await act(async () => view.emit({ event: { type: 'selection', members: [{ memberId: 'other', clientId: 'other-window', displayName: 'Alex', nodeIds: ['draft'] }] } }));
    expect(view.host.textContent).toContain('Auch ausgewählt von Alex');
    expect(view.host.querySelector('.team-wb-presence-person')?.getAttribute('data-color')).toBe('amber');
    const before = view.selection.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(5_100); });
    expect(view.selection.mock.calls.length).toBeGreaterThan(before);
    expect(view.selection.mock.lastCall?.[0].nodeIds).toEqual(['draft']);
  } finally { vi.useRealTimers(); await view.cleanup(); }
});

it('previews connections from real port clicks or selectors, excludes local attachments and never saves on Escape', async () => {
  const view = setup({ projectId: 'p', revision: 1, nodes: [node('draft'), node('right'), { ...node('hidden'), localAttachment: true }], edges: [] });
  const click = (css: string) => act(async () => view.host.querySelector<HTMLButtonElement>(css)!.click());
  const escape = () => act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
  try {
    await view.render();
    const port = document.createElement('button');
    port.className = 'react-flow__handle source';
    port.dataset.nodeid = 'draft';
    view.host.querySelector('.team-wb-canvas')!.append(port);
    await act(async () => port.click());
    expect(view.host.querySelector('.wb-connector-picker')).toBeTruthy();
    expect(view.host.querySelector('.wb-connector-picker [value="hidden"]')).toBeNull();
    await click('[data-node="right"]');
    expect(view.host.querySelector('[data-edge="team-whiteboard-unsaved-edge"]')).toBeTruthy();
    expect(view.host.querySelector('.team-wb-connector')?.textContent).toContain('draft → right');
    await click('.wb-connector-preview button[title="right"]');
    expect(fitView).toHaveBeenLastCalledWith(expect.objectContaining({ nodes: [{ id: 'right' }], padding: whiteboardFocus.padding }));
    await click('.wb-connector-preview button[aria-label="Beschriftung"]');
    expect(document.activeElement).toBe(view.host.querySelector('.team-wb-connector input'));
    await escape();
    expect(view.host.querySelector('.team-wb-connector')).toBeNull();
    expect(view.mutate).not.toHaveBeenCalled();
    await click('.team-wb-tool-connect');
    for (const id of ['right', 'draft']) await act(async () => {
      const field = view.host.querySelector<HTMLSelectElement>('.wb-connector-picker select')!;
      field.value = id; field.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      const input = view.host.querySelector<HTMLInputElement>('.team-wb-connector input')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Review');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('.team-wb-connector .wb-edge-style-controls button:nth-child(2)');
    expect(view.mutate).not.toHaveBeenCalled();
    await click('.team-wb-connector .team-wb-actions button');
    expect(view.mutate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ operation: {
      kind: 'create-edge', sourceId: 'right', targetId: 'draft', label: 'Review', lineStyle: 'dashed', endMarker: 'arrow',
    } }));
    expect(view.accept).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('blocks saving a changed endpoint and denies starting new connections without edit rights', async () => {
  const view = setup();
  const click = (css: string) => act(async () => view.host.querySelector<HTMLButtonElement>(css)!.click());
  try {
    await view.render(false);
    expect(view.host.querySelector<HTMLButtonElement>('.team-wb-tool-connect')!.disabled).toBe(true);
    await view.render();
    await click('.team-wb-tool-connect');
    await click('[data-node="draft"]');
    await click('[data-node="accepted"]');
    view.load.mockResolvedValue({ projectId: 'p', revision: 2, nodes: [{ ...node('draft'), revision: 2 }, node('accepted', 'accepted')], edges: [] });
    await act(async () => view.emit({ type: 'connected' }));
    expect(view.host.querySelector('.team-wb-connector [role="alert"]')).toBeTruthy();
    expect(view.host.querySelector<HTMLButtonElement>('.team-wb-connector .team-wb-actions button')?.disabled).toBe(true);
    expect(view.mutate).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('keeps description-only drafts when clicking away and shows delayed input separately from the durable outbox', async () => {
  vi.useFakeTimers();
  const view = setup();
  const click = (css: string) => act(async () => view.host.querySelector<HTMLButtonElement>(css)!.click());
  const change = (css: string, value: string) => act(async () => {
    const field = view.host.querySelector<HTMLInputElement | HTMLTextAreaElement>(css)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  let fail!: (reason: Error) => void;
  view.mutate.mockImplementationOnce(input => {
    view.listOutbox.mockResolvedValue([{ ...input, state: 'uncertain' }]);
    return new Promise((_resolve, reject) => { fail = reject; });
  });
  try {
    await view.render();
    await click('[data-tool="card"]');
    await change('.team-wb-inspector textarea', 'Keep this description');
    await click('[data-pane]');
    expect(view.host.querySelector<HTMLTextAreaElement>('.team-wb-inspector textarea')!.value).toBe('Keep this description');
    expect(view.mutate).not.toHaveBeenCalled();
    await change('.team-wb-inline-input', 'First title');
    await act(async () => vi.advanceTimersByTimeAsync(800));
    expect(view.host.querySelector('.team-wb-unsaved')).toBeNull();
    await change('.team-wb-inline-input', 'Later typing');
    await act(async () => fail(new Error('Offline')));
    expect(view.host.querySelector<HTMLInputElement>('.team-wb-unsent input')!.value).toBe('Later typing');
    expect(view.host.querySelector<HTMLInputElement>('.team-wb-outbox-review input')!.value).toBe('First title');
    await act(async () => vi.advanceTimersByTimeAsync(2500));
    expect(view.mutate).toHaveBeenCalledTimes(1);
  } finally { await view.cleanup(); }
});

it('keeps unsent text across loss of edit rights and does not silently restart the selection stream', async () => {
  const view = setup();
  try {
    await view.render();
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    const field = view.host.querySelector<HTMLTextAreaElement>('.team-wb-inspector textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'My unsent text');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await view.render(false);
    expect(view.start).toHaveBeenCalledTimes(1);
    expect(view.host.querySelector<HTMLTextAreaElement>('.team-wb-inspector textarea[readonly]')?.value).toBe('My unsent text');
    expect(view.mutate).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('does not rebase a conflicting connection label onto someone else’s newer revision', async () => {
  const nodes = [node('draft'), node('right')];
  const edge = { id: 'arrow', projectId: 'p', sourceId: 'draft', targetId: 'right', label: 'Old', lineStyle: 'solid' as const,
    endMarker: 'arrow' as const, revision: 1, planState: 'draft' as const, createdAt: '', updatedAt: '', cardId: null };
  const view = setup({ projectId: 'p', revision: 1, nodes, edges: [edge] });
  try {
    await view.render();
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-edge="arrow"]')!.click());
    const field = view.host.querySelector<HTMLInputElement>('.team-wb-inspector input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'My label');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    view.load.mockResolvedValue({ projectId: 'p', revision: 2, nodes, edges: [{ ...edge, revision: 2, label: 'Peer label' }] });
    await act(async () => view.emit({ event: { type: 'revision', revision: 2 } }));
    expect(view.host.querySelector<HTMLInputElement>('.team-wb-inspector [role="alert"] input')?.value).toBe('My label');
    expect(view.host.textContent).not.toContain('Verbindung speichern');
    expect(view.mutate).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});

it('offers connecting and removing beside the marked draft, and only a count beside several boxes', async () => {
  const view = setup({ projectId: 'p', revision: 1, nodes: [node('draft'), node('other'), node('accepted', 'accepted')], edges: [] });
  const bar = () => view.host.querySelector('.wb-selection-bar');
  const click = async (target: string) => act(async () => view.host.querySelector<HTMLButtonElement>(target)!.click());
  const labels = () => [...bar()!.querySelectorAll('button')].map(button => button.textContent?.trim() || button.getAttribute('aria-label'));
  try {
    await view.render();
    expect(bar()).toBeNull();
    await click('[data-node="accepted"]');
    expect(labels()).toEqual(['Verbinden', 'Auswahl aufheben']);
    await click('[data-node="draft"]');
    expect(labels()).toEqual(['Verbinden', 'Entfernen', 'Auswahl aufheben']);
    await click('.wb-selection-bar .is-danger');
    expect(view.mutate).not.toHaveBeenCalled();
    expect(bar()!.querySelector('.team-wb-remove')?.textContent).toContain('Für alle löschen');
    await click('.wb-selection-bar .team-wb-danger');
    expect(view.mutate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ operation: { kind: 'delete-node', id: 'draft', expectedRevision: 1 } }));
    await click('[data-select-pair]');
    expect(bar()!.textContent).toContain('Ausgewählt: 2');
    await click('.wb-selection-clear');
    expect(bar()).toBeNull();
  } finally { await view.cleanup(); }
});

it('shows viewers no empty action bar beside a marked box', async () => {
  const view = setup();
  try {
    await view.render(false);
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    expect(view.host.querySelector('.wb-selection-bar')).toBeNull();
  } finally { await view.cleanup(); }
});

it('says why the shared board cannot be left while a change is still being saved', async () => {
  const view = setup();
  let leave: () => boolean = () => true;
  let finish: (value: unknown) => void = () => undefined;
  view.mutate.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const notice = () => view.host.querySelector('.wb-leave-notice')?.textContent;
  try {
    await view.render(true, false, false, 'owner-member', undefined, 'p', undefined, guard => { leave = guard; return () => undefined; });
    await act(async () => view.host.querySelector<HTMLButtonElement>('[data-node="draft"]')!.click());
    const description = view.host.querySelector<HTMLTextAreaElement>('.team-wb-inspector form textarea')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(description, 'Neuer Text');
      description.dispatchEvent(new Event('input', { bubbles: true })); });
    let allowed = true;
    await act(async () => { allowed = leave(); });
    expect(allowed).toBe(false);
    expect(notice()).toBe('Dein Entwurf wird noch gespeichert. Danach kannst du wechseln.');
    view.load.mockResolvedValue({ projectId: 'p', revision: 2, nodes: [{ ...node('draft'), description: 'Neuer Text', revision: 2 }, node('accepted', 'accepted')], edges: [] });
    await act(async () => finish({ projectId: 'p', revision: 2, repeated: false }));
    expect(notice()).toBe('Gespeichert. Du kannst jetzt wechseln.');
    expect(leave()).toBe(true);
  } finally { await view.cleanup(); }
});
