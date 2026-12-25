// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { Membership, OpenMembership, PersonalAccount } from '../../src/shared/personal-account';
import type { SavedTeamConnection } from '../../src/main/team-connection-store';
import { useAccountTeams } from '../../src/renderer/use-account-teams';
import { useTeamProjects } from '../../src/renderer/use-team-projects';

const team = (name: string, projects = [name + ' plan']): Membership => ({ workspaceId: name, memberId: name + '-me', workspaceName: name,
  displayName: 'Noa', role: 'editor', projects: projects.map(project => ({ id: project, name: project })) });
const signedIn = (teams: Membership[], id = 'noa'): PersonalAccount =>
  ({ account: { id, username: id, displayName: 'Noa', picture: null, revision: 1 }, teams });
const saved = ({ workspaceId, memberId }: Membership, personal = true): SavedTeamConnection => ({ workspaceId, memberId, displayName: 'Noa',
  role: 'editor', coordinatorUrl: 'https://teams.example.test/cloud', ...(personal && { personal: true as const }) });

beforeEach(() => { vi.useFakeTimers(); onTestFinished(() => { vi.useRealTimers(); }); });

async function mount(teams: Membership[], connections: SavedTeamConnection[] = []) {
  const reload = vi.fn().mockResolvedValue(null);
  const api = {
    teamConnections: vi.fn(async () => [...connections]),
    teamWorkspace: vi.fn(async (workspaceId: string) => ({ workspaceName: workspaceId, projects: teams.find(row => row.workspaceId === workspaceId)!.projects,
      member: { workspaceId, id: connections.find(row => row.workspaceId === workspaceId)!.memberId, revokedAt: null, role: 'editor' } })),
    openMembership: vi.fn(async ({ workspaceId, expectedMemberId }: OpenMembership) => {
      const at = connections.findIndex(row => row.workspaceId === workspaceId);
      connections.splice(at < 0 ? connections.length : at, at < 0 ? 0 : 1, saved({ ...team(workspaceId), memberId: expectedMemberId }));
    }),
  };
  vi.stubGlobal('studio', api);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'), root = createRoot(host);
  function Picker({ account }: { account: PersonalAccount | null }) {
    const projects = useTeamProjects(0);
    useAccountTeams({ personal: account, confirmedPersonal: account, reload }, projects);
    return <>{projects.projects.map(item => <li key={item.projectId}>{item.projectName}</li>)}</>;
  }
  onTestFinished(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });
  const show = (account: PersonalAccount | null) => act(async () => root.render(<Picker account={account} />));
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const opened = () => api.openMembership.mock.calls.map(([input]) => input.workspaceId);
  const listed = () => [...host.querySelectorAll('li')].map(item => item.textContent);
  return { api, reload, show, wait, opened, listed, connections };
}

it('brings every team of the account back after signing in, without a click on each', async () => {
  const { api, show, opened, listed } = await mount([team('North'), team('South')]);
  await show(null);
  expect(api.openMembership).not.toHaveBeenCalled();
  expect(listed()).toEqual([]);
  await show(signedIn([team('North'), team('South')]));
  expect(api.openMembership.mock.calls).toEqual([
    [{ accountId: 'noa', workspaceId: 'North', expectedMemberId: 'North-me' }],
    [{ accountId: 'noa', workspaceId: 'South', expectedMemberId: 'South-me' }]]);
  expect(listed()).toEqual(['North plan', 'South plan']);
  // Reading the same account again finds everything in place.
  await show(signedIn([team('North'), team('South')]));
  expect(opened()).toHaveLength(2);
});

it('leaves connected teams, a separate sign-in and a team without a project alone', async () => {
  const { show, opened } = await mount([team('North'), team('Own')], [saved(team('North')), { ...saved(team('Own'), false), memberId: 'separate' }]);
  await show(signedIn([team('North'), team('Own'), team('Empty', [])]));
  expect(opened()).toEqual([]);
});

it('connects again with the new member after a new invitation', async () => {
  const { api, show, listed } = await mount([team('North')], [{ ...saved(team('North')), memberId: 'before' }]);
  await show(signedIn([team('North')]));
  expect(api.openMembership).toHaveBeenCalledExactlyOnceWith({ accountId: 'noa', workspaceId: 'North', expectedMemberId: 'North-me' });
  expect(listed()).toEqual(['North plan']);
});

