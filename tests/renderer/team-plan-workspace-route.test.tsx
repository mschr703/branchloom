// @vitest-environment jsdom
import { act } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamWorkspaceView } from '../../src/renderer/components/TeamWorkspaceView';

vi.mock('../../src/renderer/components/TeamWorkspaceSettings', () => ({ TeamWorkspaceSettings: () => null }));
vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
vi.mock('../../src/renderer/components/TeamManagerSettingsPanel', () => ({ TeamManagerSettingsPanel: () => null }));
vi.mock('../../src/renderer/components/TeamManagerActivity', () => ({ TeamManagerActivity: ({ onOpenRun, onOpenCalendar, onOpenCalendarEvent }: {
  onOpenRun: (cardId: string, runId: string) => void;
  onOpenCalendar: () => void;
  onOpenCalendarEvent: (event: { id: string; startsAt: string }) => void;
}) => <><button type="button" data-testid="open-manager-run" onClick={() => onOpenRun('card', 'run-source')}>Open sourced run</button>
  <button type="button" data-testid="open-manager-calendar" onClick={onOpenCalendar}>Open calendar</button>
  <button type="button" data-testid="open-manager-event" onClick={() => onOpenCalendarEvent({ id: 'meeting',
    startsAt: '2026-12-10T18:00:00.000Z' })}>Open cited event</button></> }));
vi.mock('../../src/renderer/components/TeamProjectDiscussion', () => ({ TeamProjectDiscussion: ({ focusTopic }: {
  focusTopic?: { cardId: string | null; runId?: string | null } | null;
}) => <div data-testid="focused-run" data-card={focusTopic?.cardId ?? ''} data-run={focusTopic?.runId ?? ''} /> }));
vi.mock('../../src/renderer/components/TeamCalendarView', () => ({ TeamCalendarView: ({ focusEvent }: {
  focusEvent?: { id: string; startsAt: string; token: string | number } | null;
}) => <section aria-label="Teamkalender" data-event={focusEvent?.id ?? ''}
  data-start={focusEvent?.startsAt ?? ''} data-token={focusEvent?.token ?? ''} /> }));
vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({ TeamCardDraftEditor: ({ onCardChanged }: { onCardChanged?: () => void }) =>
  <button type="button" data-testid="draft-card-event" onClick={onCardChanged}>Synthetic card event</button> }));
