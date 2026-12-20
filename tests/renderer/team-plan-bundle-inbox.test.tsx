// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamPlanBundleInbox } from '../../src/renderer/components/TeamPlanBundleInbox';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamPlanBundleRequest } from '../../src/shared/team-whiteboard';

const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
afterEach(() => {
  if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
  if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const preview = { projectId: 'p', sourceNodeId: 'a', targetNodeId: 'b', edgeId: 'edge', sourceColumnId: 'todo', targetColumnId: 'plan',
  dependency: 'source-before-target' as const, previewToken: 'checked',
  source: { nodeId: 'a', revision: 2, title: 'Login', description: 'Check account access', targetColumnId: 'todo' },
  target: { nodeId: 'b', revision: 3, title: 'Profile', description: 'Persist display names', targetColumnId: 'plan' },
  edge: { id: 'edge', revision: 4, sourceId: 'a', targetId: 'b', label: 'Needs account data' } };
const request: TeamPlanBundleRequest = { id: 'r', requestMutationId: 'm', projectId: 'p', preview,
  requesterId: 'user', requesterName: 'Alex', status: 'pending', createdAt: '2026-11-30T00:00:00Z',
  decidedById: null, decidedByName: null, decidedAt: null, reason: null, sourceCardId: null, targetCardId: null };
const board = { columns: [{ id: 'todo', name: 'To Do' }, { id: 'plan', name: 'Planning' }] } as unknown as CollaborativeTeamBoard;

function setup(canDecide: boolean, requests = [request], focusRequestId?: string) {
  const list = vi.fn().mockResolvedValue(requests);
  const decide = vi.fn().mockResolvedValue({ request: { ...request, status: 'approved' }, repeated: false });
  Object.defineProperty(window, 'studio', { configurable: true, value: { listTeamPlanBundles: list, decideTeamPlanBundle: decide } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenNode = vi.fn();
  const render = async () => act(async () => root.render(<TeamPlanBundleInbox workspaceId="w" projectId="p" board={board}
    canDecide={canDecide} onOpenNode={onOpenNode} focusRequestId={focusRequestId} />));
  const cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  return { host, render, cleanup, list, decide, onOpenNode };
}

it('shows the exact two sources and dependency to a normal member without decision controls', async () => {
  const view = setup(false);
  try {
    await view.render();
    expect(view.host.querySelector('.team-request-group')).toBeNull();
    expect(view.host.textContent).toContain('Login → Profile');
    expect(view.host.textContent).toContain('Login zuerst');
    expect(view.host.textContent).toContain('Revision 4');
    expect(view.host.textContent).toContain('Check account access');
    expect(view.host.textContent).toContain('Persist display names');
    expect(view.host.textContent).toContain('Needs account data');
    expect(view.host.textContent).not.toContain('Plan übernehmen');
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-plan-bundle-inbox-actions button')!.click());
    expect(view.onOpenNode).toHaveBeenCalledWith('a');
  } finally { await view.cleanup(); }
});

it('focuses the exact bundle row when opened from the global decision inbox', async () => {
  const scrolled: string[] = [];
  const previous = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: function (this: Element) { scrolled.push(this.id); } });
  const view = setup(true, [request, { ...request, id: 'r2', preview: { ...preview, source: { ...preview.source, title: 'Second plan' } } }], 'r2');
  try {
    await view.render();
    expect(scrolled).toEqual(['team-plan-bundle-request-r2']);
    expect(view.host.querySelector('.team-request-group > details[open]')).not.toBeNull();
    expect(document.activeElement?.id).toBe('team-plan-bundle-request-r2');
    expect(view.decide).not.toHaveBeenCalled();
  } finally {
    await view.cleanup();
    if (previous) Object.defineProperty(Element.prototype, 'scrollIntoView', previous);
    else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  }
});

it('keeps the most recent rejection reason when input events are batched', async () => {
  const view = setup(true);
  try {
    await view.render();
    const field = view.host.querySelector<HTMLInputElement>('input')!;
    const reject = [...view.host.querySelectorAll('button')].find(button => button.textContent === 'Ablehnen')!;
    expect(reject.disabled).toBe(true);
    await act(async () => {
      for (const text of ['A', 'Add tests', 'Add tests first']) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    expect(field.value).toBe('Add tests first');
    expect(view.decide).not.toHaveBeenCalled();
    await act(async () => reject.click());
    expect(view.decide).toHaveBeenCalledWith(expect.objectContaining({ decision: 'reject', reason: 'Add tests first' }));
  } finally { await view.cleanup(); }
});

it('requires an explicit admin action to approve and never starts an agent', async () => {
  const view = setup(true);
  try {
    await view.render();
    expect(view.decide).not.toHaveBeenCalled();
    await act(async () => view.host.querySelector<HTMLButtonElement>('.team-plan-bundle-inbox-decision button')!.click());
    expect(view.decide).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'w', projectId: 'p', requestId: 'r', decision: 'approve' }));
    expect(view.host.textContent).toContain('nicht gestartet');
  } finally { await view.cleanup(); }
});

it('distinguishes an existing canonical card from the Whiteboard plan text in admin review', async () => {
  const linked: TeamPlanBundleRequest = { ...request, preview: { ...preview,
    sourceExistingCardId: 'existing', source: { ...preview.source,
      cardId: 'existing', cardTitle: 'Canonical task', columnName: 'To Do' } } };
  const view = setup(true, [linked]);
  try {
    await view.render();
    expect(view.host.textContent).toContain('Vorhandene Karte existing');
    expect(view.host.textContent).toContain('Canonical task');
    expect(view.host.textContent).toContain('Plantext: Check account access');
    expect(view.host.textContent).toContain('Neue Board-Karte');
  } finally { await view.cleanup(); }
});
