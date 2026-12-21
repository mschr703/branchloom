// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamPlanRequestInbox } from '../../src/renderer/components/TeamPlanRequestInbox';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamPlanRequest } from '../../src/shared/team-whiteboard';

const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
afterEach(() => {
  if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
  if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const request: TeamPlanRequest = { id: 'r1', requestMutationId: 'mutation-1', projectId: 'p', nodeId: 'node', sourceRevision: 4, targetColumnId: 'c',
  existingCardId: null, title: 'Review login sketch', description: 'Sign-in flow', requesterId: 'm', requesterName: 'Alex',
  status: 'pending', createdAt: '2026-11-29T00:00:00.000Z', decidedById: null, decidedByName: null,
  decidedAt: null, reason: null, cardId: null };

function setup(canDecide: boolean, requested: TeamPlanRequest = request,
  cards: Array<{ id: string; title: string; columnId: string }> = []) {
  const list = vi.fn().mockResolvedValue([requested]);
  const decide = vi.fn().mockResolvedValue({ request: { ...requested, status: 'approved', cardId: requested.existingCardId ?? 'card-1234' }, repeated: false });
  const preview = vi.fn().mockResolvedValue({ projectId: 'p', nodeId: requested.nodeId,
    sourceRevision: requested.sourceRevision, targetColumnId: requested.targetColumnId,
    mode: 'link', cardId: requested.existingCardId, cardTitle: 'Current canonical title',
    columnName: 'To Do', archived: false, title: requested.title, description: requested.description,
    previewToken: requested.previewToken });
  Object.defineProperty(window, 'studio', { configurable: true, value: { listTeamPlanRequests: list,
    decideTeamPlanRequest: decide, previewTeamWhiteboardPromotion: preview } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenNode = vi.fn();
  const board = { columns: [{ id: 'c', name: 'To Do' }], cards } as unknown as CollaborativeTeamBoard;
  const render = async () => { await act(async () => root.render(<TeamPlanRequestInbox workspaceId="w" projectId="p" board={board}
    canDecide={canDecide} onOpenNode={onOpenNode} />)); };
  const cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  return { host, render, cleanup, list, decide, preview, onOpenNode };
}

it('shows a member their submitted request without admin decision controls', async () => {
  const view = setup(false);
  try { await view.render();
    expect(view.host.textContent).toContain('Review login sketch');
    expect(view.host.textContent).toContain('Alex');
    expect(view.host.textContent).not.toContain('Karte freigeben');
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-plan-open')!.click());
    expect(view.onOpenNode).toHaveBeenCalledWith('node');
  } finally { await view.cleanup(); }
});

it('requires an explicit admin review and a reason for rejection', async () => {
  const view = setup(true);
  try { await view.render();
    expect(view.decide).not.toHaveBeenCalled();
    const group = view.host.querySelector<HTMLDetailsElement>('.team-request-group > details')!;
    expect(group.open).toBe(false);
    await act(async () => group.querySelector('summary')!.click());
    expect(group.open).toBe(true);
    expect(view.decide).not.toHaveBeenCalled();
    const detail = view.host.querySelector<HTMLDetailsElement>('.team-plan-decision')!;
    await act(async () => { detail.open = true; detail.dispatchEvent(new Event('toggle')); });
    const buttons = [...view.host.querySelectorAll<HTMLButtonElement>('.team-plan-decision-actions button')];
    expect(buttons[1]!.disabled).toBe(true);
    const textarea = view.host.querySelector<HTMLTextAreaElement>('.team-plan-decision textarea')!;
    await act(async () => {
      for (const text of ['P', 'Please add a', 'Please add a recovery path']) {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, text);
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    expect(textarea.value).toBe('Please add a recovery path');
    expect(buttons[1]!.disabled).toBe(false);
    await act(async () => buttons[1]!.click());
    expect(view.decide).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'r1', decision: 'reject', reason: 'Please add a recovery path' }));
  } finally { await view.cleanup(); }
});

it('approves only after opening the admin review and leaves the decision reason optional', async () => {
  const view = setup(true);
  try { await view.render();
    expect(view.decide).not.toHaveBeenCalled();
    const detail = view.host.querySelector<HTMLDetailsElement>('.team-plan-decision')!;
    await act(async () => { detail.open = true; detail.dispatchEvent(new Event('toggle')); });
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-plan-decision-actions button')!.click());
    expect(view.decide).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'r1', decision: 'approve', reason: '' }));
    expect(view.host.textContent).toContain('kein Agent startete');
  } finally { await view.cleanup(); }
});

it('labels an existing-card request as a link and keeps its plan text separate', async () => {
  const cardId = '12345678-1234-4234-8234-123456789abc';
  const view = setup(true, { ...request, existingCardId: cardId, previewToken: 'link-token' },
    [{ id: cardId, title: 'Current canonical title', columnId: 'c' }]);
  try {
    await view.render();
    expect(view.host.textContent).toContain(`Karte #${cardId.slice(0, 8)}`);
    expect(view.host.textContent).toContain('Whiteboard-Plantext: Sign-in flow');
    expect(view.host.textContent).toContain('Current canonical title · To Do · im Board sichtbar');
    const detail = view.host.querySelector<HTMLDetailsElement>('.team-plan-decision')!;
    await act(async () => { detail.open = true; detail.dispatchEvent(new Event('toggle')); });
    expect(view.preview).toHaveBeenCalledWith({ workspaceId: 'w', projectId: 'p',
      nodeId: 'node', targetColumnId: 'c', existingCardId: cardId });
    expect(detail.textContent).toContain('Frische Hostvorschau: Current canonical title');
    expect(detail.textContent).toContain('Kartentext wird nicht durch den Whiteboard-Plantext ersetzt');
    await act(async () => detail.querySelector<HTMLButtonElement>('.team-plan-decision-actions button')!.click());
    expect(view.preview).toHaveBeenCalledTimes(2);
    expect(view.host.textContent).toContain('wurde verknüpft');
  } finally { await view.cleanup(); }
});

it('blocks link approval while the host preview is pending or stale', async () => {
  const cardId = '12345678-1234-4234-8234-123456789abc';
  const view = setup(true, { ...request, existingCardId: cardId, previewToken: 'reviewed-token' });
  let resolvePreview!: (value: unknown) => void;
  view.preview.mockImplementationOnce(() => new Promise((resolve) => { resolvePreview = resolve; }));
  try {
    await view.render();
    const detail = view.host.querySelector<HTMLDetailsElement>('.team-plan-decision')!;
    await act(async () => { detail.open = true; detail.dispatchEvent(new Event('toggle')); });
    const approve = detail.querySelector<HTMLButtonElement>('.team-plan-decision-actions button')!;
    expect(approve.disabled).toBe(true);
    await act(async () => resolvePreview({ projectId: 'p', nodeId: request.nodeId,
      sourceRevision: request.sourceRevision, targetColumnId: request.targetColumnId,
      mode: 'link', cardId, cardTitle: 'Moved task', columnName: 'To Do', archived: false,
      title: request.title, description: request.description, previewToken: 'stale-token' }));
    expect(approve.disabled).toBe(true);
    expect(detail.textContent).toContain('veraltet');
    expect(view.decide).not.toHaveBeenCalled();
  } finally { await view.cleanup(); }
});
