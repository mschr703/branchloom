// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';

vi.mock('../../src/renderer/components/RemoteTeamBoardView', () => ({ RemoteTeamBoardView: () => null }));

const origin = 'https://teams.example.test';
const own = { workspaceId: 'ws', memberId: 'me', coordinatorUrl: origin + '/cloud' };
const profile = { memberId: 'me', displayName: 'Noa Fox', picture: null, revision: 1 };
let cleanup: () => Promise<void>;
afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
});

async function setup(connections = [own], local = false, distribution: string | null = origin) {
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
    teamConnections: async () => connections,
    teamWorkspace: vi.fn(async (workspaceId: string) => ({
      member: { workspaceId, id: 'me', revokedAt: null },
      projects: [{ id: 'project', name: 'Plan' }],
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

it('identifies the configured Cloud welcome screen without inventing a profile', async () => {
  const { host } = await setup([]);
  expect(host.querySelector('.brand-cloud')?.textContent).toBe('Cloud');
  expect(host.querySelector('.topbar-profile')).toBeNull();
});

it('keeps the standard welcome screen local when the app can accept cloud invitations', async () => {
  const { host } = await setup([], false, null);
  expect(host.querySelector('.brand-cloud, .topbar-profile')).toBeNull();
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

it('offers a team profile on other coordinators without labelling them as Cloud', async () => {
  const { host } = await setup([{ ...own, coordinatorUrl: origin + '.other.test/cloud' }]);
  expect(host.querySelector('.brand-cloud')).toBeNull();
  expect(host.querySelector('.topbar-profile')?.getAttribute('aria-label')).toContain('Noa Fox');
});
