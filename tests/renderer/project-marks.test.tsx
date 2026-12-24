// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { ProjectSwitcher } from '../../src/renderer/components/ProjectSwitcher';
import { rememberProjectMark } from '../../src/renderer/project-marks';
import type { ProjectProfileInput } from '../../src/shared/team-project-profile';

const picture = 'A'.repeat(96 * 96 * 4);
const empty = { color: 'none', goal: '', standards: '' };
// The pictures stay in memory between windows of the switcher. Each test therefore uses its own membership.
let member = 0;
let root: Root, host: HTMLElement;
beforeEach(() => {
  member++;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const me = () => 'member-' + member;
const shared = (projectId: string, projectName: string) => ({ workspaceId: 'w', projectId, projectName, workspaceName: 'Team', expectedMemberId: me() });
const scope = (projectId: string, workspaceId = 'w') => ({ workspaceId, projectId, expectedMemberId: me() });
function render(props: Partial<ComponentProps<typeof ProjectSwitcher>>) {
  return act(async () => root.render(<ProjectSwitcher projects={[]} projectId={null} organization={{ groups: [], assignments: {}, sort: 'name' }}
    onOrganizationChange={vi.fn()} onError={vi.fn()} onSelect={vi.fn()} onSelectShared={vi.fn()} {...props} />));
}
const trigger = () => host.querySelector<HTMLButtonElement>('.project-switcher-trigger')!;
const toggle = () => act(async () => trigger().click());
const marks = () => [...document.querySelectorAll<HTMLElement>('.project-switcher-panel .project-monogram')];

it('shows the picture of the open project and loads the others only when the list opens', async () => {
  const teamProjectProfile = vi.fn(async ({ projectId }: ProjectProfileInput) => ({ projectId, name: projectId, revision: 1,
    picture: projectId === 'a' ? picture : null, details: { ...empty, color: projectId === 'b' ? 'plum' : 'none' } }));
  vi.stubGlobal('studio', { teamProjectProfile });
  const [a, b, c] = [shared('a', 'Atlas'), shared('b', 'Birch'), shared('c', 'Cedar')];
  const props = { sharedProjects: [a, b, c], activeShared: a, activeProfile: scope('a') };
  await render(props);
  expect(trigger().querySelector('.project-monogram canvas')).not.toBeNull();
  expect(teamProjectProfile.mock.calls).toEqual([[scope('a')]]);
  await toggle();
  expect(teamProjectProfile.mock.calls.map(([input]) => input.projectId)).toEqual(['a', 'b', 'c']);
  expect(marks().map(mark => [mark.textContent, mark.dataset.color, !!mark.querySelector('canvas')])).toEqual([
    ['', undefined, true], ['B', 'plum', false], ['C', undefined, false]]);
  // Reopening the list uses the known pictures.
  await toggle();
  await toggle();
  expect(teamProjectProfile).toHaveBeenCalledTimes(3);
  const profile = { projectId: 'b', name: 'Birch', picture, revision: 2 };
  await act(async () => rememberProjectMark(scope('b'), profile));
  expect(marks()[1]!.querySelector('canvas')).not.toBeNull();
  expect(teamProjectProfile).toHaveBeenCalledTimes(3);
});

it('keeps the first letter when a server has no project profile or the answer belongs to another project', async () => {
  const teamProjectProfile = vi.fn(async ({ projectId }: ProjectProfileInput): Promise<unknown> => {
    if (projectId === 'a') throw Error('HTTP 404');
    return { projectId: 'other', name: 'Other', picture, revision: 1 };
  });
  vi.stubGlobal('studio', { teamProjectProfile });
  const [a, b] = [shared('a', 'Atlas'), shared('b', 'Birch')];
  await render({ sharedProjects: [a, b], activeShared: a, activeProfile: scope('a') });
  await toggle();
  expect(marks().map(mark => mark.textContent)).toEqual(['A', 'B']);
  expect(document.querySelector('.project-monogram canvas')).toBeNull();
});

it('takes pictures of hosted projects from the team and of private ones from this device', async () => {
  const teamProjectProfile = vi.fn(async ({ projectId }: ProjectProfileInput) => ({ projectId, name: 'Hosted', picture, revision: 1 }));
  const localProjectProfile = vi.fn(async ({ projectId }: { projectId: string }) => ({ projectId, name: 'Private', picture: null, revision: 1,
    details: { ...empty, color: 'blue' } }));
  const [hosted, own] = ['hosted-' + member, 'private-' + member];
  vi.stubGlobal('studio', { teamProjectProfile, localProjectProfile, localTeamDirectory: async () => [
    { workspaceId: 'mine', name: 'Mine', projects: [{ id: hosted, name: 'Hosted' }] }] });
  const project = (id: string, name: string) => ({ id, name, path: '/' + id, createdAt: '' });
  await render({ projects: [project(hosted, 'Hosted'), project(own, 'Private')], projectId: own, activeProfile: { projectId: own },
    hostedMembers: new Map([['mine', me()]]) });
  expect(trigger().querySelector<HTMLElement>('.project-monogram')?.dataset.color).toBe('blue');
  expect(teamProjectProfile).not.toHaveBeenCalled();
  await toggle();
  expect(teamProjectProfile.mock.calls).toEqual([[scope(hosted, 'mine')]]);
  expect(localProjectProfile.mock.calls).toEqual([[{ projectId: own }]]);
  expect(marks().map(mark => [!!mark.querySelector('canvas'), mark.dataset.color])).toEqual([[true, undefined], [false, 'blue']]);
});

it('notices a new picture of the open project within a minute', async () => {
  vi.useFakeTimers();
  onTestFinished(() => { vi.useRealTimers(); });
  let current: string | null = null;
  const teamProjectProfile = vi.fn(async ({ projectId }: ProjectProfileInput) => ({ projectId, name: 'Atlas', picture: current, revision: 1 }));
  vi.stubGlobal('studio', { teamProjectProfile });
  await render({ sharedProjects: [shared('a', 'Atlas')], activeShared: shared('a', 'Atlas'), activeProfile: scope('a') });
  expect(trigger().querySelector('canvas')).toBeNull();
  current = picture;
  await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
  expect(trigger().querySelector('canvas')).not.toBeNull();
});
