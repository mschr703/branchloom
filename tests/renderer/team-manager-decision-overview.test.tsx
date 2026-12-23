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
  const group = document.createElement('div'); group.className = 'team-request-group'; document.body.append(group);
  const list = document.createElement('details'); group.append(list);
  const row = document.createElement('div'); row.id = 'team-plan-request-request'; row.tabIndex = -1; list.append(row);
  const scroll = vi.fn(); row.scrollIntoView = scroll;
  const root = createRoot(host); const onOpenNode = vi.fn();
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={onOpenNode} onOpenCard={() => true} />); });
    expect(listTeamPlanRequests).toHaveBeenCalledWith({ workspaceId, projectId });
    expect(listTeamPlanBundles).toHaveBeenCalledWith({ workspaceId, projectId });
    expect(host.textContent).toContain('Review onboarding');
    const buttons = [...host.querySelectorAll('li button')];
    expect(list.open).toBe(false);
    await act(async () => { buttons[0]!.click(); });
    expect(list.open).toBe(true);
    expect(document.activeElement).toBe(row);
    await act(async () => { buttons[1]!.click(); });
    expect(scroll).toHaveBeenCalledOnce();
    expect(onOpenNode).toHaveBeenCalledWith('source-node');
    expect(listTeamPlanRequests).toHaveBeenCalledTimes(3);
  } finally { await act(async () => { root.unmount(); }); host.remove(); row.remove(); }
});

