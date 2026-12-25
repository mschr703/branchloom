// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { memberGithubMissing } from '../../src/shared/account-github';
import type { TeamProjectMember } from '../../src/main/team-remote-client';
import type { HostedTeamMember } from '../../src/main/team-local-service';
import type { LanguagePreference } from '../../src/renderer/language';
import { AccountActions } from '../../src/renderer/components/AccountEntry';
import { TeamMemberOverview, TeamMemberRoleControl } from '../../src/renderer/components/TeamWorkspaceView';
import { TeamProjectRights, type ProjectGrant } from '../../src/renderer/components/TeamProjectRights';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const right = { projectAccess: 'edit' as const, canStartAgent: false, canManageTask: false, canEditDraft: true, roleRevision: 3 };
const owner: TeamProjectMember = { ...right, id: 'owner', displayName: 'Ada', role: 'owner', canStartAgent: true, canManageTask: true };
const developer: TeamProjectMember = { ...right, id: 'dev', displayName: 'Bea', role: 'developer', canShareResult: false };
const planner: TeamProjectMember = { ...developer, id: 'plan', displayName: 'Cem', planningOnly: true };
const github = { id: '101', login: 'bea-example' };
const scope = { projectId: 'project', expectedMemberId: 'owner' };
const hostedService = { planning: true, github: true };

async function mount(api: object = {}) {
  vi.stubGlobal('studio', api);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const render = (view: ReactNode, language: LanguagePreference = 'de') => act(async () => root.render(
    <UiLanguageContext.Provider value={language}>{view}</UiLanguageContext.Provider>));
  const select = () => host.querySelector<HTMLSelectElement>('.team-member-role-control select')!;
  const button = () => host.querySelector<HTMLButtonElement>('.team-member-role-control button')!;
  const choose = (role: string) => act(async () => {
    select().value = role;
    select().dispatchEvent(new Event('change', { bubbles: true }));
  });
  const click = () => act(async () => button().click());
  return { host, render, select, button, choose, click };
}

const control = (member: TeamProjectMember, offers?: { planning: boolean; github: boolean }, onSaved = vi.fn()) =>
  <TeamMemberRoleControl member={member} workspaceId="ws" projectScope={scope} offers={offers} onSaved={onSaved} />;

it('offers planning only where the team can enforce it and says what stays closed', async () => {
  const changeTeamMemberRole = vi.fn().mockResolvedValue({ memberId: 'dev', role: 'planner', revision: 4, repeated: false });
  const { host, render, select, choose, click } = await mount({ changeTeamMemberRole });
  await render(control(developer));
  expect([...select().options].map(option => option.value)).not.toContain('planner');
  await render(control(developer, hostedService));
  expect([...select().options].find(option => option.value === 'planner')?.textContent).toBe('Nur Planung');
  await choose('planner');
  await click();
  expect(changeTeamMemberRole).not.toHaveBeenCalled();
  expect(host.textContent).toContain('Entwicklung → Nur Planung');
  expect(host.textContent).toContain('Quellcode, Code-Belege und Agentenstarts bleiben gesperrt');
  // Branchloom never removes what a person can already open on GitHub.
  expect(host.textContent).toContain('Zugriff auf GitHub-Repositories bleibt bestehen');
  await click();
  expect(changeTeamMemberRole).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'ws', projectScope: scope, memberId: 'dev',
    role: 'planner', expectedRevision: 3, mutationId: expect.any(String) });
});

it('keeps showing a planning member as such, even when the team offers the role no longer', async () => {
  const { host, render, select, button, choose, click } = await mount();
  await render(control(planner));
  expect(select().value).toBe('planner');
  expect(button().disabled).toBe(true);
  await choose('developer');
  await click();
  expect(host.textContent).toContain('Nur Planung → Entwicklung');
});

it('waits for the confirmed GitHub account before a member gets more rights for code', async () => {
  const changeTeamMemberRole = vi.fn().mockResolvedValue({ memberId: 'plan', role: 'developer', revision: 4, repeated: false });
  const { host, render, button, choose, click } = await mount({ changeTeamMemberRole });
  await render(control(planner, hostedService));
  await choose('developer');
  expect(button().disabled).toBe(true);
  expect(host.querySelector('[role=status]')?.textContent).toContain('Cem hat noch kein GitHub-Konto bestätigt');
  // Every step away from planning only needs it, also the one to a viewer.
  await choose('viewer');
  expect(button().disabled).toBe(true);
  // The list is read again every few seconds, so the choice goes on as soon as the account is there.
  await choose('developer');
  await render(control({ ...planner, github }, hostedService));
  expect(host.textContent).not.toContain('noch kein GitHub-Konto');
  expect(button().disabled).toBe(false);
  await click();
  expect(host.textContent).toContain('Zugriff auf Repositories gibst du danach');
  await click();
  expect(changeTeamMemberRole).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ role: 'developer' }));
});

