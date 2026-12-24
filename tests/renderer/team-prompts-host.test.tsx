// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectSettingsView } from '../../src/renderer/components/ProjectSettingsView';

// The hidden settings panels access unrelated local policies on mount.
vi.mock('../../src/renderer/components/ProjectDirectReviewRoute', () => ({ ProjectDirectReviewRoute: () => null }));
vi.mock('../../src/renderer/components/ProjectAgentRights', () => ({ ProjectAgentRights: () => null }));
vi.mock('../../src/renderer/components/AgentBrowserSettings', () => ({ AgentBrowserSettings: () => null }));

const owner = { id: 'owner', role: 'owner', revokedAt: null, workspaceId: 'team' };
const team = { workspaceId: 'team', projectId: 'project', members: [owner] };
let root: ReturnType<typeof createRoot>;
const panel = () => document.querySelector('#settings-panel-prompts')!;
const press = (text: string) => act(async () => { [...panel().querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.trim() === text)!.click(); });
const render = (id: string, linked = true) => act(async () => root.render(<ProjectSettingsView
  initialSection="prompts" project={{ id, name: 'Test project', path: 'example', createdAt: '' }} teamLinked={linked} />));
const hostedTeamProject = vi.fn();
const personalPrompts = vi.fn();

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  hostedTeamProject.mockReset().mockResolvedValue(team);
  personalPrompts.mockReset().mockResolvedValue({ library: { revision: null, prompts: [] } });
  vi.stubGlobal('studio', {
    hostedTeamProject, personalPrompts, teamPrompts: vi.fn(async ({ workspaceId, expectedMemberId, projectId }: { workspaceId: string; expectedMemberId: string; projectId: string }) => ({ library: { projectId, workspaceId, memberId: expectedMemberId, entries: [] } })),
    teamBoardInvites: async () => [], teamBoardComments: async () => ({ comments: [], canComment: false }),
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('reads the prompts of the team owner only when the project is shared', async () => {
  await render('project', false);
  expect(hostedTeamProject).not.toHaveBeenCalled();
  expect(personalPrompts).toHaveBeenLastCalledWith({ action: 'read', projectId: 'project' });
  personalPrompts.mockClear();
  await render('project');
  expect(hostedTeamProject).toHaveBeenCalledWith('project');
  expect(personalPrompts).toHaveBeenLastCalledWith({ action: 'read', projectId: 'project',
    team: { workspaceId: 'team', expectedMemberId: 'owner' } });
  await press('Prompts verwalten');
  expect(document.querySelector('dialog.personal-prompts .team-prompt-open')).toBeTruthy();
  await render('another');
  expect(document.querySelector('dialog.personal-prompts')).toBeNull();
});

it('never falls back to the unlinked project library when ownership cannot be confirmed', async () => {
  const answers = [null, { ...team, projectId: 'other' }, { ...team, members: [] },
    { ...team, members: [{ ...owner, workspaceId: 'other' }] },
    { ...team, members: [{ ...owner, revokedAt: '2025-01-03' }] }, { ...team, members: [owner, owner] }];
  hostedTeamProject.mockResolvedValueOnce(answers.shift());
  await render('project');
  for (const response of [...answers, team]) {
    expect(panel().querySelector('[role=alert]')).toBeTruthy();
    expect(personalPrompts).not.toHaveBeenCalled();
    hostedTeamProject.mockResolvedValueOnce(response);
    await press('Neu laden');
  }
  expect(panel().querySelector('[role=alert]')).toBeNull();
  expect(personalPrompts).toHaveBeenCalledTimes(1);
});

it('discards late owner checks after switching projects', async () => {
  const wait = Promise.withResolvers<typeof team>();
  hostedTeamProject.mockReturnValueOnce(wait.promise);
  await render('project');
  await render('another');
  personalPrompts.mockClear();
  await act(async () => wait.resolve(team));
  expect(personalPrompts).not.toHaveBeenCalled();
});