it.each([
  ['resolved', []],
  ['linked to another source', [{ ...task, nodeId: 'other-node' }]],
])('does not open a Whiteboard source after its exact proposal was %s', async (_case, currentRequests) => {
  const listTeamPlanRequests = vi.fn().mockResolvedValueOnce([task]).mockResolvedValueOnce(currentRequests);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWorkspace: vi.fn().mockResolvedValue({ member: { role: 'admin' },
      projects: [{ id: projectId, canAcceptPlan: true, canManageTask: true }] }),
    listTeamPlanRequests, listTeamPlanBundles: vi.fn().mockResolvedValue([]),
    pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ items: [], truncated: false }),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host); const onOpenNode = vi.fn();
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={onOpenNode} onOpenCard={() => true} />); });
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('li button')]
      .find((button) => button.textContent === 'Quelle öffnen')!.click(); });
    expect(onOpenNode).not.toHaveBeenCalled();
    expect(host.querySelector('li')).toBeNull();
    expect(host.textContent).toContain('nicht mehr offen');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('does not open a Whiteboard source after approval rights were revoked', async () => {
  const allowed = { member: { role: 'admin' }, projects: [{ id: projectId,
    canAcceptPlan: true, canManageTask: true }] };
  const teamWorkspace = vi.fn().mockResolvedValueOnce(allowed).mockResolvedValueOnce(allowed)
    .mockResolvedValue({ member: { role: 'developer' }, projects: [] });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWorkspace, listTeamPlanRequests: vi.fn().mockResolvedValue([task]),
    listTeamPlanBundles: vi.fn().mockResolvedValue([]),
    pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ items: [], truncated: false }),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host); const onOpenNode = vi.fn();
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={onOpenNode} onOpenCard={() => true} />); });
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('li button')]
      .find((button) => button.textContent === 'Quelle öffnen')!.click(); });
    expect(onOpenNode).not.toHaveBeenCalled();
    expect(host.querySelector('li')).toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('approval rights');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('opens a pending card proposal and re-reads its exact saved source without approving it', async () => {
  const proposal = { requestId: 'proposal', cardId: 'card', cardTitle: 'Review navigation',
    authorName: 'Alex', createdAt: '2026-12-05T05:10:00.000Z', hasSource: true };
  const teamCardPlanningSource = vi.fn().mockResolvedValue({ requestId: proposal.requestId,
    available: true, message: { authorName: 'Alex', createdAt: '2026-12-05T05:07:00.000Z',
      body: 'The current navigation is confusing.' }, managerReply: { agentName: 'Advisor', createdAt: '2026-12-05T05:08:00.000Z',
      question: 'What should we try?', body: 'Test shorter labels.' } });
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
    expect(host.querySelector('.team-manager-decision-source .agent-identity__name')?.textContent).toBe('Advisor');
    expect(host.querySelector('.team-manager-decision-source .team-decision-question')?.textContent).toBe('What should we try?');
    expect(host.querySelectorAll('.team-manager-decision-source time')).toHaveLength(2);
    expect(host.textContent).toContain('Test shorter labels.');
    await act(async () => buttons[1]!.click());
    expect(host.querySelector('.team-manager-decision-source')).toBeNull();
    await act(async () => { buttons[0]!.click(); });
    expect(onOpenCard).toHaveBeenCalledWith('card', 'proposal');
    expect(decideTeamCardPlanning).not.toHaveBeenCalled();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it.each([
  ['resolved', []],
  ['replaced by another card', [{ requestId: 'proposal', cardId: 'other-card' }]],
])('hides a saved source when its exact card request was %s', async (_case, currentItems) => {
  const proposal = { requestId: 'proposal', cardId: 'card', cardTitle: 'Review navigation',
    authorName: 'Alex', createdAt: '2026-12-05T05:10:00.000Z', hasSource: true };
  const pendingCardPlanningDecisions = vi.fn()
    .mockResolvedValueOnce({ items: [proposal], truncated: false })
    .mockResolvedValueOnce({ items: currentItems, truncated: false });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWorkspace: vi.fn().mockResolvedValue({ member: { role: 'admin' },
      projects: [{ id: projectId, canAcceptPlan: true, canManageTask: true }] }),
    listTeamPlanRequests: vi.fn().mockResolvedValue([]), listTeamPlanBundles: vi.fn().mockResolvedValue([]),
    pendingCardPlanningDecisions,
    teamCardPlanningSource: vi.fn().mockResolvedValue({ requestId: proposal.requestId,
      available: true, message: { body: 'Old source from the coordinator' }, managerReply: null }),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={() => undefined} onOpenCard={() => true} />); });
    await act(async () => { host.querySelectorAll<HTMLButtonElement>('li button')[1]!.click(); });
    expect(pendingCardPlanningDecisions).toHaveBeenCalledTimes(2);
    expect(host.querySelector('li')).toBeNull();
    expect(host.textContent).not.toContain('Old source from the coordinator');
    expect(host.textContent).toContain('nicht mehr offen');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('does not restore a resolved source request from a poll that started during its click', async () => {
  const proposal = { requestId: 'proposal', cardId: 'card', cardTitle: 'Review navigation',
    authorName: 'Alex', createdAt: '2026-12-05T05:10:00.000Z', hasSource: true };
  let resolveSource!: (value: unknown) => void;
  let resolvePoll!: (value: unknown) => void;
  const pendingCardPlanningDecisions = vi.fn()
    .mockResolvedValueOnce({ items: [proposal], truncated: false })
    .mockImplementationOnce(() => new Promise((resolve) => { resolvePoll = resolve; }))
    .mockResolvedValueOnce({ items: [], truncated: false });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWorkspace: vi.fn().mockResolvedValue({ member: { role: 'admin' },
      projects: [{ id: projectId, canAcceptPlan: true, canManageTask: true }] }),
    listTeamPlanRequests: vi.fn().mockResolvedValue([]), listTeamPlanBundles: vi.fn().mockResolvedValue([]),
    pendingCardPlanningDecisions,
    teamCardPlanningSource: vi.fn(() => new Promise((resolve) => { resolveSource = resolve; })),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={() => undefined} onOpenCard={() => true} />); });
    await act(async () => { host.querySelectorAll<HTMLButtonElement>('li button')[1]!.click(); });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(pendingCardPlanningDecisions).toHaveBeenCalledTimes(2);
    await act(async () => { resolveSource({ requestId: proposal.requestId, available: true,
      message: { body: 'Old source' }, managerReply: null }); });
    expect(pendingCardPlanningDecisions).toHaveBeenCalledTimes(3);
    expect(host.querySelector('li')).toBeNull();
    await act(async () => { resolvePoll({ items: [proposal], truncated: false }); });
    expect(host.querySelector('li')).toBeNull();
    expect(host.textContent).not.toContain('Old source');
    expect(host.textContent).toContain('nicht mehr offen');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('clears a displayed source when a later poll replaces its card request', async () => {
  const proposal = { requestId: 'proposal', cardId: 'card', cardTitle: 'Review navigation',
    authorName: 'Alex', createdAt: '2026-12-05T05:10:00.000Z', hasSource: true };
  const pendingCardPlanningDecisions = vi.fn()
    .mockResolvedValueOnce({ items: [proposal], truncated: false })
    .mockResolvedValueOnce({ items: [proposal], truncated: false })
    .mockResolvedValueOnce({ items: [{ ...proposal, cardId: 'other-card', cardTitle: 'Other card' }], truncated: false });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWorkspace: vi.fn().mockResolvedValue({ member: { role: 'admin' },
      projects: [{ id: projectId, canAcceptPlan: true, canManageTask: true }] }),
    listTeamPlanRequests: vi.fn().mockResolvedValue([]), listTeamPlanBundles: vi.fn().mockResolvedValue([]),
    pendingCardPlanningDecisions,
    teamCardPlanningSource: vi.fn().mockResolvedValue({ requestId: proposal.requestId,
      available: true, message: { body: 'Old source' }, managerReply: null }),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={() => undefined} onOpenCard={() => true} />); });
    await act(async () => { host.querySelectorAll<HTMLButtonElement>('li button')[1]!.click(); });
    expect(host.textContent).toContain('Old source');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(pendingCardPlanningDecisions).toHaveBeenCalledTimes(3);
    expect(host.textContent).toContain('Other card');
    expect(host.textContent).not.toContain('Old source');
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

