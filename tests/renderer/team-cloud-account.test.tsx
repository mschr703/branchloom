// @vitest-environment jsdom
import { randomBytes, randomUUID } from 'node:crypto';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamWorkspaceSettings } from '../../src/renderer/components/TeamWorkspaceSettings';
import { accountText } from '../../src/renderer/components/account-language';
import { teamAccessText } from '../../src/renderer/components/team-access-language';
import { makeTeamInviteCode } from '../../src/shared/team-invite-code';

const origin = 'https://cloud.example.org';
const ownServer = 'https://team.example.org';
const shortCode = '0123-4567-89AB-CDEF';
const cloudCode = () => 'BLC1.' + randomBytes(32).toString('base64url');
const localCode = () => makeTeamInviteCode(ownServer, randomBytes(32).toString('base64url'));
const password = '  ' + randomUUID() + ' ';
const username = 'Kim_2-test';
let cleanup: () => Promise<void>;

afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
});

async function setup(configured: string | null = origin, saved?: { coordinatorUrl: string; workspaceId: string; displayName: string }) {
  const api = {
    teamConnections: vi.fn().mockResolvedValue(saved ? [saved] : []),
    pendingTeamJoin: vi.fn().mockResolvedValue(null),
    ownedTeamWorkspaces: vi.fn().mockResolvedValue([]),
    cloudAccountOrigin: vi.fn().mockResolvedValue(configured),
    inspectTeamInviteCode: vi.fn(async (value: string) => ({ coordinatorUrl: value.startsWith('BL1.') ? ownServer : origin })),
    previewCloudInvitation: vi.fn().mockResolvedValue({ workspaceName: 'Atelier', projectName: 'Papierladen',
      role: 'editor', expiresAt: new Date(Date.now() + 60_000).toISOString() }),
    recoverCloudPassword: vi.fn().mockResolvedValue(undefined),
    connectCloudAccount: vi.fn().mockResolvedValue({ workspaceId: 'cloud' }),
    joinTeam: vi.fn().mockResolvedValue({ workspaceId: 'self' }),
    connectHostedOwner: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const changed = vi.fn();
  const busy = vi.fn();
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  await act(async () => root.render(<TeamWorkspaceSettings onConnectionChange={changed} onBusyChange={busy} />));
  const form = () => host.querySelector<HTMLFormElement>('.team-workspace-code-join')!;
  const input = (selector: string) => form().querySelector<HTMLInputElement>(selector)!;
  const submit = () => form().querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const click = async (target: HTMLButtonElement) => act(async () => target.click());
  const switchMode = () => click(host.querySelector<HTMLButtonElement>('.team-cloud-switch button')!);
  const fill = async (selector: string, value: string) => act(async () => {
    const element = input(selector);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const code = async (value: string) => {
    const replace = form().querySelector<HTMLButtonElement>('.team-invitation-change');
    if (replace) await click(replace);
    await fill('input[autocomplete="off"]', value);
    const preview = form().querySelector<HTMLButtonElement>('.team-preview-invitation:not(:disabled)');
    if (preview) await click(preview);
  };
  const enter = async (user = username, secret = password) => {
    await fill('[name="username"]', user);
    await fill('[name="password"]', secret);
    if (input('[name="confirmPassword"]')) await fill('[name="confirmPassword"]', secret);
  };
  return { api, changed, busy, host, form, input, submit, click, switchMode, fill, code, enter };
}

it.each([['/cloud', true], ['', false]])('offers account recovery on the entry screen only for the pinned cloud path %s', async (path, show) => {
  const { host } = await setup(origin, { coordinatorUrl: origin + path, workspaceId: 'old', displayName: 'Alex' });
  expect(Boolean(host.querySelector('.team-saved-account .team-account-button'))).toBe(show);
  expect(host.textContent?.includes('Alex')).toBe(show);
});

it('registers only on the configured cloud, preserves password spaces and clears the fields on success', async () => {
  const { api, changed, host, form, input, submit, click, code, enter } = await setup();
  expect(input('[autocomplete="name"]')).toBeNull();
  const inviteCode = cloudCode();
  await code(' ' + inviteCode + ' ');
  expect(api.inspectTeamInviteCode).toHaveBeenCalledExactlyOnceWith(inviteCode);
  expect(form().textContent).toContain(origin);
  expect(submit().textContent).toBe('Konto anlegen und beitreten');
  expect(host.querySelector('.team-workspace-legacy, .team-workspace-owner-connect')).toBeNull();
  const user = input('[autocomplete="username"]');
  const secret = input('[autocomplete="new-password"]');
  expect(secret.type).toBe('password');
  await enter();
  expect(host.innerHTML).not.toContain(password);
  await click(submit());
  expect(api.connectCloudAccount).toHaveBeenCalledExactlyOnceWith({ username, password, inviteCode });
  expect(api.joinTeam).not.toHaveBeenCalled();
  expect(changed).toHaveBeenCalledExactlyOnceWith('cloud');
  expect(user.value).toBe('');
  expect(secret.value).toBe('');
  expect(host.innerHTML).not.toContain(inviteCode);
  expect(input('[autocomplete="name"]')).toBeNull();
});

it.each([shortCode, cloudCode()])('requires explicit rejoin on a new code and clears the old password (%#)', async inviteCode => {
  const { api, code, input, enter, submit, click } = await setup();
  await code(inviteCode);
  await enter();
  const prior = input('[name=password]');
  await act(async () => input('input[type=checkbox]').click());
  expect(prior.value).toBe('');
  expect(input('[name=password]').autocomplete).toBe('current-password');
  expect(submit().textContent).toBe('Erneut beitreten');
  await enter();
  await click(submit());
  expect(api.connectCloudAccount).toHaveBeenCalledExactlyOnceWith({ username, password, inviteCode, rejoin: true });
});

it('guides manual entry locally, previews on request and redeems the same canonical short code', async () => {
  const { api, host, form, input, fill, click, submit, enter } = await setup();
  const field = 'input[autocomplete=off]';
  expect(input(field).type).toBe('password');
  await fill(field, '0123');
  expect(form().textContent).toContain('4 von 16');
  expect(submit().disabled).toBe(true);
  await fill(field, 'O123 4567 89ab cdef');
  expect(form().textContent).toContain('I, L, O und U');
  expect(input('[autocomplete=name]')).toBeNull();
  expect(input('[name=username]')).toBeNull();
  expect(api.inspectTeamInviteCode).not.toHaveBeenCalled();
  await click(host.querySelector<HTMLButtonElement>('[aria-label="Code für 15 Sekunden zeigen"]')!);
  expect(input(field).type).toBe('text');
  expect(input(field).value).toBe('O123 4567 89ab cdef');
  await act(async () => { window.dispatchEvent(new Event('blur')); });
  expect(input(field).type).toBe('password');
  await fill(field, '0123-4567 89abcdef');
  expect(host.innerHTML).not.toContain('0123-4567 89abcdef');
  expect(api.inspectTeamInviteCode).toHaveBeenCalledExactlyOnceWith(shortCode);
  expect(form().textContent).toContain(origin);
  expect(api.previewCloudInvitation).not.toHaveBeenCalled();
  await click(submit());
  expect(api.previewCloudInvitation).toHaveBeenCalledExactlyOnceWith(shortCode);
  expect(host.innerHTML).not.toContain(shortCode);
  expect(host.querySelector('.team-code-summary')?.textContent).toContain('Papierladen');
  expect(api.connectCloudAccount).not.toHaveBeenCalled();
  await enter();
  await click(submit());
  expect(api.connectCloudAccount).toHaveBeenCalledExactlyOnceWith({ username, password, inviteCode: shortCode });
  expect(api.joinTeam).not.toHaveBeenCalled();
});

it.each(['typing', 'pasting'])('explains a beta code locally after %s it as a project invitation', async method => {
  const { api, host, form, input, fill, click, submit, enter } = await setup();
  const beta = 'BLB1.' + 'A'.repeat(43);
  const purpose = accountText('de')('betaPurpose');
  const field = '.team-code-field input';
  if (method === 'typing') await fill(field, beta);
  else {
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: { getData: () => beta } });
    await act(async () => { input(field).dispatchEvent(paste); });
  }
  expect(form().textContent).toContain(purpose);
  expect(form().textContent).not.toContain(teamAccessText.de.ambiguous);
  expect(form().textContent).not.toContain(teamAccessText.de.unknownCode);
  expect(host.innerHTML).not.toContain(beta);
  await act(async () => { form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(form().querySelector('.team-code-summary, input[name=username], input[name=password]')).toBeNull();
  expect(api.inspectTeamInviteCode).not.toHaveBeenCalled();
  expect(api.previewCloudInvitation).not.toHaveBeenCalled();
  expect(api.connectCloudAccount).not.toHaveBeenCalled();
  expect(api.connectHostedOwner).not.toHaveBeenCalled();
  expect(api.joinTeam).not.toHaveBeenCalled();

  await fill(field, shortCode);
  expect(form().textContent).not.toContain(purpose);
  expect(api.previewCloudInvitation).not.toHaveBeenCalled();
  await click(submit());
  expect(api.previewCloudInvitation).toHaveBeenCalledExactlyOnceWith(shortCode);
  expect(host.querySelector('.team-code-summary')?.textContent).toContain('Papierladen');
  await enter();
  await click(submit());
  expect(api.connectCloudAccount).toHaveBeenCalledExactlyOnceWith({ username, password, inviteCode: shortCode });
});

it('reveals the code only on demand and masks it after 15 seconds without sending it', async () => {
  vi.useFakeTimers();
  try {
    const { api, form, input, fill, click } = await setup();
    const field = input('.team-code-field input');
    await fill('.team-code-field input', shortCode);
    expect(field.type).toBe('password');
    expect(field.autocomplete).toBe('off');
    expect(field.hasAttribute('value')).toBe(false);
    await click(form().querySelector<HTMLButtonElement>('[aria-label="Code für 15 Sekunden zeigen"]')!);
    expect(field.type).toBe('text');
    await act(async () => { vi.advanceTimersByTime(15_000); });
    expect(field.type).toBe('password');
    expect(field.value).toBe(shortCode);
    expect(api.previewCloudInvitation).not.toHaveBeenCalled();
    expect(api.connectCloudAccount).not.toHaveBeenCalled();
    expect(api.joinTeam).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it('pastes only a matching two-line message and rejects mismatched inspection results', async () => {
  const { api, host, form, input, submit } = await setup();
  const field = input('[autocomplete=off]');
  const paste = (site: string) => act(async () => {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { getData: () => site + '/cloud/join\r\n0123456789abcdef' } });
    field.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
  await paste(ownServer);
  expect(field.value).toBe('');
  expect(host.innerHTML).not.toContain(ownServer + '/cloud/join');
  expect(form().querySelector('[role=alert]')?.textContent).toContain('Cloud-Adresse');
  expect(api.inspectTeamInviteCode).not.toHaveBeenCalled();
  api.inspectTeamInviteCode.mockResolvedValueOnce({ coordinatorUrl: ownServer });
  await paste(origin);
  expect(field.value).toBe(shortCode);
  expect(submit().disabled).toBe(true);
  expect(form().textContent).toContain('passt nicht');
  await act(async () => { form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(api.previewCloudInvitation).not.toHaveBeenCalled();
  expect(api.connectCloudAccount).not.toHaveBeenCalled();
  expect(api.joinTeam).not.toHaveBeenCalled();
});

it('extracts just the code with the paste button and keeps the preview explicit', async () => {
  const { api, host, click, input, submit } = await setup();
  const readText = vi.fn().mockResolvedValue(origin + '/cloud/join\n' + shortCode.toLowerCase());
  vi.stubGlobal('navigator', { clipboard: { readText } });
  await click(host.querySelector<HTMLButtonElement>('.team-code-field button')!);
  const field = input('[autocomplete=off]');
  expect(field.type).toBe('password');
  expect(field.value).toBe(shortCode);
  expect(host.innerHTML).not.toContain(shortCode);
  expect(api.previewCloudInvitation).not.toHaveBeenCalled();
  await click(submit());
  expect(field.value).toBe('');
  expect(api.previewCloudInvitation).toHaveBeenCalledExactlyOnceWith(shortCode);
});

it('logs in without an invitation and prevents duplicate submission while connecting', async () => {
  const { api, changed, busy, host, input, submit, click, switchMode, enter } = await setup();
  let finish!: (value: { workspaceId: string }) => void;
  api.connectCloudAccount.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  expect(host.textContent).toContain('Schon ein Konto?');
  await switchMode();
  expect(input('[autocomplete="off"]')).toBeNull();
  expect(input('[autocomplete="current-password"]')?.type).toBe('password');
  expect(submit().textContent).toBe('Anmelden');
  await enter();
  await click(submit());
  expect(busy).toHaveBeenLastCalledWith(true);
  expect(submit().disabled).toBe(true);
  await click(submit());
  expect(api.connectCloudAccount).toHaveBeenCalledExactlyOnceWith({ username, password });
  expect(api.joinTeam).not.toHaveBeenCalled();
  await act(async () => finish({ workspaceId: 'cloud' }));
  expect(busy).toHaveBeenLastCalledWith(false);
  expect(changed).toHaveBeenCalledExactlyOnceWith('cloud');
  expect(host.textContent).toContain('Angemeldet.');
});

it('discards credentials when switching invitations, changing entry tabs or returning to self-hosting', async () => {
  const { api, changed, host, input, submit, click, switchMode, fill, code, enter } = await setup();
  await switchMode();
  await enter();
  const secret = input('[name=password]');
  await switchMode();
  expect(secret.value).toBe('');
  await code(cloudCode());
  await enter();
  await click(host.querySelector<HTMLButtonElement>('.team-entry-switch button:last-child')!);
  await click(host.querySelector<HTMLButtonElement>('.team-entry-switch button:first-child')!);
  expect(input('[autocomplete=off]').value).toBe('');
  await code(cloudCode());
  await enter();
  await code(cloudCode());
  expect(input('[name=username]').value).toBe('');
  expect(input('[name=password]').value).toBe('');
  await enter();
  const inviteCode = localCode();
  await code(inviteCode);
  expect(input('[name=password]')).toBeNull();
  expect(host.querySelector<HTMLInputElement>('.team-workspace-owner-connect input[type=password]')?.value).toBe('');
  await fill('input[autocomplete=name]', 'Jo');
  await click(submit());
  expect(api.joinTeam).toHaveBeenCalledExactlyOnceWith({ inviteCode, displayName: 'Jo' });
  expect(changed).toHaveBeenCalledExactlyOnceWith('self');
  expect(api.connectCloudAccount).not.toHaveBeenCalled();
  expect(api.connectHostedOwner).not.toHaveBeenCalled();
});

it.each([null, 'http://cloud.example.org', origin + '/other', 'https://other@cloud.example.org'])(
  'hides account access if the configured HTTPS origin is missing or invalid (%s)', async (configured) => {
    const { api, host, form, code } = await setup(configured);
    expect(host.querySelector('.team-cloud-switch')).toBeNull();
    await code(cloudCode());
    expect(form().textContent).toContain('nicht eingerichtet');
    await code(shortCode);
    expect(form().textContent).toContain('nicht eingerichtet');
    expect(api.inspectTeamInviteCode).not.toHaveBeenCalled();
    expect(api.previewCloudInvitation).not.toHaveBeenCalled();
    expect(form().querySelector('.team-code-field input[type=password]')).not.toBeNull();
    expect(form().querySelector('input[name=password], input[name=confirmPassword], input[name=username]')).toBeNull();
    await act(async () => { form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(api.joinTeam).not.toHaveBeenCalled();
    expect(api.connectCloudAccount).not.toHaveBeenCalled();
  });

it('blocks incomplete, stale and mismatched cloud invitations even on a direct form submit', async () => {
  const { api, form, input, code, submit } = await setup();
  await code('BLC1.');
  expect(input('[name=password]')).toBeNull();
  expect(submit().disabled).toBe(true);
  expect(api.inspectTeamInviteCode).not.toHaveBeenCalled();
  let finish!: (value: { coordinatorUrl: string }) => void;
  api.inspectTeamInviteCode.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }))
    .mockResolvedValueOnce({ coordinatorUrl: ownServer });
  await code(cloudCode());
  expect(submit().disabled).toBe(true);
  await code(cloudCode());
  await act(async () => finish({ coordinatorUrl: origin }));
  expect(form().textContent).toContain('passt nicht');
  expect(submit().disabled).toBe(true);
  await act(async () => { form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(api.connectCloudAccount).not.toHaveBeenCalled();
  expect(api.joinTeam).not.toHaveBeenCalled();
});

it('keeps the single-use invitation unused on a typo and clears both secrets on a mode change', async () => {
  const { api, code, input, enter, submit, click, host, switchMode } = await setup();
  await code(cloudCode());
  await enter();
  const confirm = input('[name=confirmPassword]');
  expect(confirm).toBeTruthy();
  confirm.value = password + '!';
  await click(submit());
  expect(host.textContent).toContain('stimmen nicht überein');
  expect(api.connectCloudAccount).not.toHaveBeenCalled();
  await switchMode();
  expect(confirm.value).toBe('');
  expect(input('[name=confirmPassword]')).toBeNull();
});

it('enforces the name and password boundaries before sending anything', async () => {
  const { api, enter, input, switchMode, submit, click } = await setup();
  await switchMode();
  for (const name of ['Jo', '0Kim', '_Kim', 'A B', 'Ära', 'a'.repeat(33)]) {
    await enter(name);
    await click(submit());
    expect(document.activeElement).toBe(input('[name=username]'));
  }
  for (const length of [14, 129]) {
    await enter('Kim', 'a'.repeat(length));
    await click(submit());
    expect(document.activeElement).toBe(input('[name=password]'));
  }
  expect(api.connectCloudAccount).not.toHaveBeenCalled();
  await enter('A'.repeat(32), 'b'.repeat(128));
  await click(submit());
  expect(api.connectCloudAccount).toHaveBeenCalledExactlyOnceWith({ username: 'A'.repeat(32), password: 'b'.repeat(128) });
});

it.each([
  ['CLOUD_INVALID', 'ungültig oder verbraucht'], ['CLOUD_FULL', 'kein Platz'], ['CLOUD_UNAVAILABLE', 'nicht erreichbar'],
  ['CLOUD_LOCKED', 'abgelaufen oder inaktiv'], ['CLOUD_LIMIT', 'Zu viele Versuche'], ['CLOUD_CONFLICT', 'anderer Zugang'],
  ['UNKNOWN', 'konnte nicht bestätigt werden'],
])('maps %s without echoing secrets or self-hosting errors', async (failure, hint) => {
  const { api, host, input, code, enter, submit, click, changed } = await setup();
  const inviteCode = cloudCode();
  api.connectCloudAccount.mockRejectedValue(new Error(`Error invoking remote method 'account': Error: ${failure} ${password} ${inviteCode}`));
  await code(inviteCode);
  await enter();
  await click(submit());
  const error = host.querySelector('[role=alert]')?.textContent;
  expect(error).toContain(hint);
  expect(error).not.toContain(password);
  expect(error).not.toContain(inviteCode);
  if (failure === 'CLOUD_UNAVAILABLE' || failure === 'UNKNOWN') expect(error).toContain('Anmelden');
  expect(input('[name=password]').value).toBe('');
  expect(changed).not.toHaveBeenCalled();
  expect(api.joinTeam).not.toHaveBeenCalled();
});

it('previews the code only on request, before asking for credentials, without joining', async () => {
  const { host, api, fill, input, submit, click } = await setup();
  const value = cloudCode();
  await fill('input[autocomplete=off]', value);
  expect(api.previewCloudInvitation).not.toHaveBeenCalled();
  expect(input('[name=username]')).toBeNull();
  expect(input('[name=password]')).toBeNull();
  expect(submit().textContent).toContain('Einladung prüfen');
  await click(submit());
  expect(api.previewCloudInvitation).toHaveBeenCalledExactlyOnceWith(value);
  expect(host.querySelector('.team-code-summary')?.textContent).toContain('Atelier');
  expect(host.querySelector('.team-code-summary')?.textContent).toContain('Papierladen');
  expect(host.querySelector('.team-code-summary')?.textContent).toContain('Mitglied');
  expect(host.querySelector('.team-code-summary')?.textContent).toContain('Freigabe');
  expect(document.activeElement).toBe(input('[name=username]'));
  expect(api.connectCloudAccount).not.toHaveBeenCalled();
  expect(api.joinTeam).not.toHaveBeenCalled();
});

it('ignores a delayed preview for the previous invitation and blocks duplicate requests', async () => {
  const { host, api, fill, input, submit, click } = await setup();
  let resolve!: (value: object) => void;
  api.previewCloudInvitation.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const first = cloudCode();
  await fill('input[autocomplete=off]', first);
  await click(submit());
  await click(submit());
  expect(api.previewCloudInvitation).toHaveBeenCalledExactlyOnceWith(first);
  await fill('input[autocomplete=off]', cloudCode());
  await act(async () => resolve({ projectName: 'Old', workspaceName: 'Old', role: 'owner',
    expiresAt: new Date(Date.now()+60_000).toISOString() }));
  expect(host.querySelector('.team-code-summary')).toBeNull();
  expect(input('[name=password]')).toBeNull();
  await click(submit());
  expect(host.querySelector('.team-code-summary')?.textContent).toContain('Papierladen');
  expect(api.connectCloudAccount).not.toHaveBeenCalled();
});

it('clears the checked account when the invitation expires and never submits it', async () => {
  vi.useFakeTimers();
  try {
    const { host, api, code, input, enter, form } = await setup();
    api.previewCloudInvitation.mockResolvedValueOnce({ workspaceName: 'A', projectName: 'B', role: 'viewer',
      expiresAt: new Date(Date.now()+5000).toISOString() });
    await code(cloudCode());
    expect(host.querySelector('.team-code-summary')?.textContent).toContain('Ansicht');
    await enter();
    const previous = input('[name=password]');
    await act(async () => { vi.advanceTimersByTime(5100); });
    expect(previous.value).toBe('');
    expect(form().textContent).toContain('abgelaufen');
    expect(input('[name=password]')).toBeNull();
    expect(api.connectCloudAccount).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it('presents the first owner activation separately and keeps registration explicit', async () => {
  const { api, code, submit, input, host } = await setup();
  api.previewCloudInvitation.mockResolvedValueOnce({ workspaceName: 'Atelier', projectName: 'Atelier', role: 'owner',
    expiresAt: new Date(Date.now()+25000).toISOString() });
  await code(cloudCode());
  expect(input('input[type=checkbox]')).toBeNull();
  expect(submit().textContent).toBe('Teamkonto einrichten');
  expect(host.querySelector('.team-code-summary')?.textContent).toContain('Owner');
  expect(api.connectCloudAccount).not.toHaveBeenCalled();
});

it('does not echo invalid clipboard text or send the clipboard contents without confirmation', async () => {
  const { api, host, input, click } = await setup();
  const value = cloudCode();
  const readText = vi.fn().mockResolvedValueOnce('someone@example.invalid').mockResolvedValueOnce(value);
  vi.stubGlobal('navigator', { clipboard: { readText } });
  const button = host.querySelector<HTMLButtonElement>('.team-code-field button')!;
  expect(readText).not.toHaveBeenCalled();
  await click(button);
  expect(input('[autocomplete=off]').value).toBe('');
  expect(host.innerHTML).not.toContain('someone@example.invalid');
  expect(api.inspectTeamInviteCode).not.toHaveBeenCalled();
  await click(button);
  expect(input('[autocomplete=off]').value).toBe(value);
  expect(api.previewCloudInvitation).not.toHaveBeenCalled();
  expect(api.connectCloudAccount).not.toHaveBeenCalled();
  await click(host.querySelector<HTMLButtonElement>('[aria-label="Code entfernen"]')!);
  expect(input('[autocomplete=off]').value).toBe('');
});

it('never includes a server diagnostic or code in a failed preview', async () => {
  const { api, input, host, code } = await setup();
  const value = cloudCode();
  api.previewCloudInvitation.mockRejectedValueOnce(new Error('Internal ' + value));
  await code(value);
  const warning = host.querySelector('[role=alert]')?.textContent;
  expect(warning).toContain('nicht geprüft');
  expect(warning).not.toContain(value);
  expect(input('[name=password]')).toBeNull();
  expect(api.connectCloudAccount).not.toHaveBeenCalled();
});

it('clears registration data on sign-out and removes access to the prior invitation preview', async () => {
  const { api, host, click, code, input, enter } = await setup(origin, {
    workspaceId:'old', coordinatorUrl:origin + '/cloud', displayName:'Ada',
  });
  const missing = !HTMLDialogElement.prototype.showModal;
  if (missing) {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  }
  try {
    const disconnectCloudAccount = vi.fn().mockResolvedValue(undefined);
    Object.assign(api, { disconnectCloudAccount, cloudDeviceSessions:vi.fn().mockResolvedValue([]) });
    await code(cloudCode());
    await enter();
    const previous = input('[name=password]');
    expect(previous.value).toBe(password);
    await click(host.querySelector<HTMLButtonElement>('.team-saved-account .team-account-button')!);
    await click(host.querySelector<HTMLButtonElement>('.team-cloud-logout')!);
    expect(disconnectCloudAccount).toHaveBeenCalledExactlyOnceWith('old');
    expect(previous.value).toBe('');
    expect(input('[autocomplete=off]').value).toBe('');
    expect(input('[name=password]')).toBeNull();
    expect(host.querySelector('.team-code-summary')).toBeNull();
  } finally {
    if (missing) {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
    }
  }
});

it('keeps recovery separate from invitations, clears credentials and requires a normal sign-in afterwards', async () => {
  const {api, host, switchMode, click, submit, changed} = await setup();
  await switchMode();
  const forgotten = () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Passwort vergessen?')!;
  await click(forgotten());
  const reset = () => host.querySelector<HTMLFormElement>('form.cloud-password-reset')!;
  const field = (name: string) => reset().querySelector<HTMLInputElement>('[name="' + name + '"]')!;
  const send = () => click(reset().querySelector<HTMLButtonElement>('[type=submit]')!);
  expect(document.activeElement).toBe(field('username'));
  field('username').value = username;
  field('recoveryCode').value = cloudCode();
  await send();
  expect(api.recoverCloudPassword).not.toHaveBeenCalled();
  const proof = 'BLS1.' + randomBytes(32).toString('base64url');
  field('recoveryCode').value = proof;
  field('newPassword').value = password;
  field('confirmation').value = 'other';
  await send();
  expect(api.recoverCloudPassword).not.toHaveBeenCalled();
  field('confirmation').value = password;
  const previous = field('recoveryCode');
  await send();
  expect(api.recoverCloudPassword).toHaveBeenCalledExactlyOnceWith({username, code:proof, newPassword:password});
  expect(previous.value).toBe('');
  expect(host.textContent).not.toContain(proof);
  expect(submit().textContent).toBe('Anmelden');
  expect(api.connectCloudAccount).not.toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();
});

it('clears password fields on recovery failure and hides raw errors on back', async () => {
  const {api, host, switchMode, click} = await setup();
  await switchMode();
  await click([...host.querySelectorAll('button')].find(button => button.textContent === 'Passwort vergessen?')!);
  const form = host.querySelector<HTMLFormElement>('.cloud-password-reset')!;
  const proof = 'BLS1.' + randomBytes(32).toString('base64url');
  api.recoverCloudPassword.mockRejectedValueOnce(new Error('CLOUD_INVALID ' + proof));
  form.querySelector<HTMLInputElement>('[name=username]')!.value = username;
  const secrets = [...form.querySelectorAll<HTMLInputElement>('input[type=password]')];
  for (const field of secrets) field.value = field.name === 'recoveryCode' ? proof : password;
  await click(form.querySelector<HTMLButtonElement>('[type=submit]')!);
  expect(form.textContent).toContain('Notfallcode');
  expect(form.textContent).not.toContain(proof);
  expect(secrets.every(field => field.value === '')).toBe(true);
  await click(form.querySelector<HTMLButtonElement>('button[type=button]')!);
  expect(host.querySelector('.cloud-password-reset')).toBeNull();
  expect(api.connectCloudAccount).not.toHaveBeenCalled();
});

it('replaces the checked code field with the destination and clears credentials on switching codes', async () => {
  const { host, api, click, code, input, enter } = await setup();
  const first = cloudCode();
  await code(first);
  expect(input('[autocomplete=off]')).toBeNull();
  expect(host.innerHTML).not.toContain(first);
  await enter();
  const old = input('[name=password]');
  await click(host.querySelector<HTMLButtonElement>('.team-invitation-change')!);
  expect(input('[autocomplete=off]').value).toBe('');
  expect(old.value).toBe('');
  expect(host.querySelector('.team-code-summary')).toBeNull();
  expect(api.connectCloudAccount).not.toHaveBeenCalled();
});

it('only extracts a code from a two-line message for the configured team site', async () => {
  const { invitationText } = await import('../../src/renderer/components/TeamInvitationCheck');
  const token = 'BLC1.' + 'x'.repeat(43);
  const host = 'https://team.example.test';
  expect(invitationText(host + '/cloud/join\r\n' + token, host)).toBe(token);
  expect(invitationText(token, host)).toBe(token);
  expect(invitationText('https://wrong.example/cloud/join\n' + token, host)).toBeNull();
  expect(invitationText(host + '/cloud/join?code=' + token, host)).toBeNull();
  expect(invitationText(host + '/cloud/join\n' + token, null)).toBeNull();
  expect(invitationText(host + '/cloud/join\n' + token + '\n' + token, host)).toBeNull();
});
