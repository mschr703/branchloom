// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { ProjectSnapshot } from '../../src/shared/types';

vi.mock('../../src/renderer/components/BoardView', () => ({ BoardView: () => <div data-testid="board">Board</div> }));
vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
vi.mock('../../src/renderer/components/NotificationCenter', () => ({ NotificationCenter: () => null }));
vi.mock('../../src/renderer/components/TeamProjectChatPane', () => ({ TeamProjectChatPane: ({ expectedWorkspaceId, expectedMemberId, focusTopic, active }:
  { expectedWorkspaceId?: string; expectedMemberId?: string; focusTopic?: { cardId: string | null; runId?: string | null } | null; active: boolean }) =>
  <div data-testid="team-chat">{active && [expectedWorkspaceId, expectedMemberId, focusTopic?.cardId, focusTopic?.runId].join(' ')}</div> }));

const ago = (minutes: number) => new Date(Date.now() - 60_000 * minutes).toISOString();
const project = { id: 'garden', name: 'Garden', path: '/synthetic/garden', createdAt: '' };
const snapshot = { project, columns: [], cards: [{ id: 'beds', title: 'Beds' }], agents: [], sessions: [], notes: [], workflows: [],
  queue: { projectId: 'garden', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
  runPause: { state: 'active', running: [] } } as unknown as ProjectSnapshot;
const report = (sequence: number, kind: string, minutes: number) => ({ sequence, runId: 'run-of-bo', kind, occurredAt: ago(minutes),
  projectId: 'garden', cardId: 'beds', cardTitle: 'Beds', actorId: 'bo', actorName: 'Bo' });

async function open(link: { workspaceId: string } | null) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Element.prototype.scrollIntoView = vi.fn();
  const teamWorkspace = vi.fn(async () => ({ member: { workspaceId: 'team', id: 'ada', role: 'owner', revokedAt: null }, projects: [{ id: 'garden', name: 'Garden' }] }));
  vi.stubGlobal('studio', {
    projects: async () => [project], projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }), snapshot: async () => snapshot,
    teamProjectLink: async () => link, teamWorkspace, hostedTeamProject: async () => null,
    teamProjectMembers: async () => [{ id: 'ada', displayName: 'Ada' }, { id: 'bo', displayName: 'Bo' }],
    teamMemberRunEvents: async () => ({ events: [report(1, 'running', 9), report(2, 'succeeded', 5)], hasMore: false }),
    teamActiveMemberRuns: async () => ({ observedAt: ago(0), runs: [], truncated: false }),
    usageSessions: async () => ({ sessions: [], truncated: false }), reviewInboxItems: async () => ({ items: [], hasMore: false }),
    agentQuestionDecisionCount: async () => 0, onSessionEvent: () => () => undefined, onBrowserSearchShortcut: () => () => undefined,
  });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); Reflect.deleteProperty(Element.prototype, 'scrollIntoView'); localStorage.clear(); vi.unstubAllGlobals();
  });
  const settle = async <T extends HTMLElement>(find: () => T | null | undefined) => {
    for (let i = 0; i < 10 && !find(); i++) await act(async () => { await vi.dynamicImportSettled(); });
    return find()!;
  };
  const one = <T extends HTMLElement>(selector: string) => settle(() => host.querySelector<T>(selector));
  await act(async () => root.render(<App />));
  await one('[data-testid=board]');
  await act(async () => (await one('.sidebar-sessions-link')).click());
  const usage = await settle(() => [...host.querySelectorAll<HTMLButtonElement>('.activity-section-switch button')].find(button => button.textContent === 'Nutzung'));
  await act(async () => usage.click());
  await one('.usage-numbers');
  return { host, one, teamWorkspace };
}

it('opens the reports of a member’s run in the team chat of the same project', async () => {
  const { host, one } = await open({ workspaceId: 'team' });
  const runner = await one<HTMLSelectElement>('.usage-filters select[aria-label="Ausgeführt von"]');
  await act(async () => { runner.value = 'bo'; runner.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => (await one('.usage-run-open')).click());
  expect((await one('[data-testid=team-chat]')).textContent).toBe('team ada beds run-of-bo');
  expect(host.querySelector('.usage-panel')).toBeTruthy();
});

it('keeps a project without a team to itself', async () => {
  const { host, teamWorkspace } = await open(null);
  expect(host.querySelector('.usage-filters select[aria-label="Ausgeführt von"]')).toBeNull();
  expect(teamWorkspace).not.toHaveBeenCalled();
});
