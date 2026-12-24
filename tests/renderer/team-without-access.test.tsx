// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { HostedTeamWorkspace } from '../../src/main/team-local-service';
import type { TeamProjectDirectory } from '../../src/shared/cloud-account';
import { TeamAccessDialog } from '../../src/renderer/components/TeamAccess';
import { teamAccessText } from '../../src/renderer/components/team-access-language';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const scope = { workspaceId: 'team', expectedMemberId: 'ada' };
const second = { id: 'second', name: 'Second project' };
type Access = TeamProjectDirectory['projects'][number]['access'][number]['access'];
const directory = (bea: Access, vic: Access = 'edit'): TeamProjectDirectory => ({ workspaceId: 'team', memberId: 'ada', limit: 3,
  members: [{ memberId: 'bea', displayName: 'Bea $&', role: 'editor' }, { memberId: 'vic', displayName: 'Vic', role: 'viewer' }],
  projects: [{ id: 'first', name: 'First project', primary: true, access: [] },
    { ...second, primary: false, access: [{ memberId: 'bea', access: bea }, { memberId: 'vic', access: vic }] }] });

async function mount(overrides: object, { mode = 'invite', projectId = second.id, onDevice = false,
  language = 'de' as LanguagePreference }: { mode?: 'invite' | 'rights'; projectId?: string; onDevice?: boolean; language?: LanguagePreference } = {}) {
  const api = {
    ownedTeamWorkspaces: vi.fn().mockResolvedValue([]), hostedTeamProject: vi.fn().mockResolvedValue(null),
    teamInvitations: vi.fn().mockResolvedValue([]), inviteHostedMember: vi.fn(),
    teamTailnetStatus: vi.fn().mockResolvedValue({ enabled: false, coordinatorUrl: null, reconnecting: false }),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: 'ada', workspaceId: 'team', displayName: 'Ada', role: 'owner' },
      projects: [{ id: 'first', name: 'First project' }, second] }),
    teamProjectMembers: vi.fn().mockResolvedValue([{ id: 'ada', displayName: 'Ada', role: 'owner' }]),
    teamProjectDirectory: vi.fn().mockResolvedValue(directory('none')),
    changeManagedProjectAccess: vi.fn(async ({ projectId, memberId, access }: { projectId: string; memberId: string; access: Access }) =>
      ({ projectId, memberId, access })),
    ...overrides,
  };
  vi.stubGlobal('studio', api);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const prototype = HTMLDialogElement.prototype;
  const restore = (['showModal', 'close'] as const).map(name => {
    const saved = Object.getOwnPropertyDescriptor(prototype, name);
    Object.defineProperty(prototype, name, { configurable: true, value(this: HTMLDialogElement) { this.open = name === 'showModal'; } });
    return () => saved ? Object.defineProperty(prototype, name, saved) : Reflect.deleteProperty(prototype, name);
  });
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); restore.forEach(undo => undo()); vi.unstubAllGlobals(); });
  await act(async () => root.render(<UiLanguageContext.Provider value={language}><TeamAccessDialog mode={mode} teamName="Team" workspaceId="team"
    projectId={projectId} projectName={second.name} expectedMemberId={onDevice ? undefined : 'ada'} onDismiss={vi.fn()} /></UiLanguageContext.Provider>));
  const part = () => host.querySelector<HTMLElement>('.team-without-access');
  const names = () => [...host.querySelectorAll('.team-without-access li strong')].map(item => item.textContent);
  const button = (label: string) => [...host.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === label)!;
  const click = (label: string) => act(async () => { button(label).focus(); button(label).click(); });
  return { api, host, part, names, button, click };
}

