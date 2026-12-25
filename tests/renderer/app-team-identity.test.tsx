// @vitest-environment jsdom
import { randomBytes } from 'node:crypto';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { EndedAccount, PersonalAccount } from '../../src/shared/personal-account';

vi.mock('../../src/renderer/components/RemoteTeamBoardView', () => ({
  RemoteTeamBoardView: ({ projectId }: { projectId: string }) => <input data-board={projectId} />,
}));

const origin = 'https://teams.example.test';
const own = { workspaceId: 'ws', memberId: 'me', coordinatorUrl: origin + '/cloud' };
const profile = { memberId: 'me', displayName: 'Noa Fox', picture: null, revision: 1 };
const account: PersonalAccount = {
  account: { id: 'account-a', username: 'noa', displayName: 'Noa Fox', picture: null, revision: 1 },
  teams: [{ workspaceId: own.workspaceId, memberId: own.memberId, workspaceName: 'North', displayName: 'Noa',
    role: 'owner', projects: [{ id: 'project', name: 'Plan' }] }],
};
type Connection = typeof own & { personal?: true };
let cleanup: () => Promise<void>;
afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function setup(connections: Connection[] = [own], local = false, distribution: string | null = origin,
  initialAccount: PersonalAccount | null = null,
  initialProjects: { id: string; name: string; archived?: boolean }[] = [{ id: 'project', name: 'Plan' }],
  ended: EndedAccount | null = null) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  const api = {
    onOpenTeamInvitation: vi.fn((_open: () => void) => () => undefined),
    pendingTeamJoin: async () => null,
    previewCloudInvitation: vi.fn(),
    connectCloudAccount: vi.fn(),
    projects: async () => local ? [{ id: 'local', name: 'Local', path: '/local' }] : [],
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: () => new Promise(() => {}),
    cloudAccountOrigin: async (scope?: 'distribution') => scope === 'distribution' ? distribution : origin,
    teamConnections: async () => [...connections],
    personalAccount: vi.fn().mockResolvedValue(initialAccount),
    endedPersonalAccount: vi.fn().mockResolvedValue(ended),
    dismissEndedPersonalAccount: vi.fn().mockResolvedValue(undefined),
    openMembership: vi.fn(),
    ownedTeamWorkspaces: async () => [],
    teamWorkspace: vi.fn(async (workspaceId: string) => ({
      member: { workspaceId, id: 'me', revokedAt: null },
      projects: initialProjects,
    })),
    teamMemberProfile: vi.fn(async () => profile),
    teamProjectPresence: async () => [],
    setTeamProjectPresence: async () => [],
    agentQuestionDecisionCount: async () => 0,
    reviewInboxItems: async () => ({ items: [], hasMore: false }),
    onSessionEvent: () => () => undefined,
    onBrowserSearchShortcut: () => () => undefined,
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  await act(async () => root.render(<App />));
  return { api, host };
}

async function openProfile(host: HTMLElement, trigger = host.querySelector<HTMLButtonElement>('.account-trigger')!) {
  const prototype = HTMLDialogElement.prototype;
  const previous = Object.getOwnPropertyDescriptors(prototype);
  prototype.showModal = function () { this.open = true; };
  prototype.close = function () { this.open = false; };
  onTestFinished(() => {
    for (const name of ['showModal', 'close'] as const) {
      if (previous[name]) Object.defineProperty(prototype, name, previous[name]);
      else Reflect.deleteProperty(prototype, name);
    }
  });
  await act(async () => trigger.click());
  await act(async () => { await vi.dynamicImportSettled(); });
  return host.querySelector<HTMLDialogElement>('.account-hub[open]')!;
}