it('does not open a task request that was accepted after the overview loaded', async () => {
  const listTeamPlanRequests = vi.fn().mockResolvedValueOnce([task])
    .mockResolvedValueOnce([{ ...task, status: 'approved' }]);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWorkspace: vi.fn().mockResolvedValue({ member: { role: 'admin' },
      projects: [{ id: projectId, canAcceptPlan: true, canManageTask: true }] }),
    listTeamPlanRequests, listTeamPlanBundles: vi.fn().mockResolvedValue([]),
    pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ items: [], truncated: false }),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const row = document.createElement('div'); row.id = 'team-plan-request-request'; document.body.append(row);
  const scroll = vi.fn(); row.scrollIntoView = scroll;
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={() => undefined} onOpenCard={() => true} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('li button')!.click(); });
    expect(listTeamPlanRequests).toHaveBeenCalledTimes(2);
    expect(scroll).not.toHaveBeenCalled();
    expect(host.querySelector('li')).toBeNull();
    expect(host.textContent).toContain('nicht mehr offen');
  } finally { await act(async () => { root.unmount(); }); host.remove(); row.remove(); }
});

it('refuses a card decision click after admin rights are revoked', async () => {
  const proposal = { requestId: 'proposal', cardId: 'card', cardTitle: 'Review navigation',
    authorName: 'Alex', createdAt: '2026-12-05T05:10:00.000Z', hasSource: true };
  const admin = { member: { role: 'admin' }, projects: [{ id: projectId, canAcceptPlan: true, canManageTask: true }] };
  const teamWorkspace = vi.fn().mockResolvedValueOnce(admin).mockResolvedValueOnce(admin)
    .mockResolvedValue({ member: { role: 'viewer' }, projects: [] });
  const pendingCardPlanningDecisions = vi.fn().mockResolvedValue({ items: [proposal], truncated: false });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWorkspace, listTeamPlanRequests: vi.fn().mockResolvedValue([]),
    listTeamPlanBundles: vi.fn().mockResolvedValue([]), pendingCardPlanningDecisions,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host); const onOpenCard = vi.fn().mockReturnValue(true);
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={() => undefined} onOpenCard={onOpenCard} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('li button')!.click(); });
    expect(onOpenCard).not.toHaveBeenCalled();
    expect(pendingCardPlanningDecisions).toHaveBeenCalledTimes(1);
    expect(host.querySelector('li')).toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('approval rights');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('does not open a task if approval rights disappear during its fresh read', async () => {
  const admin = { member: { role: 'admin' }, projects: [{ id: projectId, canAcceptPlan: true }] };
  const teamWorkspace = vi.fn().mockResolvedValueOnce(admin).mockResolvedValueOnce(admin)
    .mockResolvedValueOnce(admin).mockResolvedValue({ member: { role: 'viewer' }, projects: [] });
  const listTeamPlanRequests = vi.fn().mockResolvedValue([task]);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWorkspace, listTeamPlanRequests, listTeamPlanBundles: vi.fn().mockResolvedValue([]),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const row = document.createElement('div'); row.id = 'team-plan-request-request'; document.body.append(row);
  const scroll = vi.fn(); row.scrollIntoView = scroll;
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={() => undefined} onOpenCard={() => true} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('li button')!.click(); });
    expect(listTeamPlanRequests).toHaveBeenCalledTimes(2);
    expect(scroll).not.toHaveBeenCalled();
    expect(host.querySelector('li')).toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('approval rights');
  } finally { await act(async () => { root.unmount(); }); host.remove(); row.remove(); }
});

