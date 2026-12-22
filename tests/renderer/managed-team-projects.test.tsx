// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { TeamProjectDirectory } from '../../src/shared/cloud-account';
import { TeamWorkspaceView } from '../../src/renderer/components/TeamWorkspaceView';

const scope = { workspaceId: 'ws', expectedMemberId: 'owner' };
const primary = { id: 'main', name: 'Atelier', primary: true, access: [] };
const directory: TeamProjectDirectory = {
  workspaceId: 'ws', memberId: 'owner', limit: 3,
  projects: [primary, { id: 'extra', name: 'Druck', primary: false,
    access: [{ memberId: 'editor', access: 'read' }, { memberId: 'viewer', access: 'none' }] }],
  members: [{ memberId: 'editor', displayName: 'Noa', role: 'editor' },
    { memberId: 'viewer', displayName: 'Alex', role: 'viewer' }],
};
const activeDirectory = { ...directory, archiving: true, limit: 2 };
const archivedProject = { ...directory.projects[1]!, archived: true, revision: 1 };
const archivedDirectory = { ...activeDirectory, projects: [primary, archivedProject] };
const actor = { id: 'owner', displayName: 'Ada', role: 'owner', roleRevision: 1, projectAccess: 'edit',
  canStartAgent: true, canEditDraft: true, canManageTask: true, lastCardChangeAt: null, colorRevision: 0 };
const workspace = (workspaceId: string, role = 'owner') => ({
  member: { ...actor, workspaceId, role }, projects: [{ ...primary, canStartAgent: true, canEditDraft: true, canManageTask: true }],
});
const capacity = { projectManagement: true, seats: 4, used: 3, endsAt: '2099-01-01T00:00:00Z' };