it.each(['expiry', 'switch'])('clears only the old personal board on %s even with another coordinator offline', async change => {
  const connections: Connection[] = [{ ...own, personal: true }];
  const { api, host } = await setup(connections, false, origin, account);
  expect(host.querySelector('[data-board="project"]')).toBeTruthy();
  const replacement = change === 'expiry' ? null : {
    account: { ...account.account, id: 'account-b', displayName: 'Kim Lee', username: 'kim' }, teams: [],
  };
  api.personalAccount.mockImplementationOnce(async () => {
    connections.splice(0, 1, { workspaceId: 'offline', memberId: 'peer', coordinatorUrl: 'http://100.72.33.44:4123' });
    return replacement;
  });
  api.teamWorkspace.mockRejectedValue(new Error('Coordinator is unavailable.'));
  const dialog = await openProfile(host);
  expect(dialog.textContent).toContain(replacement ? '@kim' : 'Anmelden');
  expect(dialog.textContent).not.toContain('North');
  expect(api.teamWorkspace).toHaveBeenCalledWith('offline');
  expect(host.querySelector('[data-board]')).toBeNull();
  expect(host.querySelector('.topbar-title')!.textContent).not.toContain('Plan');
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.querySelector('[data-board]')).toBeNull();
});

it('preserves the current account and its unsaved draft if the identity service is unreachable', async () => {
  const { api, host } = await setup([{ ...own, personal: true }], false, origin, account);
  const draft = host.querySelector<HTMLInputElement>('[data-board="project"]')!;
  draft.value = 'Draft';
  api.personalAccount.mockRejectedValueOnce(new Error('CLOUD_UNAVAILABLE'));
  const dialog = await openProfile(host);
  expect(dialog.querySelector('[role="alert"]')).toBeTruthy();
  expect(dialog.textContent).toContain('@noa');
  expect(host.querySelector('[data-board="project"]')).toBe(draft);
  expect(draft.value).toBe('Draft');
});

it('leaves an independent legacy connection mounted even when the expired account lists the same team', async () => {
  const { api, host } = await setup([own], false, origin, account);
  const draft = host.querySelector<HTMLInputElement>('[data-board="project"]')!;
  draft.value = 'Independent';
  api.personalAccount.mockResolvedValueOnce(null);
  const dialog = await openProfile(host);
  expect(dialog.textContent).toContain('Anmelden');
  expect(host.querySelector('[data-board="project"]')).toBe(draft);
  expect(draft.value).toBe('Independent');
});

it('keeps the active local folder through a confirmed account logout', async () => {
  const connections: Connection[] = [{ ...own, personal: true }];
  const { api, host } = await setup(connections, true, origin, account);
  const dialog = await openProfile(host);
  const signOut = () => [...dialog.querySelectorAll('button')].find(button => button.textContent === 'Abmelden')!;
  await act(async () => signOut().click());
  api.personalAccount.mockImplementationOnce(async () => { connections.length = 0; return null; });
  await act(async () => signOut().click());
  expect(api.personalAccount).toHaveBeenLastCalledWith({ action: 'logout', accountId: 'account-a' });
  expect(host.querySelector('.account-hub, .topbar-profile')).toBeNull();
  expect(host.querySelector('.project-switcher-trigger')!.textContent).toContain('Local');
  await act(async () => host.querySelector<HTMLButtonElement>('.project-switcher-trigger')!.click());
  expect(document.querySelector('.project-switcher-project[data-project-id="project"]')).toBeNull();
});

it('drops an expired personal destination when retrying a failed project share', async () => {
  const { api, host } = await setup([], true, origin, account);
  api.openMembership.mockRejectedValueOnce(new Error('CLOUD_EXPIRED'));
  const dialog = await openProfile(host);
  await act(async () => [...dialog.querySelectorAll('button')].find(button =>
    button.textContent === 'Bestehendes Projekt hinzufügen')!.click());
  expect(dialog.textContent).toContain('North');
  await act(async () => dialog.querySelector<HTMLButtonElement>('button.account-project')!.click());
  expect(api.openMembership).toHaveBeenCalledWith({ accountId: 'account-a', workspaceId: 'ws', expectedMemberId: 'me' });
  api.personalAccount.mockResolvedValueOnce(null);
  await act(async () => dialog.querySelector('[role="alert"]')!.parentElement!.querySelector('button')!.click());
  expect(dialog.querySelector('h2')!.textContent).toBe('Profil und Teams');
  expect(dialog.textContent).toContain('Anmelden');
  expect(dialog.textContent).not.toContain('North');
  expect(host.querySelector('.project-switcher-trigger')!.textContent).toContain('Local');
});

