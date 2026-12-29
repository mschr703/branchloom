// @vitest-environment jsdom
import './native-dialog';
import { randomBytes } from 'node:crypto';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';

it('shows a clear start action and hides project-only controls until a project exists', async () => {
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createRoot(mount);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previousActEnvironment = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    projects: async () => [],
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    onBrowserSearchShortcut: () => () => undefined,
  } });
  try {
    await act(async () => { root.render(<App />); });
    expect(mount.querySelector('.topbar-title h1')?.textContent).toBe('Start');
    expect(mount.querySelector('.first-run h2')?.textContent).toBe('Was willst du bauen?');
    expect(mount.querySelector('.welcome-idea textarea')).not.toBeNull();
    expect(mount.querySelector('.welcome-existing')?.textContent).toBe('Vorhandenes Projekt öffnen');
    expect(mount.querySelector('#new-project-folder')).toBeNull();
    expect(mount.querySelector<HTMLButtonElement>('.welcome-idea button.primary-button')!.disabled).toBe(true);
    expect(mount.querySelector('.empty-intro')?.textContent).toContain('ohne eigenen Ordner');
    expect(mount.querySelector('.first-run-detail')?.textContent).toContain('Coding-Agenten');
    expect(mount.querySelector('.first-run-detail')?.textContent).toContain('prüfst seine Änderungen vor der Übernahme');
    expect(mount.querySelector('.first-run-detail')?.textContent).toContain('Git-Repository');
    expect(mount.querySelector('.empty-intro button.primary-button')?.textContent).toContain('Lokal starten');
    expect(mount.querySelector('.welcome-paths')?.textContent).toContain('Konto erstellen');
    expect(mount.querySelector('.welcome-paths')?.textContent).toContain('Gerät verbinden');
    expect(mount.querySelector('.first-run-import')?.textContent).toContain('Branchloom-Paket importieren');
    expect(mount.querySelector('.side-nav')).toBeNull();
    expect(mount.querySelector('.mobile-workspace')).toBeNull();
    expect(mount.querySelector('.project-switcher-trigger')).toBeNull();
    expect(mount.querySelector('.sidebar-projects')).toBeNull();
    expect(mount.textContent).not.toContain('Projektaktionen');
    expect(mount.querySelector('#project-select')).toHaveProperty('hidden', true);
    expect(mount.querySelector('.search-trigger')).toBeNull();
    expect(mount.querySelector('.project-pause-button')).toBeNull();
    await act(async () => { mount.querySelector<HTMLButtonElement>('.welcome-existing')!.click(); });
    expect(mount.querySelector('#new-project-folder')).toBeTruthy();
    expect(mount.querySelector<HTMLButtonElement>('.project-folder-field button')?.textContent).toContain('Ordner auswählen');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
    if (previousActEnvironment) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousActEnvironment);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    mount.remove();
  }
});

it('opens the existing invitation form from first run without creating a local project and can go back', async () => {
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createRoot(mount);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    projects: async () => [],
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    onBrowserSearchShortcut: () => () => undefined,
    teamConnections: async () => [],
    ownedTeamWorkspaces: async () => [],
    pendingTeamJoin: async () => null,
    cloudAccountOrigin: async () => null,
  });
  try {
    await act(async () => { root.render(<App />); });
    const join = mount.querySelector<HTMLButtonElement>('.first-run-actions .secondary-button')!;
    expect(join.textContent).toContain('Team beitreten');
    expect(join.textContent).toContain('Einladung einlösen');
    await act(async () => { join.click(); });
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(mount.querySelector('.topbar-title h1')?.textContent).toBe('Team');
    expect(mount.querySelectorAll('.team-workspace-code-join')).toHaveLength(1);
    expect(mount.querySelector('.team-workspace-code-join input')).not.toBeNull();
    expect(mount.querySelector('#new-project-folder')).toBeNull();
    await act(async () => { mount.querySelector<HTMLButtonElement>('.first-run-settings-back button')!.click(); });
    expect(mount.querySelector('.first-run-actions')).not.toBeNull();
    expect(mount.querySelector('.team-workspace-code-join')).toBeNull();
  } finally {
    await act(async () => { root.unmount(); });
    vi.unstubAllGlobals();
    mount.remove();
  }
});