it('puts people of the team first and lets them in without a code', async () => {
  const { api, host, part, names, click } = await mount({ teamProjectDirectory: vi.fn()
    .mockResolvedValueOnce(directory('none')).mockResolvedValue(directory('edit')) });
  expect(names()).toEqual(['Bea $&']);
  expect(part()!.querySelector('h3')!.textContent).toBe('Schon im Team');
  expect(part()!.textContent).toContain('Mitglied · kann danach bearbeiten');
  const order = [...host.querySelectorAll('h3, .team-workspace-invite')].map(item => item.tagName === 'H3' ? item.textContent : 'form');
  expect(order).toEqual(['Schon im Team', 'Neue Person einladen', 'form']);
  await click('Zugriff geben: Bea $&');
  expect(api.changeManagedProjectAccess).toHaveBeenCalledExactlyOnceWith({ ...scope, projectId: 'second', memberId: 'bea', access: 'edit', expectedAccess: 'none' });
  expect(names()).toEqual([]);
  expect(document.activeElement?.textContent).toBe('Bea $& hat jetzt Zugriff auf dieses Projekt.');
  expect(api.inviteHostedMember).not.toHaveBeenCalled();
});

it('gives a viewer only what the role allows', async () => {
  const { api, part, click } = await mount({ teamProjectDirectory: vi.fn().mockResolvedValue(directory('edit', 'none')) });
  expect(part()!.textContent).toContain('kann danach lesen');
  await click('Zugriff geben: Vic');
  expect(api.changeManagedProjectAccess).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ memberId: 'vic', access: 'read' }));
});

it.each([
  ['everyone has access', directory('read'), second.id],
  ['it is the first project of the team', directory('none'), 'first'],
])('stays the plain invitation when %s', async (_reason, value, projectId) => {
  const { host, part } = await mount({ teamProjectDirectory: vi.fn().mockResolvedValue(value) }, { projectId });
  expect(part()).toBeNull();
  expect(host.textContent).not.toContain('Neue Person einladen');
  expect(host.querySelector('.team-workspace-invite')).toBeTruthy();
});

it.each(['CLOUD_CONFLICT', 'CLOUD_UPDATE'])('says nothing where the team server has no such list (%s)', async code => {
  const { host, part } = await mount({ teamProjectDirectory: vi.fn().mockRejectedValue(new Error(code)) });
  expect(part()).toBeNull();
  expect(host.querySelector('[role=alert]')).toBeNull();
});

it('offers another try when the list could not be read', async () => {
  const { part, names, click } = await mount({ teamProjectDirectory: vi.fn()
    .mockRejectedValueOnce(new Error('CLOUD_UNAVAILABLE')).mockResolvedValue(directory('none')) });
  expect(part()!.querySelector('[role=alert]')!.textContent).toContain('Wer schon im Team ist, ließ sich nicht laden.');
  await click('Erneut prüfen');
  expect(part()!.querySelector('[role=alert]')).toBeNull();
  expect(names()).toEqual(['Bea $&']);
});

it.each([
  ['CLOUD_UNAVAILABLE', 'nicht erreichbar'],
  ['CLOUD_CONFLICT', 'Der Stand hat sich geändert'],
  ['TEAM_MEMBER_GITHUB_MISSING', 'GitHub-Konto'],
])('claims nothing after %s and reads the current access again', async (code, text) => {
  const { api, part, names, button, click } = await mount({ changeManagedProjectAccess: vi.fn().mockRejectedValue(new Error(code)) });
  await click('Zugriff geben: Bea $&');
  expect(part()!.querySelector('[role=alert]')!.textContent).toContain(text);
  expect(part()!.textContent).not.toContain('hat jetzt Zugriff');
  expect(api.teamProjectDirectory).toHaveBeenCalledTimes(2);
  expect(names()).toEqual(['Bea $&']);
  expect(button('Zugriff geben: Bea $&').disabled).toBe(false);
});

it('does not trust an answer about someone else', async () => {
  const { part, names, click } = await mount({ changeManagedProjectAccess: vi.fn().mockResolvedValue({ projectId: 'second', memberId: 'vic', access: 'edit' }) });
  await click('Zugriff geben: Bea $&');
  expect(part()!.textContent).not.toContain('hat jetzt Zugriff');
  expect(names()).toEqual(['Bea $&']);
});

