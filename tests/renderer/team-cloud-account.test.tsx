// @vitest-environment jsdom
import { randomBytes, randomUUID } from 'node:crypto';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamWorkspaceSettings } from '../../src/renderer/components/TeamWorkspaceSettings';
import { makeTeamInviteCode } from '../../src/shared/team-invite-code';

const origin = 'https://cloud.example.org';
const ownServer = 'https://team.example.org';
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
    inspectTeamInviteCode: vi.fn(async (value: string) => ({ coordinatorUrl: value.startsWith('BLC1.') ? origin : ownServer })),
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
  const code = (value: string) => fill('input[autocomplete="off"]', value);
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
  expect(input('[autocomplete="name"]')).not.toBeNull();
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
  expect(input('[autocomplete="name"]')).not.toBeNull();
});

it('requires explicit rejoin on a new code and never preserves the old password across that choice', async () => {
  const { api, code, input, enter, submit, click } = await setup();
  const inviteCode = cloudCode();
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
    expect(form().querySelector('input[type=password]')).toBeNull();
    await act(async () => { form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(api.joinTeam).not.toHaveBeenCalled();
    expect(api.connectCloudAccount).not.toHaveBeenCalled();
  });

it('blocks incomplete, stale and mismatched cloud invitations even on a direct form submit', async () => {
  const { api, form, input, code, submit } = await setup();
  await code('BLC1.');
  expect(input('[name=password]')?.disabled).toBe(true);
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
