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
const promptButton = () => [...document.querySelectorAll<HTMLButtonElement>('#settings-panel-team button')]
  .find(item => item.textContent?.trim() === 'Meine Prompts');
const render = (id: string, linked = true) => act(async () => root.render(<ProjectSettingsView
  initialSection="team" project={{ id, name: 'Test project', path: 'example', createdAt: '' }} teamLinked={linked} />));
const open = () => act(async () => { promptButton()!.click(); });
const hostedTeamProject = vi.fn();
const personalPrompts = vi.fn();

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  hostedTeamProject.mockReset().mockResolvedValue(team);
  personalPrompts.mockReset().mockResolvedValue({ library: { revision: null, prompts: [] } });
  vi.stubGlobal('studio', {
    hostedTeamProject, personalPrompts, teamPrompts: vi.fn(),
    teamBoardInvites: async () => [], teamBoardComments: async () => ({ comments: [], canComment: false }),
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('offers the local host a scoped prompt library only when the project is shared', async () => {
  await render('project', false);
  expect(promptButton()).toBeUndefined();
  await render('project');
  expect(hostedTeamProject).not.toHaveBeenCalled();
  await open();
  expect(hostedTeamProject).toHaveBeenCalledWith('project');
  expect(personalPrompts).toHaveBeenCalledWith({ action: 'read', projectId: 'project',
    team: { workspaceId: 'team', expectedMemberId: 'owner' } });
  expect(document.querySelector('dialog.personal-prompts .team-prompt-open')).toBeTruthy();
  await render('another');
  expect(document.querySelector('dialog.personal-prompts')).toBeNull();
});

it('never falls back to the unlinked project library when ownership cannot be confirmed', async () => {
  await render('project');
  for (const response of [null, { ...team, projectId: 'other' }, { ...team, members: [] },
    { ...team, members: [{ ...owner, workspaceId: 'other' }] },
    { ...team, members: [{ ...owner, revokedAt: '2025-01-03' }] }, { ...team, members: [owner, owner] }]) {
    hostedTeamProject.mockResolvedValueOnce(response);
    await open();
    expect(document.querySelector('#settings-panel-team [role=alert]')).toBeTruthy();
    expect(personalPrompts).not.toHaveBeenCalled();
  }
  await open();
  expect(personalPrompts).toHaveBeenCalledTimes(1);
});

it('discards late owner checks after switching projects', async () => {
  const wait = Promise.withResolvers<typeof team>();
  hostedTeamProject.mockReturnValueOnce(wait.promise);
  await render('project');
  await open();
  await render('another');
  await act(async () => wait.resolve(team));
  expect(personalPrompts).not.toHaveBeenCalled();
  expect(document.querySelector('dialog.personal-prompts')).toBeNull();
});