async function openCloudEntry() {
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createRoot(mount);
  const api = {
    projects: async () => [],
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    onBrowserSearchShortcut: () => () => undefined,
    teamConnections: vi.fn().mockResolvedValue([]),
    ownedTeamWorkspaces: async () => [],
    pendingTeamJoin: async () => null,
    cloudAccountOrigin: async () => 'https://cloud.example.test',
    inspectTeamInviteCode: async () => ({ coordinatorUrl: 'https://cloud.example.test' }),
    previewCloudInvitation: vi.fn().mockResolvedValue({ workspaceName: 'Testteam', projectName: 'Testprojekt',
      role: 'viewer', expiresAt: new Date(Date.now() + 60_000).toISOString() }),
    recoverCloudPassword: vi.fn(),
    connectCloudAccount: vi.fn(),
    teamWorkspace: vi.fn().mockResolvedValue({
      workspaceName: 'Testteam', member: { workspaceId: 'team', id: 'member', role: 'viewer', revokedAt: null }, projects: [],
    }),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const button = (selector: string) => mount.querySelector<HTMLButtonElement>(selector)!;
  const field = (name: string) => mount.querySelector<HTMLInputElement>('input[name="' + name + '"]')!;
  const click = (selector: string) => act(async () => { button(selector).click(); });
  const close = async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    mount.remove();
  };
  await act(async () => root.render(<App />));
  await click('.first-run-actions .secondary-button');
  await act(async () => { await vi.dynamicImportSettled(); });
  return { mount, api, button, field, click, close };
}

const back = '.first-run-settings-back button';
const settings = '.topbar-actions button[aria-label="Einstellungen"]';

it.each(['success', 'failure'])('keeps the first-run reset visible while a one-time code is submitted (%s)', async result => {
  const { mount, api, button, field, click, close } = await openCloudEntry();
  try {
    let finish!: () => void;
    api.recoverCloudPassword.mockReturnValueOnce(new Promise<void>((resolve, reject) => {
      finish = () => result === 'success' ? resolve() : reject(new Error('CLOUD_INVALID'));
    }));
    await click('button[aria-label="Mit Konto anmelden"]');
    await click('.team-cloud-switch button:last-child');
    field('username').value = 'Ada';
    field('recoveryCode').value = 'BLS1.' + randomBytes(32).toString('base64url');
    field('newPassword').value = field('confirmation').value = crypto.randomUUID();
    await click('.cloud-password-reset button[type=submit]');
    expect(api.recoverCloudPassword).toHaveBeenCalledTimes(1);
    for (const selector of [back, settings]) {
      expect(button(selector).disabled).toBe(true);
      await click(selector);
      expect(mount.querySelector('.cloud-password-reset')).not.toBeNull();
    }
    await act(async () => finish());
    expect(mount.textContent).toContain(result === 'success' ? 'Passwort geändert' : 'unbenutzten Notfallcode');
    expect(api.connectCloudAccount).not.toHaveBeenCalled();
    expect(button(settings).disabled).toBe(false);
    expect(button(back).disabled).toBe(false);
    await click(back);
    expect(mount.querySelector('.first-run-actions')).not.toBeNull();
  } finally { await close(); }
});

it.each(['login', 'invitation'])('opens the correct team immediately after a pending first-run %s succeeds', async flow => {
  const { mount, api, button, field, click, close } = await openCloudEntry();
  try {
    let finish!: () => void;
    api.connectCloudAccount.mockReturnValueOnce(new Promise(resolve => {
      finish = () => {
        // The account client completes only after saving this membership on the device.
        const saved = { workspaceId: 'team', memberId: 'member', role: 'viewer', displayName: 'Ada',
          coordinatorUrl: 'https://cloud.example.test/cloud' };
        api.teamConnections.mockResolvedValue([saved]);
        resolve(saved);
      };
    }));
    if (flow === 'login') await click('button[aria-label="Mit Konto anmelden"]');
    else {
      const code = 'BLC1.' + randomBytes(32).toString('base64url');
      const input = mount.querySelector<HTMLInputElement>('.team-code-field input')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, code);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await click('.team-preview-invitation');
      expect(api.previewCloudInvitation).toHaveBeenCalledExactlyOnceWith(code);
    }
    field('username').value = 'Ada';
    field('password').value = crypto.randomUUID();
    if (flow === 'invitation') field('confirmPassword').value = field('password').value;
    await click('.team-workspace-code-join button[type=submit]');
    expect(api.connectCloudAccount).toHaveBeenCalledTimes(1);
    expect(button(back).disabled).toBe(true);
    await click(back);
    expect(api.teamWorkspace).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(api.teamWorkspace).toHaveBeenCalledWith('team');
    expect(mount.querySelector('.team-workspace-code-join')).toBeNull();
    expect(mount.querySelector('.topbar-title h1')?.textContent).toContain('Testteam');
    expect(button(settings).disabled).toBe(false);
  } finally { await close(); }
});