const lastOpened = 'branchloom:last-project';
const team = { ...own, personal: true as const };

it('says after an expired sign-in what happened and returns to the last project', async () => {
  localStorage.setItem(lastOpened, JSON.stringify({ workspaceId: 'ws', projectId: 'project', memberId: 'me' }));
  const connections: Connection[] = [];
  const { api, host } = await setup(connections, false, origin, null, undefined, { username: 'noa' });
  Object.assign(api, { personalAccountSupported: async () => true });
  const welcome = host.querySelector('.first-run')!;
  expect(welcome.querySelector('h2')!.textContent).toBe('Du bist vom Team abgemeldet');
  expect(welcome.querySelector('[role="status"]')!.textContent).toContain('dann öffnet sich dein letztes Projekt');
  expect(host.querySelector('.signed-out-notice')).toBeNull();

  const dialog = await openProfile(host, [...welcome.querySelectorAll('button')].find(button => button.textContent === 'Anmelden')!);
  const name = dialog.querySelector<HTMLInputElement>('input[name="username"]')!;
  const password = dialog.querySelector<HTMLInputElement>('input[name="password"]')!;
  expect(name.value).toBe('noa');
  expect(document.activeElement).toBe(password);
  password.value = 'a synthetic password';
  api.personalAccount.mockResolvedValue(account);
  api.openMembership.mockImplementation(async () => { connections.push(team); });
  await act(async () => dialog.querySelector('form')!.requestSubmit());
  expect(api.openMembership).toHaveBeenCalledWith({ accountId: 'account-a', workspaceId: 'ws', expectedMemberId: 'me' });
  expect(host.querySelector('[data-board="project"]')).toBeTruthy();
  expect(host.querySelector('.account-hub, .signed-out-notice, .first-run')).toBeNull();
});

it.each([false, true])('lands in the shared project after accepting an invitation, with local work: %s', async local => {
  const connections: Connection[] = [];
  const { api, host } = await setup(connections, local, origin, { ...account, teams: [] });
  Object.assign(api, { inspectAccountInvitation: async () => ({ workspaceId: 'ws', workspaceName: 'North', projectName: 'Plan',
    previewId: 'preview', role: 'editor', expiresAt: new Date(Date.now() + 600_000).toISOString() }),
    inspectTeamInviteCode: async () => ({ coordinatorUrl: origin }), personalAccountSupported: async () => true });
  const dialog = await openProfile(host);
  const press = (label: string) => act(async () => [...dialog.querySelectorAll('button')]
    .find(button => button.textContent!.includes(label))!.click());
  await press('Team beitreten');
  await act(async () => { await vi.dynamicImportSettled(); });
  const code = dialog.querySelector<HTMLInputElement>('.team-code-field input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(code, 'BLC1.' + randomBytes(32).toString('base64url'));
    code.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => dialog.querySelector('form')!.requestSubmit());
  api.personalAccount.mockResolvedValue(account);
  api.openMembership.mockImplementation(async () => { connections.push(team); });
  await press('Team beitreten');
  expect(api.personalAccount).toHaveBeenCalledWith(expect.objectContaining({ action: 'accept', previewId: 'preview' }));
  expect(host.querySelector('[data-board="project"]')).toBeTruthy();
  expect(host.querySelector('.account-hub, .first-run')).toBeNull();
});