it('holds the window and the other actions until the answer is there', async () => {
  let answer = (_value: object) => {};
  const change = vi.fn(() => new Promise<object>(resolve => { answer = resolve; }));
  const { host, button, click } = await mount({ changeManagedProjectAccess: change });
  await click('Zugriff geben: Bea $&');
  expect(button('Zugriff geben: Bea $&').disabled).toBe(true);
  expect(button('Einladung erstellen').disabled).toBe(true);
  expect(button('Schließen').disabled).toBe(true);
  await act(async () => answer({ projectId: 'second', memberId: 'bea', access: 'edit' }));
  expect(change).toHaveBeenCalledOnce();
  expect(button('Schließen').disabled).toBe(false);
  expect(host.textContent).toContain('hat jetzt Zugriff');
});

it('shows the same people when managing access and moves them up afterwards', async () => {
  const members = [{ id: 'ada', displayName: 'Ada', role: 'owner' }];
  const { host, part, click } = await mount({ teamProjectMembers: vi.fn().mockResolvedValueOnce(members)
    .mockResolvedValue([...members, { id: 'bea', displayName: 'Bea $&', role: 'editor' }]),
    teamProjectDirectory: vi.fn().mockResolvedValueOnce(directory('none')).mockResolvedValue(directory('edit')) }, { mode: 'rights' });
  const list = () => host.querySelector('.team-workspace-remote-owner')!.textContent;
  expect(part()!.querySelector('h3')!.textContent).toBe('Noch ohne Zugriff');
  expect(list()).not.toContain('Bea');
  await click('Zugriff geben: Bea $&');
  expect(list()).toContain('Bea $&');
  expect(host.textContent).not.toContain('Neue Person einladen');
});

it('lets members of a team on this device into a further project', async () => {
  const row = { workspaceId: 'team', revokedAt: null, roleRevision: 0, projectAccess: null, extraCapabilities: [] };
  const hosted = { workspaceId: 'team', projectId: 'second', name: 'Team', coordinatorUrl: 'http://127.0.0.1:4567', defaultMemberAccess: 'none',
    members: [{ ...row, id: 'ada', displayName: 'Ada', role: 'owner' }, { ...row, id: 'bea', displayName: 'Bea $&', role: 'editor' },
      { ...row, id: 'cem', displayName: 'Cem', role: 'admin', projectAccess: 'edit' },
      { ...row, id: 'gone', displayName: 'Dana', role: 'editor', revokedAt: '2026-01-01T00:00:00.000Z' }] } as HostedTeamWorkspace;
  const setTeamProjectAccess = vi.fn().mockResolvedValue({ ...hosted, members: hosted.members.map(member =>
    member.id === 'bea' ? { ...member, projectAccess: 'edit' } : member) });
  const { api, names, part, click } = await mount({ ownedTeamWorkspaces: vi.fn().mockResolvedValue([{ workspaceId: 'team' }]),
    hostedTeamProject: vi.fn().mockResolvedValue(hosted), setTeamProjectAccess }, { onDevice: true });
  expect(names()).toEqual(['Bea $&']);
  await click('Zugriff geben: Bea $&');
  expect(setTeamProjectAccess).toHaveBeenCalledExactlyOnceWith({ projectId: 'second', memberId: 'bea', access: 'edit' });
  expect(api.changeManagedProjectAccess).not.toHaveBeenCalled();
  expect(names()).toEqual([]);
  expect(part()!.textContent).toContain('Bea $& hat jetzt Zugriff');
});

it.each(LANGUAGE_OPTIONS)('reads in $value', async ({ value }) => {
  const { part, host } = await mount({}, { language: value });
  const t = teamAccessText[value];
  expect(part()!.textContent).toContain(t.alreadyInTeam);
  expect(part()!.textContent).toContain(t.willEdit);
  expect(host.querySelector('.team-invite-new')!.textContent).toBe(t.inviteNew);
});
