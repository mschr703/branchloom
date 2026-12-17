// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectSwitcher } from '../../src/renderer/components/ProjectSwitcher';
import { useTeamProjects } from '../../src/renderer/use-team-projects';

const local = { id: 'one', name: 'Local', path: '/local', createdAt: '' };
const first = { workspaceId: 'orchid', projectId: 'one', projectName: 'Atlas', workspaceName: 'Orchids' };
const second = { ...first, workspaceId: 'violet', workspaceName: 'Violets' };
const select = vi.fn();
const selectShared = vi.fn();
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  vi.useRealTimers();
  host.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function Switcher(props: Partial<ComponentProps<typeof ProjectSwitcher>>) {
  return <ProjectSwitcher projects={[local]} projectId={local.id} sharedProjects={[first, second]}
    organization={{ groups: [], assignments: {}, sort: 'name' }} onOrganizationChange={vi.fn()} onError={vi.fn()}
    onSelect={select} onSelectShared={selectShared} {...props} />;
}

async function click(element: HTMLElement) {
  await act(async () => { element.click(); });
}
const trigger = () => host.querySelector<HTMLButtonElement>('.project-switcher-trigger')!;
const panel = () => document.querySelector<HTMLElement>('.project-switcher-panel')!;
const buttons = () => [...panel().querySelectorAll<HTMLButtonElement>('.project-switcher-project > button:first-child')];

it('marks a readable archive and preserves its target and original project name', async () => {
  const archived = { ...first, archived: true };
  await act(async () => root.render(<Switcher sharedProjects={[archived]} activeShared={archived} />));
  await click(trigger());
  const item = buttons().find(button => button.textContent?.includes('Archiv'));
  expect(item?.textContent).toContain(first.workspaceName);
  await click(item!);
  expect(selectShared).toHaveBeenCalledWith(archived);
});

it('distinguishes matching project IDs, searches by team and returns to a local project from the same switcher', async () => {
  await act(async () => { root.render(<Switcher />); });
  await click(trigger());
  expect(panel().querySelector('.project-switcher-toolbar')?.textContent).toContain('3 Projekte');
  expect(buttons().map((button) => button.title)).toEqual(['/local', 'Atlas · Orchids', 'Atlas · Violets']);
  expect(buttons()[0]?.getAttribute('aria-current')).toBe('true');
  const search = panel().querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'vioLET');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(buttons()).toHaveLength(1);
  await click(buttons()[0]!);
  expect(selectShared).toHaveBeenCalledExactlyOnceWith(second);
  expect(select).not.toHaveBeenCalled();
  expect(panel()).toBeNull();
  await act(async () => { root.render(<Switcher activeShared={second} />); });
  expect(trigger().getAttribute('aria-label')).toContain('Atlas · Violets');
  await click(trigger());
  expect(buttons().filter((button) => button.getAttribute('aria-current'))).toEqual([buttons()[2]]);
  await click(panel().querySelector<HTMLButtonElement>('.project-switcher-toolbar button')!);
  expect(panel().querySelectorAll('.project-switcher-place-trigger')).toHaveLength(1);
  await click(buttons()[0]!);
  expect(select).toHaveBeenCalledExactlyOnceWith(local.id);
});

it('supports compact selection without local folders and labels same-name projects on older hosts', async () => {
  const legacy = [first, second].map(({ workspaceName: _name, ...target }) => target);
  await act(async () => { root.render(<Switcher compact projects={[]} projectId={null} language="en"
    sharedProjects={legacy} unavailableTeams={2} />); });
  expect(trigger().classList.contains('is-compact')).toBe(true);
  await click(trigger());
  expect(panel().querySelector('.project-switcher-toolbar button')).toBeNull();
  expect(panel().querySelector('.project-switcher-empty')).toBeNull();
  expect(panel().textContent).toContain('2 teams are unavailable.');
  expect(buttons()[0]?.title).not.toBe(buttons()[1]?.title);
  await click(buttons()[0]!);
  expect(selectShared).toHaveBeenCalledExactlyOnceWith(legacy[0]);
});

const connection = (workspaceId: string) => ({ workspaceId, memberId: 'member-' + workspaceId });
const workspace = (workspaceId: string, name: string) => ({
  member: { workspaceId, id: connection(workspaceId).memberId, revokedAt: null },
  workspaceName: name, projects: [{ id: 'one', name: 'Atlas' }],
});

function Integrated({ epoch }: { epoch: number }) {
  const teams = useTeamProjects(epoch);
  return <Switcher sharedProjects={teams.projects} onRefreshShared={teams.refresh}
    loadingTeams={teams.loading} unavailableTeams={teams.unavailable} />;
}

