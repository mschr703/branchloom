// @vitest-environment jsdom
import { randomBytes } from 'node:crypto';
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { AccountInvitation, Membership, PersonalAccount } from '../../src/shared/personal-account';
import { AccountActions } from '../../src/renderer/components/AccountEntry';
import { AccountHub } from '../../src/renderer/components/AccountHub';
import { accountText } from '../../src/renderer/components/account-language';
import { teamAccessText } from '../../src/renderer/components/team-access-language';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { CloudPlan } from '../../src/renderer/use-cloud-plan';

type Props = ComponentProps<typeof AccountHub>;
const t = accountText('de'), a = teamAccessText.de;
const mine: Membership = { workspaceId: 'ws-north', workspaceName: 'North Studio', memberId: 'owner-north',
  displayName: 'Alex North', role: 'owner', projects: [{ id: 'release', name: 'Spring release' }] };
const other: Membership = { workspaceId: 'ws-west', workspaceName: 'West Studio', memberId: 'viewer-west',
  displayName: 'Alex West', role: 'viewer', projects: [{ id: 'editor', name: 'Editor' }] };
const signedIn: PersonalAccount = {
  account: { id: 'alex-id', username: 'alex_1', displayName: 'Alex Doe', picture: null, revision: 3 },
  teams: [mine, other],
};
const portrait = { ...signedIn, account: { ...signedIn.account, picture: 'A'.repeat(96 * 96 * 4) } };
const local = { id: 'private', name: 'Private project', path: '/private', createdAt: '2026-01-01' };
const code = 'FAKE-CODE-FOR-TESTS';
const invite: AccountInvitation = {
  workspaceId: 'ws-new', workspaceName: 'New Studio', projectName: 'New editor', previewId: 'preview-1',
  expiresAt: new Date(Date.now() + 600_000).toISOString(), role: 'viewer',
};
const password = 'Synthetic phrase 100';
const workspace = { workspaceName: 'Updated West', projects: [{ id: 'editor', name: 'Updated editor' }],
  member: { id: other.memberId, workspaceId: other.workspaceId, role: other.role, revokedAt: null } };

