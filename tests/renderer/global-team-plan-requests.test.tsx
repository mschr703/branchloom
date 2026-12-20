// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { GlobalTeamPlanRequests } from '../../src/renderer/components/GlobalTeamPlanRequests';

const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
const workspaceA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const workspaceB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const projectA = '11111111-1111-4111-8111-111111111111';
const projectB = '22222222-2222-4222-8222-222222222222';

function request(id: string, projectId: string, title: string, createdAt: string) {
  return { id, projectId, nodeId: 'node', sourceRevision: 1, targetColumnId: 'column', title,
    description: '', requesterId: 'member', requesterName: 'Alex', requestMutationId: 'mutation',
    status: 'pending', createdAt, decidedById: null, decidedByName: null, decidedAt: null, reason: null, cardId: null };
}

function project(id: string, name: string, canAcceptPlan = true) {
  return { id, name, canEditDraft: true, canManageTask: false, canStartAgent: false,
    canShareResult: false, canProposePlan: true, canAcceptPlan };
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;
async function render(api: object, onOpen = vi.fn(), query = '', scanDeadlineMs?: number, maxDrainWaitMs?: number) {
  Object.defineProperty(window, 'studio', { configurable: true, value: api });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host ??= document.createElement('div');
  if (!host.isConnected) document.body.append(host);
  root ??= createRoot(host);
  await act(async () => { root!.render(<GlobalTeamPlanRequests query={query} onOpen={onOpen}
    scanDeadlineMs={scanDeadlineMs} maxDrainWaitMs={maxDrainWaitMs} />); });
  return { host, onOpen };
}

afterEach(async () => {
  vi.useRealTimers();
  if (root) await act(async () => { root!.unmount(); });
  root = null; host?.remove(); host = null;
  if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
  if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('shows only admin-visible requests from two workspaces and routes each exact identity', async () => {
  const api = {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId: workspaceA }, { workspaceId: workspaceA }, { workspaceId: workspaceB }]),
    teamWorkspace: vi.fn(async (workspaceId: string) => ({ member: { id: 'owner', role: 'owner' }, projects: workspaceId === workspaceA
      ? [project(projectA, 'Orchid'), project('private-project', 'Hidden', false)] : [project(projectB, 'Cedar')] })),
    listTeamPlanRequests: vi.fn(async ({ projectId }: { projectId: string }) => projectId === projectA
      ? [request('same-id', projectA, 'Orchid approval', '2026-11-29T01:00:00Z'), request('same-id', projectA, 'Orchid approval', '2026-11-29T01:00:00Z'),
        request('foreign', projectB, 'Foreign data', '2026-11-29T03:00:00Z')]
      : [request('same-id', projectB, 'Cedar approval', '2026-11-29T02:00:00Z')]),
  };
  const { host, onOpen } = await render(api);
  expect(host.textContent).toContain('2 angezeigt');
  expect(host.textContent).toContain('Orchid approval');
  expect(host.textContent).toContain('Cedar approval');
  expect(host.textContent).not.toContain('Foreign data');
  expect(host.textContent).not.toContain('Hidden');
  expect(api.teamWorkspace).toHaveBeenCalledTimes(2);
  expect(api.listTeamPlanRequests).toHaveBeenCalledTimes(2);
  const orchid = [...host.querySelectorAll<HTMLLIElement>('.global-team-request-rows li')].find((item) => item.textContent?.includes('Orchid approval'))!;
  expect(orchid.querySelector('time')?.dateTime).toBe('2026-11-29T01:00:00Z');
  await act(async () => orchid.querySelector('button')!.click());
  expect(onOpen).toHaveBeenCalledWith({ workspaceId: workspaceA, projectId: projectA, requestId: 'same-id' });
  const cedar = [...host.querySelectorAll<HTMLLIElement>('.global-team-request-rows li')].find((item) => item.textContent?.includes('Cedar approval'))!;
  await act(async () => cedar.querySelector('button')!.click());
  expect(onOpen).toHaveBeenCalledWith({ workspaceId: workspaceB, projectId: projectB, requestId: 'same-id' });
  await render(api, onOpen, 'Cedar');
  expect(host.querySelectorAll('.global-team-request-rows li')).toHaveLength(1);
  expect(host.querySelector('.global-team-requests-head h3')?.textContent).toContain('1 angezeigt');
  expect(api.teamWorkspace).toHaveBeenCalledTimes(2); // Search filters locally.
});

it('includes pending two-box plans in the shared decision inbox', async () => {
  const api = {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId: workspaceA }]),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: 'owner', role: 'owner' }, projects: [project(projectA, 'Orchid')] }),
    listTeamPlanRequests: vi.fn().mockResolvedValue([]),
    listTeamPlanBundles: vi.fn().mockResolvedValue([{ id: 'bundle-1', projectId: projectA, requesterName: 'Alex',
      status: 'pending', createdAt: '2026-11-30T00:00:00Z', preview: {
        source: { title: 'Login', revision: 2 }, target: { title: 'Profile', revision: 3 },
      } }]),
  };
  const { host, onOpen } = await render(api);
  expect(host.textContent).toContain('Login → Profile');
  expect(host.textContent).toContain('Revisionen 2 und 3');
  await act(async () => host.querySelector<HTMLButtonElement>('.global-team-request-rows button')!.click());
  expect(onOpen).toHaveBeenCalledWith({ workspaceId: workspaceA, projectId: projectA, requestId: 'bundle-1' });
});