it('rechecks a connected picker once without blanking it and removes only the revoked project', async () => {
  vi.useFakeTimers();
  const team = workspace('orchid', 'Orchids');
  const both = { ...team, projects: [...team.projects, { id: 'two', name: 'Birke' }] };
  let release!: (value: typeof team) => void;
  const waiting = new Promise<typeof team>(resolve => { release = resolve; });
  const teamWorkspace = vi.fn().mockResolvedValueOnce(both).mockReturnValueOnce(waiting)
    .mockRejectedValueOnce(new Error('Coordinator is unavailable.'))
    .mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
  vi.stubGlobal('studio', { teamConnections: async () => [connection('orchid')], teamWorkspace });
  await act(async () => root.render(<Integrated epoch={0} />));
  await click(trigger());
  const titles = () => buttons().map(button => button.title);
  expect(titles()).toEqual(['/local', 'Atlas · Orchids', 'Birke · Orchids']);
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(30_000);
  });
  expect(teamWorkspace).toHaveBeenCalledTimes(2);
  expect(panel().textContent).not.toContain('Teamprojekte werden geladen');
  await act(async () => { release(team); });
  expect(titles()).toEqual(['/local', 'Atlas · Orchids']);
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(titles()).toEqual(['/local', 'Atlas · Orchids']);
  expect(panel().textContent).toContain('Ein Team ist nicht verfügbar');
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(titles()).toEqual(['/local']);
});

it('does not poll or request a team when the project picker is local only', async () => {
  vi.useFakeTimers();
  const teamConnections = vi.fn().mockResolvedValue([]);
  const teamWorkspace = vi.fn();
  vi.stubGlobal('studio', { teamConnections, teamWorkspace });
  await act(async () => root.render(<Integrated epoch={0} />));
  await click(trigger());
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(teamConnections).toHaveBeenCalledTimes(1);
  expect(teamWorkspace).not.toHaveBeenCalled();
});

it('loads only authenticated remote projects, skips local owners and keeps local selection responsive', async () => {
  let release!: () => void;
  const delay = new Promise<void>((resolve) => { release = resolve; });
  const teamWorkspace = vi.fn(async (id: string) => {
    if (id === 'slow') { await delay; throw new Error('offline'); }
    if (id === 'changed') return workspace('wrong', 'Other team');
    if (id === 'revoked') return { ...workspace(id, 'Revoked'), member: { ...workspace(id, '').member, revokedAt: '2026-01-01' } };
    const data = workspace(id, 'Orchids');
    return { ...data, projects: [...data.projects, ...data.projects] };
  });
  vi.stubGlobal('studio', {
    teamConnections: async () => ['owned', 'slow', 'changed', 'revoked', 'orchid', 'orchid'].map(connection),
    ownedTeamWorkspaces: async () => [{ workspaceId: 'owned' }], teamWorkspace,
  });
  await act(async () => { root.render(<Integrated epoch={1} />); });
  await click(trigger());
  expect(teamWorkspace).toHaveBeenCalledTimes(4);
  expect(teamWorkspace).not.toHaveBeenCalledWith('owned');
  expect(buttons().map((button) => button.title)).toEqual(['/local', 'Atlas · Orchids']);
  expect(panel().textContent).toContain('Teamprojekte werden geladen');
  await click(buttons()[0]!);
  expect(select).toHaveBeenCalledExactlyOnceWith(local.id);
  await act(async () => { release(); });
  await click(trigger());
  expect(panel().textContent).toContain('3 Teams sind nicht verfügbar');
  expect(panel().textContent).not.toContain('Teamprojekte werden geladen');
});

it('clears remote results immediately on refresh and ignores late replies from previous epochs', async () => {
  let finish!: (value: ReturnType<typeof workspace>) => void;
  const late = new Promise<ReturnType<typeof workspace>>((resolve) => { finish = resolve; });
  const teamWorkspace = vi.fn().mockResolvedValueOnce(workspace('orchid', 'Orchids'))
    .mockResolvedValueOnce(workspace('orchid', 'Orchids')) // picker open
    .mockReturnValueOnce(late).mockRejectedValueOnce(new Error('access revoked'));
  vi.stubGlobal('studio', { teamConnections: async () => [connection('orchid')], teamWorkspace });
  await act(async () => { root.render(<Integrated epoch={0} />); });
  await click(trigger());
  expect(buttons()).toHaveLength(2);
  await act(async () => { root.render(<Integrated epoch={1} />); });
  expect(buttons()).toHaveLength(1);
  expect(panel().textContent).not.toContain('Orchids');
  await act(async () => { root.render(<Integrated epoch={2} />); });
  await act(async () => { finish(workspace('orchid', 'Orchids')); });
  expect(buttons()).toHaveLength(1);
  expect(panel().textContent).toContain('Ein Team ist nicht verfügbar');
  expect(panel().textContent).not.toContain('Orchids');
  expect(teamWorkspace).toHaveBeenCalledTimes(4);
});
