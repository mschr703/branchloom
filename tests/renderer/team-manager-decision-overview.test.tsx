// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamManagerDecisionOverview } from '../../src/renderer/components/TeamManagerDecisionOverview';

const workspaceId = 'workspace';
const projectId = 'project';
const task = { id: 'request', projectId, status: 'pending', title: 'Review onboarding',
  requesterName: 'Alex', nodeId: 'source-node', createdAt: '2026-12-05T05:00:00.000Z' };

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(window, 'studio');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('shows only authenticated pending requests and opens their saved source or review row', async () => {
  const listTeamPlanRequests = vi.fn().mockResolvedValue([task]);
  const listTeamPlanBundles = vi.fn().mockResolvedValue([]);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWorkspace: vi.fn().mockResolvedValue({ member: { role: 'admin' },
      projects: [{ id: projectId, canAcceptPlan: true, canManageTask: true }] }),
    listTeamPlanRequests, listTeamPlanBundles,
    pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ items: [], truncated: false }),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const row = document.createElement('div'); row.id = 'team-plan-request-request'; document.body.append(row);
  const scroll = vi.fn(); row.scrollIntoView = scroll;
  const root = createRoot(host); const onOpenNode = vi.fn();
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={onOpenNode} onOpenCard={() => true} />); });
    expect(listTeamPlanRequests).toHaveBeenCalledWith({ workspaceId, projectId });
    expect(listTeamPlanBundles).toHaveBeenCalledWith({ workspaceId, projectId });
    expect(host.textContent).toContain('Review onboarding');
    const buttons = [...host.querySelectorAll('li button')];
    await act(async () => { buttons[0]!.click(); buttons[1]!.click(); });
    expect(scroll).toHaveBeenCalledOnce();
    expect(onOpenNode).toHaveBeenCalledWith('source-node');
  } finally { await act(async () => { root.unmount(); }); host.remove(); row.remove(); }
});

