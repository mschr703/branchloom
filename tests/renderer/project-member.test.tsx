// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamWorkspaceView } from '../../src/renderer/components/TeamWorkspaceView';
import { SharedAgentView } from '../../src/renderer/components/SharedAgentView';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';
import { TeamProjectChatPane } from '../../src/renderer/components/TeamProjectChatPane';
import { TeamMemoryView } from '../../src/renderer/components/TeamMemoryView';

const scope = { projectId: 'p', workspaceId: 'ws', expectedMemberId: 'before' };
it.each(['account', 'workspace', 'revoked'])('never hands another session a focused card when the %s changes', async change => {
  const member = { id: change === 'account' ? 'after' : 'before', role: 'editor',
    workspaceId: change === 'workspace' ? 'ws-2' : 'ws', revokedAt: change === 'revoked' ? new Date().toISOString() : null };
  const api = {
    teamWorkspace: vi.fn().mockResolvedValue({ member, projects: [{ id: 'p' }] }),
    teamProjectMembers: vi.fn().mockResolvedValue([]), teamManagerSettings: vi.fn(),
    teamProjectLink: vi.fn(), teamBoard: vi.fn().mockResolvedValue({
      cards: [{ id: 'only-other', title: 'Private unrelated card' }], columns: [],
    }),
    onTeamMemberWorkerEvent: () => () => undefined,
    agents: vi.fn().mockResolvedValue([]), teamCalendarEvents: vi.fn(), teamCoordination: vi.fn(),
    teamDiscussion: vi.fn(), snapshot: vi.fn(),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const targets = [
    <TeamMemoryView {...scope} />,
    <TeamWorkspaceView {...scope} area="calendar" />,
    <SharedAgentView {...scope} />,
    <TeamProjectChatPane {...scope} remoteWorkspaceId={scope.workspaceId} active focusTopic={{ cardId: 'prior-card', token: 1 }} />,
  ];
  for (const target of targets) {
    await act(async () => root.render(target));
    expect(host.querySelector('[role=alert]')).toBeTruthy();
    expect(host.textContent).not.toContain('Private unrelated card');
  }
  expect(api.teamBoard).not.toHaveBeenCalled();
  await act(async () => root.render(<RemoteTeamBoardView {...scope} focusCardId="prior-card" projectName="Team" onTeam={vi.fn()} />));
  expect(api.teamBoard).toHaveBeenCalledWith({ ...scope, focusCardId: 'prior-card' });
  expect(host.textContent).not.toContain('Private unrelated card');
  expect(api.teamProjectMembers).not.toHaveBeenCalled();
  expect(api.teamCalendarEvents).not.toHaveBeenCalled();
  expect(api.teamCoordination).not.toHaveBeenCalled();
  expect(api.teamManagerSettings).not.toHaveBeenCalled();
  expect(api.snapshot).not.toHaveBeenCalled();
  expect(api.teamProjectLink).not.toHaveBeenCalled();
});
