// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { AccountTeamAdmin } from '../../src/renderer/components/AccountTeamAdmin';
import { accountTeams, type AccountTeam } from '../../src/renderer/components/AccountDirectory';

const team: AccountTeam = { source: 'personal', workspaceId: 'ws', workspaceName: 'Studio',
  memberId: 'owner', displayName: 'Kim', role: 'owner', projects: [{ id: 'main', name: 'Festival' }, { id: 'extra', name: 'Art' }] };

async function setup(initialProjectId?: string, value: AccountTeam = team) {
  const mock = {
    teamWorkspace: vi.fn(async () => ({ ...value, member: { id: value.memberId, role: 'owner', workspaceId: value.workspaceId } })),
    cloudTeamCapacity: vi.fn(async () => ({ projectManagement: true, seats: 5, used: 2, endsAt: '2099-01-01T00:00:00Z' })),
    teamProjectDirectory: vi.fn(async () => ({ workspaceId: 'ws', memberId: 'owner', limit: 3, archiving: true, members: [],
      projects: value.projects.map(p => ({ ...p, primary: p.id === 'main', access: [] })) })),
    createManagedTeamProject: vi.fn(async () => ({ id: 'new', name: 'Site' })),
    changeManagedProjectAccess: vi.fn(),
    changeManagedProjectArchive: vi.fn(),
    saveTeamPlanCopy: vi.fn(),
    ownedTeamWorkspaces: vi.fn(async () => []),
    inviteHostedMember: vi.fn().mockResolvedValue({ inviteId: 'invitation', coordinatorUrl: 'https://service.example.test/cloud',
      shortCode: '0123-4567-89AB-CDEF', expiresAt: '2099-01-01T00:00:00Z' }),
    teamInvitations: vi.fn(async () => []),
    teamProjectMembers: vi.fn(async () => []),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', mock);
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  const open = vi.fn(), add = vi.fn(), busy = vi.fn(), onChanged = vi.fn();
  onTestFinished(async () => {
    await act(async () => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  });
  const click = async (selector: string) => {
    const button = el.querySelector<HTMLButtonElement>(selector);
    expect(button).not.toBeNull();
    await act(async () => button!.click());
  };
  const render = (next: AccountTeam) => act(async () => root.render(<AccountTeamAdmin team={next}
    initialProjectId={initialProjectId} open={open} add={add} busy={busy} onChanged={onChanged} />));
  const select = (selector: string, id: string) => act(async () => {
    const field = el.querySelector<HTMLSelectElement>(selector)!;
    field.value = id;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await render(value);
  return { mock, open, el, click, busy, onChanged, add, render, select };
}

const projects = '.managed-team-projects select';
const exportPicker = '.team-copy-export select';
const inviteTab = '.team-admin-tabs button:nth-child(2)';
const invite = '.team-workspace-invite button.primary-button';
const scope = '.team-admin > label select';

it('keeps one deliberate target for management, copies, invitations and rights with equal names', async () => {
  const same = { ...team, projects: team.projects.map(item => ({ ...item, name: 'Atlas' })) };
  const { click, el, mock, select } = await setup('extra', same);
  const field = (selector: string) => el.querySelector<HTMLSelectElement>(selector)!;
  expect(field(projects).value).toBe('extra');
  expect(field(exportPicker).value).toBe('extra');
  expect(field(exportPicker).options[0]!.textContent).not.toBe(field(exportPicker).options[1]!.textContent);
  await select(projects, 'main');
  expect(field(exportPicker).value).toBe('main');
  await select(exportPicker, 'extra');
  expect(field(projects).value).toBe('extra');
  expect(mock.saveTeamPlanCopy).not.toHaveBeenCalled();
  await click('.team-copy-export button');
  expect(mock.saveTeamPlanCopy).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'ws', projectId: 'extra', expectedMemberId: 'owner' });
  await click(inviteTab);
  expect(field(scope).value).toBe('extra');
  await select(scope, 'main');
  await click('.team-admin-tabs button:last-child');
  expect(mock.teamProjectMembers).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'ws', projectId: 'main', expectedMemberId: 'owner' });
  await click('.team-admin-tabs button:first-child');
  expect(field(exportPicker).value).toBe('main');
  expect(field(projects).value).toBe('main');
  expect(mock.inviteHostedMember).not.toHaveBeenCalled();
  expect(mock.changeManagedProjectAccess).not.toHaveBeenCalled();
  expect(mock.changeManagedProjectArchive).not.toHaveBeenCalled();
  await click(inviteTab);
  await click(invite);
  expect(mock.inviteHostedMember).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'ws', projectId: 'main',
    role: 'editor', expectedMemberId: 'owner' });
  expect(el.querySelector<HTMLInputElement>('.team-workspace-invitation input')?.value).toBe('0123-4567-89AB-CDEF');
  await select(scope, 'extra');
  expect(el.querySelector('.team-workspace-invitation')).toBeNull();
  expect(mock.inviteHostedMember).toHaveBeenCalledOnce();
});