it('opens a pending card proposal and re-reads its exact saved source without approving it', async () => {
  const proposal = { requestId: 'proposal', cardId: 'card', cardTitle: 'Review navigation',
    authorName: 'Alex', createdAt: '2026-12-05T05:10:00.000Z', hasSource: true };
  const teamCardPlanningSource = vi.fn().mockResolvedValue({ requestId: proposal.requestId,
    available: true, message: { body: 'The current navigation is confusing.' }, managerReply: null });
  const decideTeamCardPlanning = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWorkspace: vi.fn().mockResolvedValue({ member: { role: 'admin' },
      projects: [{ id: projectId, canAcceptPlan: true, canManageTask: true }] }),
    listTeamPlanRequests: vi.fn().mockResolvedValue([]), listTeamPlanBundles: vi.fn().mockResolvedValue([]),
    pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ items: [proposal], truncated: false }),
    teamCardPlanningSource, decideTeamCardPlanning,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host); const onOpenCard = vi.fn().mockReturnValue(true);
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={() => undefined} onOpenCard={onOpenCard} />); });
    expect(host.textContent).toContain('Review navigation');
    const buttons = [...host.querySelectorAll('li button')];
    await act(async () => { buttons[1]!.click(); });
    expect(teamCardPlanningSource).toHaveBeenCalledWith({ workspaceId, projectId,
      cardId: proposal.cardId, requestId: proposal.requestId });
    expect(host.textContent).toContain('The current navigation is confusing.');
    await act(async () => { buttons[0]!.click(); });
    expect(onOpenCard).toHaveBeenCalledWith('card', 'proposal');
    expect(decideTeamCardPlanning).not.toHaveBeenCalled();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('keeps the most recently selected source when an earlier read finishes late', async () => {
  const proposals = ['A', 'B'].map((id, index) => ({ requestId: id, cardId: `card-${id}`,
    cardTitle: `Card ${id}`, authorName: 'Alex', createdAt: `2026-12-05T05:1${index}:00.000Z`, hasSource: true }));
  const resolveSource: Record<string, (source: unknown) => void> = {};
  const teamCardPlanningSource = vi.fn(({ requestId }: { requestId: string }) =>
    new Promise((resolve) => { resolveSource[requestId] = resolve; }));
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWorkspace: vi.fn().mockResolvedValue({ member: { role: 'admin' },
      projects: [{ id: projectId, canAcceptPlan: true, canManageTask: true }] }),
    listTeamPlanRequests: vi.fn().mockResolvedValue([]), listTeamPlanBundles: vi.fn().mockResolvedValue([]),
    pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ items: proposals, truncated: false }),
    teamCardPlanningSource,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={() => undefined} onOpenCard={() => true} />); });
    const rows = [...host.querySelectorAll('li')];
    await act(async () => { (rows[0]!.querySelectorAll('button')[1] as HTMLButtonElement).click();
      (rows[1]!.querySelectorAll('button')[1] as HTMLButtonElement).click(); });
    expect(teamCardPlanningSource).toHaveBeenCalledTimes(2);
    await act(async () => { resolveSource.B!({ requestId: 'B', available: true,
      message: { body: 'Body from source B' }, managerReply: null }); });
    expect(host.textContent).toContain('Body from source B');
    await act(async () => { resolveSource.A!({ requestId: 'A', available: true,
      message: { body: 'Body from source A' }, managerReply: null }); });
    expect(host.textContent).toContain('Body from source B');
    expect(host.textContent).not.toContain('Body from source A');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('hides the overview when source review discovers revoked approval rights', async () => {
  const proposal = { requestId: 'proposal', cardId: 'card', cardTitle: 'Review navigation',
    authorName: 'Alex', createdAt: '2026-12-05T05:10:00.000Z', hasSource: true };
  const admin = { member: { role: 'admin' }, projects: [{ id: projectId,
    canAcceptPlan: true, canManageTask: true }] };
  const teamWorkspace = vi.fn().mockResolvedValueOnce(admin).mockResolvedValueOnce(admin)
    .mockResolvedValue({ member: { role: 'developer' }, projects: [] });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWorkspace, listTeamPlanRequests: vi.fn().mockResolvedValue([]),
    listTeamPlanBundles: vi.fn().mockResolvedValue([]),
    pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ items: [proposal], truncated: false }),
    teamCardPlanningSource: vi.fn().mockResolvedValue({ requestId: proposal.requestId,
      available: true, message: { body: 'Private source after revocation' }, managerReply: null }),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={() => undefined} onOpenCard={() => true} />); });
    await act(async () => { host.querySelectorAll<HTMLButtonElement>('li button')[1]!.click(); });
    expect(host.querySelector('li')).toBeNull();
    expect(host.textContent).not.toContain('Private source after revocation');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('approval rights');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('clears cached decisions while hidden and reloads them after the owner returns', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWorkspace: vi.fn().mockResolvedValue({ member: { role: 'admin' },
      projects: [{ id: projectId, canAcceptPlan: true, canManageTask: true }] }),
    listTeamPlanRequests: vi.fn().mockResolvedValue([task]),
    listTeamPlanBundles: vi.fn().mockResolvedValue([]),
    pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ items: [], truncated: false }),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={() => undefined} onOpenCard={() => true} />); });
    expect(host.textContent).toContain('Review onboarding');
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(host.textContent).not.toContain('Review onboarding');
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(host.textContent).toContain('Review onboarding');
  } finally {
    await act(async () => { root.unmount(); }); host.remove();
    if (descriptor) Object.defineProperty(document, 'hidden', descriptor);
    else Reflect.deleteProperty(document, 'hidden');
  }
});

it('hides decision facts if the fresh rights check fails', async () => {
  const listTeamPlanRequests = vi.fn();
  const pendingCardPlanningDecisions = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWorkspace: vi.fn().mockResolvedValue({ member: { role: 'developer' },
      projects: [{ id: projectId, canAcceptPlan: true }] }),
    listTeamPlanRequests, listTeamPlanBundles: vi.fn(), pendingCardPlanningDecisions,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={() => undefined} onOpenCard={() => true} />); });
    expect(listTeamPlanRequests).not.toHaveBeenCalled();
    expect(pendingCardPlanningDecisions).not.toHaveBeenCalled();
    expect(host.querySelector('li')).toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('approval rights');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('discards fetched requests if admin rights are revoked before the overview renders', async () => {
  const teamWorkspace = vi.fn()
    .mockResolvedValueOnce({ member: { role: 'admin' }, projects: [{ id: projectId, canAcceptPlan: true }] })
    .mockResolvedValue({ member: { role: 'developer' }, projects: [{ id: projectId, canAcceptPlan: true }] });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWorkspace,
    listTeamPlanRequests: vi.fn().mockResolvedValue([task]),
    listTeamPlanBundles: vi.fn().mockResolvedValue([]),
    pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ items: [], truncated: false }),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={() => undefined} onOpenCard={() => true} />); });
    expect(teamWorkspace).toHaveBeenCalledTimes(2);
    expect(host.querySelector('li')).toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('approval rights');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});
