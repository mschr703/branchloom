// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { DevicePairing } from '../../src/renderer/components/DevicePairing';
import { TeamWorkspaceSettings } from '../../src/renderer/components/TeamWorkspaceSettings';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { accountText } from '../../src/renderer/components/account-language';
import { readTeamInviteCode } from '../../src/shared/team-invite-code';

const projects = [{ id: 'one', name: 'Local project' }, { id: 'two', name: 'Studio project' }];
const team = { workspaceId: 'ws', name: 'Studio', projects: [projects[1]] };
const hosted = { projectId: 'two', workspaceId: 'ws', name: 'Studio', coordinatorUrl: 'http://127.0.0.1:4123', members: [] };
const off = { enabled: false, reconnecting: false, coordinatorUrl: null };
const on = { enabled: true, reconnecting: false, coordinatorUrl: 'http://100.72.33.44:4123' };
function setup() {
  const api = {
    teamProjectLink: vi.fn(async (id: string) => id === 'two' ? { workspaceId: 'ws' } : null),
    localTeamDirectory: vi.fn().mockResolvedValue([team]),
    hostedTeamProject: vi.fn().mockResolvedValue(hosted),
    ownedTeamWorkspaces: vi.fn().mockResolvedValue([team]),
    probeTeamTailnet: vi.fn().mockResolvedValue('ready'),
    teamTailnetStatus: vi.fn().mockResolvedValue(off),
    testTeamTailnet: vi.fn().mockResolvedValue(true),
    enableTeamTailnet: vi.fn().mockResolvedValue(on),
    disableTeamTailnet: vi.fn().mockResolvedValue(off),
    teamInvitations: vi.fn().mockResolvedValue([]), teamWorkspace: vi.fn(), inviteHostedMember: vi.fn(),
    inviteTeamMember: vi.fn(async () => ({
      inviteId: 'invite', inviteSecret: 'x'.repeat(43), expiresAt: new Date(Date.now() + 60_000).toISOString(),
      coordinatorUrl: on.coordinatorUrl,
    })),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const join = vi.fn(), local = vi.fn(), busy = vi.fn(), add = vi.fn();
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  const render = (activeId: string | null, language: LanguagePreference = 'de', options = projects) => act(async () => {
    root.render(<UiLanguageContext.Provider value={language}>
      <DevicePairing activeId={activeId} projects={options} join={join} local={local} busy={busy} add={add} />
    </UiLanguageContext.Provider>);
  });
  const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label)!;
  const click = (label: string) => act(async () => {
    expect(button(label)?.disabled, label).toBe(false); button(label).click();
  });
  const select = (element: HTMLSelectElement, value: string) => act(async () => {
    element.value = value; element.dispatchEvent(new Event('change', { bubbles: true }));
  });
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  return { api, root, host, render, join, local, busy, add, button, click, select };
}

it.each(LANGUAGE_OPTIONS)('uses the existing invite flow without inspecting or starting a host in $value', async ({ value }) => {
  const { api, render, join, click, host } = setup();
  const t = accountText(value);
  await render('two', value);
  expect(host.textContent).toContain(t('hosting'));
  await click(t('receiving'));
  expect(join).toHaveBeenCalledOnce();
  expect(api.localTeamDirectory).not.toHaveBeenCalled();
  expect(api.probeTeamTailnet).not.toHaveBeenCalled();
  expect(api.enableTeamTailnet).not.toHaveBeenCalled();
});

it('keeps new projects private until a local team is explicitly requested and supports retrying a failed probe', async () => {
  const { api, host, render, local, click, button } = setup();
  api.probeTeamTailnet.mockResolvedValueOnce('missing').mockResolvedValueOnce('disconnected');
  await render('one');
  await click('Von diesem Gerät teilen');
  expect(host.textContent).toContain('Installiere Tailscale');
  expect(button('Lokales Team auswählen oder erstellen').disabled).toBe(true);
  await click('Erneut prüfen');
  expect(host.textContent).toContain('Öffne Tailscale');
  await click('Erneut prüfen');
  expect(local).not.toHaveBeenCalled();
  await click('Lokales Team auswählen oder erstellen');
  expect(local).toHaveBeenCalledExactlyOnceWith('one');
  expect(api.enableTeamTailnet).not.toHaveBeenCalled();
  expect(api.inviteTeamMember).not.toHaveBeenCalled();
});

it('offers local creation on an empty device without inspecting a project', async () => {
  const { api, render, add, click } = setup();
  await render(null, 'de', []);
  await click('Von diesem Gerät teilen');
  await click('Projekt hinzufügen');
  expect(add).toHaveBeenCalledOnce();
  expect(api.teamProjectLink).not.toHaveBeenCalled();
});