it('tries again by itself after an outage and does not press on during it', async () => {
  const { api, show, wait, opened, listed } = await mount([team('North'), team('South')]);
  api.openMembership.mockRejectedValueOnce(new Error('CLOUD_UNAVAILABLE'));
  await show(signedIn([team('North'), team('South')]));
  expect(opened()).toEqual(['North']);
  await wait(29_000);
  expect(opened()).toHaveLength(1);
  await wait(1_000);
  expect(opened()).toEqual(['North', 'North', 'South']);
  expect(listed()).toEqual(['North plan', 'South plan']);
  await wait(60_000);
  expect(opened()).toHaveLength(3);
});

it('does not let one refused team hold back the others or ask for it again and again', async () => {
  const { api, show, wait, opened, listed } = await mount([team('North'), team('South')]);
  api.openMembership.mockRejectedValueOnce(new Error('CLOUD_LOCKED'));
  await show(signedIn([team('North'), team('South')]));
  expect(listed()).toEqual(['South plan']);
  await show(signedIn([team('North'), team('South')]));
  await wait(120_000);
  expect(opened()).toEqual(['North', 'South']);
  // Signing in anew is a new chance.
  await show(null);
  await show(signedIn([team('North'), team('South')]));
  expect(listed()).toEqual(['North plan', 'South plan']);
});

it('opens nothing while the saved connections cannot be read', async () => {
  const { api, show, opened } = await mount([team('North')]);
  api.teamConnections.mockRejectedValue(new Error('Saved team connection is invalid.'));
  await show(signedIn([team('North')]));
  expect(opened()).toEqual([]);
});

it('stops for the previous account and goes on with the one that signed in meanwhile', async () => {
  const { api, show, opened } = await mount([team('North'), team('South'), team('West')]);
  let answer = () => {};
  api.openMembership.mockImplementationOnce(() => new Promise<void>(resolve => { answer = resolve; }));
  await show(signedIn([team('North'), team('South')]));
  await show(null);
  await show(signedIn([team('West')], 'kim'));
  expect(opened()).toEqual(['North']);
  await act(async () => answer());
  expect(opened()).toEqual(['North', 'West']);
  expect(api.openMembership).toHaveBeenLastCalledWith({ accountId: 'kim', workspaceId: 'West', expectedMemberId: 'West-me' });
});

it('shows a team that was connected while the list was still being read', async () => {
  const { api, show, wait, listed, connections } = await mount([team('North'), team('South')], [saved(team('North'))]);
  let answer = () => {};
  await show(null);
  expect(listed()).toEqual(['North plan']);
  const read = api.teamWorkspace.getMockImplementation()!;
  api.teamWorkspace.mockImplementationOnce(id => new Promise(resolve => { answer = () => resolve(read(id)); }));
  await wait(15_000);
  await show(signedIn([team('North'), team('South')]));
  expect(connections).toHaveLength(2);
  expect(listed()).toEqual(['North plan']);
  await act(async () => answer());
  expect(listed()).toEqual(['North plan', 'South plan']);
});

it('asks the account once the sign-in ended while a team was being connected', async () => {
  const { api, reload, show, opened } = await mount([team('North'), team('South')]);
  api.openMembership.mockRejectedValueOnce(new Error('CLOUD_EXPIRED'));
  await show(signedIn([team('North'), team('South')]));
  expect(reload).toHaveBeenCalledOnce();
  expect(opened()).toEqual(['North']);
});

it('asks the account when its team refuses, but not on an outage and not over and over', async () => {
  const { api, reload, show, wait } = await mount([team('North')], [saved(team('North'))]);
  await show(signedIn([team('North')]));
  api.teamWorkspace.mockRejectedValue(new Error('Coordinator is unavailable.'));
  await wait(15_000);
  expect(reload).not.toHaveBeenCalled();
  api.teamWorkspace.mockRejectedValue(new Error('HTTP 401'));
  reload.mockRejectedValueOnce(new Error('CLOUD_UNAVAILABLE'));
  await wait(15_000);
  expect(reload).toHaveBeenCalledTimes(1);
  await wait(15_000);
  expect(reload).toHaveBeenCalledTimes(2);
  await wait(60_000);
  expect(reload).toHaveBeenCalledTimes(2);
});

it('does not ask the account about a team with a separate sign-in', async () => {
  const { api, reload, show, wait } = await mount([team('North')], [saved(team('North'), false)]);
  api.teamWorkspace.mockRejectedValue(new Error('HTTP 401'));
  await show(signedIn([]));
  await wait(15_000);
  expect(reload).not.toHaveBeenCalled();
});
