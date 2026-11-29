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
  title: 'Review login sketch', description: 'Sign-in flow', requesterId: 'm', requesterName: 'Alex',
  status: 'pending', createdAt: '2026-11-29T00:00:00.000Z', decidedById: null, decidedByName: null,
  decidedAt: null, reason: null, cardId: null };

function setup(canDecide: boolean) {
  const list = vi.fn().mockResolvedValue([request]);
  const decide = vi.fn().mockResolvedValue({ request: { ...request, status: 'approved', cardId: 'card-1234' }, repeated: false });
  Object.defineProperty(window, 'studio', { configurable: true, value: { listTeamPlanRequests: list, decideTeamPlanRequest: decide } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenNode = vi.fn();
  const board = { columns: [{ id: 'c', name: 'To Do' }] } as unknown as CollaborativeTeamBoard;
  const render = async () => { await act(async () => root.render(<TeamPlanRequestInbox workspaceId="w" projectId="p" board={board}
    canDecide={canDecide} onOpenNode={onOpenNode} />)); };
  const cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  return { host, render, cleanup, list, decide, onOpenNode };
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
    const detail = view.host.querySelector<HTMLDetailsElement>('.team-plan-decision')!;
    await act(async () => { detail.open = true; detail.dispatchEvent(new Event('toggle')); });
    const buttons = [...view.host.querySelectorAll<HTMLButtonElement>('.team-plan-decision-actions button')];
    expect(buttons[1]!.disabled).toBe(true);
    const textarea = view.host.querySelector<HTMLTextAreaElement>('.team-plan-decision textarea')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Please add a recovery path');
      textarea.dispatchEvent(new Event('input', { bubbles: true })); });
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