it('says beside an own project that the sign-in ended and lists the team projects again after signing in', async () => {
  const connections: Connection[] = [team];
  const { api, host } = await setup(connections, true, origin, account);
  Object.assign(api, { personalAccountSupported: async () => true });
  const listed = async () => {
    await act(async () => host.querySelector<HTMLButtonElement>('.project-switcher-trigger')!.click());
    const found = document.querySelector('.project-switcher-project[data-project-id="project"]') !== null;
    await act(async () => host.querySelector<HTMLButtonElement>('.project-switcher-trigger')!.click());
    return found;
  };
  expect(await listed()).toBe(true);
  const answer = api.teamWorkspace.getMockImplementation()!;
  api.teamWorkspace.mockRejectedValue(new Error('HTTP 401'));
  api.personalAccount.mockImplementation(async () => { connections.length = 0; return null; });
  api.endedPersonalAccount.mockResolvedValue({ username: 'noa' });
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await act(async () => { await Promise.resolve(); });
  const notice = host.querySelector('.signed-out-notice')!;
  expect(notice.textContent).toContain('Du bist vom Team abgemeldet');
  expect(host.querySelector('.project-switcher-trigger')!.textContent).toContain('Local');
  expect(await listed()).toBe(false);

  const dialog = await openProfile(host, [...notice.querySelectorAll('button')].find(button => button.textContent === 'Anmelden')!);
  dialog.querySelector<HTMLInputElement>('input[name="password"]')!.value = 'a synthetic password';
  api.personalAccount.mockResolvedValue(account);
  api.teamWorkspace.mockImplementation(answer);
  api.openMembership.mockImplementation(async () => { connections.push(team); });
  await act(async () => dialog.querySelector('form')!.requestSubmit());
  expect(api.openMembership).toHaveBeenCalledExactlyOnceWith({ accountId: 'account-a', workspaceId: 'ws', expectedMemberId: 'me' });
  expect(host.querySelector('.project-switcher-trigger')!.textContent).toContain('Local');
  expect(await listed()).toBe(true);
});

it('keeps local work open beside the notice, and the notice can be put away', async () => {
  const { api, host } = await setup([], true, origin, null, undefined, { username: null });
  const notice = host.querySelector('.signed-out-notice')!;
  expect(notice.textContent).toContain('Du bist vom Team abgemeldet');
  expect(notice.textContent).not.toContain('letztes Projekt');
  expect(host.querySelector('.project-switcher-trigger')!.textContent).toContain('Local');
  await act(async () => [...notice.querySelectorAll('button')].find(button => button.textContent === 'Ausblenden')!.click());
  expect(host.querySelector('.signed-out-notice')).toBeNull();
  expect(api.dismissEndedPersonalAccount).toHaveBeenCalledOnce();
});

it.each(['ended', 'revoked'])('does not mistake a sign-in for the access to a project when it was %s', async what => {
  const connections: Connection[] = [team];
  const { api, host } = await setup(connections, false, origin, account);
  expect(host.querySelector('[data-board="project"]')).toBeTruthy();
  api.teamWorkspace.mockRejectedValue(new Error('HTTP 401'));
  if (what === 'ended') {
    api.personalAccount.mockImplementation(async () => { connections.length = 0; return null; });
    api.endedPersonalAccount.mockResolvedValue({ username: 'noa' });
  }
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await act(async () => { await Promise.resolve(); });
  expect(host.querySelector('[data-board]')).toBeNull();
  expect(host.textContent!.includes('Du hast keinen Zugang mehr zu diesem Team.')).toBe(what === 'revoked');
  // Losing access is no success, so the message does not look like one.
  if (what === 'revoked') expect(host.querySelector('.package-notice')!.getAttribute('data-tone')).toBe('plain');
  expect(host.textContent!.includes('Du bist vom Team abgemeldet')).toBe(what === 'ended');
  if (what === 'ended') return;
  // The way back stands right beside the message.
  const back = [...host.querySelectorAll<HTMLButtonElement>('.package-notice button')].find(button => button.textContent === 'Einladung einlösen')!;
  const dialog = await openProfile(host, back);
  expect(dialog.querySelector('.team-code-field input')).toBeTruthy();
});