vi.mock('../../src/renderer/components/TeamCardPlanLinks', () => ({ TeamCardPlanLinks: () => null }));
vi.mock('../../src/renderer/components/TeamCardCreateControl', () => ({ TeamCardCreateControl: () => null }));
vi.mock('../../src/renderer/components/TeamCardAssigneeControl', () => ({ TeamCardAssigneeControl: () => null }));
vi.mock('../../src/renderer/components/TeamCardPlanningRequests', () => ({ TeamCardPlanningRequests: ({ focusRequestId, focusToken }: {
  focusRequestId?: string | null; focusToken?: number;
}) => <div data-testid="focused-card-request" data-request={focusRequestId ?? ''} data-token={focusToken ?? 0} /> }));
vi.mock('../../src/renderer/components/TeamManagerDecisionOverview', () => ({ TeamManagerDecisionOverview: ({ onOpenCard }: {
  onOpenCard: (cardId: string, requestId: string) => boolean;
}) => <button type="button" data-testid="open-card-request" onClick={() => onOpenCard('card', 'proposal')}>Open card proposal</button> }));
vi.mock('../../src/renderer/components/TeamPlanRequestInbox', () => ({ TeamPlanRequestInbox: ({ workspaceId, projectId, focusRequestId }: {
  workspaceId: string; projectId: string; focusRequestId: string | null;
}) => <div data-testid="target" data-workspace={workspaceId} data-project={projectId} data-request={focusRequestId} /> }));
const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
afterEach(() => {
  if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
  if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('opens a teammate’s last changed card outside the ordinary board slice and retains the focus on refresh', async () => {
  const targetId = 'card-201';
  const ordinary = { projectName: 'Large project', projectId: 'project',
    columns: [{ id: 'todo', name: 'To Do', startsAgent: false }], cards: [],
    observedAt: '2026-12-12T00:00:00.000Z', truncated: true };
  const focused = { ...ordinary, cards: [{ id: targetId, columnId: 'todo', title: 'The exact target',
    priority: 'none', runningSince: null, revision: 1, assigneeMemberId: null, memberRun: null }] };
  const teamBoard = vi.fn(({ focusCardId }: { focusCardId?: string }) =>
    Promise.resolve(focusCardId === targetId ? focused : ordinary));
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId: 'workspace', displayName: 'Team',
      role: 'member', memberId: 'member' }]),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: 'member', displayName: 'Me', role: 'viewer' },
      projects: [{ id: 'project', name: 'Large project', canEditDraft: false, canManageTask: false,
        canProposePlan: false, canAcceptPlan: false }] }),
    teamBoard, teamProjectMembers: vi.fn().mockResolvedValue([{ id: 'teammate', displayName: 'Teammate',
      role: 'editor', roleRevision: 0, projectAccess: 'edit', canEditDraft: true, canManageTask: false,
      canStartAgent: false, lastCardChangeAt: '2026-12-12T00:00:00.000Z',
      lastCardChangeCard: { id: targetId, title: 'The exact target' } }]),
    teamProjectPresence: vi.fn().mockResolvedValue([]),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<TeamWorkspaceView projectId="project" />));
    expect(host.querySelector('.team-workspace-detail')?.textContent).toContain('Wähle eine Karte');
    await act(async () => { host.querySelector<HTMLButtonElement>(
      '[aria-label="Zuletzt geänderte Karte The exact target öffnen"]')!.click(); });
    expect(teamBoard).toHaveBeenLastCalledWith({ workspaceId: 'workspace', projectId: 'project', focusCardId: targetId });
    expect(host.querySelector('.team-workspace-card.selected')?.textContent).toContain('The exact target');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(teamBoard).toHaveBeenLastCalledWith({ workspaceId: 'workspace', projectId: 'project', focusCardId: targetId });
    expect(host.querySelector('.team-workspace-card.selected')?.textContent).toContain('The exact target');
    teamBoard.mockResolvedValueOnce(ordinary);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(host.querySelector('.team-workspace-card.selected')).toBeNull();
    expect(host.textContent).toContain('Die geöffnete Karte ist nicht mehr verfügbar.');
    teamBoard.mockRejectedValueOnce(new Error('No longer authorized for this project.'));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(host.textContent).not.toContain('The exact target');
    expect(host.querySelector('.team-workspace-detail')).toBeNull();
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('drops an old focused card when another visible card is chosen, even if its read returns late', async () => {
  const normalCard = { id: 'card-a', columnId: 'todo', title: 'Visible task', priority: 'none',
    runningSince: null, revision: 1, assigneeMemberId: null, memberRun: null };
  const targetCard = { ...normalCard, id: 'card-201', title: 'Far task' };
  const ordinary = { projectName: 'Large project', projectId: 'project',
    columns: [{ id: 'todo', name: 'To Do', startsAgent: false }], cards: [normalCard],
    observedAt: '2026-12-12T00:00:00.000Z', truncated: true };
  const focused = { ...ordinary, cards: [normalCard, targetCard] };
  let delayed: Promise<typeof focused> | null = null;
  let release!: (board: typeof focused) => void;
  const teamBoard = vi.fn(({ focusCardId }: { focusCardId?: string }) =>
    focusCardId === targetCard.id ? delayed ?? Promise.resolve(focused) : Promise.resolve(ordinary));
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId: 'workspace', displayName: 'Team', role: 'member', memberId: 'member' }]),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: 'member', displayName: 'Me', role: 'viewer' },
      projects: [{ id: 'project', name: 'Large project', canEditDraft: false, canManageTask: false,
        canProposePlan: false, canAcceptPlan: false }] }),
    teamBoard, teamProjectMembers: vi.fn().mockResolvedValue([{ id: 'teammate', displayName: 'Teammate',
      role: 'editor', roleRevision: 0, projectAccess: 'edit', canEditDraft: true, canManageTask: false,
      canStartAgent: false }]),
    teamProjectPresence: vi.fn().mockResolvedValue([{ memberId: 'teammate', displayName: 'Teammate',
      view: 'board', cardId: targetCard.id, observedAt: '2026-12-12T00:00:00.000Z' }]),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const selectNormal = () => { Array.from(host.querySelectorAll<HTMLButtonElement>('.team-workspace-card'))
    .find((button) => button.textContent?.includes('Visible task'))!.click(); };
  try {
    await act(async () => root.render(<TeamWorkspaceView projectId="project" />));
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Geöffnete Karte laden"]')!.click(); });
    expect(host.querySelector('.team-workspace-card.selected')?.textContent).toContain('Far task');
    await act(async () => selectNormal());
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(teamBoard).toHaveBeenLastCalledWith({ workspaceId: 'workspace', projectId: 'project', focusCardId: undefined });
    expect(host.querySelector('.team-workspace-card.selected')?.textContent).toContain('Visible task');
    expect(host.textContent).not.toContain('Far task');

    delayed = new Promise((resolve) => { release = resolve; });
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Geöffnete Karte laden"]')!.click(); });
    await act(async () => selectNormal());
    await act(async () => release(focused));
    expect(host.querySelector('.team-workspace-card.selected')?.textContent).toContain('Visible task');
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(teamBoard).toHaveBeenLastCalledWith({ workspaceId: 'workspace', projectId: 'project', focusCardId: undefined });
    expect(host.textContent).not.toContain('Far task');
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('does not render the previous project roster or presence while a new project is loading', async () => {
  const projectA = 'project-a'; const projectB = 'project-b';
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId: 'workspace', displayName: 'Team', role: 'owner', memberId: 'owner' }]),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { displayName: 'Owner', role: 'owner' }, projects: [
      { id: projectA, name: 'Project A', canEditDraft: true, canManageTask: true, canProposePlan: true, canAcceptPlan: true },
      { id: projectB, name: 'Project B', canEditDraft: true, canManageTask: true, canProposePlan: true, canAcceptPlan: true },
    ] }),
    teamBoard: vi.fn(({ projectId }: { projectId: string }) => projectId === projectA
      ? Promise.resolve({ projectName: 'Project A', columns: [], cards: [], observedAt: '2026-12-12T00:00:00.000Z', truncated: false })
      : new Promise(() => undefined)),
    teamProjectMembers: vi.fn(({ projectId }: { projectId: string }) => projectId === projectA
      ? Promise.resolve([{ id: 'alice', displayName: 'Alice from A', role: 'editor', roleRevision: 0,
        projectAccess: 'edit', canEditDraft: true, canManageTask: false, canStartAgent: false,
        colorKey: 'blue', colorRevision: 0, lastCardChangeAt: null }]) : new Promise(() => undefined)),
    teamProjectPresence: vi.fn(({ projectId }: { projectId: string }) => projectId === projectA
      ? Promise.resolve([{ memberId: 'alice', displayName: 'Alice from A', view: 'team', cardId: null,
        lastSeenAt: '2026-12-12T00:00:00.000Z' }]) : new Promise(() => undefined)),
    hostedTeamProject: vi.fn().mockResolvedValue(null),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<TeamWorkspaceView projectId={projectA} />));
    expect(host.textContent).toContain('Alice from A');
    expect(host.textContent).toContain('Online · Team');
    expect(host.querySelector('.team-workspace-card-jump')?.textContent).toContain('0 Karten');
    const projectSelect = host.querySelectorAll<HTMLSelectElement>('.team-workspace-switches select')[1]!;
    await act(async () => {
      flushSync(() => { projectSelect.value = projectB;
        projectSelect.dispatchEvent(new Event('change', { bubbles: true })); });
      expect(host.textContent).not.toContain('Alice from A');
      expect(host.querySelector('.team-workspace-board-layout')).toBeNull();
      expect(host.querySelector('.team-workspace-card-jump')).toBeNull();
    });
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('opens a plan request in its linked workspace when another saved workspace is listed first', async () => {
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId: 'first', displayName: 'First', role: 'member', memberId: 'm1' },
      { workspaceId: 'second', displayName: 'Second', role: 'member', memberId: 'm2' }]),
    teamWorkspace: vi.fn((id: string) => Promise.resolve({ member: { displayName: 'Alex', role: 'editor' },
      projects: id === 'second' ? [{ id: 'project-2', name: 'Target', canEditDraft: true, canManageTask: false, canProposePlan: true, canAcceptPlan: false }] :
        [{ id: 'project-1', name: 'Other', canEditDraft: true, canManageTask: false, canProposePlan: true, canAcceptPlan: false }] })),
    teamBoard: vi.fn().mockResolvedValue({ projectName: 'Target', projectId: 'project-2', columns: [], cards: [], observedAt: '2026-11-29T00:00:00.000Z', truncated: false }),
    teamProjectMembers: vi.fn().mockResolvedValue([]), teamProjectPresence: vi.fn().mockResolvedValue([]),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<TeamWorkspaceView projectId="project-2" focusPlanRequest={{ workspaceId: 'second', projectId: 'project-2', requestId: 'r2' }} />));
    const target = host.querySelector<HTMLElement>('[data-testid="target"]');
    expect(target?.dataset).toMatchObject({ workspace: 'second', project: 'project-2', request: 'r2' });
    const selectors = [...host.querySelectorAll<HTMLSelectElement>('.team-workspace-switches select')];
    expect(selectors[0]?.value).toBe('second');
    expect(selectors[1]?.value).toBe('project-2');
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('routes a manager decision to the exact card proposal review, including repeat clicks', async () => {
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId: 'workspace', displayName: 'Team',
      role: 'owner', memberId: 'owner' }]),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { displayName: 'Owner', role: 'owner' },
      projects: [{ id: 'project', name: 'Target', canEditDraft: true, canManageTask: true,
        canProposePlan: true, canAcceptPlan: true }] }),
    teamBoard: vi.fn().mockResolvedValue({ projectName: 'Target', projectId: 'project',
      columns: [{ id: 'todo', name: 'To Do', startsAgent: false }],
      cards: [{ id: 'card', title: 'Source card', columnId: 'todo', priority: 'none',
        runningSince: null, revision: 1, assigneeMemberId: null, memberRun: null }],
      observedAt: '2026-12-10T00:00:00.000Z', truncated: false }),
    teamProjectMembers: vi.fn().mockResolvedValue([]), teamProjectPresence: vi.fn().mockResolvedValue([]),
    hostedTeamProject: vi.fn().mockResolvedValue(null),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<TeamWorkspaceView projectId="project" />));
    const open = host.querySelector<HTMLButtonElement>('[data-testid="open-card-request"]')!;
    await act(async () => open.click());
    expect(host.querySelector<HTMLElement>('[data-testid="focused-card-request"]')?.dataset)
      .toMatchObject({ request: 'proposal', token: '1' });
    expect(host.querySelector<HTMLButtonElement>('[aria-label="Gemeinsame Arbeit"] [aria-current="page"]')?.textContent)
      .toBe('Karten');
    await act(async () => open.click());
    expect(host.querySelector<HTMLElement>('[data-testid="focused-card-request"]')?.dataset)
      .toMatchObject({ request: 'proposal', token: '2' });
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('opens an exact manager run source in the matching card discussion', async () => {
  const scroll = vi.fn();
  const previousScroll = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = scroll;
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId: 'workspace', displayName: 'Team',
      role: 'owner', memberId: 'owner' }]),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { displayName: 'Owner', role: 'owner' },
      projects: [{ id: 'project', name: 'Target', canEditDraft: true, canManageTask: true,
        canProposePlan: true, canAcceptPlan: true }] }),
    teamBoard: vi.fn().mockResolvedValue({ projectName: 'Target', projectId: 'project',
      columns: [{ id: 'todo', name: 'To Do', startsAgent: false }],
      cards: [{ id: 'card', title: 'Source card', columnId: 'todo', priority: 'none',
        runningSince: null, revision: 1, assigneeMemberId: null, memberRun: null }],
      observedAt: '2026-12-10T00:00:00.000Z', truncated: false }),
    teamProjectMembers: vi.fn().mockResolvedValue([]), teamProjectPresence: vi.fn().mockResolvedValue([]),
    hostedTeamProject: vi.fn().mockResolvedValue(null),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<TeamWorkspaceView projectId="project" />));
    await act(async () => host.querySelector<HTMLButtonElement>('.team-workspace-header-actions .text-button')!.click());
    expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    expect(host.querySelector<HTMLButtonElement>('[aria-label="Gemeinsame Arbeit"] [aria-current="page"]')?.textContent)
      .toBe('Karten');
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="open-manager-run"]')!.click());
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(host.querySelector<HTMLElement>('[data-testid="focused-run"]')?.dataset)
      .toMatchObject({ card: 'card', run: 'run-source' });
    expect(host.querySelector<HTMLButtonElement>('[aria-label="Gemeinsame Arbeit"] [aria-current="page"]')?.textContent)
      .toBe('Teamgespräch');
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="open-manager-event"]')!.click());
    expect(host.querySelector<HTMLElement>('[aria-label="Teamkalender"]')?.dataset)
      .toMatchObject({ event: 'meeting', start: '2026-12-10T18:00:00.000Z', token: 'manager:1' });
    expect(host.querySelector<HTMLButtonElement>('[aria-label="Gemeinsame Arbeit"] [aria-current="page"]')?.textContent)
      .toBe('Kalender');
    expect(scroll).toHaveBeenCalledTimes(3);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="open-manager-event"]')!.click());
    expect(host.querySelector<HTMLElement>('[aria-label="Teamkalender"]')?.dataset.token).toBe('manager:2');
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="open-manager-calendar"]')!.click());
    expect(host.querySelector<HTMLElement>('[aria-label="Teamkalender"]')?.dataset.event).toBe('');
  } finally {
    await act(async () => root.unmount()); host.remove();
    if (previousScroll) Element.prototype.scrollIntoView = previousScroll;
    else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  }
});