it('requires a choice for multiple projects and retains an archive only for restoration', async () => {
  const { click, el, mock, select } = await setup();
  expect(el.querySelector<HTMLSelectElement>(projects)?.value).toBe('');
  expect(el.querySelector<HTMLButtonElement>('.team-copy-export button')?.disabled).toBe(true);
  await click(inviteTab);
  expect(el.querySelector(scope)).not.toBeNull();
  expect(el.querySelector(invite)).toBeNull();
  await click('.team-admin-tabs button:first-child');
  await select(projects, 'extra');
  const directory = await mock.teamProjectDirectory();
  const archived = { ...directory, projects: directory.projects.map(item => ({ ...item, archived: item.id === 'extra' })) };
  mock.teamProjectDirectory.mockResolvedValue(archived);
  await click('.managed-projects-heading button');
  expect(el.querySelector<HTMLSelectElement>(projects)?.value).toBe('extra');
  expect(el.querySelector<HTMLSelectElement>(exportPicker)?.value).toBe('');
  expect(el.querySelector<HTMLButtonElement>('.team-copy-export button')?.disabled).toBe(true);
  await click(inviteTab);
  expect(el.querySelector<HTMLSelectElement>(scope)?.value).toBe('');
  expect(el.querySelector(invite)).toBeNull();
  expect(mock.changeManagedProjectArchive).not.toHaveBeenCalled();
  expect(mock.inviteHostedMember).not.toHaveBeenCalled();
});

it.each(['member', 'role', 'archive', 'missing', 'team'])('rechecks the invite target before sending after a change to %s', async change => {
  const { click, el, mock } = await setup('extra');
  await click(inviteTab);
  const current = await mock.teamWorkspace();
  const changed = { ...current, member: { ...current.member, id: change === 'member' ? 'other' : 'owner',
    role: change === 'role' ? 'admin' : 'owner', workspaceId: change === 'team' ? 'different' : 'ws' },
    projects: change === 'missing' ? [] : current.projects.map(p => ({ ...p, archived: change === 'archive' })) };
  mock.teamWorkspace.mockResolvedValueOnce(changed);
  await click(invite);
  expect(mock.inviteHostedMember).not.toHaveBeenCalled();
  expect(el.querySelector('.team-workspace-invitation')).toBeNull();
  expect(el.querySelector('[role=alert]')).not.toBeNull();
});

it('cancels the pending invite check when the account scope changes', async () => {
  const { click, el, mock, render } = await setup('extra');
  await click(inviteTab);
  const current = await mock.teamWorkspace();
  let release!: () => void;
  mock.teamWorkspace.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(current); }));
  await click(invite);
  await render({ ...team, memberId: 'other' });
  await act(async () => release());
  expect(mock.inviteHostedMember).not.toHaveBeenCalled();
  expect(el.querySelector('.team-workspace-invitation')).toBeNull();
});