it('does not offer an invitation when only the project was taken away', async () => {
  const { api, host } = await setup([team], false, origin, account);
  api.teamWorkspace.mockImplementation(async (workspaceId: string) => ({ member: { workspaceId, id: 'me', revokedAt: null }, projects: [] }));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await act(async () => { await Promise.resolve(); });
  expect(host.querySelector('.package-notice')!.textContent).toContain('Dieses Projekt ist nicht mehr für dich freigegeben.');
  expect(host.querySelector('.package-notice .secondary-button')).toBeNull();
});

it('starts with the project that was open last, also when it belongs to a team', async () => {
  const first = await setup([own], true);
  expect(first.host.querySelector('[data-board]')).toBeNull();
  await cleanup();
  localStorage.setItem(lastOpened, JSON.stringify({ workspaceId: 'ws', projectId: 'project', memberId: 'me' }));
  const { host } = await setup([own], true);
  expect(host.querySelector('[data-board="project"]')).toBeTruthy();
  await cleanup();
  localStorage.setItem(lastOpened, JSON.stringify({ workspaceId: 'ws', projectId: 'project', memberId: 'somebody else' }));
  const other = await setup([own], true);
  expect(other.host.querySelector('[data-board]')).toBeNull();
  expect(other.host.querySelector('.project-switcher-trigger')!.textContent).toContain('Local');
});

it('identifies the configured Cloud welcome screen without inventing a profile', async () => {
  const { host } = await setup([]);
  expect(host.querySelector('.brand-cloud')?.textContent).toBe('Cloud');
  expect(host.querySelector('.topbar-profile')).toBeNull();
});

it('keeps the standard welcome screen local when the app can accept cloud invitations', async () => {
  const { host } = await setup([], false, null);
  expect(host.querySelector('.brand-cloud, .topbar-profile')).toBeNull();
});

it('keeps an only readable archive available for explicit selection after restart', async () => {
  const { host, api } = await setup([own], false, null, null, [{ id: 'old', name: 'Plan', archived: true }]);
  expect(host.querySelector('[data-board]')).toBeNull();
  const archive = host.querySelector<HTMLButtonElement>('.shared-choice')!;
  expect(archive.textContent).toContain('Archiv');
  expect(api.teamMemberProfile).not.toHaveBeenCalled();
  await act(async () => archive.click());
  expect(host.querySelector('[data-board=old]')).not.toBeNull();
});

it('uses the same distinct names in the landing page and switcher without redirecting the chosen project on reordering', async () => {
  const projects = [{ id: '12345678-first', name: 'Plan' }, { id: '12345678-second', name: 'Plan' }];
  const { host } = await setup([own], false, null, null, projects);
  expect(host.querySelector('[data-board]')).toBeNull();
  const choices = [...host.querySelectorAll<HTMLButtonElement>('.shared-choice')];
  const labels = choices.map(item => item.querySelector('bdi')!.textContent);
  expect(new Set(labels).size).toBe(2);
  await act(async () => choices[1]!.click());
  expect(host.querySelector('.project-switcher-trigger')!.textContent).toContain(labels[1]);
  const draft = host.querySelector('[data-board="12345678-second"]');
  expect(draft).toBeTruthy();
  projects.reverse();
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.querySelector('[data-board]')).toBe(draft);
});