it('asks for GitHub only when rights for code grow and only where the service confirms accounts', async () => {
  const { host, render, button, choose } = await mount();
  await render(control(developer, hostedService));
  await choose('viewer');
  expect(button().disabled).toBe(false);
  await choose('editor');
  expect(button().disabled).toBe(true);
  await render(control(developer, { planning: true, github: false }));
  expect(button().disabled).toBe(false);
  expect(host.textContent).not.toContain('GitHub');
});

it.each<[LanguagePreference, string]>([['de', 'bestätigtes GitHub-Konto'], ['en', 'confirmed GitHub account'],
  ['fr', 'compte GitHub confirmé'], ['zh-CN', '已确认的 GitHub 账号'], ['ru', 'подтверждённый аккаунт GitHub']])(
  'explains a refusal of the service in plain words (%s)', async (language, words) => {
    const changeTeamMemberRole = vi.fn().mockRejectedValue(
      new Error(`Error invoking remote method 'studio:changeTeamMemberRole': Error: ${memberGithubMissing}`));
    const { host, render, choose, click } = await mount({ changeTeamMemberRole });
    await render(control({ ...developer, github }, hostedService), language);
    await choose('editor');
    await click();
    await click();
    expect(host.querySelector('[role=alert]')?.textContent).toContain(words);
    expect(host.textContent).not.toContain('TEAM_MEMBER');
  });

const overview = (members: TeamProjectMember[], props: Partial<Parameters<typeof TeamMemberOverview>[0]> = {}) =>
  <TeamMemberOverview hosted={null} workspaceId="ws" projectId="project" currentMemberId="owner" projectMembers={members}
    agentAccess="owner" onRoleChanged={vi.fn()} offers={hostedService} {...props} />;
const row = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll<HTMLElement>('.team-members-list > li')].find(item => item.textContent!.includes(name))!;

it('names the role, the confirmed account and a pause in the list without offering what cannot work', async () => {
  const teamAgentSetup = vi.fn().mockResolvedValue({ kind: 'commit', commit: 'a'.repeat(40), canManage: true, revision: 1, ready: true });
  const { host, render } = await mount({ teamAgentSetup, setTeamResultSharing: vi.fn() });
  await render(overview([owner, { ...developer, github }, { ...planner, canManageTask: true },
    { ...developer, id: 'paused', displayName: 'Dora', codePaused: true }]));
  expect(row(host, 'Bea').querySelector('.team-member-role')?.textContent).toBe('Entwicklung');
  expect(row(host, 'Bea').textContent).toContain('GitHub: bea-example');
  expect(row(host, 'Bea').querySelectorAll('[role=switch]')).toHaveLength(2);
  expect(row(host, 'Cem').querySelector('.team-member-role')?.textContent).toBe('Nur Planung');
  expect(row(host, 'Cem').textContent).not.toContain('GitHub');
  expect(row(host, 'Cem').querySelector('[role=switch]')).toBeNull();
  expect(row(host, 'Dora').textContent).toContain('Codeaktionen pausieren');
  expect(row(host, 'Dora').querySelector('[role=switch]')).toBeNull();
});

it('tells a planning member what is closed instead of sending them to the owner', async () => {
  const { host, render } = await mount();
  await render(overview([owner, planner], { currentMemberId: 'plan', agentAccess: 'planning' }));
  const note = host.querySelector('.team-agent-request');
  expect(note?.textContent).toContain('Du kannst mitplanen');
  expect(note?.querySelector('button')).toBeNull();
  expect(host.textContent).not.toContain('Frag den Team-Owner nach der Freigabe');
  expect(host.querySelector('.team-people-setup')).toBeNull();
});

it('lets a paused member connect GitHub right where the pause is explained', async () => {
  const { host, render } = await mount();
  const open = vi.fn();
  const paused = { ...developer, codePaused: true as const };
  await render(<AccountActions.Provider value={{ open, personal: null }}>
    {overview([owner, paused], { currentMemberId: 'dev', agentAccess: 'paused' })}</AccountActions.Provider>);
  const note = host.querySelector('.team-agent-request')!;
  expect(note.textContent).toContain('Deine Codeaktionen pausieren');
  await act(async () => note.querySelector('button')!.click());
  expect(open).toHaveBeenCalledExactlyOnceWith({ page: 'github' });
  // Without the account window there is nothing to open, the explanation stays.
  await render(overview([owner, paused], { currentMemberId: 'dev', agentAccess: 'paused' }));
  expect(host.querySelector('.team-agent-request')?.textContent).toContain('Deine Codeaktionen pausieren');
  expect(host.querySelector('.team-agent-request button')).toBeNull();
});