it('distinguishes an independent coordinator from a local owner directory and clears a late code', async () => {
  const { click, el, mock, render } = await setup('extra', { ...team, source: 'remote' });
  expect(el.querySelector('.account-primary small')?.textContent).toContain('Team');
  await click(inviteTab);
  let release!: () => void;
  mock.inviteHostedMember.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({
    inviteId: 'old', coordinatorUrl: 'https://service.example.test/cloud', shortCode: '0123-4567-89AB-CDEF',
    expiresAt: '2099-01-01T00:00:00Z' }); }));
  await click(invite);
  expect(mock.inviteHostedMember).toHaveBeenCalledOnce();
  await render({ ...team, memberId: 'replacement' });
  await act(async () => release());
  expect(el.querySelector('.team-workspace-invitation')).toBeNull();
  expect(el.textContent).not.toContain('0123-4567-89AB-CDEF');
});

it('opens project settings only when requested and keeps importing distinct from provisioning an empty project', async () => {
  const { mock, el, open, add, click, onChanged } = await setup();
  expect(el.querySelector('.managed-team-projects[open]')).not.toBeNull();
  expect(mock.teamProjectDirectory).toHaveBeenCalledWith({ workspaceId: team.workspaceId, expectedMemberId: team.memberId });
  expect(open).not.toHaveBeenCalled();
  await click('.team-admin > .secondary-button');
  expect(add).toHaveBeenCalledOnce();
  expect(mock.createManagedTeamProject).not.toHaveBeenCalled();
  const field = el.querySelector<HTMLInputElement>('.managed-team-projects form input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Site');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('.managed-team-projects form button[type=submit]');
  expect(mock.createManagedTeamProject).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'ws',
    expectedMemberId: 'owner', name: 'Site', requestId: expect.any(String) }));
  expect(onChanged).toHaveBeenCalledOnce();
  await click('.team-admin-project:last-child button:last-child');
  expect(open).toHaveBeenCalledWith('extra', 'manager');
});

it('carries the chosen project to rights and never sends an invitation on navigation', async () => {
  const { click, el, mock } = await setup();
  await click('.team-admin-tabs button:nth-child(2)');
  const field = el.querySelector<HTMLSelectElement>('.team-admin > label select')!;
  await act(async () => { field.value = 'extra'; field.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(el.querySelector('.team-workspace-hosted')?.textContent).toContain('Art');
  await click('.team-admin-tabs button:last-child');
  expect(mock.teamProjectMembers).toHaveBeenCalledWith({ workspaceId: 'ws', projectId: 'extra', expectedMemberId: 'owner' });
  expect(mock.inviteHostedMember).not.toHaveBeenCalled();
});

it('does not silently hide a conflicting legacy login or merge separate accounts based on display names', () => {
  const saved = { workspaceId: 'ws', memberId: 'other', displayName: 'Kim', role: 'editor' as const,
    coordinatorUrl: 'https://service.example.test/cloud' };
  const shared = [{ workspaceId: 'ws', expectedMemberId: 'other', projectId: 'work', projectName: 'Work' }];
  const personal = { account: { id: 'a', displayName: 'Kim', username: 'test', picture: null, revision: 1 }, teams: [team] };
  const targets = accountTeams([], personal, [saved], shared, 'https://service.example.test');
  expect(targets.map(t => [t.source, t.memberId])).toEqual([['personal','owner'], ['cloud','other']]);
  expect(accountTeams([], personal, [{ ...saved, personal: true }], shared, 'https://service.example.test')).toHaveLength(1);
});

it('distinguishes teams with the same name even if both use the same project title', () => {
  const local = ['12345678-a','12345679-b'].map(workspaceId => ({
    name: 'Festival', workspaceId, memberCount: 1, projectCount: 1, projects: [{ id: 'p-' + workspaceId, name: 'App' }],
  }));
  const rows = accountTeams(local, null, [], [], null);
  expect(rows.map(t => t.label)).toEqual(['Festival · App · #12345678', 'Festival · App · #12345679']);
  expect(rows.map(t => t.workspaceName)).toEqual(['Festival','Festival']);
});