it.each(['multiple projects', 'one archive'])('requires an explicit choice after sign-in with %s and never silently replaces a revoked choice', async scenario => {
  const connections: typeof own[] = [];
  const { host, api } = await setup(connections, false, null);
  const projects = scenario === 'one archive' ? [{ id: 'alpha', name: 'Atlas', archived: true }]
    : [{ id: 'alpha', name: 'Atlas' }, { id: 'beta', name: 'Birke' }];
  api.connectCloudAccount.mockImplementation(async () => { connections.push(own); return own; });
  api.teamWorkspace.mockImplementation(async workspaceId => ({
    member: { workspaceId, id: 'me', revokedAt: null }, projects: [...projects],
  }));
  const click = async (selector: string) => {
    const button = document.querySelector<HTMLButtonElement>(selector);
    expect(button?.disabled, selector).toBe(false);
    await act(async () => button!.click());
    await act(async () => { await vi.dynamicImportSettled(); });
  };
  await click('.first-run-actions .secondary-button');
  await click('button[aria-label="Mit Konto anmelden"]');
  for (const [name, value] of [['username', 'demo_user'], ['password', crypto.randomUUID()]] as const) {
    const field = host.querySelector<HTMLInputElement>(`.team-workspace-code-join [name="${name}"]`)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  await click('.team-workspace-code-join button[type="submit"]');
  expect(api.connectCloudAccount).toHaveBeenCalledTimes(1);
  expect(api.teamWorkspace).toHaveBeenCalledTimes(1);
  expect(host.querySelector('.empty-intro h2')?.textContent).toBe('Freigegebene Projekte');
  expect(host.querySelector('[data-board], .topbar-profile')).toBeNull();
  if (scenario === 'one archive') {
    expect(host.querySelector('.shared-choice')?.textContent).toContain('Archiv');
    expect(api.teamMemberProfile).not.toHaveBeenCalled();
    return;
  }
  await click('.project-switcher-trigger');
  await click('.project-switcher-project[data-project-id="beta"] button');
  const draft = host.querySelector<HTMLInputElement>('[data-board="beta"]')!;
  draft.value = 'Entwurf';
  expect(host.querySelector('.topbar-title')?.textContent).toContain('Birke');
  expect(api.teamMemberProfile).toHaveBeenCalledWith({ workspaceId: 'ws', projectId: 'beta', memberId: 'me', expectedMemberId: 'me' });
  api.teamWorkspace.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.querySelector('[data-board="beta"]')).toBe(draft);
  expect(draft.value).toBe('Entwurf');
  projects.pop();
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.querySelector('[data-board], .topbar-profile')).toBeNull();
  expect(host.textContent).not.toContain('Birke');
  expect(host.querySelector('.empty-intro h2')?.textContent).toBe('Freigegebene Projekte');
  await click('.project-switcher-trigger');
  expect(document.querySelector('.project-switcher-panel')?.textContent).not.toContain('Birke');
  await click('.project-switcher-project[data-project-id="alpha"] button');
  expect(host.querySelector('[data-board="alpha"]')).not.toBeNull();
});

it('opens an empty form from an application link and preserves a draft on repeated activation', async () => {
  const readText = vi.fn();
  vi.stubGlobal('navigator', { clipboard: { readText } });
  const { host, api } = await setup([], false, null);
  const previous = HTMLDialogElement.prototype.showModal;
  const close = HTMLDialogElement.prototype.close;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  try {
    const [open] = api.onOpenTeamInvitation.mock.calls[0]!;
    await act(async () => { open(); });
    await act(async () => { await vi.dynamicImportSettled(); });
    const field = host.querySelector<HTMLInputElement>('dialog[open] .team-code-field input')!;
    expect(field.value).toBe('');
    expect(field.type).toBe('password');
    expect(field.autocomplete).toBe('off');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'ABCDE');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { open(); });
    expect(host.querySelectorAll('dialog[open]')).toHaveLength(1);
    expect(field.value).toBe('ABCDE');
    expect(field.hasAttribute('value')).toBe(false);
    expect(readText).not.toHaveBeenCalled();
    expect(api.previewCloudInvitation).not.toHaveBeenCalled();
    expect(api.connectCloudAccount).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>('dialog header button')!.click());
    expect(field.value).toBe('');
    expect(host.querySelector('dialog')).toBeNull();
    expect(host.querySelector('.first-run')).not.toBeNull();
    expect(host.querySelector('.brand-cloud')).toBeNull();
  } finally {
    HTMLDialogElement.prototype.showModal = previous;
    HTMLDialogElement.prototype.close = close;
  }
});