it('ignores a late response from an older decision click', async () => {
  const first = { ...task, id: 'first', nodeId: 'node-first' };
  const second = { ...task, id: 'second', nodeId: 'node-second' };
  let releaseFirst: ((items: typeof first[]) => void) | undefined;
  const firstRead = new Promise<typeof first[]>((resolve) => { releaseFirst = resolve; });
  let calls = 0;
  const listTeamPlanRequests = vi.fn(() => {
    calls += 1;
    if (calls === 1) return Promise.resolve([first, second]);
    if (calls === 2) return firstRead;
    return Promise.resolve([second]);
  });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWorkspace: vi.fn().mockResolvedValue({ member: { role: 'admin' },
      projects: [{ id: projectId, canAcceptPlan: true, canManageTask: true }] }),
    listTeamPlanRequests, listTeamPlanBundles: vi.fn().mockResolvedValue([]),
    pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ items: [], truncated: false }),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const firstRow = document.createElement('div'); firstRow.id = 'team-plan-request-first'; document.body.append(firstRow);
  const secondRow = document.createElement('div'); secondRow.id = 'team-plan-request-second'; document.body.append(secondRow);
  const firstScroll = vi.fn(); firstRow.scrollIntoView = firstScroll;
  const secondScroll = vi.fn(); secondRow.scrollIntoView = secondScroll;
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={() => undefined} onOpenCard={() => true} />); });
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('li button:first-child')];
    await act(async () => { buttons[0]!.click(); await Promise.resolve(); });
    await act(async () => { buttons[1]!.click(); await Promise.resolve(); });
    expect(secondScroll).toHaveBeenCalledOnce();
    await act(async () => { releaseFirst!([first]); });
    expect(firstScroll).not.toHaveBeenCalled();
  } finally { await act(async () => { root.unmount(); }); host.remove(); firstRow.remove(); secondRow.remove(); }
});

it('does not open a stale click after a newer poll removes its request', async () => {
  let releaseClick: ((rows: typeof task[]) => void) | undefined;
  const delayedClick = new Promise<typeof task[]>((resolve) => { releaseClick = resolve; });
  let reads = 0;
  const listTeamPlanRequests = vi.fn(() => {
    reads += 1;
    return reads === 1 ? Promise.resolve([task]) : reads === 2 ? delayedClick : Promise.resolve([]);
  });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWorkspace: vi.fn().mockResolvedValue({ member: { role: 'admin' },
      projects: [{ id: projectId, canAcceptPlan: true, canManageTask: true }] }),
    listTeamPlanRequests, listTeamPlanBundles: vi.fn().mockResolvedValue([]),
    pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ items: [], truncated: false }),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const row = document.createElement('div'); row.id = 'team-plan-request-request'; document.body.append(row);
  const scroll = vi.fn(); row.scrollIntoView = scroll;
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={() => undefined} onOpenCard={() => true} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('li button')!.click(); await Promise.resolve(); });
    expect(listTeamPlanRequests).toHaveBeenCalledTimes(2);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(listTeamPlanRequests).toHaveBeenCalledTimes(3);
    expect(host.querySelector('li')).toBeNull();
    await act(async () => { releaseClick!([task]); });
    expect(scroll).not.toHaveBeenCalled();
    expect(host.querySelector('li')).toBeNull();
  } finally { await act(async () => { root.unmount(); }); host.remove(); row.remove(); }
});