it('scrolls a linked project calendar request to the actual team calendar', async () => {
  const scroll = vi.fn();
  const previousScroll = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = scroll;
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId: 'target', displayName: 'Team',
      role: 'owner', memberId: 'owner' }]),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { displayName: 'Owner', role: 'owner' },
      projects: [{ id: 'project', name: 'Target', canEditDraft: true, canManageTask: true,
        canProposePlan: true, canAcceptPlan: true }] }),
    teamBoard: vi.fn().mockResolvedValue({ projectName: 'Target', projectId: 'project',
      columns: [], cards: [], observedAt: '2026-11-29T00:00:00.000Z', truncated: false }),
    teamProjectMembers: vi.fn().mockResolvedValue([]), teamProjectPresence: vi.fn().mockResolvedValue([]),
    hostedTeamProject: vi.fn().mockResolvedValue(null),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<TeamWorkspaceView projectId="project"
      focusCalendar={{ workspaceId: 'target', projectId: 'project', token: 1 }} />));
    expect(host.querySelector('[aria-label="Teamkalender"]')).toBeTruthy();
    expect(scroll).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' });
  } finally {
    await act(async () => root.unmount()); host.remove();
    if (previousScroll) Element.prototype.scrollIntoView = previousScroll;
    else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  }
});