it('never shows the profile of a background team over a local folder', async () => {
  const { api, host } = await setup([own], true);
  expect(host.querySelector('.brand-cloud, .topbar-profile')).toBeNull();
  expect(api.teamMemberProfile).not.toHaveBeenCalled();
});

it('only labels the matching service and removes the profile when the saved membership changes', async () => {
  const connections = [{ ...own }];
  const { api, host } = await setup(connections);
  expect(host.querySelector('.brand-cloud')?.textContent).toBe('Cloud');
  expect(host.querySelector('.topbar-profile')?.textContent).toBe('NF');
  expect(api.teamMemberProfile).toHaveBeenCalledWith({ workspaceId: 'ws', projectId: 'project', memberId: 'me', expectedMemberId: 'me' });
  connections[0]!.memberId = 'other';
  await act(async () => host.querySelector<HTMLButtonElement>('.topbar button[title="Aktualisieren"]')!.click());
  expect(host.querySelector('.brand-cloud, .topbar-profile')).toBeNull();
});

it('drops the previous member’s project when the account changes during a network outage', async () => {
  const connections = [{ ...own }];
  const { api, host } = await setup(connections);
  expect(host.querySelector('[data-board="project"]')).not.toBeNull();
  connections[0] = { ...own, memberId: 'other' };
  api.teamWorkspace.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.querySelector('[data-board], .topbar-profile')).toBeNull();
  expect(host.querySelector('.topbar-title')?.textContent ?? '').not.toContain('Plan');
});

it('offers a team profile on other coordinators without labelling them as Cloud', async () => {
  const { host } = await setup([{ ...own, coordinatorUrl: origin + '.other.test/cloud' }]);
  expect(host.querySelector('.brand-cloud')).toBeNull();
  expect(host.querySelector('.topbar-profile')?.getAttribute('aria-label')).toContain('Noa Fox');
});

it('shows a member the date for GitHub on every page until the service no longer sends it', async () => {
  const { api, host } = await setup([{ ...own, personal: true }], false, origin, account);
  expect(host.querySelector('.github-deadline-notice')).toBeNull();
  const noteTeamGithubDeadline = vi.fn().mockResolvedValue(undefined);
  Object.assign(api, { noteTeamGithubDeadline, personalGithub: vi.fn().mockResolvedValue({ action: 'status', available: true, connection: null }) });
  const answer = (extra: object) => async (workspaceId: string) => ({ workspaceName: 'North',
    member: { workspaceId, id: 'me', role: 'developer', revokedAt: null }, projects: [{ id: 'project', name: 'Plan' }], ...extra });
  const poll = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  const dueAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
  api.teamWorkspace.mockImplementation(answer({ githubDue: dueAt }));
  await poll();
  const notice = () => host.querySelector('.github-deadline-notice');
  expect(notice()!.textContent).toContain('im Team „North“');
  expect(host.querySelector('[data-board="project"]')).not.toBeNull();
  expect(noteTeamGithubDeadline).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'ws', expectedMemberId: 'me', dueAt });
  await openProfile(host);
  await act(async () => notice()!.querySelector<HTMLButtonElement>('button')!.click());
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(host.querySelector('.account-hub[open]')!.textContent).toContain('GitHub-Konto');
  // Whoever connected an account does not wait for the next poll to lose the notice.
  api.teamWorkspace.mockImplementation(answer({}));
  expect(notice()).not.toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('.account-hub[open] button[aria-label="Schließen"]')!.click());
  expect(host.querySelector('.account-hub[open]')).toBeNull();
  expect(notice()).toBeNull();
});