async function setup({ local = false, role = 'owner', supported = true } = {}) {
  const api = {
    teamWorkspace: vi.fn(async (id: string) => workspace(id, role)),
    teamBoard: vi.fn().mockResolvedValue({ observedAt: new Date().toISOString(), cards: [], recentMemberRuns: [] }),
    teamProjectMembers: vi.fn().mockResolvedValue([{ ...actor, role }]),
    teamProjectPresence: vi.fn().mockResolvedValue([]),
    teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [], hasMore: false }),
    teamActiveMemberRuns: vi.fn().mockResolvedValue({ runs: [], truncated: false }),
    teamAgentSetup: vi.fn().mockResolvedValue({ kind: 'unset', canManage: true, revision: 0, ready: false }),
    hostedTeamProject: vi.fn().mockResolvedValue(null),
    cloudTeamCapacity: vi.fn().mockResolvedValue(supported ? capacity : { ...capacity, projectManagement: undefined }),
    teamProjectDirectory: vi.fn().mockResolvedValue(directory),
    createManagedTeamProject: vi.fn(),
    changeManagedProjectAccess: vi.fn(),
    changeManagedProjectArchive: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.unstubAllGlobals();
  });
  const render = (workspaceId = scope.workspaceId) => act(async () => root.render(
    <TeamWorkspaceView workspaceId={workspaceId} projectId={primary.id} expectedMemberId={actor.id} localOwner={local} />,
  ));
  const panel = () => host.querySelector<HTMLDetailsElement>('.managed-team-projects')!;
  const toggle = () => act(async () => {
    panel().querySelector('summary')!.click();
    // Native details delivers the toggle event in the next task.
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  const choose = (index: number, value: string) => act(async () => {
    const field = panel().querySelectorAll('select')[index]!;
    field.value = value;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const name = (value: string) => act(async () => {
    const input = panel().querySelector('input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const button = (text: string) => [...panel().querySelectorAll('button')].find(item => item.textContent?.trim() === text)!;
  const click = (text: string) => act(async () => button(text).click());
  const poll = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await render();
  return { api, render, panel, toggle, choose, name, button, click, poll };
}

it.each([{ local: true }, { role: 'admin' }, { role: 'editor' }, { supported: false }])(
  'hides project management without a supported remote owner session %j', async options => {
    const { api, panel } = await setup(options);
    expect(panel()).toBeNull();
    expect(api.teamProjectDirectory).not.toHaveBeenCalled();
    expect(api.createManagedTeamProject).not.toHaveBeenCalled();
    expect(api.changeManagedProjectAccess).not.toHaveBeenCalled();
    expect(api.changeManagedProjectArchive).not.toHaveBeenCalled();
  });

it('retains the owner directory on an archived project without inviting or editing from it', async () => {
  const { api, panel, poll } = await setup();
  api.teamWorkspace.mockResolvedValue({ member: { ...actor, workspaceId: scope.workspaceId },
    projects: [{ ...primary, name: 'Spring', archived: true, canStartAgent: false, canEditDraft: false, canManageTask: false }] });
  api.teamProjectMembers.mockResolvedValue([{ ...actor, projectAccess: 'read', canStartAgent: false, canEditDraft: false, canManageTask: false }]);
  await poll();
  expect(panel()).not.toBeNull();
  expect(document.querySelector('.team-workspace-switches')?.textContent).toContain('Archiviert · Nur lesen');
  expect(document.querySelector('.team-manage-access')).toBeNull();
  expect(document.querySelector('.team-workspace-header-actions .primary-button')).toBeNull();
  expect(document.querySelector('.team-people-setup')).toBeNull();
});

it('loads only on disclosure and cannot edit the primary project or exceed the current limit', async () => {
  const { api, panel, toggle } = await setup();
  expect(panel().open).toBe(false);
  expect(api.teamProjectDirectory).not.toHaveBeenCalled();
  api.teamProjectDirectory.mockResolvedValue({ ...directory, limit: 2 });
  await toggle();
  expect(api.teamProjectDirectory).toHaveBeenCalledExactlyOnceWith(scope);
  expect(panel().textContent).toContain('2 von 2 Projekten');
  expect(panel().textContent).toContain('Hauptprojekt');
  expect(panel().querySelectorAll('select')).toHaveLength(1);
  expect(panel().querySelector('input, form')).toBeNull();
  expect(api.changeManagedProjectAccess).not.toHaveBeenCalled();
});

it('keeps access management on older servers and hides archiving without both capabilities', async () => {
  const { api, toggle, choose, panel, button } = await setup();
  await toggle();
  await choose(0, 'extra');
  expect(panel().querySelectorAll('select')).toHaveLength(2);
  expect(button('Archivieren')).toBeUndefined();
  await toggle();
  api.teamProjectDirectory.mockResolvedValue(activeDirectory);
  Reflect.deleteProperty(api, 'changeManagedProjectArchive');
  await toggle();
  expect(panel().querySelectorAll('select')).toHaveLength(2);
  expect(button('Archivieren')).toBeUndefined();
});

it('cancels the archive confirmation on Escape, cancellation, project switch and closure', async () => {
  const { api, toggle, choose, panel, click, button } = await setup();
  api.teamProjectDirectory.mockResolvedValue(activeDirectory);
  await toggle();
  expect(button('Archivieren')).toBeUndefined();
  await choose(0, 'extra');
  await click('Archivieren');
  expect(panel().textContent).toContain('„Druck“ archivieren?');
  expect(panel().textContent).toContain('nur noch lesen');
  expect(panel().textContent).toContain('Projekteinladungen verfallen dauerhaft');
  await act(async () => {
    button('Projekt archivieren').focus();
    button('Projekt archivieren').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  });
  expect(document.activeElement).toBe(button('Archivieren'));
  await click('Archivieren');
  await click('Abbrechen');
  await click('Archivieren');
  await choose(0, 'main');
  expect(button('Projekt archivieren')).toBeUndefined();
  await choose(0, 'extra');
  await click('Archivieren');
  await toggle();
  await toggle();
  expect(button('Projekt archivieren')).toBeUndefined();
  expect(api.changeManagedProjectArchive).not.toHaveBeenCalled();
});

it('confirms both transitions, reloads the team and counts only active projects', async () => {
  const { api, toggle, choose, panel, click } = await setup();
  api.teamProjectDirectory.mockResolvedValueOnce(activeDirectory).mockResolvedValueOnce(archivedDirectory)
    .mockResolvedValueOnce({ ...activeDirectory, projects: [primary, { ...directory.projects[1], revision: 2 }] });
  await toggle();
  await choose(0, 'extra');
  expect(panel().querySelector('input')).toBeNull();
  const teamReads = api.teamWorkspace.mock.calls.length;
  await click('Archivieren');
  expect(api.changeManagedProjectArchive).not.toHaveBeenCalled();
  const projectId = archivedProject.id;
  api.changeManagedProjectArchive.mockResolvedValueOnce({ projectId, archived: true, revision: 1 });
  await click('Projekt archivieren');
  expect(api.changeManagedProjectArchive).toHaveBeenCalledExactlyOnceWith({ ...scope, projectId, archived: true, expectedRevision: 0 });
  expect(api.teamWorkspace.mock.calls.length).toBeGreaterThan(teamReads);
  expect(panel().textContent).toContain('1 von 2 Projekten aktiv · 1 archiviert');
  expect(panel().textContent).toContain('Projekt archiviert.');
  expect(panel().querySelector('input')).not.toBeNull();
  expect(panel().querySelectorAll('select')).toHaveLength(1);
  expect(panel().querySelector('select')?.selectedOptions[0]?.textContent).toBe('Archiv · Druck');
  expect(document.activeElement).toBe(panel().querySelector('select'));
  await click('Wiederherstellen');
  expect(panel().textContent).toContain('Zugriffsrechte gelten wieder');
  expect(panel().textContent).toContain('Einladungen bleiben ungültig');
  expect(api.changeManagedProjectArchive).toHaveBeenCalledTimes(1);
  api.changeManagedProjectArchive.mockResolvedValueOnce({ projectId, archived: false, revision: 2 });
  await click('Projekt wiederherstellen');
  expect(api.changeManagedProjectArchive).toHaveBeenNthCalledWith(2, { ...scope, projectId, archived: false, expectedRevision: 1 });
  expect(panel().textContent).toContain('Projekt wiederhergestellt.');
  expect(panel().textContent).toContain('2 von 2 Projekten aktiv');
  expect(panel().querySelectorAll('select')).toHaveLength(2);
  expect(api.changeManagedProjectAccess).not.toHaveBeenCalled();
  expect(api.createManagedTeamProject).not.toHaveBeenCalled();
});

it('prevents restoring at the active limit but still permits restoring in a full directory', async () => {
  const { api, toggle, choose, panel, button, click } = await setup();
  api.teamProjectDirectory.mockResolvedValueOnce({ ...archivedDirectory, limit: 1 })
    .mockResolvedValueOnce({ ...archivedDirectory, projects: [...archivedDirectory.projects,
      ...Array.from({ length: 98 }, (_, index) => ({ ...archivedProject, id: String(index) }))] });
  await toggle();
  await choose(0, 'extra');
  expect(button('Wiederherstellen').disabled).toBe(true);
  await click('Wiederherstellen');
  expect(button('Projekt wiederherstellen')).toBeUndefined();
  expect(panel().querySelector('input')).toBeNull();
  await toggle();
  await toggle();
  expect(panel().querySelector('input')).toBeNull();
  expect(button('Wiederherstellen').disabled).toBe(false);
  expect(api.changeManagedProjectArchive).not.toHaveBeenCalled();
});

it('reloads a conflicted archive without retrying or disclosing internal errors', async () => {
  const { api, panel, toggle, choose, button, click } = await setup();
  api.teamProjectDirectory.mockResolvedValueOnce(activeDirectory).mockResolvedValueOnce(archivedDirectory);
  api.changeManagedProjectArchive.mockRejectedValueOnce(new Error('CLOUD_CONFLICT internal'));
  await toggle();
  await choose(0, 'extra');
  await click('Archivieren');
  const teamReads = api.teamWorkspace.mock.calls.length;
  await click('Projekt archivieren');
  expect(api.changeManagedProjectArchive).toHaveBeenCalledTimes(1);
  expect(api.teamWorkspace.mock.calls.length).toBeGreaterThan(teamReads);
  expect(panel().querySelector('[role="alert"]')?.textContent).toContain('Agentenauftrag');
  expect(panel().textContent).not.toContain('internal');
  expect(button('Wiederherstellen')).toBeDefined();
  expect(button('Projekt wiederherstellen')).toBeUndefined();
});

it('blocks duplicate submissions and ignores a late archive result after switching teams', async () => {
  const { api, panel, render, toggle, choose, click, button } = await setup();
  api.teamProjectDirectory.mockResolvedValueOnce(activeDirectory)
    .mockResolvedValueOnce({ ...directory, workspaceId: 'second' });
  let resolve!: () => void;
  api.changeManagedProjectArchive.mockReturnValueOnce(new Promise(done => {
    resolve = () => done({ projectId: 'extra', archived: true, revision: 1 });
  }));
  await toggle();
  await choose(0, 'extra');
  await click('Archivieren');
  await click('Projekt archivieren');
  expect(button('Projekt archivieren').disabled).toBe(true);
  expect(panel().querySelector('select')?.disabled).toBe(true);
  await click('Projekt archivieren');
  expect(api.changeManagedProjectArchive).toHaveBeenCalledTimes(1);
  await render('second');
  await toggle();
  const teamReads = api.teamWorkspace.mock.calls.length;
  await act(async () => { resolve(); });
  expect(api.teamWorkspace.mock.calls.length).toBe(teamReads);
  expect(api.teamProjectDirectory).toHaveBeenCalledTimes(2);
  expect(panel().textContent).not.toContain('Projekt archiviert.');
});

it('keeps an uncertain creation across closure and connection loss and retries with the same UUID even at the limit', async () => {
  const { api, panel, toggle, name, button, click, poll } = await setup();
  await toggle();
  await name('Projekt\u202eX');
  expect(button('Projekt anlegen').disabled).toBe(true);
  await name('  Papier  ');
  api.createManagedTeamProject.mockRejectedValueOnce(new Error('CLOUD_UNAVAILABLE private diagnostic'));
  const added = { id: 'new', name: 'Papier', primary: false,
    access: directory.members.map(({ memberId }) => ({ memberId, access: 'none' })) };
  api.teamProjectDirectory.mockResolvedValue({ ...directory, projects: [...directory.projects, added] });
  await click('Projekt anlegen');
  const first = api.createManagedTeamProject.mock.calls[0]![0];
  expect(first).toEqual({ ...scope, name: 'Papier', requestId: expect.stringMatching(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i) });
  expect(panel().textContent).not.toContain('private diagnostic');
  await toggle();
  await toggle();
  api.teamWorkspace.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await poll();
  expect(panel().querySelector('form')).toBeNull();
  await poll();
  expect(panel().querySelector('input')?.value.trim()).toBe('Papier');
  api.createManagedTeamProject.mockResolvedValueOnce(added);
  await click('Anfrage wiederholen');
  expect(api.createManagedTeamProject).toHaveBeenNthCalledWith(2, first);
  expect(panel().querySelector('select')?.value).toBe('new');
  expect(api.changeManagedProjectAccess).not.toHaveBeenCalled();
});

it.each([
  ['viewer', 'none', 'read', 'Zum Lesen freigeben'],
  ['editor', 'read', 'edit', 'Bearbeitung erlauben'],
  ['editor', 'read', 'none', 'Zugriff entziehen'],
])('requires explicit confirmation and pins the previous access for %s changing from %s to %s', async (memberId, expectedAccess, access, action) => {
  const { api, panel, toggle, choose, click } = await setup();
  await toggle();
  await choose(0, 'extra');
  await choose(1, memberId);
  const picker = panel().querySelectorAll('select')[2]!;
  expect(picker.value).toBe(expectedAccess);
  if (memberId === 'viewer') expect(picker.querySelector('option[value="edit"]')).toBeNull();
  await choose(2, access);
  expect(api.changeManagedProjectAccess).not.toHaveBeenCalled();
  const result = { projectId: 'extra', memberId, access };
  api.changeManagedProjectAccess.mockResolvedValue(result);
  await click(action);
  expect(api.changeManagedProjectAccess).toHaveBeenCalledExactlyOnceWith({ ...scope, ...result, expectedAccess });
  expect(api.teamProjectDirectory).toHaveBeenCalledTimes(2);
  expect(api.createManagedTeamProject).not.toHaveBeenCalled();
});

it('discards the pending grant and reloads the directory after a rights conflict', async () => {
  const { api, panel, toggle, choose, click } = await setup();
  await toggle();
  await choose(0, 'extra');
  await choose(1, 'editor');
  await choose(2, 'edit');
  api.changeManagedProjectAccess.mockRejectedValueOnce(new Error('CLOUD_CONFLICT internal'));
  api.teamProjectDirectory.mockResolvedValueOnce({ ...directory, members: [] });
  await click('Bearbeitung erlauben');
  expect(panel().textContent).toContain('Stand hat sich geändert');
  expect(panel().textContent).not.toContain('internal');
  expect(panel().textContent).not.toContain('Noa');
  expect(panel().querySelectorAll('select')).toHaveLength(1);
  expect(api.changeManagedProjectAccess).toHaveBeenCalledTimes(1);
});

it('says that more project access waits for the GitHub account of the person', async () => {
  const { api, panel, toggle, choose, click } = await setup();
  await toggle();
  await choose(0, 'extra');
  await choose(1, 'editor');
  await choose(2, 'edit');
  api.changeManagedProjectAccess.mockRejectedValueOnce(
    new Error("Error invoking remote method 'studio:changeManagedProjectAccess': Error: TEAM_MEMBER_GITHUB_MISSING"));
  await click('Bearbeitung erlauben');
  const alert = panel().querySelector('[role="alert"]');
  expect(alert?.textContent).toContain('bestätigtes GitHub-Konto nötig');
  expect(alert?.textContent).not.toMatch(/TEAM_|remote method/);
});

it('rejects mismatched and late replies after switching teams or losing ownership', async () => {
  const { api, panel, toggle, render, poll } = await setup();
  let resolve!: (value: TeamProjectDirectory) => void;
  api.teamProjectDirectory.mockReturnValueOnce(new Promise<TeamProjectDirectory>(done => { resolve = done; }));
  await toggle();
  await render('second');
  expect(panel().open).toBe(false);
  await toggle();
  await act(async () => { resolve(directory); });
  expect(panel().querySelector('select, input')).toBeNull();
  expect(panel().textContent).not.toContain('Druck');
  api.teamWorkspace.mockResolvedValueOnce(workspace('second', 'admin'));
  api.teamProjectMembers.mockResolvedValueOnce([{ ...actor, role: 'admin' }]);
  await poll();
  expect(panel()).toBeNull();
});