it('explains a refused start right and sharing right instead of a technical code', async () => {
  const refused = () => Promise.reject(new Error(memberGithubMissing));
  const teamAgentSetup = vi.fn().mockResolvedValue({ kind: 'commit', commit: 'a'.repeat(40), canManage: true, revision: 1, ready: true });
  const { host, render } = await mount({ teamAgentSetup, setTeamAgentStart: vi.fn(refused), setTeamResultSharing: vi.fn(refused) });
  await render(overview([owner, developer]));
  for (const item of row(host, 'Bea').querySelectorAll<HTMLButtonElement>('[role=switch]')) await act(async () => item.click());
  const alerts = [...row(host, 'Bea').querySelectorAll('[role=alert]')];
  expect(alerts).toHaveLength(2);
  for (const alert of alerts) expect(alert.textContent).toContain('bestätigtes GitHub-Konto');
});

it('offers a planning member on the own host only the right that works there', async () => {
  const { host, render } = await mount();
  const member: HostedTeamMember = { id: 'plan', workspaceId: 'ws', displayName: 'Cem', role: 'developer', roleRevision: 1,
    revokedAt: null, projectAccess: null, extraCapabilities: [], planningOnly: true };
  const rights = (value: HostedTeamMember) => <TeamProjectRights member={value} defaultAccess="edit" busy={false} onAccess={vi.fn()}
    onGrant={vi.fn()} review={null} onReview={vi.fn()} />;
  await render(rights(member));
  const names = () => [...host.querySelectorAll('.team-workspace-extra-right strong')].map(item => item.textContent);
  expect(names()).toEqual(['Aufgabensteuerung']);
  expect(host.textContent).toContain('Agentenstarts bleiben gesperrt');
  await render(rights({ ...member, planningOnly: undefined }));
  expect(names()).toHaveLength(3);
});

it('shows every project right as one switch and explains it before it is given', async () => {
  const { host, render } = await mount();
  const member: HostedTeamMember = { id: 'dev', workspaceId: 'ws', displayName: 'Cem', role: 'developer', roleRevision: 4,
    revokedAt: null, projectAccess: null, extraCapabilities: ['share_result'] };
  const onGrant = vi.fn(), onReview = vi.fn();
  const show = (value: HostedTeamMember, right: ProjectGrant | null, busy = false) => render(<TeamProjectRights member={value} defaultAccess="edit" busy={busy}
    onAccess={vi.fn()} onGrant={onGrant} review={right && { memberId: 'dev', roleRevision: 4, right }} onReview={onReview} />);
  const switches = () => [...host.querySelectorAll<HTMLButtonElement>('.team-workspace-extra-right [role=switch]')];
  const press = (button: HTMLButtonElement) => act(async () => button.click());

  await show(member, null);
  expect(switches().map(item => [item.getAttribute('aria-label'), item.getAttribute('aria-checked')])).toEqual([
    ['Aufgabensteuerung: Cem', 'false'], ['Agenten starten: Cem', 'false'], ['Ergebnisweitergabe: Cem', 'true']]);
  expect(host.querySelectorAll('.team-workspace-extra-right p')).toHaveLength(0);

  // Turning on only asks. Turning off applies at once, as before.
  await press(switches()[1]!);
  expect(onReview).toHaveBeenLastCalledWith({ memberId: 'dev', roleRevision: 4, right: 'start_agent' });
  expect(onGrant).not.toHaveBeenCalled();
  await press(switches()[2]!);
  expect(onGrant).toHaveBeenCalledExactlyOnceWith('share_result', false);

  await show(member, 'start_agent');
  const [, asked] = [...host.querySelectorAll('.team-workspace-extra-right')];
  expect(asked!.querySelector('p')?.textContent).toContain('auch deinen lokalen Agenten starten');
  expect(switches()[1]!.getAttribute('aria-checked')).toBe('false');
  expect(host.querySelectorAll('.team-workspace-confirm')).toHaveLength(1);
  await press(asked!.querySelector<HTMLButtonElement>('.team-workspace-confirm button')!);
  expect(onGrant).toHaveBeenLastCalledWith('start_agent', true);
  // The switch takes the question back as well.
  await press(switches()[1]!);
  expect(onReview).toHaveBeenLastCalledWith(null);
  expect(onGrant).toHaveBeenCalledTimes(2);

  await show(member, 'start_agent', true);
  expect([...host.querySelectorAll<HTMLButtonElement>('.team-workspace-extra-right button')].every(({ disabled }) => disabled)).toBe(true);

  await show({ ...member, role: 'admin' }, null);
  expect(switches()).toHaveLength(0);
  expect([...host.querySelectorAll('.team-workspace-extra-right small')].map(({ textContent }) => textContent)).toEqual(Array(3).fill('In der Admin-Rolle enthalten.'));
});
