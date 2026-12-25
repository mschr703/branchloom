// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { notifyInboxChanged } from '../../src/renderer/decision-navigation';
import { NotificationCenter } from '../../src/renderer/components/NotificationCenter';

const workspaceId = '11111111-1111-4111-8111-111111111111', projectId = '22222222-2222-4222-8222-222222222222', memberId = '33333333-3333-4333-8333-333333333333';
const askedAt = '2026-12-25T18:00:00.000Z', nino = { id: '44444444-4444-4444-8444-444444444444', displayName: 'Nino', agentRequest: { askedAt } };
let drop: (() => void) | undefined;
afterEach(() => { drop?.(); drop = undefined; window.localStorage.clear(); Reflect.deleteProperty(window, 'studio'); vi.unstubAllGlobals(); });

async function bell({ role = 'owner', members = [nino] as unknown[], reader = memberId, archived = false, here = false } = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const api = {
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: reader, role }, projects: [{ id: projectId, name: 'Hafen', ...(archived && { archived }) }] }),
    hostedTeamProject: vi.fn().mockResolvedValue(here ? { workspaceId } : null),
    teamProjectMembers: vi.fn().mockResolvedValue(members),
    globalInboxItems: vi.fn().mockResolvedValue({ items: [], hasMore: false, limitReached: false }),
    releaseUpdateState: vi.fn().mockResolvedValue({ phase: 'current', currentVersion: '0.1.20', availableVersion: null, percent: null, message: null }),
    onReleaseUpdateState: vi.fn().mockReturnValue(() => undefined),
  };
  Object.defineProperty(window, 'studio', { configurable: true, value: api });
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host), onOpenItem = vi.fn(), onOpenInbox = vi.fn();
  drop = () => { act(() => root.unmount()); host.remove(); };
  await act(async () => { root.render(<NotificationCenter activeProjectId={projectId} reminderAccount={{ workspaceId, memberId }} onOpenItem={onOpenItem} onOpenInbox={onOpenInbox} />); });
  const click = (at: string) => act(async () => { host.querySelector<HTMLButtonElement>(at)!.click(); });
  return { api, host, onOpenItem, onOpenInbox, click, count: () => host.querySelector('.notification-count')?.textContent };
}

it('tells the owner of a team in the cloud who would like to start agents, and leads to the decision', async () => {
  const { api, host, onOpenItem, onOpenInbox, click, count } = await bell();
  expect(api.teamProjectMembers).toHaveBeenCalledWith({ workspaceId, projectId, expectedMemberId: memberId });
  expect(count()).toBe('1');
  await click('.notification-trigger');
  const row = host.querySelector('.notification-item')!;
  expect(row.querySelector('.notification-item-meta')?.textContent).toContain('Anfrage aus dem Team · Hafen');
  expect(row.querySelector('strong')?.textContent).toBe('Nino');
  expect(row.querySelector('.notification-item-detail')?.textContent).toBe('Möchte eigene Agenten starten. Du entscheidest, ob das geht.');
  await click('.notification-item');
  expect(onOpenInbox).toHaveBeenCalledOnce(); expect(onOpenItem).not.toHaveBeenCalled(); expect(count()).toBeUndefined();
});

it('drops the entry as soon as it is decided', async () => {
  const { api, count } = await bell();
  api.teamProjectMembers.mockResolvedValue([{ ...nino, agentRequest: undefined }]);
  await act(async () => { notifyInboxChanged(); });
  expect(count()).toBeUndefined();
});

it('keeps quiet about a request that is answered or that nobody here can answer', async () => {
  const answered = await bell({ members: [{ ...nino, agentRequest: { askedAt, declinedAt: askedAt } }] });
  expect(answered.count()).toBeUndefined(); drop!();
  // Another account or another role never even reads the list for that. The team server's own device already has the entry in its inbox.
  for (const other of [{ role: 'admin' }, { reader: nino.id }, { archived: true }, { here: true }]) {
    const { api, count } = await bell(other);
    expect(count()).toBeUndefined(); expect(api.teamProjectMembers).not.toHaveBeenCalled(); drop!();
  }
  const { api, count } = await bell();
  api.teamProjectMembers.mockRejectedValue(new Error('offline'));
  await act(async () => { notifyInboxChanged(); });
  expect(count()).toBeUndefined();
});

it('counts the newest look where an older one answers late', async () => {
  const { api, count } = await bell();
  let late!: (members: unknown[]) => void;
  api.teamProjectMembers.mockReturnValueOnce(new Promise(resolve => { late = resolve; })).mockResolvedValue([]);
  await act(async () => { notifyInboxChanged(); }); await act(async () => { notifyInboxChanged(); });
  await act(async () => { late([nino]); });
  expect(count()).toBeUndefined();
});