it('shows an opening error if the checked card navigation throws', async () => {
  const proposal = { requestId: 'proposal', cardId: 'card', cardTitle: 'Review navigation',
    authorName: 'Alex', createdAt: '2026-12-05T05:10:00.000Z', hasSource: false };
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamWorkspace: vi.fn().mockResolvedValue({ member: { role: 'admin' },
      projects: [{ id: projectId, canAcceptPlan: true, canManageTask: true }] }),
    listTeamPlanRequests: vi.fn().mockResolvedValue([]), listTeamPlanBundles: vi.fn().mockResolvedValue([]),
    pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ items: [proposal], truncated: false }),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId}
      projectId={projectId} onOpenNode={() => undefined} onOpenCard={() => { throw new Error('Navigation unavailable'); }} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('li button')!.click(); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Navigation unavailable');
    expect(host.textContent).not.toContain('Prüfe den aktuellen Antrag');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('lets an admin decide on a proposed change of a card right in the list', async () => {
  const request = { id: 'change-1', cardId: 'card', cardTitle: 'Cola-Maschine', authorId: 'alex', authorName: 'Alex', replyId: 'reply', reason: 'Kinder fragen ständig.', status: 'pending',
    change: { cardId: 'card', plan: { columnId: 'check' } }, createdAt: '2026-12-05T04:00:00.000Z', decidedAt: null, decidedByName: null, decisionReason: null };
  const list = { workspaceId, projectId, expectedMemberId: 'kim', truncated: false, mayPropose: true, mayDecide: true, mayRead: true };
  const teamCardChanges = vi.fn().mockResolvedValue({ ...list, items: [request] });
  const changeTeamCard = vi.fn().mockResolvedValue({ item: { ...request, status: 'accepted', decidedByName: 'Kim' }, revision: 5, repeated: false, agentLaunch: null });
  const studio = { teamWorkspace: vi.fn().mockResolvedValue({ member: { role: 'admin' }, projects: [{ id: projectId, canAcceptPlan: true, canManageTask: true }] }),
    listTeamPlanRequests: vi.fn().mockResolvedValue([]), listTeamPlanBundles: vi.fn().mockResolvedValue([]), teamCardChanges, changeTeamCard,
    pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ items: [], truncated: false }),
    teamBoard: vi.fn().mockResolvedValue({ cards: [{ id: 'card', title: 'Cola-Maschine', columnId: 'open', revision: 4 }], columns: [{ id: 'open', name: 'Offen' }, { id: 'check', name: 'Prüfen' }] }) };
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const click = (text: string) => act(async () => { [...host.querySelectorAll('button')].find(item => item.textContent === text)!.click(); });
  const view = () => act(async () => { root.render(<TeamManagerDecisionOverview workspaceId={workspaceId} projectId={projectId} memberId="kim" onOpenNode={vi.fn()} onOpenCard={() => true} />); });
  try {
    await view();
    expect(teamCardChanges).toHaveBeenCalledWith({ workspaceId, projectId, expectedMemberId: 'kim' });
    expect(host.querySelector('section')!.dataset.empty).toBeUndefined();
    expect(host.textContent).toContain('Änderung an einer Karte · Alex');
    expect(studio.teamBoard).not.toHaveBeenCalled();
    await click('Antrag prüfen');
    expect(host.textContent).toContain('Spalte: PrüfenBisher: Offen');
    expect(host.textContent!.split('Cola-Maschine').length + host.textContent!.split('Alex').length).toBe(4);
    await click('Annehmen');
    expect(changeTeamCard.mock.calls[0]![0]).toMatchObject({ action: 'accept', requestId: 'change-1', expectedRevision: 4 });
    expect(host.textContent).toContain('Angenommen von Kim.');
    await click('Schließen');
    expect(host.querySelector('li')).toBeNull();
    // An older team server knows no such requests, and that is no reason to worry anyone.
    await act(async () => { root.render(null); });
    teamCardChanges.mockRejectedValue(Error("Error invoking remote method 'teamCardChanges': Error: Bitte den Teamserver aktualisieren."));
    await view();
    expect(host.querySelector('[role=alert]')).toBeNull();
    expect(host.querySelector('section')!.dataset.empty).toBe('true');
    await act(async () => { root.render(null); });
    teamCardChanges.mockRejectedValue(Error('Coordinator is unavailable.'));
    await view();
    expect(host.querySelector('[role=alert]')!.textContent).toContain('Die Vorschläge sind gerade nicht erreichbar.');
    expect(host.querySelector('section')!.dataset.empty).toBeUndefined();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});