it('keeps a late check on a prior project from authorizing access to the selected one', async () => {
  const { api, host, render, click, select, button } = setup();
  let resolve!: (value: string) => void;
  api.probeTeamTailnet.mockReturnValueOnce(new Promise(done => { resolve = done; })).mockResolvedValue('missing');
  await render('one');
  await click('Von diesem Gerät teilen');
  await select(host.querySelector('.device-project select')!, 'two');
  await act(async () => resolve('ready'));
  expect(host.textContent).toContain('Installiere Tailscale');
  expect(button('Tailscale-Zugang aktivieren').disabled).toBe(true);
  expect(button('Einladung erstellen').disabled).toBe(true);
  expect(api.inviteTeamMember).not.toHaveBeenCalled();
});

it('binds only after consent, tests only the local endpoint, and cannot fall back to loopback after stop', async () => {
  const { api, host, render, click, select, button } = setup();
  await render('two');
  await click('Von diesem Gerät teilen');
  expect(host.textContent).toContain('Studio project');
  expect(host.textContent).toContain('Studio');
  expect(host.textContent).toContain('eingeschaltet');
  expect(host.querySelectorAll('.team-workspace-invite select')).toHaveLength(1);
  expect(host.querySelector('.team-workspace-lan')).toBeNull();
  expect(button('Einladung erstellen').disabled).toBe(true);
  expect(api.enableTeamTailnet).not.toHaveBeenCalled();
  expect(api.testTeamTailnet).not.toHaveBeenCalled();
  await click('Tailscale-Zugang aktivieren');
  expect(api.enableTeamTailnet).toHaveBeenCalledExactlyOnceWith('two');
  expect(host.textContent).toContain(on.coordinatorUrl);
  expect(api.inviteTeamMember).not.toHaveBeenCalled();
  api.testTeamTailnet.mockResolvedValueOnce(false);
  await click('Zugang hier testen');
  expect(api.testTeamTailnet).toHaveBeenCalledExactlyOnceWith('two');
  expect(button('Einladung erstellen').disabled).toBe(true);
  await click('Zugang hier testen');
  expect(host.textContent).toContain('vom anderen Gerät ist noch ungeprüft');
  await select(host.querySelector('.team-workspace-invite select')!, 'viewer');
  await click('Einladung erstellen');
  expect(api.inviteTeamMember).toHaveBeenCalledExactlyOnceWith({ projectId: 'two', role: 'viewer', transport: 'tailnet' });
  const field = host.querySelector<HTMLInputElement>('.team-workspace-code-row input')!;
  expect(field.type).toBe('password');
  expect(readTeamInviteCode(field.value).coordinatorUrl).toBe(on.coordinatorUrl);
  await click('Tailscale-Zugang beenden');
  expect(api.disableTeamTailnet).toHaveBeenCalledExactlyOnceWith('two');
  expect(host.querySelector('.team-workspace-code-row')).toBeNull();
  expect(button('Einladung erstellen').disabled).toBe(true);
  expect(api.inviteHostedMember).not.toHaveBeenCalled();
});

it('blocks remote workspaces and never loads cloud settings from the device-only invitation page', async () => {
  const { root, api, host } = setup();
  api.ownedTeamWorkspaces.mockResolvedValue([]);
  await act(async () => root.render(<TeamWorkspaceSettings mode="invite" deviceOnly projectId="two" workspaceId="ws" />));
  expect(host.textContent).toContain('Nur der Owner');
  expect(api.teamWorkspace).not.toHaveBeenCalled();
  expect(api.probeTeamTailnet).not.toHaveBeenCalled();
  expect(host.querySelector('.team-workspace-invite')).toBeNull();
});

it('selects Tailscale on explicit activation from the standard invite screen and rejects a local-only result', async () => {
  const { root, api, host, click } = setup();
  await act(async () => root.render(<TeamWorkspaceSettings mode="invite" projectId="two" workspaceId="ws" />));
  const select = host.querySelectorAll<HTMLSelectElement>('.team-workspace-invite select')[1]!;
  expect(select.value).toBe('local');
  expect(api.probeTeamTailnet).not.toHaveBeenCalled();
  await click('Tailscale-Zugang aktivieren');
  expect(select.value).toBe('tailnet');
  api.inviteTeamMember.mockResolvedValueOnce({ inviteId: 'bad', inviteSecret: 'x'.repeat(43), expiresAt: '', coordinatorUrl: hosted.coordinatorUrl });
  await click('Einladung erstellen');
  expect(host.querySelector('.team-workspace-code-row')).toBeNull();
  expect(host.textContent).toContain('Zugang ist nicht bestätigt');
});
