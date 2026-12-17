// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { AccountTeamAdmin } from '../../src/renderer/components/AccountTeamAdmin';
import { accountTeams, type AccountTeam } from '../../src/renderer/components/AccountDirectory';

const team: AccountTeam = { source: 'personal', workspaceId: 'ws', workspaceName: 'Studio',
  memberId: 'owner', displayName: 'Kim', role: 'owner', projects: [{ id: 'main', name: 'Festival' }, { id: 'extra', name: 'Art' }] };

async function setup() {
  const mock = {
    teamWorkspace: vi.fn(async () => ({ ...team, member: { id: 'owner', role: 'owner', workspaceId: 'ws' } })),
    cloudTeamCapacity: vi.fn(async () => ({ projectManagement: true, seats: 5, used: 2, endsAt: '2099-01-01T00:00:00Z' })),
    teamProjectDirectory: vi.fn(async () => ({ workspaceId: 'ws', memberId: 'owner', limit: 3, archiving: true, members: [],
      projects: team.projects.map(p => ({ ...p, primary: p.id === 'main', access: [] })) })),
    createManagedTeamProject: vi.fn(async () => ({ id: 'new', name: 'Site' })),
    changeManagedProjectAccess: vi.fn(),
    ownedTeamWorkspaces: vi.fn(async () => []),
    inviteHostedMember: vi.fn(),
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
  await act(async () => root.render(<AccountTeamAdmin team={team} open={open} add={add} busy={busy} onChanged={onChanged} />));
  return { mock, open, el, click, busy, onChanged, add };
}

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
  expect(mock.teamProjectMembers).toHaveBeenCalledWith({ workspaceId: 'ws', projectId: 'extra' });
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
