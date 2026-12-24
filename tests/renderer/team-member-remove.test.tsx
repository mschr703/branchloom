// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { TeamProjectMember } from '../../src/main/team-remote-client';
import type { HostedTeamWorkspace } from '../../src/main/team-local-service';
import { TeamMemberOverview } from '../../src/renderer/components/TeamWorkspaceView';

const right = { projectAccess: 'edit' as const, canStartAgent: false, canManageTask: false, canEditDraft: true, roleRevision: 3, colorRevision: 1 };
const owner: TeamProjectMember = { ...right, id: 'owner', displayName: 'Ada', role: 'owner', canStartAgent: true, canManageTask: true };
const bea: TeamProjectMember = { ...right, id: 'bea', displayName: 'Bea $&', role: 'editor' };
const cem: TeamProjectMember = { ...right, id: 'cem', displayName: 'Cem', role: 'admin' };
const scope = { workspaceId: 'ws', projectId: 'project', expectedMemberId: 'owner' };
const access = { memberId: 'bea', repositoryId: '20', status: 'invited', login: 'bea-example', access: 'write' };
const repositories = { owner: true, repositories: [{ id: '20', fullName: 'example/app', revision: 1, visibility: 'private', ownerType: 'Organization' }], grants: [access] };

async function mount({ api = {}, viewer = 'owner', hosted = null }: { api?: object; viewer?: string; hosted?: HostedTeamWorkspace | null } = {}) {
  const studio = { revokeHostedMember: vi.fn().mockResolvedValue(undefined), revokeTeamMember: vi.fn().mockResolvedValue(hosted),
    teamAgentSetup: vi.fn().mockResolvedValue({ kind: 'commit', commit: 'a'.repeat(40), canManage: true, revision: 1, ready: true }), ...api };
  vi.stubGlobal('studio', studio);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const prototype = HTMLDialogElement.prototype;
  const restore = (['showModal', 'close'] as const).map(name => {
    const saved = Object.getOwnPropertyDescriptor(prototype, name);
    Object.defineProperty(prototype, name, { configurable: true, value(this: HTMLDialogElement) { this.open = name === 'showModal'; } });
    return () => saved ? Object.defineProperty(prototype, name, saved) : Reflect.deleteProperty(prototype, name);
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); restore.forEach(undo => undo()); vi.unstubAllGlobals(); });
  let reload = () => {};
  function Team() {
    const [members, setMembers] = useState([owner, bea, cem]);
    reload = () => setMembers(all => all.filter(member => member.id !== 'bea'));
    return <TeamMemberOverview hosted={hosted && { ...hosted, members: hosted.members.filter(row => members.some(member => member.id === row.id)) }}
      projectMembers={members} workspaceId="ws" projectId="project" currentMemberId={viewer}
      agentAccess={viewer === 'owner' ? 'owner' : 'ask'} onRoleChanged={() => reload()} />;
  }
  await act(async () => root.render(<Team />));
  const row = (name: string) => [...host.querySelectorAll<HTMLElement>('.team-members-list > li')].find(item => item.textContent!.includes(name));
  const entry = (name: string) => row(name)?.querySelector<HTMLButtonElement>('.team-member-remove');
  const dialog = () => host.querySelector<HTMLDialogElement>('dialog');
  const press = (name: string) => act(async () => {
    const button = [...dialog()!.querySelectorAll('button')].find(item => item.textContent === name);
    if (!button) throw Error('Missing button: ' + name);
    button.click();
  });
  const open = (name: string) => act(async () => { row(name)!.querySelector<HTMLDetailsElement>('.team-member-menu')!.open = true; entry(name)!.click(); });
  return { studio, host, row, entry, dialog, press, open };
}

it('offers the removal in the menu of others, and only to the owner', async () => {
  const mine = await mount();
  expect(mine.entry('Bea')?.textContent).toBe('Aus Team entfernen');
  expect(mine.entry('Cem')).toBeTruthy();
  // The own menu is there, for the team color. Nobody removes the owner.
  expect(mine.row('Ada')!.querySelector('.team-member-menu')).toBeTruthy();
  expect(mine.entry('Ada')).toBeNull();
  const theirs = await mount({ viewer: 'cem' });
  expect(theirs.row('Cem')!.querySelector('.team-member-menu')).toBeTruthy();
  expect(theirs.host.querySelector('.team-member-remove')).toBeNull();
});