it('removes previously visible shared cards after a later authorized board read fails', async () => {
  const teamBoard = vi.fn().mockResolvedValue({ projectName: 'Private project', projectId: 'project',
    columns: [{ id: 'todo', name: 'To Do', startsAgent: false }],
    cards: [{ id: 'card', columnId: 'todo', title: 'Sensitive task title', priority: 'none',
      runningSince: null, revision: 1, assigneeMemberId: null, memberRun: null }],
    observedAt: '2026-11-29T00:00:00.000Z', truncated: false });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId: 'workspace', displayName: 'Team',
      role: 'member', memberId: 'member' }]),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { displayName: 'Alex', role: 'viewer' },
      projects: [{ id: 'project', name: 'Private project', canEditDraft: false, canManageTask: false,
        canProposePlan: false, canAcceptPlan: false }] }),
    teamBoard, teamProjectMembers: vi.fn().mockResolvedValue([]),
    teamProjectPresence: vi.fn().mockResolvedValue([]),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamWorkspaceView projectId="project" />); });
    expect(host.textContent).toContain('Sensitive task title');
    teamBoard.mockRejectedValueOnce(new Error('Coordinator is unavailable.'))
      .mockRejectedValue(new Error('No longer authorized for this project.'));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(teamBoard).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('Sensitive task title');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(teamBoard).toHaveBeenCalledTimes(3);
    expect(host.textContent).not.toContain('Sensitive task title');
    expect(host.querySelector('.team-workspace-board')).toBeNull();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('does not restore revoked card content from a delayed live card event', async () => {
  const savedBoard = { projectName: 'Private project', projectId: 'project',
    columns: [{ id: 'todo', name: 'To Do', startsAgent: false }],
    cards: [{ id: 'card', columnId: 'todo', title: 'Sensitive task title', priority: 'none',
      runningSince: null, revision: 1, assigneeMemberId: null, memberRun: null }],
    observedAt: '2026-11-29T00:00:00.000Z', truncated: false };
  let releaseOldRead!: (board: typeof savedBoard) => void;
  const oldRead = new Promise<typeof savedBoard>((resolve) => { releaseOldRead = resolve; });
  const teamBoard = vi.fn().mockResolvedValueOnce(savedBoard).mockImplementationOnce(() => oldRead)
    .mockRejectedValueOnce(new Error('No longer authorized for this project.'));
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId: 'workspace', displayName: 'Team',
      role: 'member', memberId: 'member' }]),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { displayName: 'Alex', role: 'viewer' },
      projects: [{ id: 'project', name: 'Private project', canEditDraft: false, canManageTask: false,
        canProposePlan: false, canAcceptPlan: false }] }),
    teamBoard, teamProjectMembers: vi.fn().mockResolvedValue([]),
    teamProjectPresence: vi.fn().mockResolvedValue([]),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamWorkspaceView projectId="project" />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-workspace-card')!.click(); });
    await act(async () => { host.querySelector<HTMLButtonElement>('[data-testid="draft-card-event"]')!.click(); });
    expect(teamBoard).toHaveBeenCalledTimes(2);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(teamBoard).toHaveBeenCalledTimes(3);
    expect(host.textContent).not.toContain('Sensitive task title');
    await act(async () => { releaseOldRead(savedBoard); });
    expect(host.textContent).not.toContain('Sensitive task title');
    expect(host.querySelector('.team-workspace-board')).toBeNull();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('keeps a newer authorized board when an older card refresh fails later', async () => {
  const savedBoard = { projectName: 'Shared project', projectId: 'project',
    columns: [{ id: 'todo', name: 'To Do', startsAgent: false }],
    cards: [{ id: 'card', columnId: 'todo', title: 'Current shared task', priority: 'none',
      runningSince: null, revision: 1, assigneeMemberId: null, memberRun: null }],
    observedAt: '2026-11-29T00:00:00.000Z', truncated: false };
  let rejectOldRead!: (reason: Error) => void;
  const oldRead = new Promise<typeof savedBoard>((_, reject) => { rejectOldRead = reject; });
  const teamBoard = vi.fn().mockResolvedValueOnce(savedBoard).mockImplementationOnce(() => oldRead)
    .mockResolvedValueOnce(savedBoard);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId: 'workspace', displayName: 'Team',
      role: 'member', memberId: 'member' }]),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { displayName: 'Alex', role: 'viewer' },
      projects: [{ id: 'project', name: 'Shared project', canEditDraft: false, canManageTask: false,
        canProposePlan: false, canAcceptPlan: false }] }),
    teamBoard, teamProjectMembers: vi.fn().mockResolvedValue([]),
    teamProjectPresence: vi.fn().mockResolvedValue([]),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamWorkspaceView projectId="project" />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-workspace-card')!.click(); });
    await act(async () => { host.querySelector<HTMLButtonElement>('[data-testid="draft-card-event"]')!.click(); });
    await act(async () => { host.querySelector<HTMLButtonElement>('[data-testid="draft-card-event"]')!.click(); });
    expect(teamBoard).toHaveBeenCalledTimes(3);
    await act(async () => { rejectOldRead(new Error('No longer authorized for this project.')); });
    expect(host.textContent).toContain('Current shared task');
    expect(host.querySelector('.team-workspace-board')).not.toBeNull();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});