function setup(target: Props['target'] = { page: 'teams' }, initial: PersonalAccount | null = signedIn,
  language: LanguagePreference = 'de') {
  const api = {
    openCommunityPage: vi.fn().mockResolvedValue(undefined),
    pendingTeamTransfers: vi.fn().mockResolvedValue([]),
    localTeamDirectory: vi.fn().mockResolvedValue([]), transferredProjects: vi.fn().mockResolvedValue([]),
    cloudAccountOrigin: vi.fn().mockResolvedValue('https://account.example'), personalAccountSupported: vi.fn().mockResolvedValue(true),
    personalAccount: vi.fn().mockResolvedValue(signedIn), inspectAccountInvitation: vi.fn().mockResolvedValue(invite),
    openMembership: vi.fn().mockResolvedValue(undefined), teamWorkspace: vi.fn().mockResolvedValue(workspace),
    teamProjectLink: vi.fn(), addProjectToTeamWorkspace: vi.fn(), previewTeamTransfer: vi.fn(), confirmTeamTransfer: vi.fn(),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const prototype = HTMLDialogElement.prototype;
  const previous = Object.getOwnPropertyDescriptors(prototype);
  prototype.showModal = function () { this.open = true; };
  prototype.close = function () { this.open = false; };
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  const actions = {
    reload: vi.fn(async () => personal), close: vi.fn(), refresh: vi.fn(), onOpen: vi.fn(), onOpenLocal: vi.fn(),
    onCreateLocal: vi.fn(), onConnected: vi.fn(), onSignedOut: vi.fn(), beforeTransfer: vi.fn(() => true),
    replace: vi.fn((next: PersonalAccount | null) => { personal = next; draw(); }),
  };
  let personal = initial;
  const connections: Props['connections'] = [];
  const context: Partial<Pick<Props, 'activeShared' | 'checked' | 'teamProjects'>> = {};
  const cloud: { plan?: CloudPlan | null } = {};
  function draw() {
    root.render(<UiLanguageContext.Provider value={language}>
      <AccountActions.Provider value={{ open: vi.fn(), personal, ...cloud }}>
        <AccountHub target={target} personal={personal} {...actions} connections={connections}
          teamProjects={[]} projects={[local]} activeId={local.id} {...context} />
      </AccountActions.Provider>
    </UiLanguageContext.Provider>);
  }
  const render = (next = personal) => act(async () => { personal = next; draw(); });
  const button = (label: string, scope: ParentNode = host) => [...scope.querySelectorAll('button')]
    .find(el => (el.getAttribute('aria-label') ?? el.textContent?.trim()) === label)!;
  const click = (element: HTMLElement | string, scope?: ParentNode) => act(async () => {
    const target = typeof element === 'string' ? button(element, scope) : element;
    expect(target, String(element)).toBeTruthy();
    expect(target.matches(':disabled')).toBe(false);
    target.click();
  });
  const field = (name: string) => host.querySelector<HTMLInputElement>('input[name="' + name + '"]')!;
  const cancel = () => act(async () => {
    const event = new Event('cancel', { cancelable: true });
    host.querySelector('dialog')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
  onTestFinished(async () => {
    await act(async () => root.unmount()); host.remove(); canvas.mockRestore(); vi.unstubAllGlobals();
    for (const name of ['showModal', 'close'] as const) {
      if (previous[name]) Object.defineProperty(prototype, name, previous[name]);
      else Reflect.deleteProperty(prototype, name);
    }
  });
  return { api, host, render, click, field, cancel, actions, button, connections, context, cloud };
}

it.each(['switch', 'reopen', 'newer change', 'current'] as const)(
  'only applies a directory refresh failure to its original management session (%s)', async mode => {
    const west = { ...other, role: 'owner' as const };
    const { host, api, click, render, button, actions } = setup({ page: 'teams' }, { ...signedIn, teams: [mine, west] });
    const teamFor = (id: string) => id === mine.workspaceId ? mine : west;
    api.teamWorkspace.mockImplementation(async (id: string) => {
      const team = teamFor(id);
      return { member: { id: team.memberId, workspaceId: id, role: 'owner', revokedAt: null }, projects: team.projects };
    });
    const create = vi.fn(async () => ({ id: 'added' }));
    Object.assign(api, {
      cloudTeamCapacity: async () => ({ projectManagement: true, seats: 4, used: 2, endsAt: '2099-01-01T00:00:00Z' }),
      teamProjectDirectory: async ({ workspaceId }: { workspaceId: string }) => ({
        workspaceId, memberId: teamFor(workspaceId).memberId, members: [], limit: 3,
        projects: teamFor(workspaceId).projects.map(p => ({ ...p, primary: true, access: [] })),
      }),
      createManagedTeamProject: create, changeManagedProjectAccess: vi.fn(),
    });
    const manage = (team: Membership) => click(t('manage'), button(team.projects[0]!.name).closest('.account-team')!);
    const add = async (name: string) => {
      await enter(host.querySelector<HTMLInputElement>('.managed-team-projects form input')!, name);
      await click(host.querySelector<HTMLButtonElement>('.managed-team-projects button[type=submit]')!);
    };
    await render();
    await manage(mine);
    let fail!: (e: Error) => void, failProfile!: (e: Error) => void;
    api.teamWorkspace.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    actions.reload.mockReturnValueOnce(new Promise((_, reject) => { failProfile = reject; }));
    await add('New project');
    expect(create).toHaveBeenCalledOnce();
    if (mode === 'switch' || mode === 'reopen') {
      await click(t('back'));
      await manage(mode === 'switch' ? west : mine);
    } else if (mode === 'newer change') {
      await add('Second project');
      expect(create).toHaveBeenCalledTimes(2);
    }
    await act(async () => { fail(new Error('Delayed response')); });
    await act(async () => { failProfile(new Error('Delayed profile')); });
    if (mode === 'current') {
      expect(host.querySelector('.team-admin')).toBeNull();
      expect(host.querySelector('[role=alert]')?.textContent).toBe(t('changed'));
    } else {
      const selected = mode === 'switch' ? west : mine;
      expect(host.querySelector('.team-admin .account-primary strong')?.textContent).toBe(selected.workspaceName);
      expect(host.querySelector('[role=alert]')).toBeNull();
    }
  });

it.each(['active', 'other member', 'legacy', 'other team', 'archive'] as const)('uses the exact confirmed project on entering management (%s)', async mode => {
  const projects = [{ id: 'one', name: 'Atlas' }, { id: 'two', name: 'Atlas' }];
  const { host, api, click, render, context } = setup({ page: 'teams' }, { ...signedIn, teams: [{ ...mine, projects }] });
  const member = { id: mine.memberId, workspaceId: mine.workspaceId, role: mine.role, revokedAt: null };
  api.teamWorkspace.mockResolvedValue({ member, projects: projects.map(p => ({ ...p, archived: mode === 'archive' && p.id === 'two' })) });
  context.activeShared = { workspaceId: mode === 'other team' ? 'different' : mine.workspaceId, projectId: 'two',
    projectName: 'Atlas', personal: mode !== 'legacy', expectedMemberId: mode === 'other member' ? 'other' : mine.memberId };
  await render();
  await click(t('manage'));
  const field = host.querySelector<HTMLSelectElement>('.team-copy-export select')!;
  expect(field.value).toBe(mode === 'active' ? 'two' : '');
  if (mode === 'archive') expect(field.querySelector('[value=two]')).toBeNull();
  expect(api.personalAccount).not.toHaveBeenCalled();
});

it('matches a local project only inside its current local owner directory', async () => {
  const { api, click, render, host } = setup({ page: 'teams' }, null);
  api.localTeamDirectory.mockResolvedValue([{ workspaceId: 'device', name: 'Local team',
    projects: [{ id: 'first', name: local.name }, { id: local.id, name: local.name }] }]);
  await render();
  await click(t('manage'));
  const field = host.querySelector<HTMLSelectElement>('.team-copy-export select')!;
  expect(field.value).toBe(local.id);
  expect(field.options[0]?.textContent).not.toBe(field.options[1]?.textContent);
  expect(api.openMembership).not.toHaveBeenCalled();
  expect(api.localTeamDirectory).toHaveBeenCalledTimes(2);
});

it('closes the old project settings on a live owner demotion even while the account directory is stale', async () => {
  const { host, api, click, render, context, connections } = setup({ page: 'teams' }, { ...signedIn, teams: [{ ...mine,
    access: { status: 'active', endsAt: new Date(Date.now() + 600000).toISOString(), used: 2, seats: 5 } }] });
  connections.push({ workspaceId: mine.workspaceId, memberId: mine.memberId, displayName: mine.displayName, role: 'owner',
    coordinatorUrl: 'https://account.example/cloud', personal: true });
  api.teamWorkspace.mockResolvedValue({ member: { id: mine.memberId, workspaceId: mine.workspaceId, role: 'owner' }, projects: mine.projects });
  await render();
  expect(host.textContent).toContain(t('seats'));
  await click(t('manage'));
  expect(host.querySelector('.team-copy-export')).toBeTruthy();
  context.checked = new Map([[mine.workspaceId, { memberId: mine.memberId, role: 'viewer' }]]);
  await render();
  expect(host.querySelector('.team-admin, .team-copy-export')).toBeNull();
  expect(host.textContent).not.toContain(t('seats'));
  expect([...host.querySelectorAll('button')].some(item => item.textContent === t('manage'))).toBe(false);
  expect(host.querySelector('[role=alert]')?.textContent).toBe(t('changed'));
});

it('does not present a legacy login for an unknown account service version', async () => {
  const { host, render, api } = setup({ page: 'login' }, null);
  api.personalAccountSupported.mockRejectedValueOnce(new Error('CLOUD_VERSION'));
  await render();
  expect(host.querySelector('[role="alert"]')!.textContent).toBe(a.versionMismatch);
  expect(host.querySelector('input[type="password"]')).toBeNull();
  expect(api.personalAccount).not.toHaveBeenCalled();
});

async function enter(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it.each(LANGUAGE_OPTIONS)('offers Cloud beta news to members without their own hosting in $value', async ({ value }) => {
  const { host, api, render, click, button } = setup({ page: 'teams' }, { ...signedIn, teams: [other] }, value);
  const labels = accountText(value);
  await render();
  const note = host.querySelector('.account-cloud-beta')!;
  expect(note.querySelector('h3')?.textContent).toBe(labels('cloudBeta'));
  expect(note.textContent).toContain(labels('cloudBenefit'));
  expect(note.textContent).toContain(labels('cloudNews'));
  expect(note.querySelectorAll('button, input, a')).toHaveLength(2);
  expect(button(labels('redeemBeta'), note)).toBeTruthy();
  expect(button(labels('discord'), note).title).toBe('https://discord.gg/cFXXkQjUV6');
  expect(button(labels('join'))).toBeTruthy();
  expect(button(labels('devices'))).toBeTruthy();
  expect(api.openCommunityPage).not.toHaveBeenCalled();
  await click(labels('discord'));
  expect(api.openCommunityPage).toHaveBeenCalledExactlyOnceWith('discord');
  expect(api.personalAccount).not.toHaveBeenCalled();
  expect(api.openMembership).not.toHaveBeenCalled();
  expect(host.querySelector('dialog')!.open).toBe(true);
});

it('keeps local hosting distinct and lets users copy the fixed link if the browser fails', async () => {
  const { host, api, render, click, button, connections } = setup({ page: 'teams' }, null);
  api.localTeamDirectory.mockResolvedValue([{ workspaceId: 'device', name: 'Local team', projects: [local] }]);
  api.openCommunityPage.mockRejectedValueOnce(new Error('private failure details'));
  await render();
  expect(button(t('manage'))).toBeTruthy();
  await click(t('discord'));
  const message = host.querySelector('.account-cloud-beta [role="alert"]')?.textContent;
  expect(message).toContain(t('discordError'));
  expect(message).toContain('https://discord.gg/cFXXkQjUV6');
  expect(message).not.toContain('private failure details');
  expect(button(t('login'))).toBeTruthy();
  connections.push({ workspaceId: 'legacy', memberId: 'legacy-owner', role: 'owner', displayName: 'Owner',
    coordinatorUrl: 'https://account.example/cloud' });
  await render();
  expect(host.querySelector('.account-cloud-beta')).toBeNull();
});

it('does not advertise a Cloud entry when the service is not configured', async () => {
  const { host, api, render, button } = setup({ page: 'teams' }, null);
  api.cloudAccountOrigin.mockResolvedValue(null);
  await render();
  expect(host.querySelector('.account-cloud-beta')).toBeNull();
  expect(button(t('redeemBeta'))).toBeFalsy();
  expect(button(t('join'))).toBeTruthy();
  expect(button(t('devices'))).toBeTruthy();
});

it.each(LANGUAGE_OPTIONS)('keeps a trial separate from an invitation until explicit confirmation in $value', async ({ value }) => {
  const { host, api, render, click, button, actions } = setup({ page:'teams' }, signedIn, value);
  const copy = accountText(value);
  const trial = 'BLB1.' + randomBytes(32).toString('base64url');
  const preview = { kind:'beta', workspaceId:'new-team', workspaceName:'Spring Studio', projectName:'Demo',
    days:30, seats:5, projectLimit:3, redeemBy:new Date(Date.now()+3600000).toISOString(), previewId:'trial-view' };
  const endsAt = new Date(Date.now()+30*86400000).toISOString();
  const result = { ...signedIn, teams:[...signedIn.teams, { ...mine, workspaceId:preview.workspaceId,
    workspaceName:preview.workspaceName, access:{ kind:'beta', status:'active', seats:5, used:1, projectLimit:3, endsAt } }] };
  await render();
  await click(copy('redeemBeta'));
  const input = host.querySelector<HTMLInputElement>('input[type="password"]')!;
  input.value = 'BLC1.' + randomBytes(32).toString('base64url');
  await click(copy('betaCheck'));
  expect(host.querySelector('[role="alert"]')!.textContent).toBe(copy('betaWrongCode'));
  expect(button(copy('join'))).toBeTruthy();
  expect(api.inspectAccountInvitation).not.toHaveBeenCalled();
  expect(input.value).toBe('');
  api.inspectAccountInvitation.mockResolvedValueOnce(preview);
  input.value = trial;
  await click(copy('betaCheck'));
  expect(input.value).toBe('');
  expect(host.textContent!.includes(trial)).toBe(false);
  expect(host.textContent).toContain(copy('betaTerms'));
  expect(host.textContent).toContain(copy('betaTermEnds'));
  expect(host.textContent).toContain(preview.workspaceName);
  expect(host.textContent).toContain(preview.projectName);
  expect(host.querySelector('time')!.dateTime).toBe(preview.redeemBy);
  expect(api.personalAccount).not.toHaveBeenCalled();
  expect(api.openCommunityPage).not.toHaveBeenCalled();
  expect(actions.replace).not.toHaveBeenCalled();
  api.personalAccount.mockRejectedValueOnce(new Error('CLOUD_UNAVAILABLE')).mockResolvedValueOnce(result);
  await click(copy('betaStart'));
  expect(host.querySelector('[role="alert"]')!.textContent).toBe(copy('betaRetry'));
  await click(copy('betaStart'));
  const expected = { action:'activateBeta', accountId:signedIn.account.id, previewId:preview.previewId, confirmed:true };
  expect(api.personalAccount.mock.calls).toEqual([[expected],[expected]]);
  expect(api.inspectAccountInvitation).toHaveBeenCalledTimes(1);
  expect(api.openMembership).not.toHaveBeenCalled();
  expect(host.textContent).toContain(copy('betaActive'));
  expect(host.textContent).toContain(mine.workspaceName);
  expect(host.textContent).toContain(other.workspaceName);
  expect(host.querySelector('time')!.dateTime).toBe(endsAt);
});

async function openBetaPreview() {
  const hub = timedDirectory(signedIn.teams);
  const { api, actions, render, click, host, personalGithub } = hub;
  const preview = { kind: 'beta', workspaceId: 'ws-spring', workspaceName: 'Spring Studio', projectName: 'Demo',
    days: 30, seats: 5, projectLimit: 3, redeemBy: endsAfter(3_600_000), previewId: 'spring-preview' };
  const trial = { ...mine, workspaceId: preview.workspaceId, workspaceName: preview.workspaceName, memberId: 'owner-spring',
    projects: [{ id: 'demo', name: preview.projectName }],
    access: { kind: 'beta', status: 'active', endsAt: endsAfter(30 * 86_400_000) } } satisfies Membership;
  const account = { ...signedIn.account, revision: signedIn.account.revision + 1 };
  const active = { account, teams: [...signedIn.teams, trial] };
  const activation = { action: 'activateBeta', accountId: account.id, previewId: preview.previewId, confirmed: true };
  await render();
  await click(t('redeemBeta'));
  api.inspectAccountInvitation.mockResolvedValueOnce(preview);
  host.querySelector<HTMLInputElement>('input[type="password"]')!.value = 'BLB1.' + randomBytes(32).toString('base64url');
  await click(t('betaCheck'));

  async function refresh(next: PersonalAccount | Error) {
    if (next instanceof Error) actions.reload.mockRejectedValueOnce(next);
    else actions.reload.mockImplementationOnce(async () => { actions.replace(next); return next; });
    await click(a.refresh);
    expect(actions.reload).toHaveBeenCalledTimes(2);
    expect(api.personalAccount).toHaveBeenCalledExactlyOnceWith(activation);
    expect(api.inspectAccountInvitation).toHaveBeenCalledOnce();
    expect(api.localTeamDirectory).toHaveBeenCalledOnce();
    expect(personalGithub).toHaveBeenCalledOnce();
    expect(actions.refresh).not.toHaveBeenCalled();
  }
  return { ...hub, preview, trial, active, activation, refresh };
}

async function lostBetaConfirmation() {
  const hub = await openBetaPreview();
  const { api, click, host, actions, button, activation } = hub;
  api.personalAccount.mockRejectedValueOnce(new Error('CLOUD_UNAVAILABLE'));
  const start = button(t('betaStart'));
  start.focus();
  expect(document.activeElement).toBe(start);
  await click(start);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(t('betaRetry'));
  expect(document.activeElement).toBe(host.querySelector('.account-form .account-primary[tabindex="-1"]'));
  expect(api.personalAccount).toHaveBeenCalledExactlyOnceWith(activation);
  expect(actions.reload).toHaveBeenCalledOnce();
  return hub;
}

it('focuses the trial code on entry and returns to it after an invalid or failed check', async () => {
  const { host, api, render, click, button } = setup();
  await render();
  button(t('redeemBeta')).focus();
  await click(t('redeemBeta'));
  const input = host.querySelector<HTMLInputElement>('input[type="password"]')!;
  expect(document.activeElement).toBe(input);
  api.inspectAccountInvitation.mockRejectedValueOnce(new Error('CLOUD_UNAVAILABLE'))
    .mockRejectedValueOnce(new Error('CLOUD_LIMIT'));
  for (const [prefix, issue, checks] of [
    ['BLC1.', 'betaWrongCode', 0], ['BLB1.', 'betaCheckFailed', 1], ['BLB1.', 'betaLimit', 2],
  ] as const) {
    input.value = prefix + randomBytes(32).toString('base64url');
    button(t('betaCheck')).focus();
    await click(t('betaCheck'));
    const alert = host.querySelector('[role="alert"]')!;
    expect(alert.textContent).toBe(t(issue));
    expect(alert.id).toBeTruthy();
    expect(input.getAttribute('aria-describedby')?.split(/\s+/)).toContain(alert.id);
    expect(input.getAttribute('aria-invalid') === 'true').toBe(issue === 'betaWrongCode');
    expect(api.inspectAccountInvitation).toHaveBeenCalledTimes(checks);
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
  }
  expect(api.personalAccount).not.toHaveBeenCalled();
});

it('focuses the trial summary before confirmation and the empty field when changing codes', async () => {
  const { host, api, click, button } = await openBetaPreview();
  const summary = host.querySelector<HTMLElement>('.account-form .account-primary')!;
  expect(summary.getAttribute('tabindex')).toBe('-1');
  expect(summary.matches('button, [role="button"], a[href]')).toBe(false);
  expect(document.activeElement).toBe(summary);
  button(a.changeCode).focus();
  await click(a.changeCode);
  const input = host.querySelector<HTMLInputElement>('input[type="password"]')!;
  expect(input.value).toBe('');
  expect(document.activeElement).toBe(input);
  expect(api.personalAccount).not.toHaveBeenCalled();
});

it.each(['preview', 'failure'])('keeps focus in the header when a pending trial check finishes with %s', async mode => {
  const { host, api, click, button, preview } = await openBetaPreview();
  await click(a.changeCode);
  const check = Promise.withResolvers<typeof preview>();
  api.inspectAccountInvitation.mockReturnValueOnce(check.promise);
  host.querySelector<HTMLInputElement>('input[type="password"]')!.value = 'BLB1.' + randomBytes(32).toString('base64url');
  button(t('betaCheck')).focus();
  await click(t('betaCheck'));
  const back = button(t('back'));
  back.focus();
  await act(async () => {
    if (mode === 'preview') check.resolve(preview);
    else check.reject(new Error('CLOUD_UNAVAILABLE'));
  });
  expect(host.textContent).toContain(t(mode === 'preview' ? 'betaTerms' : 'betaCheckFailed'));
  expect(document.activeElement).toBe(back);
  expect(api.personalAccount).not.toHaveBeenCalled();
});

it.each(['start', 'header'])('moves focus only when the focused trial action expires (%s)', async mode => {
  const { host, api, button, advance, preview } = await openBetaPreview();
  const back = button(t('back'));
  const target = mode === 'start' ? button(t('betaStart')) : back;
  target.focus();
  expect(document.activeElement).toBe(target);
  await advance(Date.parse(preview.redeemBy) - Date.now());
  expect(host.textContent).toContain(t('betaExpired'));
  expect(document.activeElement).toBe(mode === 'start' ? button(a.changeCode) : back);
  expect(api.personalAccount).not.toHaveBeenCalled();
});

it.each(['timer', 'delayed click'])('prevents starting an open trial at the redemption deadline (%s)', async mode => {
  const { host, api, button, click, advance, preview } = await openBetaPreview();
  const deadline = Date.parse(preview.redeemBy);
  await advance(deadline - Date.now() - 1);
  expect(button(t('betaStart')).matches(':disabled')).toBe(false);
  expect(host.textContent).not.toContain(t('betaExpired'));
  if (mode === 'timer') await advance(1);
  else {
    // A suspended window may receive a click before the timeout runs.
    vi.setSystemTime(deadline + 1);
    await click(t('betaStart'));
  }
  expect(button(t('betaStart'))).toBeFalsy();
  expect(host.textContent).toContain(t('betaExpired'));
  await click(a.changeCode);
  expect(host.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe('');
  expect(host.textContent).not.toContain(t('betaExpired'));
  expect(api.personalAccount).not.toHaveBeenCalled();
  expect(api.inspectAccountInvitation).toHaveBeenCalledOnce();
});

it('can still confirm a timely activation after the redemption deadline without redeeming again', async () => {
  const { host, button, advance, preview, refresh, active, trial } = await lostBetaConfirmation();
  await advance(Date.parse(preview.redeemBy) - Date.now());
  expect(button(t('betaStart'))).toBeFalsy();
  expect(host.textContent).toContain(t('betaExpired'));
  await refresh(active);
  expect(host.querySelector('[role="status"]')?.textContent).toBe(t('betaActive'));
  expect(host.querySelector('.account-directory')?.textContent).toContain(trial.workspaceName);
  expect(host.querySelector('time')?.dateTime).toBe(trial.access.endsAt);
});

it.each(['expired', 'other workspace', 'other account'])(
  'requires an account refresh before accepting a mismatched activation reply (%s)', async mode => {
    const { host, api, actions, click, refresh, active, trial } = await openBetaPreview();
    const account = mode === 'other account' ? { ...active.account, id: 'second-id' } : active.account;
    const team: Membership = { ...trial };
    if (mode === 'expired') team.access = { ...trial.access, endsAt: endsAfter(0) };
    if (mode === 'other workspace') team.workspaceId = 'another-workspace';
    api.personalAccount.mockResolvedValueOnce({ account, teams: [...signedIn.teams, team] });
    await click(t('betaStart'));
    expect(actions.replace).not.toHaveBeenCalled();
    expect(actions.reload).toHaveBeenCalledOnce();
    expect(host.textContent).not.toContain(t('betaActive'));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(t('betaUnconfirmed'));
    await refresh(active);
    expect(host.querySelector('[role="status"]')?.textContent).toBe(t('betaActive'));
    expect(host.querySelector('.account-directory')?.textContent).toContain(trial.workspaceName);
  });

it('confirms a lost activation from the refreshed account and shows the active trial in the directory', async () => {
  const { host, api, refresh, active, trial } = await lostBetaConfirmation();
  expect(api.transferredProjects).toHaveBeenCalledOnce();
  await refresh(active);
  // Returning to the directory remounts its local backup list.
  expect(api.transferredProjects).toHaveBeenCalledTimes(2);
  expect(host.querySelector('h2')?.textContent).toBe(t('profileTeams'));
  expect(host.querySelector('[role="status"]')?.textContent).toBe(t('betaActive'));
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.querySelector('.account-directory')?.textContent).toContain(trial.workspaceName);
  expect(host.querySelector('time')?.dateTime).toBe(trial.access.endsAt);
});

it.each(['activation', 'refresh'])('discards the trial notice from %s across account switches', async source => {
  const { host, api, click, render, refresh, active, activation } =
    source === 'refresh' ? await lostBetaConfirmation() : await openBetaPreview();
  if (source === 'refresh') await refresh(active);
  else {
    api.personalAccount.mockResolvedValueOnce(active);
    await click(t('betaStart'));
  }
  expect(host.querySelector('[role="status"]')?.textContent).toBe(t('betaActive'));
  await render({ ...active, account: { ...active.account, id: 'second-id', username: 'second_user' } });
  expect(host.textContent).toContain('@second_user');
  expect(host.textContent).not.toContain(t('betaActive'));
  await render(active);
  expect(host.textContent).toContain('@' + active.account.username);
  expect(host.textContent).not.toContain(t('betaActive'));
  expect(api.personalAccount).toHaveBeenCalledExactlyOnceWith(activation);
  expect(api.inspectAccountInvitation).toHaveBeenCalledOnce();
});

it.each(['missing team', 'new membership', 'demotion', 'live demotion', 'revoked connection', 'expiry'])(
  'clears the trial success notice when ownership or access is lost (%s)', async change => {
    const { host, api, click, render, advance, active, trial, activation, connections, context } = await openBetaPreview();
    api.personalAccount.mockResolvedValueOnce(active);
    await click(t('betaStart'));
    expect(host.querySelector('[role="status"]')?.textContent).toBe(t('betaActive'));
    if (change === 'expiry') {
      await advance(Date.parse(trial.access.endsAt) - Date.now() - 1);
      expect(host.textContent).toContain(t('betaActive'));
      await advance(1);
    } else if (change === 'live demotion' || change === 'revoked connection') {
      connections.push({ workspaceId: trial.workspaceId, memberId: trial.memberId, role: 'owner',
        displayName: trial.displayName, coordinatorUrl: 'https://account.example/cloud', personal: true });
      context.checked = new Map([[trial.workspaceId, { memberId: trial.memberId, role: 'owner' }]]);
      await render();
      expect(host.textContent).toContain(t('betaActive'));
      context.checked = new Map([[trial.workspaceId, change === 'revoked connection' ? null :
        { memberId: trial.memberId, role: 'viewer' }]]);
      await render();
    } else {
      const teams: Membership[] = [...signedIn.teams];
      if (change === 'new membership') teams.push({ ...trial, memberId: 'replacement' });
      if (change === 'demotion') teams.push({ ...trial, role: 'admin' });
      await render({ ...active, teams });
    }
    expect(host.textContent).not.toContain(t('betaActive'));
    expect(api.personalAccount).toHaveBeenCalledExactlyOnceWith(activation);
  });

it.each(['same name', 'admin', 'regular access', 'expired', 'absent', 'offline'])(
  'keeps the original trial available when a refresh cannot confirm activation (%s)', async mode => {
    const { host, button, click, api, refresh, active, trial, preview, activation } = await lostBetaConfirmation();
    const team: Membership = { ...trial };
    if (mode === 'same name') team.workspaceId = 'another-workspace';
    if (mode === 'admin') team.role = 'admin';
    if (mode === 'regular access') team.access = { status: 'active', endsAt: trial.access.endsAt };
    if (mode === 'expired') team.access = { ...trial.access, endsAt: endsAfter(0) };
    const teams = mode === 'absent' ? signedIn.teams : [...signedIn.teams, team];
    await refresh(mode === 'offline' ? new Error('offline') : { account: active.account, teams });
    expect(api.transferredProjects).toHaveBeenCalledOnce();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(t(mode === 'offline' ? 'betaRetry' : 'betaUnconfirmed'));
    expect(host.textContent).not.toContain(t('betaActive'));
    expect(host.textContent).toContain(preview.workspaceName);
    expect(host.querySelector('time')?.dateTime).toBe(preview.redeemBy);
    expect(button(t('betaStart')).matches(':disabled')).toBe(false);
    if (mode === 'absent') {
      api.personalAccount.mockResolvedValueOnce(active);
      await click(t('betaStart'));
      expect(api.personalAccount.mock.calls).toEqual([[activation], [activation]]);
      expect(api.inspectAccountInvitation).toHaveBeenCalledOnce();
      expect(host.textContent).toContain(t('betaActive'));
    }
  });

it('forgets a pending activation when the user chooses another code', async () => {
  const { host, click, button, preview, api } = await lostBetaConfirmation();
  await click(a.changeCode);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).not.toContain(preview.workspaceName);
  const input = host.querySelector<HTMLInputElement>('input[type="password"]')!;
  expect(input.value).toBe('');
  expect(button(a.refresh)).toBeFalsy();
  api.inspectAccountInvitation.mockResolvedValueOnce({ ...preview, workspaceId: 'ws-autumn',
    workspaceName: 'Autumn Studio', previewId: 'autumn-preview' });
  input.value = 'BLB1.' + randomBytes(32).toString('base64url');
  await click(t('betaCheck'));
  expect(host.textContent).toContain('Autumn Studio');
  expect(host.textContent).not.toContain(t('betaActive'));
  expect(api.personalAccount).toHaveBeenCalledOnce();
});

it('does not confirm the same trial workspace for a different account returned by refresh', async () => {
  const { host, actions, click, active } = await lostBetaConfirmation();
  const second = { ...active, account: { ...active.account, id: 'second-id', username: 'second_user' } };
  actions.reload.mockImplementationOnce(async () => { actions.replace(second); return second; });
  await click(a.refresh);
  expect(host.textContent).toContain('@second_user');
  expect(host.textContent).not.toContain(t('betaActive'));
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('ignores a late confirmation from the previous account after a switch', async () => {
  const { host, actions, click, render, active } = await lostBetaConfirmation();
  let finish!: (account: PersonalAccount) => void;
  actions.reload.mockReturnValueOnce(new Promise<PersonalAccount>(resolve => { finish = resolve; }));
  await click(a.refresh);
  await render({ account: { ...signedIn.account, id: 'second-id', username: 'second_user' }, teams: [] });
  await act(async () => { finish(active); });
  expect(host.textContent).toContain('@second_user');
  expect(host.textContent).not.toContain(t('betaActive'));
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('requires a personal sign-in before entering a trial code and rejects an invitation-shaped reply', async () => {
  const { host, api, render, click, field, button } = setup({ page:'teams' }, null);
  await render();
  await click(t('redeemBeta'));
  expect(host.textContent).toContain(t('betaSignIn'));
  expect(host.querySelector('input')).toBeNull();
  await click(t('login'));
  field('username').value = 'alex_1';
  field('password').value = password;
  await click(a.login);
  expect(host.textContent).toContain(t('betaPurpose'));
  const input = host.querySelector<HTMLInputElement>('input[type="password"]')!;
  input.value = 'BLB1.' + randomBytes(32).toString('base64url');
  await click(t('betaCheck'));
  expect(host.querySelector('[role="alert"]')!.textContent).toBe(t('betaUnavailable'));
  expect(button(t('betaStart'))).toBeFalsy();
  expect(api.personalAccount).toHaveBeenCalledTimes(1);
});

it.each(LANGUAGE_OPTIONS)('distinguishes owned teams and other memberships without opening a session in $value', async ({ value }) => {
  const { host, render, api, button } = setup({ page: 'teams' }, signedIn, value);
  const labels = accountText(value);
  await render();
  expect(host.querySelector('.account-cloud-beta')).toBeNull();
  expect(host.querySelector('dialog')!.open).toBe(true);
  expect(host.querySelector('h2')!.textContent).toBe(labels('profileTeams'));
  expect(host.textContent).toContain('@alex_1');
  expect(button(labels('login'))).toBeUndefined();
  const owned = button('Spring release').closest('section')!;
  const joined = button('Editor').closest('section')!;
  expect(owned.querySelector('h3')!.textContent).toBe(labels('ownedTeams'));
  expect(joined.querySelector('h3')!.textContent).toBe(labels('other'));
  expect(joined.textContent).toContain(teamAccessText[value].viewer);
  expect(button(labels('add'), joined)).toBeUndefined();
  expect(api.openMembership).not.toHaveBeenCalled();
  expect(api.personalAccount).not.toHaveBeenCalled();
});

it('signs in after a failed attempt without echoing credentials or retaining the password', async () => {
  const { host, api, actions, field, render, click } = setup({ page: 'teams' }, null);
  api.personalAccount.mockRejectedValueOnce(new Error('CLOUD_INVALID ' + password));
  await render();
  await click(t('login'));
  expect(host.textContent).toContain('https://account.example');
  const secret = field('password');
  field('username').value = 'alex_1';
  secret.value = password;
  await click(a.login);
  expect(host.querySelector('[role="alert"]')!.textContent).toBe(a.loginFailed);
  expect(host.textContent).not.toContain(password);
  expect(secret.value).toBe('');
  expect(actions.replace).not.toHaveBeenCalled();
  secret.value = password;
  await click(a.login);
  expect(api.personalAccount).toHaveBeenLastCalledWith({ action: 'login', username: 'alex_1', password });
  expect(secret.value).toBe('');
  expect(actions.replace).toHaveBeenCalledExactlyOnceWith(signedIn);
  expect(host.textContent).toContain('@alex_1');
  expect(api.openMembership).not.toHaveBeenCalled();
});

it('registers a personal profile without a team code only after checking password confirmation and name', async () => {
  const { host, api, field, render, click } = setup({ page: 'login' }, null);
  await render();
  await click(t('register'));
  field('username').value = 'alex_1';
  field('password').value = password;
  field('confirmPassword').value = password + '!';
  await click(t('register'));
  expect(host.textContent).toContain(a.mismatch);
  field('confirmPassword').value = password;
  field('displayName').value = '   ';
  await click(t('register'));
  expect(api.personalAccount).not.toHaveBeenCalled();
  field('displayName').value = ' Alex Doe ';
  await click(t('register'));
  expect(api.personalAccount).toHaveBeenCalledExactlyOnceWith({
    action: 'register', username: 'alex_1', displayName: 'Alex Doe', password,
  });
  expect(api.inspectAccountInvitation).not.toHaveBeenCalled();
  expect(host.textContent).toContain('@alex_1');
});

it('distinguishes the local folder and restricts an interrupted transfer to its original owner', async () => {
  const extra = { ...mine, workspaceId: 'ws-south', workspaceName: 'South Studio', memberId: 'new-id' };
  const { host, api, render } = setup({ page: 'share', projectId: local.id }, { ...signedIn, teams: [mine, extra] });
  api.pendingTeamTransfers.mockResolvedValue([{ projectId: local.id, workspaceId: mine.workspaceId, expectedMemberId: mine.memberId }]);
  await render();
  expect(host.textContent).toContain(local.path);
  expect(host.textContent).toContain(t('pending'));
  expect(host.textContent).toContain(mine.workspaceName);
  expect(host.textContent).not.toContain(extra.workspaceName);
  expect(host.textContent).not.toContain(t('localTeam'));
});

it('returns from sign-in to the pending role preview without joining or showing the invite code', async () => {
  const { host, api, field, render, click, cancel, actions } = setup({ page: 'join', code }, null);
  await render();
  expect(api.inspectAccountInvitation).not.toHaveBeenCalled();
  expect(host.textContent).toContain(t('inviteSignIn'));
  await click(t('register'));
  expect(host.textContent).toContain(t('inviteSignIn'));
  await click(t('login'));
  field('username').value = 'alex_1';
  field('password').value = password;
  await click(a.login);
  expect(host.textContent).not.toContain(t('inviteSignIn'));
  expect(api.inspectAccountInvitation).toHaveBeenCalledExactlyOnceWith('alex-id', code);
  expect(host.textContent).toContain(invite.workspaceName);
  expect(host.textContent).toContain(a.viewerHint);
  expect(host.textContent).not.toContain(code);
  await cancel();
  expect(actions.close).toHaveBeenCalledOnce();
  expect(api.personalAccount).toHaveBeenCalledTimes(1);
});

it('keeps a dismissed invitation closed after refresh and a later sign-in', async () => {
  const { host, api, field, render, click } = setup({ page: 'join', code }, null);
  await render();
  expect(field('username')).toBeTruthy();
  await click(t('back'));
  expect(host.querySelector('h2')?.textContent).toBe(t('profileTeams'));
  expect(field('username')).toBeNull();
  await click(a.refresh);
  expect(host.querySelector('h2')?.textContent).toBe(t('profileTeams'));
  expect(field('username')).toBeNull();
  await click(t('login'));
  expect(host.textContent).not.toContain(t('inviteSignIn'));
  field('username').value = signedIn.account.username;
  field('password').value = password;
  await click(a.login);
  expect(host.querySelector('.account-directory')?.textContent).toContain('@alex_1');
  expect(api.inspectAccountInvitation).not.toHaveBeenCalled();
});

it.each([
  ['an account code', 'BLC1.' + randomBytes(32).toString('base64url'), true],
  ['the code of a self-hosted server', 'BL1.' + randomBytes(32).toString('base64url'), false],
])('takes %s from the beta form on to joining', async (_, typed, carried) => {
  const { api, host, render, click } = setup();
  await render();
  await click(t('redeemBeta'));
  const input = host.querySelector<HTMLInputElement>('input[type="password"]')!;
  input.value = typed;
  await click(t('betaCheck'));
  expect(api.inspectAccountInvitation).not.toHaveBeenCalled();
  expect(host.innerHTML).not.toContain(typed);
  await click(t('join'));
  expect(host.innerHTML).not.toContain(typed);
  if (carried) {
    expect(api.inspectAccountInvitation).toHaveBeenCalledExactlyOnceWith('alex-id', typed);
    expect(host.querySelector('.team-code-summary')!.textContent).toContain(invite.projectName);
  } else {
    expect(api.inspectAccountInvitation).not.toHaveBeenCalled();
    expect(host.querySelector('.team-code-field input')).toBeTruthy();
  }
  expect(api.personalAccount).not.toHaveBeenCalled();
});

async function pasteCode(input: HTMLInputElement, text: string) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } });
  await act(async () => { input.dispatchEvent(event); });
  // jsdom does not insert clipboard text when the field lets the browser handle a paste.
  if (!event.defaultPrevented) await enter(input, text);
}

it.each([['LF', '\n'], ['CRLF', '\r\n']] as const)(
  'checks a pasted project invitation in the trial form only after choosing to join (%s)', async (_, newline) => {
    const { api, host, render, click } = setup();
    await render();
    await click(t('redeemBeta'));
    const input = host.querySelector<HTMLInputElement>('.account-form input[type="password"]')!;
    await pasteCode(input, 'https://account.example/cloud/join' + newline + '0123456789abcdef');
    await click(t('betaCheck'));
    expect(input.value).toBe('');
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(t('betaWrongCode'));
    expect(api.inspectAccountInvitation).not.toHaveBeenCalled();
    await click(t('join'));
    expect(api.inspectAccountInvitation).toHaveBeenCalledExactlyOnceWith(signedIn.account.id, '0123-4567-89AB-CDEF');
    expect(host.querySelector('.team-code-summary')?.textContent).toContain(invite.projectName);
    expect(api.personalAccount).not.toHaveBeenCalled();
  });

it.each([
  ['another origin', 'https://account.example.invalid/cloud/join\n0123456789abcdef'],
  ['an extra line', 'https://account.example/cloud/join\n0123456789abcdef\nextra'],
] as const)('does not forward a pasted invitation with %s from the trial form', async (_, text) => {
  const { api, host, render, click, button } = setup();
  await render();
  await click(t('redeemBeta'));
  await pasteCode(host.querySelector<HTMLInputElement>('.account-form input[type="password"]')!, text);
  await click(t('betaCheck'));
  expect(button(t('join'))).toBeFalsy();
  expect(button(t('betaStart'))).toBeFalsy();
  expect(api.inspectAccountInvitation).not.toHaveBeenCalled();
  expect(api.personalAccount).not.toHaveBeenCalled();
});

it.each([['paste', true], ['type', true], ['paste', false]] as const)(
  'offers the trial form for a trial code in the join field without forwarding it (%s, signed in %s)', async (mode, loggedIn) => {
    const { api, host, render, click, button } = setup({ page: 'join' }, loggedIn ? signedIn : null);
    const inspectTeamInviteCode = vi.fn(), previewCloudInvitation = vi.fn();
    Object.assign(api, { inspectTeamInviteCode, previewCloudInvitation });
    await render();
    const input = host.querySelector<HTMLInputElement>('.team-code-field input')!;
    const trial = 'BLB1.' + randomBytes(32).toString('base64url');
    if (mode === 'paste') await pasteCode(input, trial);
    else await enter(input, trial);
    expect(host.textContent).toContain(t('betaPurpose'));
    expect(host.querySelector('h2')?.textContent).toBe(t('join'));
    expect(button(t('betaCheck'))).toBeFalsy();
    expect(host.innerHTML).not.toContain(trial);
    await click(t('redeemBeta'));
    expect(host.querySelector('.team-code-field')).toBeNull();
    if (loggedIn) {
      expect(host.querySelector<HTMLInputElement>('.account-form input[type="password"]')?.value).toBe('');
      expect(button(t('betaCheck'))).toBeTruthy();
    } else {
      expect(host.textContent).toContain(t('betaSignIn'));
      expect(button(t('login'))).toBeTruthy();
      expect(host.querySelector('input')).toBeNull();
    }
    expect(inspectTeamInviteCode).not.toHaveBeenCalled();
    expect(previewCloudInvitation).not.toHaveBeenCalled();
    expect(api.inspectAccountInvitation).not.toHaveBeenCalled();
    expect(api.personalAccount).not.toHaveBeenCalled();
  });

it.each([
  ['viewer', a.viewer, false], ['editor', a.member, true], ['developer', a.developer, false],
  ['admin', a.admin, true], ['owner', a.owner, false],
] as const)('shows the %s invitation and shares a photo only by explicit opt-in', async (role, label, sharePicture) => {
  const { api, render, host, click } = setup({ page: 'join', code }, portrait);
  api.inspectAccountInvitation.mockResolvedValueOnce({ ...invite, role });
  await render();
  const summary = host.querySelector('.team-code-summary')!;
  expect(summary.textContent).toContain(invite.workspaceName);
  expect(summary.textContent).toContain(invite.projectName);
  expect(summary.textContent).toContain(label);
  expect(summary.querySelector('time')!.dateTime).toBe(invite.expiresAt);
  const consent = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  expect(consent.checked).toBe(false);
  if (sharePicture) await click(consent);
  await enter(host.querySelector('form label input')!, '  Alex New  ');
  expect(api.personalAccount).not.toHaveBeenCalled();
  await click(role === 'owner' ? a.activate : t('join'));
  expect(api.personalAccount).toHaveBeenCalledExactlyOnceWith({
    action: 'accept', accountId: 'alex-id', previewId: invite.previewId, displayName: 'Alex New', sharePicture,
  });
  expect(host.textContent).toContain(a.joined);
});

it.each(LANGUAGE_OPTIONS)('separates active roles and management-only notices in $value', async ({ value }) => {
  const copy = accountText(value);
  const endsAt = new Date(Date.now() + 3600000).toISOString();
  const active = { status: 'active' as const, endsAt };
  const data: PersonalAccount = {
    ...signedIn, teams: [{ ...mine, access: { ...active, used: 2, seats: 5, projectLimit: 3 } }, { ...other, access: active }],
    inactiveOwnedTeams: [
      { workspaceId: 'ws-south', workspaceName: 'South Studio', status: 'expired', endsAt: '2021-02-01T10:00:00.000Z' },
      { workspaceId: 'ws-east', workspaceName: 'East Studio', status: 'suspended', endsAt },
    ],
  };
  const { host, render } = setup({ page: 'teams' }, data, value);
  await render();
  const rows = [...host.querySelectorAll('.account-team')];
  expect(rows).toHaveLength(4);
  expect(rows[0]!.textContent).toContain(copy('seats') + ' 3/5');
  expect(rows[0]!.textContent).toContain(copy('projectSlots') + ' 1/3');
  expect(rows[1]!.textContent).not.toContain(copy('seats'));
  expect(rows[1]!.textContent).toContain(teamAccessText[value].viewer);
  for (const [i, key] of (['accessUntil', 'viaTeam', 'accessExpired', 'accessPaused'] as const).entries()) {
    const time = rows[i]!.querySelector('time')!;
    expect(time.dateTime).toBe(i < 2 ? endsAt : data.inactiveOwnedTeams![i - 2]!.endsAt);
    expect(time.textContent).toContain(copy(key).split('{date}')[0]);
    if (i >= 2) expect(rows[i]!.querySelector('button')).toBeNull();
  }
  await render({ ...data, teams: [] });
  expect(host.textContent).toContain(copy('inactiveHelp'));
  expect(host.textContent).not.toContain(copy('empty'));
  expect(host.textContent).not.toContain(copy('cloudBeta'));
  await render({ ...signedIn, teams: [] });
  expect(host.querySelectorAll('.account-team')).toHaveLength(0);
  expect(host.textContent).not.toContain(copy('inactiveHelp'));
});

const accessStart = Date.parse('2030-01-02T09:00:00.000Z');
const endsAfter = (ms: number) => new Date(accessStart + ms).toISOString();
const ownerWithAccess = (ms = 1_000, seats = 5): Membership => ({ ...mine,
  access: { status: 'active', endsAt: endsAfter(ms), used: 2, seats, projectLimit: 3 } });

function timedDirectory(teams: Membership[] = [ownerWithAccess()]) {
  vi.useFakeTimers({ now: accessStart, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  onTestFinished(() => { vi.useRealTimers(); });
  const hub = setup({ page: 'teams' }, { ...signedIn, teams });
  const personalGithub = vi.fn().mockResolvedValue({ action: 'status', available: true, connection: null });
  Object.assign(hub.api, { personalGithub });
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  return { ...hub, advance, personalGithub };
}

it.each(['expired', 'suspended', 'renewed'] as const)(
  'hides quotas at the deadline and waits for the account to confirm %s', async status => {
    const { host, api, actions, render, advance, personalGithub } = timedDirectory();
    await render();
    let confirm!: (value: PersonalAccount) => void;
    const response = new Promise<PersonalAccount>(resolve => { confirm = resolve; });
    actions.reload.mockImplementationOnce(async () => {
      const current = await response;
      actions.replace(current);
      return current;
    });
    await advance(999);
    expect(actions.reload).toHaveBeenCalledOnce();
    expect(host.textContent).toContain(t('seats') + ' 3/5');
    expect(host.textContent).toContain(t('projectSlots') + ' 1/3');
    expect(host.querySelector('time')?.dateTime).toBe(endsAfter(1_000));

    await advance(1);
    expect(actions.reload).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain(mine.workspaceName);
    expect(host.textContent).toContain(t('accessUnknown'));
    expect(host.textContent).not.toContain(t('seats'));
    expect(host.textContent).not.toContain(t('projectSlots'));
    expect(host.textContent).not.toContain(t('inactiveOwned'));
    expect(host.querySelector('time')).toBeNull();
    expect(host.querySelector('.account-team button')).toBeNull();

    const endsAt = endsAfter(status === 'expired' ? 1_000 : 3_600_000);
    await act(async () => {
      confirm(status === 'renewed' ? { ...signedIn, teams: [ownerWithAccess(3_600_000, 8)] } :
        { ...signedIn, teams: [], inactiveOwnedTeams: [{
          workspaceId: mine.workspaceId, workspaceName: mine.workspaceName, status, endsAt,
        }] });
    });
    const time = host.querySelector('time')!;
    expect(time.dateTime).toBe(endsAt);
    expect(host.textContent).not.toContain(t('accessUnknown'));
    if (status === 'renewed') {
      expect(time.textContent).toContain(t('accessUntil').split('{date}')[0]);
      expect(host.textContent).toContain(t('seats') + ' 6/8');
      expect(host.textContent).toContain(t('projectSlots') + ' 1/3');
      expect(host.textContent).toContain(t('manage'));
    } else {
      expect(time.textContent).toContain(t(status === 'expired' ? 'accessExpired' : 'accessPaused').split('{date}')[0]);
      expect(host.querySelector('.account-team button')).toBeNull();
      expect(host.textContent).not.toContain(t('seats'));
      expect(host.textContent).not.toContain(t('projectSlots'));
    }
    await advance(5_000);
    expect(actions.reload).toHaveBeenCalledTimes(2);
    expect(api.localTeamDirectory).toHaveBeenCalledOnce();
    expect(api.transferredProjects).toHaveBeenCalledOnce();
    expect(personalGithub).toHaveBeenCalledOnce();
    expect(api.personalAccount).not.toHaveBeenCalled();
  });

it('waits past the browser timeout limit and refreshes simultaneous deadlines only once', async () => {
  const delay = 2 ** 31 + 1_000;
  const { host, render, actions, advance } = timedDirectory([
    ownerWithAccess(delay), { ...other, access: { status: 'active', endsAt: endsAfter(delay) } },
  ]);
  await render();
  await advance(2 ** 31 - 1);
  await advance(1_000);
  expect(actions.reload).toHaveBeenCalledOnce();
  expect(host.querySelectorAll('time')).toHaveLength(2);
  expect(host.textContent).toContain(t('seats') + ' 3/5');
  await advance(1);
  expect(host.querySelector('time')).toBeNull();
  expect(host.textContent).not.toContain(t('seats'));
  expect([...host.querySelectorAll('.account-team')].map(row => row.textContent)).toEqual([
    expect.stringContaining(t('accessUnknown')), expect.stringContaining(t('accessUnknown')),
  ]);
  expect(actions.reload).toHaveBeenCalledTimes(2);
});

it('checks missed deadlines on focus and leaves even later allocations unconfirmed after a failed reload', async () => {
  const { host, render, actions, advance } = timedDirectory([
    ownerWithAccess(60_000), { ...other, access: { status: 'active', endsAt: endsAfter(1_000) } },
  ]);
  await render();
  actions.reload.mockRejectedValueOnce(new Error('private failure details'));
  vi.setSystemTime(accessStart + 10_000);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(actions.reload).toHaveBeenCalledTimes(2);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(a.offline);
  expect(host.textContent).not.toContain('private failure details');
  expect(host.querySelector('time')).toBeNull();
  expect(host.textContent).not.toContain(t('seats'));
  expect(host.textContent).not.toContain(t('projectSlots'));
  expect(host.textContent).toContain(t('accessUnknown'));
  await advance(1_000);
  expect(actions.reload).toHaveBeenCalledTimes(2);
  expect(host.querySelector('.account-team button')).not.toBeNull();
  await advance(49_000);
  expect(host.querySelector('.account-team button')).toBeNull();
  expect(actions.reload).toHaveBeenCalledTimes(2);
});

it.each(['timer', 'focus'])('hides cached team actions at the offline deadline without retrying (%s)', async mode => {
  const { host, api, actions, render, advance, click } = timedDirectory();
  api.localTeamDirectory.mockResolvedValue([{ workspaceId: 'device', name: 'Local team', projects: [local] }]);
  api.teamProjectLink.mockResolvedValue({ workspaceId: 'device' });
  actions.reload.mockRejectedValue(new Error('offline'));
  await render();

  function offlineTeam() {
    const row = [...host.querySelectorAll('.account-team')].find(team => team.textContent?.includes(mine.workspaceName))!;
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(a.offline);
    expect(row.textContent).toContain(t('accessUnknown'));
    expect(row.textContent).not.toContain(t('seats'));
    expect(row.textContent).not.toContain(t('projectSlots'));
    expect(row.querySelector('time')).toBeNull();
    return row;
  }

  await advance(999);
  expect(offlineTeam().querySelectorAll('button')).toHaveLength(4);
  if (mode === 'timer') await advance(1);
  else {
    vi.setSystemTime(accessStart + 10_000);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
  }
  expect(offlineTeam().querySelector('button')).toBeNull();
  expect(actions.reload).toHaveBeenCalledOnce();
  expect(api.localTeamDirectory).toHaveBeenCalledOnce();
  await click(local.name);
  expect(actions.onOpenLocal).toHaveBeenCalledWith(local.id, 'device', true, false);
  expect(api.openMembership).not.toHaveBeenCalled();
});

it.each(['account', 'page'])('cancels the previous directory deadline on a change of %s', async change => {
  const { render, click, actions, advance } = timedDirectory();
  await render();
  if (change === 'account') await render({ account: { ...signedIn.account, id: 'second-id' }, teams: [] });
  else await click(t('edit'));
  await advance(1_000);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(actions.reload).toHaveBeenCalledOnce();
});

it('ignores a late failure after a newer account read has confirmed an extension', async () => {
  const { host, actions, click, render, advance } = timedDirectory();
  await render();
  let decline!: () => void;
  actions.reload.mockImplementationOnce(() => new Promise<PersonalAccount>((_, reject) => {
    decline = () => reject(new Error('offline'));
  }));
  await advance(1_000);
  expect(host.querySelector('time')).toBeNull();
  const renewed = { ...signedIn, teams: [ownerWithAccess(60_000, 6)] };
  actions.reload.mockImplementationOnce(async () => { actions.replace(renewed); return renewed; });
  await click(a.refresh);
  expect(host.textContent).toContain(t('seats') + ' 4/6');
  await act(async () => { decline(); });
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).toContain(t('seats') + ' 4/6');
  expect(actions.reload).toHaveBeenCalledTimes(3);
});

it('retries the local directory on the device page without fetching a cloud account', async () => {
  const { host, actions, api, click, render } = setup({ page: 'devices' }, null);
  api.localTeamDirectory.mockRejectedValueOnce(new Error('local read failed'));
  await render();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(t('localDirectoryError'));
  await click(a.refresh);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(actions.reload).not.toHaveBeenCalled();
  expect(api.localTeamDirectory).toHaveBeenCalledTimes(2);
});

it('keeps the local directory error and retry on the device page across a cloud account switch', async () => {
  const { host, api, actions, render, click } = setup({ page: 'devices' });
  api.localTeamDirectory.mockRejectedValueOnce(new Error('Local read failed'));
  await render();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(t('localDirectoryError'));
  await render({ account: { ...signedIn.account, id: 'second-id' }, teams: [] });
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(t('localDirectoryError'));
  await click(a.refresh);
  expect(api.localTeamDirectory).toHaveBeenCalledTimes(2);
  expect(actions.reload).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('does not present a cached team allocation as current when refresh failed', async () => {
  const { host, render, actions } = setup({ page: 'teams' }, { ...signedIn, teams: [{ ...mine,
    access: { status: 'active', endsAt: new Date(Date.now() + 600000).toISOString(), used: 3, seats: 5 } }] });
  actions.reload.mockRejectedValueOnce(new Error('offline'));
  await render();
  expect(host.textContent).toContain(t('accessUnknown'));
  expect(host.textContent).not.toContain(t('seats'));
  expect(host.querySelector('time')).toBeNull();
});

it('drops cached allocation after device access is lost and removes the team after account revocation', async () => {
  const { host, render, connections, context } = setup({ page: 'teams' }, { ...signedIn, teams: [{ ...mine,
    access: { status: 'active', endsAt: new Date(Date.now() + 600000).toISOString(), used: 2, seats: 5 } }] });
  connections.push({ workspaceId: mine.workspaceId, memberId: mine.memberId, displayName: mine.displayName, role: 'owner',
    coordinatorUrl: 'https://account.example/cloud', personal: true });
  await render();
  expect(host.textContent).toContain(t('seats'));
  context.checked = new Map([[mine.workspaceId, null]]);
  await render();
  expect(host.textContent).toContain(t('accessUnknown'));
  expect(host.textContent).not.toContain(t('seats'));
  await render({ ...signedIn, teams: [] });
  expect(host.textContent).not.toContain(mine.workspaceName);
  expect(host.querySelector('.account-team')).toBeNull();
});

it.each([['CLOUD_INVITE_FULL', 'inviteFull'], ['CLOUD_INVITE_MEMBER', 'inviteMember']] as const)(
  'only shows a confirmed invitation issue and safe recovery for %s', async (failure, key) => {
    const { api, render, click, host, button, actions } = setup({ page: 'join', code });
    api.inspectAccountInvitation.mockRejectedValueOnce(new Error(failure + ' ' + code));
    await render();
    expect(host.querySelector('[role="alert"]')!.textContent).toBe(t(key));
    expect(host.textContent).not.toContain(code);
    expect(button(t('join'))).toBeFalsy();
    expect(button(a.changeCode)).toBeTruthy();
    if (key === 'inviteMember') {
      await click(t('profileTeams'));
      expect(actions.reload).toHaveBeenCalledTimes(2);
      expect(host.textContent).toContain(mine.workspaceName);
    } else expect(button(a.retry)).toBeFalsy();
    expect(api.personalAccount).not.toHaveBeenCalled();
  });

it.each(LANGUAGE_OPTIONS)('explains invitation conflicts without asserting membership or exposing codes in $value', async ({ value }) => {
  const { api, render, click, host, button } = setup({ page: 'join', code }, { ...signedIn, teams: [] }, value);
  api.inspectAccountInvitation.mockRejectedValueOnce(new Error('CLOUD_CONFLICT ' + code));
  await render();
  const message = host.querySelector('[role="alert"]')?.textContent;
  expect(message).toBe(accountText(value)('inviteConflict'));
  expect(message).toContain(accountText(value)('profileTeams'));
  expect(host.textContent).not.toContain(code);
  expect(button(teamAccessText[value].changeCode)).toBeTruthy();
  await click(teamAccessText[value].retry);
  expect(host.textContent).toContain(invite.workspaceName);
  expect(api.inspectAccountInvitation).toHaveBeenCalledTimes(2);
  expect(api.personalAccount).not.toHaveBeenCalled();
});

it('keeps one actionable warning if acceptance and the new invitation preview both conflict', async () => {
  const { api, render, click, host } = setup({ page: 'join', code });
  await render();
  api.personalAccount.mockRejectedValueOnce(new Error('CLOUD_CONFLICT'));
  api.inspectAccountInvitation.mockRejectedValueOnce(new Error('CLOUD_CONFLICT'));
  await click(t('join'));
  expect([...host.querySelectorAll('[role="alert"]')].map(el => el.textContent)).toEqual([t('inviteConflict')]);
  await click(a.retry);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).toContain(invite.workspaceName);
  expect(api.personalAccount).toHaveBeenCalledTimes(1);
});

it('rechecks a failed invitation and asks again before sharing a photo with the new preview', async () => {
  const { api, render, click, host } = setup({ page: 'join', code }, portrait);
  api.personalAccount.mockRejectedValueOnce(new Error('CLOUD_CONFLICT'));
  await render();
  await click(host.querySelector('input[type="checkbox"]')!);
  api.inspectAccountInvitation.mockResolvedValueOnce({ ...invite, role: 'editor', previewId: 'refreshed' });
  await click(t('join'));
  expect(host.querySelector('[role="alert"]')!.textContent).toBe(t('inviteConflict'));
  expect(host.textContent).toContain(a.agentApproval);
  expect(api.inspectAccountInvitation).toHaveBeenCalledTimes(2);
  expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
  await click(t('join'));
  expect(api.personalAccount).toHaveBeenLastCalledWith({
    action: 'accept', accountId: 'alex-id', previewId: 'refreshed', displayName: 'Alex Doe', sharePicture: false,
  });
});

it.each(['success', 'failure'] as const)('ignores a late invitation acceptance %s after an account switch', async outcome => {
  const { api, actions, render, host, click } = setup({ page: 'join', code });
  let finish!: () => void;
  api.personalAccount.mockReturnValueOnce(new Promise<PersonalAccount>((resolve, reject) => {
    finish = outcome === 'success' ? () => resolve(signedIn) : () => reject(new Error('CLOUD_CONFLICT'));
  }));
  await render();
  await click(t('join'));
  expect(api.personalAccount).toHaveBeenCalledExactlyOnceWith({
    action: 'accept', accountId: signedIn.account.id, previewId: invite.previewId,
    displayName: signedIn.account.displayName, sharePicture: false,
  });
  await render({ account: { ...signedIn.account, id: 'max-id', username: 'max_2', displayName: 'Max' }, teams: [] });
  await act(async () => { finish(); });
  expect(actions.replace).not.toHaveBeenCalled();
  expect(host.querySelector('.account-directory')?.textContent).toContain('@max_2');
  expect(host.textContent).not.toContain(a.joined);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(api.inspectAccountInvitation).toHaveBeenCalledExactlyOnceWith(signedIn.account.id, code);
});

const joinedTeam: Membership = { workspaceId: invite.workspaceId, workspaceName: invite.workspaceName, memberId: 'viewer-new',
  displayName: 'Alex New', role: 'viewer', projects: [{ id: 'new', name: invite.projectName }] };
const joinedWorkspace = (projects: { id: string; name: string }[] = joinedTeam.projects) => ({ workspaceName: joinedTeam.workspaceName, projects,
  member: { id: joinedTeam.memberId, workspaceId: joinedTeam.workspaceId, role: joinedTeam.role, revokedAt: null } });
const joinedTarget = { workspaceId: 'ws-new', projectId: 'new', expectedMemberId: 'viewer-new', workspaceName: 'New Studio', projectName: 'New editor' };
function accepted(projects = joinedTeam.projects) {
  const hub = setup({ page: 'join', code });
  hub.api.personalAccount.mockResolvedValueOnce({ ...signedIn, teams: [...signedIn.teams, { ...joinedTeam, projects }] });
  hub.api.teamWorkspace.mockResolvedValue(joinedWorkspace(projects));
  return hub;
}

it.each([
  ['the only project', [{ id: 'new', name: invite.projectName }]],
  ['the only project, renamed since the preview', [{ id: 'new', name: 'Renamed' }]],
  ['the invited one of several projects', [{ id: 'first', name: 'Another plan' }, { id: 'new', name: invite.projectName }]],
])('opens %s right after joining', async (_, projects) => {
  const { api, actions, render, click } = accepted(projects);
  await render();
  await click(t('join'));
  expect(api.openMembership).toHaveBeenCalledExactlyOnceWith({ accountId: 'alex-id', workspaceId: 'ws-new', expectedMemberId: 'viewer-new' });
  expect(actions.onOpen).toHaveBeenCalledExactlyOnceWith({ ...joinedTarget, projectName: projects.at(-1)!.name }, false, false);
});

it('connects the new team without guessing when the invited project is not clear', async () => {
  const { api, actions, render, host, click } = accepted([{ id: 'first', name: 'Another plan' }, { id: 'second', name: 'Renamed' }]);
  await render();
  await click(t('join'));
  expect(api.openMembership).toHaveBeenCalledExactlyOnceWith({ accountId: 'alex-id', workspaceId: 'ws-new', expectedMemberId: 'viewer-new' });
  expect(actions.refresh).toHaveBeenCalled();
  expect(actions.onOpen).not.toHaveBeenCalled();
  expect(host.querySelector('.account-directory')!.textContent).toContain('New Studio');
  expect(host.textContent).toContain(a.joined);
});

it('waits for a choice when two projects match the invitation name and opens the selected ID', async () => {
  const { api, actions, render, host, click } = accepted([{ id: 'first', name: invite.projectName }, { id: 'second', name: invite.projectName }]);
  await render();
  await click(t('join'));
  expect(api.openMembership).toHaveBeenCalledExactlyOnceWith({ accountId: 'alex-id', workspaceId: 'ws-new', expectedMemberId: 'viewer-new' });
  expect(actions.onOpen).not.toHaveBeenCalled();
  const team = [...host.querySelectorAll('.account-team')].find(row => row.textContent?.includes(invite.workspaceName))!;
  const choices = team.querySelectorAll<HTMLButtonElement>('.account-project');
  expect([...choices].map(button => button.textContent)).toEqual([invite.projectName + ' · #first', invite.projectName + ' · #second']);
  await click(choices[1]!);
  expect(actions.onOpen).toHaveBeenCalledExactlyOnceWith({ ...joinedTarget, projectId: 'second' }, false, false);
});

const nextAccount: PersonalAccount = { account: { ...signedIn.account, id: 'second-id', username: 'second_user' }, teams: [] };

it('clears the join notice when the account changes before choosing between identically named projects', async () => {
  const projects = ['first', 'second'].map(id => ({ id, name: invite.projectName }));
  const { actions, render, host, click } = accepted(projects);
  await render();
  await click(t('join'));
  expect(host.textContent).toContain(a.joined);
  await render(nextAccount);
  expect(host.querySelector('.account-directory')?.textContent).toContain('@second_user');
  expect(host.textContent).not.toContain(a.joined);
  expect(actions.onOpen).not.toHaveBeenCalled();
});

it('keeps a local directory failure from a refresh after joining when the cloud account changes', async () => {
  const { api, render, host, click } = accepted(['first', 'second'].map(id => ({ id, name: invite.projectName })));
  await render();
  await click(t('join'));
  expect(host.textContent).toContain(a.joined);
  api.localTeamDirectory.mockRejectedValueOnce(new Error('Local read failed'));
  await click(a.refresh);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(t('localDirectoryError'));
  await render(nextAccount);
  expect(host.querySelector('.account-directory')?.textContent).toContain('@second_user');
  expect(host.textContent).not.toContain(a.joined);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(t('localDirectoryError'));
  await click(a.refresh);
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('clears an already visible error opening the joined project when the account changes', async () => {
  const { api, render, host, click } = accepted();
  api.teamWorkspace.mockRejectedValueOnce(new Error('CLOUD_UNAVAILABLE'));
  await render();
  await click(t('join'));
  expect(host.textContent).toContain(a.joined);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(a.offline);
  await render(nextAccount);
  expect(host.querySelector('.account-directory')?.textContent).toContain('@second_user');
  expect(host.textContent).not.toContain(a.joined);
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it.each(['CLOUD_UNAVAILABLE', "Error invoking remote method 'studio:teamWorkspace': Error: Coordinator is unavailable."])(
  'keeps the joined team and says so when its project cannot be opened yet: %s', async message => {
  const { api, actions, render, host, click } = accepted();
  let fail!: (reason: Error) => void;
  api.teamWorkspace.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
  await render();
  await click(t('join'));
  expect(host.textContent).toContain(a.joined);
  expect(host.textContent).toContain(t('opening'));
  expect(host.querySelector('.account-directory')).toBeNull();
  await act(async () => fail(new Error(message)));
  expect(actions.onOpen).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain(t('opening'));
  expect(host.textContent).toContain(a.joined);
  expect([...host.querySelectorAll('[role="alert"]')].map(el => el.textContent)).toEqual([a.offline]);
  const team = [...host.querySelectorAll<HTMLButtonElement>('.account-directory button')].find(el => el.textContent!.includes('New editor'))!;
  await click(team);
  expect(api.personalAccount).toHaveBeenCalledOnce();
  expect(actions.onOpen).toHaveBeenCalledExactlyOnceWith(joinedTarget, false, false);
});

it('opens nothing when the account changes while the joined project is opening', async () => {
  const { api, actions, render, host, click } = accepted();
  let finish!: () => void;
  api.teamWorkspace.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve(joinedWorkspace()); }));
  await render();
  await click(t('join'));
  expect(host.textContent).toContain(t('opening'));
  await render({ account: { ...signedIn.account, id: 'max-id', username: 'max_2', displayName: 'Max' }, teams: [] });
  await act(async () => finish());
  expect(actions.onOpen).not.toHaveBeenCalled();
  expect(host.querySelector('.account-directory')!.textContent).toContain('@max_2');
  expect(host.textContent).not.toContain(a.joined);
  expect(host.textContent).not.toContain(t('opening'));
});

it('ignores a failed workspace lookup for the previous account after joining', async () => {
  const { api, actions, render, host, click } = accepted();
  const lookup = Promise.withResolvers<ReturnType<typeof joinedWorkspace>>();
  api.teamWorkspace.mockReturnValueOnce(lookup.promise);
  await render();
  await click(t('join'));
  expect(api.teamWorkspace).toHaveBeenCalledExactlyOnceWith(joinedTeam.workspaceId);
  expect(host.textContent).toContain(t('opening'));
  await render(nextAccount);
  await act(async () => { lookup.reject(new Error('CLOUD_UNAVAILABLE')); });
  expect(host.querySelector('.account-directory')?.textContent).toContain('@second_user');
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).not.toContain(a.joined);
  expect(actions.onOpen).not.toHaveBeenCalled();
});

it('discards the previous team name and photo consent when the active account changes in a preview', async () => {
  const { api, render, host, click } = setup({ page: 'join', code }, portrait);
  await render();
  await enter(host.querySelector('form label input')!, 'Previous alias');
  await click(host.querySelector('input[type="checkbox"]')!);
  api.inspectAccountInvitation.mockResolvedValueOnce({ ...invite, previewId: 'preview-new' });
  await render({ account: { ...portrait.account, id: 'max-id', displayName: 'Max' }, teams: [] });
  expect(api.inspectAccountInvitation).toHaveBeenLastCalledWith('max-id', code);
  expect(host.querySelector<HTMLInputElement>('form label input')!.value).toBe('Max');
  expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
  await click(t('join'));
  expect(api.personalAccount).toHaveBeenCalledExactlyOnceWith({
    action: 'accept', accountId: 'max-id', previewId: 'preview-new', displayName: 'Max', sharePicture: false,
  });
});

it('saves a private profile first and publishes it only to the explicitly confirmed team', async () => {
  const { host, api, render, click, button } = setup();
  const updated = { ...signedIn, account: { ...signedIn.account, displayName: 'Taylor', revision: 4 } };
  api.personalAccount.mockResolvedValue(updated);
  await render();
  await click(t('edit'));
  expect(host.textContent).toContain(t('private'));
  await enter(host.querySelector('form label input')!, 'Taylor');
  await click(t('save'));
  expect(api.personalAccount).toHaveBeenCalledExactlyOnceWith({
    action: 'profile', accountId: 'alex-id', expectedRevision: 3, displayName: 'Taylor', picture: null,
  });
  await click(t('publish'), button('Editor').closest('.account-team')!);
  expect(host.textContent).toContain('Taylor');
  expect(host.textContent).toContain(other.workspaceName);
  expect(host.textContent).toContain(t('confirmPublish'));
  expect(api.personalAccount).toHaveBeenCalledTimes(1);
  await click(t('publish'));
  expect(api.personalAccount).toHaveBeenLastCalledWith({
    action: 'share', accountId: 'alex-id', expectedRevision: 4, workspaceId: other.workspaceId,
  });
  expect(host.textContent).toContain(t('published'));
});

it('replaces an unsaved private profile draft after reloading a newer revision', async () => {
  const { render, host, click, button, api } = setup();
  await render();
  await click(t('edit'));
  await enter(host.querySelector('form label input')!, 'Outdated draft');
  await render({ ...signedIn, account: { ...signedIn.account, displayName: 'Updated', revision: 4 } });
  expect(host.querySelector<HTMLInputElement>('form label input')!.value).toBe('Updated');
  expect(button(t('save')).disabled).toBe(true);
  expect(api.personalAccount).not.toHaveBeenCalled();
});

it.each([
  ['account', a.offline], ['local', t('localDirectoryError')], ['both', t('directoriesError')],
] as const)('allows retrying a failed %s directory load without exposing details', async (source, message) => {
  const { host, api, render, click, actions } = setup();
  const failure = new Error('private failure details');
  if (source !== 'local') actions.reload.mockRejectedValueOnce(failure);
  if (source !== 'account') api.localTeamDirectory.mockRejectedValueOnce(failure);
  await render();
  expect(host.querySelector('[role="alert"]')!.textContent).toBe(message);
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
  expect(host.textContent).not.toContain(failure.message);
  await click(host.querySelector('[role="alert"]')!.parentElement!.querySelector('button')!);
  expect(actions.reload).toHaveBeenCalledTimes(2);
  expect(api.localTeamDirectory).toHaveBeenCalledTimes(2);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).toContain(other.workspaceName);
});

it('drops stale local teams after a local refresh failure and keeps the confirmed Cloud allocation', async () => {
  const { host, api, render, click } = timedDirectory();
  api.localTeamDirectory.mockResolvedValueOnce([{ workspaceId: 'device', name: 'Local team', projects: [local] }])
    .mockRejectedValueOnce(new Error('local read failed'));
  await render();
  expect(host.textContent).toContain('Local team');
  expect(host.textContent).toContain(local.name);
  await click(a.refresh);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(t('localDirectoryError'));
  expect(host.textContent).not.toContain('Local team');
  expect(host.textContent).not.toContain(local.name);
  expect(host.textContent).toContain(mine.workspaceName);
  expect(host.textContent).toContain(t('seats') + ' 3/5');
  expect(host.textContent).toContain(t('projectSlots') + ' 1/3');
  expect(host.querySelector('time')?.dateTime).toBe(endsAfter(1_000));
  expect(host.textContent).not.toContain(t('accessUnknown'));
});

it('only reports an empty directory after the local listing succeeds', async () => {
  const { host, api, render, click } = setup({ page: 'teams' }, { ...signedIn, teams: [] });
  api.localTeamDirectory.mockRejectedValueOnce(new Error('local read failed'));
  await render();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(t('localDirectoryError'));
  expect(host.textContent).not.toContain(t('empty'));
  await click(a.refresh);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).toContain(t('empty'));
});

it('uses only the freshly authorized member and project names after connecting', async () => {
  const { api, actions, render, click } = setup();
  await render();
  await click('Editor');
  expect(api.openMembership).toHaveBeenCalledExactlyOnceWith({ accountId: 'alex-id',
    workspaceId: other.workspaceId, expectedMemberId: other.memberId });
  expect(api.teamWorkspace).toHaveBeenCalledExactlyOnceWith(other.workspaceId);
  expect(actions.onOpen).toHaveBeenCalledExactlyOnceWith({ workspaceId: other.workspaceId, expectedMemberId: other.memberId,
    projectId: 'editor', projectName: 'Updated editor', workspaceName: 'Updated West' }, false, false);
});

it.each([
  ['member', { member: { ...workspace.member, id: 'replacement' } }],
  ['workspace', { member: { ...workspace.member, workspaceId: 'different' } }],
  ['revocation', { member: { ...workspace.member, revokedAt: '2026-01-01' } }],
  ['archival', { projects: [{ ...workspace.projects[0], archived: true }] }],
  ['project', { projects: [] }],
] as const)('rejects stale access after a change in %s', async (_change, result) => {
  const { api, actions, render, click, host } = setup();
  api.teamWorkspace.mockResolvedValueOnce({ ...workspace, ...result });
  await render();
  await click('Editor');
  expect(actions.onOpen).not.toHaveBeenCalled();
  expect(actions.onOpenLocal).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')!.textContent).toBe(t('changed'));
});

it('reports a local project link failure even if the cloud account changed during the request', async () => {
  const { host, api, actions, render, click } = setup({ page: 'share', projectId: local.id });
  api.localTeamDirectory.mockResolvedValue([{ workspaceId: 'device', name: 'Local team', projects: mine.projects }]);
  const link = Promise.withResolvers<void>();
  api.addProjectToTeamWorkspace.mockReturnValueOnce(link.promise);
  await render();
  await click(host.querySelector('[data-workspace-id="device"]')!);
  await click(a.confirmAdd);
  expect(api.addProjectToTeamWorkspace).toHaveBeenCalledExactlyOnceWith({ projectId: local.id, workspaceId: 'device' });
  await render({ account: { ...signedIn.account, id: 'second-id' }, teams: [] });
  await act(async () => { link.reject(new Error('Local link failed')); });
  expect(host.querySelector('[role="alert"]')?.textContent?.trim()).toBeTruthy();
  expect(actions.onOpenLocal).not.toHaveBeenCalled();
});

it('cancels a transfer before any remote connection, preview or local link', async () => {
  const { render, api, click, host, actions, cancel } = setup({ page: 'share', projectId: local.id });
  actions.beforeTransfer.mockReturnValueOnce(false);
  await render();
  expect(host.textContent).not.toContain(other.workspaceName);
  await click(host.querySelector('[data-workspace-id="ws-north"]')!);
  expect(actions.beforeTransfer).toHaveBeenCalledOnce();
  expect(api.openMembership).not.toHaveBeenCalled();
  expect(api.previewTeamTransfer).not.toHaveBeenCalled();
  expect(api.addProjectToTeamWorkspace).not.toHaveBeenCalled();
  await cancel();
  expect(actions.close).toHaveBeenCalledOnce();
});

it('lets the user back out after a transfer preview fails without accepting or linking anything', async () => {
  const { render, api, click, host, actions } = setup({ page: 'share', projectId: local.id });
  api.previewTeamTransfer.mockRejectedValueOnce(new Error('CLOUD_UPDATE'));
  await render();
  await click(host.querySelector('[data-workspace-id="ws-north"]')!);
  expect(api.openMembership).toHaveBeenCalledExactlyOnceWith({
    accountId: 'alex-id', workspaceId: mine.workspaceId, expectedMemberId: mine.memberId,
  });
  expect(api.previewTeamTransfer).toHaveBeenCalledExactlyOnceWith({
    projectId: local.id, workspaceId: mine.workspaceId, expectedMemberId: mine.memberId,
  });
  expect(host.querySelector('[role="alert"]')!.textContent).toBe(t('unsupported'));
  await click(t('back'));
  expect(host.textContent).toContain(local.name);
  expect(host.querySelector('[data-workspace-id="ws-north"]')).toBeTruthy();
  expect(api.confirmTeamTransfer).not.toHaveBeenCalled();
  expect(api.addProjectToTeamWorkspace).not.toHaveBeenCalled();
  expect(actions.onOpen).not.toHaveBeenCalled();
});

it('requires confirmation before signing out, blocks cancellation during the request and clears only linked sessions', async () => {
  const { host, api, actions, render, click, connections, cancel } = setup();
  const saved = { memberId: mine.memberId, displayName: mine.displayName, role: mine.role, coordinatorUrl: 'https://account.example/cloud' };
  connections.push({ ...saved, workspaceId: mine.workspaceId, personal: true }, { ...saved, workspaceId: 'legacy' });
  let finish!: () => void;
  api.personalAccount.mockReturnValueOnce(new Promise<null>(resolve => { finish = () => resolve(null); }));
  await render();
  await click(t('logout'));
  expect(host.textContent).toContain(t('confirmLogout'));
  expect(api.personalAccount).not.toHaveBeenCalled();
  await click(t('logout'));
  await cancel();
  expect(actions.close).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(api.personalAccount).toHaveBeenCalledExactlyOnceWith({ action: 'logout', accountId: 'alex-id' });
  expect(actions.replace).toHaveBeenCalledExactlyOnceWith(null);
  expect(actions.onSignedOut).toHaveBeenCalledExactlyOnceWith([mine.workspaceId]);
  expect(actions.close).toHaveBeenCalledOnce();
});

it('never opens team administration on Back after the session check failed', async () => {
  const { render, api, click, host } = setup({ page: 'share', projectId: local.id });
  api.openMembership.mockRejectedValueOnce(Error('CLOUD_CONFLICT'));
  await render();
  await click(host.querySelector('[data-workspace-id="ws-north"]')!);
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  await click(t('back'));
  expect(host.querySelector('.team-admin')).toBeNull();
  expect(host.querySelector('.account-directory')).toBeTruthy();
});

it('requests a fresh second factor only after a challenge and keeps the sign-in form intact', async () => {
  const { host, api, actions, field, render, click } = setup({ page: 'login' }, null);
  api.personalAccount.mockRejectedValueOnce(new Error('CLOUD_MFA'));
  await render();
  expect(field('totp')).toBeNull();
  field('username').value = 'alex_1';
  const secret = field('password');
  secret.value = password;
  await click(a.login);
  expect(actions.replace).not.toHaveBeenCalled();
  expect(secret.value).toBe(password);
  const code = field('totp');
  code.value = '00023';
  await click(a.login);
  expect(api.personalAccount).toHaveBeenCalledOnce();
  code.value = '000239';
  await click(a.login);
  expect(api.personalAccount).toHaveBeenLastCalledWith({ action: 'login', username: 'alex_1', password, totp: '000239' });
  expect(code.value).toBe('');
  expect(secret.value).toBe('');
  expect(host.textContent).not.toContain(password);
  expect(actions.replace).toHaveBeenCalledWith(signedIn);
});

it('resets with explicit credentials and a recovery code without signing in automatically', async () => {
  const { host, api, actions, field, render, click } = setup({ page: 'login' }, null);
  api.personalAccount.mockRejectedValueOnce(new Error('CLOUD_MFA'));
  const personalMfa = vi.fn().mockResolvedValue({ action: 'reset' });
  Object.assign(api, { personalMfa });
  await render();
  field('username').value = 'alex_1';
  const secret = field('password');
  secret.value = password;
  await click(a.login);
  await click('Authenticator verloren?');
  expect(secret.value).toBe('');
  expect(field('password').value).toBe('');
  field('username').value = 'alex_1';
  field('password').value = password;
  const backup = field('backupCode');
  const backupCode = 'BLM1.' + 'x'.repeat(43);
  backup.value = backupCode;
  await click('Mit Ersatzcode zurücksetzen');
  expect(personalMfa).toHaveBeenCalledWith({ action: 'reset', username: 'alex_1', password, backupCode });
  expect(api.personalAccount).toHaveBeenCalledOnce();
  expect(actions.replace).not.toHaveBeenCalled();
  expect(backup.value).toBe('');
  expect(host.textContent).not.toContain(backupCode);
  expect(field('totp')).toBeNull();
  expect(field('password').value).toBe('');
});

const octo = { id: '4711', login: 'octo-tester', connectedAt: '2026-12-01T10:00:00.000Z' };

it('names the confirmed GitHub account at the profile and opens its page without another request', async () => {
  const { api, host, render, click, button } = setup();
  const personalGithub = vi.fn(async () => ({ action: 'status', available: true, connection: octo }));
  Object.assign(api, { personalGithub });
  await render();
  expect(host.querySelector('.account-directory .account-primary')?.textContent).toBe('Alex Doe@alex_1GitHub: octo-tester');
  await click('GitHub-KontoVerbunden');
  expect(host.querySelector('h2')?.textContent).toBe('GitHub-Konto');
  expect(host.querySelector('.account-github')?.textContent).toContain('octo-tester');
  expect(personalGithub).toHaveBeenCalledExactlyOnceWith({ action: 'status', accountId: 'alex-id' });
  await click('Verbindung trennen');
  await click(t('back'));
  expect(button('GitHub-KontoVerbunden')).toBeTruthy();
  expect(personalGithub.mock.calls.every(([input]: unknown[]) => (input as { action: string }).action === 'status')).toBe(true);
});

it('offers GitHub only where the service confirms accounts, and keeps a way in when its state is unknown', async () => {
  const { api, host, render, button, click } = setup();
  const personalGithub = vi.fn();
  Object.assign(api, { personalGithub });
  const row = () => [...host.querySelectorAll('.account-directory > div:nth-child(2) > button')].map(item => item.textContent);
  personalGithub.mockResolvedValue({ action: 'status', available: false, connection: null });
  await render();
  expect(row()).toEqual(['Passwort und Sitzungen']);
  personalGithub.mockResolvedValue({ action: 'status', available: true, connection: null });
  await click(a.refresh);
  expect(row()).toEqual(['Passwort und Sitzungen', 'GitHub-KontoNicht verbunden']);
  personalGithub.mockRejectedValue(new Error('CLOUD_UNAVAILABLE'));
  await render({ ...signedIn, account: { ...signedIn.account, id: 'second-id' } });
  expect(row()).toEqual(['Passwort und Sitzungen', 'GitHub-Konto']);
  await click('GitHub-Konto');
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Der GitHub-Status konnte nicht geladen werden.');
  expect(button('Erneut versuchen')).toBeTruthy();
});

it('goes straight to the GitHub page when a team asks for it, after signing in if necessary', async () => {
  const ready = async () => ({ action: 'status', available: true, connection: null });
  const known = setup({ page: 'github' });
  Object.assign(known.api, { personalGithub: vi.fn(ready) });
  await known.render();
  expect(known.host.querySelector('h2')?.textContent).toBe('GitHub-Konto');
  expect(known.button('GitHub verbinden')).toBeTruthy();
  const { api, host, field, render, click, button } = setup({ page: 'github' }, null);
  Object.assign(api, { personalGithub: vi.fn(ready) });
  await render();
  field('username').value = 'alex_1';
  field('password').value = password;
  await click(a.login);
  expect(host.querySelector('h2')?.textContent).toBe('GitHub-Konto');
  expect(button('GitHub verbinden')).toBeTruthy();
});

it('leaves the GitHub page and its code when another person signs in', async () => {
  const { api, host, render, click } = setup();
  const personalGithub = vi.fn(async ({ action }: { action: string }) => action === 'start'
    ? { action, attemptId: 'attempt', userCode: 'WDJB-MJHT', expiresAt: new Date(Date.now() + 900_000).toISOString(), interval: 5 }
    : action === 'cancel' ? { action } : { action, available: true, connection: null });
  Object.assign(api, { personalGithub });
  await render();
  await click('GitHub-KontoNicht verbunden');
  await click('GitHub verbinden');
  expect(host.textContent).toContain('WDJB-MJHT');
  await render({ ...signedIn, account: { ...signedIn.account, id: 'second-id' } });
  expect(host.textContent).not.toContain('WDJB-MJHT');
  expect(host.querySelector('h2')?.textContent).toBe(t('profileTeams'));
  expect(personalGithub).toHaveBeenCalledWith({ action: 'cancel', accountId: 'alex-id', attemptId: 'attempt' });
});

it('shows the own cloud access next to the name, but not while the account cannot be confirmed', async () => {
  const { host, actions, render, cloud, click } = setup();
  cloud.plan = { kind: 'cloud', endsAt: '2099-02-03T12:00:00.000Z' };
  await render();
  const line = () => host.querySelector('.account-directory > .account-line')!;
  expect(line().querySelector('.cloud-plan-badge')?.textContent).toBe('Cloud');
  expect(line().textContent).toContain('Cloud-Zugang bis 03.02.2099');
  cloud.plan = null;
  await render();
  expect(host.querySelector('.cloud-plan-badge')).toBeNull();
  expect(line().textContent).not.toContain('Cloud-Zugang');
  cloud.plan = { kind: 'beta', endsAt: '2099-02-03T12:00:00.000Z' };
  await render();
  expect(line().textContent).toContain('Cloud-Beta bis 03.02.2099');
  actions.reload.mockRejectedValueOnce(new Error('offline'));
  await click(a.refresh);
  expect(host.querySelector('.cloud-plan-badge')).toBeNull();
  expect(line().textContent).not.toContain('Cloud-Beta');
});