it('says what ends and changes nothing before the second step', async () => {
  const { studio, dialog, press, open, row } = await mount();
  await open('Bea');
  expect(dialog()!.querySelector('h2')!.textContent).toBe('Bea $& aus dem Team entfernen?');
  expect(dialog()!.textContent).toContain('für alle Projekte dieses Teams');
  expect(document.activeElement?.textContent).toBe('Abbrechen');
  expect(row('Bea')!.querySelector<HTMLDetailsElement>('.team-member-menu')!.open).toBe(false);
  await act(async () => { dialog()!.dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(dialog()).toBeNull();
  await open('Bea');
  await press('Abbrechen');
  expect(dialog()).toBeNull();
  expect(studio.revokeHostedMember).not.toHaveBeenCalled();
});

it('removes a person from a hosted team and keeps the keyboard at the list', async () => {
  const { studio, dialog, press, open, row } = await mount();
  await open('Bea');
  await press('Aus Team entfernen');
  expect(studio.revokeHostedMember).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'ws', memberId: 'bea', expectedMemberId: 'owner' });
  expect(studio.revokeTeamMember).not.toHaveBeenCalled();
  expect(dialog()).toBeNull();
  expect(row('Bea')).toBeUndefined();
  expect(document.activeElement?.textContent).toBe('Bea $& ist nicht mehr im Team.');
});

it('removes a person from a team on this device', async () => {
  const hosted: HostedTeamWorkspace = { workspaceId: 'ws', name: 'Team', projectId: 'project', coordinatorUrl: 'http://127.0.0.1:1234', defaultMemberAccess: 'edit',
    members: [owner, bea, cem].map(member => ({ ...member, workspaceId: 'ws', extraCapabilities: [], revokedAt: null })) };
  const { studio, press, open, row } = await mount({ hosted });
  await open('Bea');
  await press('Aus Team entfernen');
  expect(studio.revokeTeamMember).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', memberId: 'bea' });
  expect(studio.revokeHostedMember).not.toHaveBeenCalled();
  expect(row('Bea')).toBeUndefined();
});

it('stays open with the reason when the team server does not answer', async () => {
  const revokeHostedMember = vi.fn().mockRejectedValueOnce(new Error('Coordinator is unavailable.')).mockResolvedValue(undefined);
  const { dialog, press, open, row } = await mount({ api: { revokeHostedMember } });
  await open('Bea');
  await press('Aus Team entfernen');
  expect(dialog()!.querySelector('[role=alert]')?.textContent).toContain('nicht erreichbar');
  expect(row('Bea')).toBeTruthy();
  await press('Aus Team entfernen');
  expect(dialog()).toBeNull();
  expect(row('Bea')).toBeUndefined();
});

it('takes GitHub access away only on request, and a failure stays readable after the person is gone', async () => {
  const projectRepositories = vi.fn().mockImplementation(async ({ action }: { action: string }) => {
    if (action === 'revoke') throw Error('GitHub is down');
    return repositories;
  });
  const { host, dialog, press, open, row } = await mount({ api: { projectRepositories } });
  await open('Bea');
  const also = dialog()!.querySelector<HTMLInputElement>('input[type=checkbox]')!;
  expect(also.checked).toBe(false);
  await act(async () => also.click());
  await press('Aus Team entfernen');
  expect(projectRepositories).toHaveBeenLastCalledWith({ ...scope, action: 'revoke', target: { memberId: 'bea' }, repositoryIds: ['20'] });
  expect(row('Bea')).toBeUndefined();
  expect(dialog()!.querySelector('h2')!.textContent).toBe('Bea $& ist nicht mehr im Team.');
  expect(dialog()!.querySelector('[role=alert]')).toBeTruthy();
  expect([...dialog()!.querySelectorAll('button')].map(button => button.textContent)).not.toContain('Aus Team entfernen');
  await press('Schließen');
  expect(host.querySelector('dialog')).toBeNull();
});

it('waits for the list of GitHub access before the removal can start', async () => {
  let answer = (_view: object) => {};
  const projectRepositories = vi.fn(() => new Promise<object>(resolve => { answer = resolve; }));
  const { dialog, open } = await mount({ api: { projectRepositories } });
  await open('Bea');
  const remove = () => dialog()!.querySelector<HTMLButtonElement>('.danger-button')!;
  expect(remove().disabled).toBe(true);
  await act(async () => answer(repositories));
  expect(remove().disabled).toBe(false);
  expect(dialog()!.querySelector('input[type=checkbox]')).toBeTruthy();
});