it('clears a previously visible request when the coordinator denies the next read', async () => {
  let revoked = false;
  const api = {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId: workspaceA }]),
    teamWorkspace: vi.fn(async () => {
      if (revoked) throw new Error('Team access revoked');
      return { member: { id: 'owner', role: 'owner' }, projects: [project(projectA, 'Orchid')] };
    }),
    listTeamPlanRequests: vi.fn().mockResolvedValue([request('request-1', projectA, 'Approve this', '2026-11-29T01:00:00Z')]),
  };
  const { host } = await render(api);
  expect(host.textContent).toContain('Approve this');
  revoked = true;
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Team-Anträge aktualisieren"]')!.click());
  expect(host.textContent).not.toContain('Approve this');
  expect(host.textContent).toContain('unvollständig');
  expect(host.querySelectorAll('.global-team-request-rows button')).toHaveLength(0);
  expect(api.listTeamPlanRequests).toHaveBeenCalledTimes(1);
});

it('discards a slow older coordinator response after a visible refresh and runs only one queued scan', async () => {
  let resolveFirst!: (value: { member: object; projects: ReturnType<typeof project>[] }) => void;
  const first = new Promise<{ member: object; projects: ReturnType<typeof project>[] }>((resolve) => { resolveFirst = resolve; });
  const api = {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId: workspaceA }]),
    teamWorkspace: vi.fn().mockImplementationOnce(() => first).mockResolvedValue({ member: { id: 'owner' }, projects: [project(projectA, 'Current project')] }),
    listTeamPlanRequests: vi.fn().mockResolvedValueOnce([request('old', projectA, 'Old request', '2026-11-29T01:00:00Z')])
      .mockResolvedValueOnce([request('new', projectA, 'Current request', '2026-11-29T02:00:00Z')]),
  };
  const { host } = await render(api);
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  await act(async () => resolveFirst({ member: { id: 'owner' }, projects: [project(projectA, 'Old project')] }));
  expect(host.textContent).toContain('Current request');
  expect(host.textContent).not.toContain('Old request');
  expect(api.teamWorkspace).toHaveBeenCalledTimes(2);
  expect(api.listTeamPlanRequests).toHaveBeenCalledTimes(2);
});

it('shows healthy requests at the scan deadline while a coordinator hangs and ignores its late result', async () => {
  vi.useFakeTimers();
  let releaseHanging!: (value: { member: object; projects: ReturnType<typeof project>[] }) => void;
  const hanging = new Promise<{ member: object; projects: ReturnType<typeof project>[] }>((resolve) => { releaseHanging = resolve; });
  const api = {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId: workspaceA }, { workspaceId: workspaceB }]),
    teamWorkspace: vi.fn((workspaceId: string) => workspaceId === workspaceA
      ? Promise.resolve({ member: { id: 'owner' }, projects: [project(projectA, 'Orchid')] }) : hanging),
    listTeamPlanRequests: vi.fn().mockResolvedValue([request('ready', projectA, 'Ready to decide', '2026-11-29T01:00:00Z')]),
  };
  const { host, onOpen } = await render(api, vi.fn(), '', 25);
  expect(api.listTeamPlanRequests).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(25); });
  expect(host.textContent).toContain('Ready to decide');
  expect(host.textContent).toContain('Zeitlimit erreicht');
  expect(host.textContent).toContain('1 Workspaces');
  await act(async () => host.querySelector<HTMLButtonElement>('.global-team-request-rows button')!.click());
  expect(onOpen).toHaveBeenCalledWith({ workspaceId: workspaceA, projectId: projectA, requestId: 'ready' });
  await act(async () => releaseHanging({ member: { id: 'owner' }, projects: [project(projectB, 'Late project')] }));
  expect(api.listTeamPlanRequests).toHaveBeenCalledTimes(1);
  expect(host.textContent).not.toContain('Late project');
  vi.useRealTimers();
});

it('keeps a timed-out partial overview visible but non-actionable until a manual refresh rechecks access', async () => {
  vi.useFakeTimers();
  let releaseHanging!: (value: { member: object; projects: ReturnType<typeof project>[] }) => void;
  const hanging = new Promise<{ member: object; projects: ReturnType<typeof project>[] }>((resolve) => { releaseHanging = resolve; });
  let revoked = false;
  const api = {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId: workspaceA }, { workspaceId: workspaceB }]),
    teamWorkspace: vi.fn((workspaceId: string) => revoked
      ? Promise.reject(new Error('Access revoked'))
      : workspaceId === workspaceA
        ? Promise.resolve({ member: { id: 'owner' }, projects: [project(projectA, 'Orchid')] }) : hanging),
    listTeamPlanRequests: vi.fn().mockResolvedValue([request('ready', projectA, 'Old approval', '2026-11-29T01:00:00Z')]),
  };
  const { host, onOpen } = await render(api, vi.fn(), '', 20, 35);
  expect(api.listTeamPlanRequests).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(20); });
  expect(host.textContent).toContain('Old approval');
  expect(host.textContent).toContain('Zeitlimit erreicht');
  revoked = true;
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Team-Anträge aktualisieren"]')!.click());
  expect(host.textContent).toContain('Old approval');
  expect(host.querySelector<HTMLButtonElement>('.global-team-request-rows button')!.disabled).toBe(true);
  expect(api.teamConnections).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(35); });
  expect(api.teamConnections).toHaveBeenCalledTimes(2);
  expect(host.textContent).not.toContain('Old approval');
  expect(host.querySelectorAll('.global-team-request-rows button')).toHaveLength(0);
  await act(async () => releaseHanging({ member: { id: 'owner' }, projects: [project(projectB, 'Late project')] }));
  expect(host.textContent).not.toContain('Late project');
  expect(onOpen).not.toHaveBeenCalled();
  vi.useRealTimers();
});