it('does not open a team if the saved membership disappeared before the first workspace read', async () => {
  const { mount, api, field, click, close } = await openCloudEntry();
  try {
    api.connectCloudAccount.mockResolvedValueOnce({ workspaceId: 'team', memberId: 'member' });
    await click('button[aria-label="Mit Konto anmelden"]');
    field('username').value = 'Ada';
    field('password').value = crypto.randomUUID();
    await click('.team-workspace-code-join button[type=submit]');
    expect(api.connectCloudAccount).toHaveBeenCalledTimes(1);
    expect(api.teamWorkspace).not.toHaveBeenCalled();
    expect(mount.querySelector('.topbar-profile')).toBeNull();
    expect(mount.textContent).toContain('Das Team ist nicht verfügbar');
  } finally { await close(); }
});

it('restores project actions after a saved project loads', async () => {
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createRoot(mount);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previousActEnvironment = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    projects: async () => [{ id: 'synthetic-project', name: 'Synthetic project', path: 'C:\\synthetic', createdAt: '2026-01-01T00:00:00.000Z' }],
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: async () => new Promise<never>(() => undefined),
    reviewInboxItems: async () => ({ items: [], hasMore: false }),
    agentQuestionDecisionCount: async () => 0,
    onSessionEvent: () => () => undefined,
    onBrowserSearchShortcut: () => () => undefined,
  } });
  try {
    await act(async () => { root.render(<App />); });
    expect(mount.querySelector('.sidebar-projects')).toBeTruthy();
    const options = mount.querySelector<HTMLDetailsElement>('.project-actions')!;
    const summary = options.querySelector('summary')!;
    expect(summary.textContent).toContain('Projektoptionen');
    await act(async () => summary.click());
    expect(options.open).toBe(true);
    expect(options.querySelector('.project-actions-menu')?.textContent).toContain('Erweiterungen');
    await act(async () => summary.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(options.open).toBe(false);
    expect(document.activeElement).toBe(summary);
    expect(mount.querySelector('.topbar .project-terminal-launcher')?.getAttribute('aria-label')).toBe('Projekt-Terminal');
    expect(mount.querySelector('.topbar .project-chat-launcher')).toBeTruthy();
    expect(mount.querySelector<HTMLSelectElement>('#project-select')?.value).toBe('synthetic-project');
    expect(mount.querySelector('.project-switcher-trigger')).toBeTruthy();
    expect(mount.querySelector('.topbar-board .topbar-title h1')?.textContent).toBe('Synthetic project/Board');
    await act(async () => { mount.querySelector<HTMLElement>('.header-tools summary')!.click(); });
    expect(mount.querySelector('.header-tools[open] [aria-label="Agenten"]')).toBeTruthy();
    expect(mount.querySelector('.header-tools[open] [aria-label="Webvorschau"]')).toBeTruthy();
    await act(async () => { mount.querySelector<HTMLButtonElement>('.header-tools[open] button[aria-label="Einstellungen"]')!.click(); });
    expect(mount.querySelector('.header-tools[open]')).toBeNull();
    expect(mount.querySelector('.topbar-context .topbar-title h1')?.textContent).toBe('Synthetic project/Einstellungen');
    expect(mount.querySelector('.topbar-actions button[aria-label="Einstellungen"]')?.getAttribute('aria-current')).toBe('page');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
    if (previousActEnvironment) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousActEnvironment);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    mount.remove();
  }
});
