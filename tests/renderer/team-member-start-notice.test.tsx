// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';

vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({ TeamCardDraftEditor: () => null }));

async function setup(role = 'developer', access = 'edit') {
  const member = { id: 'me', displayName: 'Ada', role, roleRevision: 2, projectAccess: access,
    canStartAgent: false, canManageTask: false, canEditDraft: true };
  const project = { id: 'project', name: 'Katalog', canEditDraft: true, canStartAgent: false,
    canManageTask: false, canAcceptPlan: false, canShareResult: false, canProposePlan: true };
  const board = { projectName: 'Katalog', projectPauseState: 'active', queueState: 'off', recentMemberRuns: [],
    observedAt: new Date().toISOString(), truncated: false, columns: [{ id: 'todo', name: 'Offen' }],
    cards: [{ id: 'task', columnId: 'todo', title: 'Artikel anzeigen', revision: 1, priority: 'none',
      runningSince: null, memberRun: null, assigneeMemberId: null }] };
  const api = {
    teamBoard: vi.fn().mockResolvedValue(board),
    teamWorkspace: vi.fn().mockResolvedValue({ member, projects: [project] }),
    teamProjectMembers: vi.fn().mockResolvedValue([member]),
    teamWhiteboard: vi.fn().mockResolvedValue({ projectId: project.id, revision: 0, nodes: [], edges: [] }),
    teamCardPlanningRequests: vi.fn().mockResolvedValue([]),
    teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [], hasMore: false }),
    teamMemberRunForCard: vi.fn().mockResolvedValue(null),
    pendingTeamMemberReportForCard: vi.fn().mockResolvedValue(null),
    localTeamMemberActivity: vi.fn().mockResolvedValue({}),
    onTeamMemberWorkerEvent: vi.fn().mockReturnValue(() => undefined),
    teamMemberCheckout: vi.fn().mockResolvedValue(null),
    agents: vi.fn().mockResolvedValue([]), startTeamMemberAgent: vi.fn(), setTeamAgentStart: vi.fn(),
  };
  const onTeam = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.unstubAllGlobals();
    expect(api.startTeamMemberAgent).not.toHaveBeenCalled();
    expect(api.setTeamAgentStart).not.toHaveBeenCalled();
  });
  await act(async () => root.render(<RemoteTeamBoardView workspaceId="workspace" projectId={project.id}
    projectName={project.name} onTeam={onTeam} focusCardId="task" />));
  const refresh = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  const notice = () => host.querySelector('.remote-team-card-detail .team-agent-request');
  expect(host.querySelector('.remote-team-card-detail')).not.toBeNull();
  return { api, board, member, project, onTeam, host, refresh, notice };
}

it.each(['editor', 'developer'])('explains the missing grant to an eligible %s without accessing local profiles', async role => {
  const { api, notice, onTeam, host, member, refresh } = await setup(role);
  expect(notice()?.textContent).toBe('Um hier eigene Agenten zu starten, brauchst du eine Freigabe.Freigabe anfragen');
  expect(host.querySelector('.remote-member-worker')).toBeNull();
  const agentRequest = { askedAt: '2026-12-25T18:00:00.000Z' };
  api.teamProjectMembers.mockResolvedValueOnce([{ ...member, agentRequest }, { ...member, id: 'manager', role: 'owner', displayName: 'Sam' }]);
  await refresh();
  expect(notice()?.textContent).toContain('Freigabe angefragt. Sam entscheidet.');
  await refresh();
  expect(notice()?.textContent).not.toContain('Sam');
  expect(onTeam).not.toHaveBeenCalled();
  expect(api.agents).not.toHaveBeenCalled();
});

it.each([['viewer', 'read'], ['viewer', 'edit'], ['developer', 'read'], ['admin', 'edit'], ['owner', 'edit']])(
  'does not prompt for an inapplicable start grant with role %s and access %s', async (role, access) => {
    const { notice, api } = await setup(role, access);
    expect(notice()).toBeNull();
    expect(api.agents).not.toHaveBeenCalled();
  });

it('waits for consistent rights and removes the notice on pause, roster failure or transport loss', async () => {
  const { notice, api, board, member, project, refresh, host } = await setup();
  expect(notice()).not.toBeNull();
  for (const projectPauseState of ['requested', 'paused']) {
    api.teamBoard.mockResolvedValueOnce({ ...board, projectPauseState });
    await refresh();
    expect(notice()).toBeNull();
  }
  api.teamBoard.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await refresh();
  expect(host.textContent).toContain('Verbindung unterbrochen');
  expect(notice()).toBeNull();
  api.teamProjectMembers.mockRejectedValueOnce(new Error('Roster not available'));
  await refresh();
  expect(notice()).toBeNull();
  api.teamProjectMembers.mockResolvedValue([{ ...member, canStartAgent: true }]);
  await refresh();
  expect(notice()).toBeNull();
  expect(api.agents).not.toHaveBeenCalled();
  api.teamWorkspace.mockResolvedValue({ member, projects: [{ ...project, canStartAgent: true }] });
  await refresh();
  expect(notice()).toBeNull();
  expect(host.querySelector('.remote-member-worker')).not.toBeNull();
});
