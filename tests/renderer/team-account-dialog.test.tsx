// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamAccountButton } from '../../src/renderer/components/TeamAccountDialog';
import type { CloudSession } from '../../src/shared/cloud-account';

const createdAt = '2026-02-01T10:00:00.000Z';
const lastUsedAt = '2026-02-01T10:15:00.000Z';
const expiresAt = '2026-02-01T12:15:00.000Z';
const local: CloudSession = { id: 'local', current: true, createdAt: null, lastUsedAt, expiresAt };
const other: CloudSession = { id: 'other', current: false, createdAt, lastUsedAt, expiresAt };
let cleanup: () => Promise<void>;
afterEach(async () => { await cleanup?.(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function setup() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const active = [local, other];
  const api = {
    cloudDeviceSessions: vi.fn(async () => [...active]),
    connectCloudAccount: vi.fn().mockResolvedValue({ workspaceId: 'first', displayName: 'Jo' }),
    revokeCloudSession: vi.fn(async () => { active.pop(); }),
    disconnectCloudAccount: vi.fn().mockResolvedValue(undefined),
    changeCloudPassword: vi.fn(async () => { active.pop(); }),
  };
  vi.stubGlobal('studio', api);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const missing = !HTMLDialogElement.prototype.showModal;
  if (missing) {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  }
  cleanup = async () => {
    await act(async () => root.unmount());
    host.remove();
    if (missing) {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
    }
  };
  const signedOut = vi.fn();
  const renewed = vi.fn();
  const render = async (id: string) => act(async () => root.render(
    <TeamAccountButton workspaceId={id} displayName="Jo" onSignedOut={signedOut} onReconnected={renewed} />));
  const click = async (description: string) => {
    const button = Array.from(host.querySelectorAll('button'))
      .find(node => node.textContent === description || node.getAttribute('aria-label') === description);
    expect(button, description).toBeDefined();
    await act(async () => button!.click());
  };
  await render('first');
  await click('Mein Konto');
  return { host, api, click, render, signedOut, renewed };
}

it('keeps current sign-out distinct from another session and requires confirmation for the latter', async () => {
  const { host, api, click, signedOut } = await setup();
  expect(api.cloudDeviceSessions).toHaveBeenCalledWith('first');
  expect(host.querySelectorAll('.team-account-sessions li')).toHaveLength(2);
  expect(host.textContent).toContain('Diese Sitzung');
  await click('Abmelden');
  expect(api.revokeCloudSession).not.toHaveBeenCalled();
  await click('Abbrechen');
  await click('Abmelden');
  await click('Sitzung beenden');
  expect(api.revokeCloudSession).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'first', sessionId: 'other' });
  expect(host.querySelectorAll('.team-account-sessions li')).toHaveLength(1);
  expect(signedOut).not.toHaveBeenCalled();
  api.disconnectCloudAccount.mockRejectedValueOnce(new Error('CLOUD_ACTIVE'));
  await click('Auf diesem Gerät abmelden');
  expect(host.textContent).toContain('Team-Agenten');
  expect(signedOut).not.toHaveBeenCalled();
  await click('Auf diesem Gerät abmelden');
  expect(signedOut).toHaveBeenCalledExactlyOnceWith('first');
  expect(host.querySelector('dialog')).toBeNull();
});

it('limits secrets to form fields and the password request, resets on failure, and refreshes the other sessions', async () => {
  const { host, api, click } = await setup();
  await click('Passwort ändern');
  const input = (name: string) => host.querySelector<HTMLInputElement>('input[name="' + name + '"]')!;
  const submit = () => act(async () => host.querySelector('form')!.requestSubmit());
  const currentPassword = crypto.randomUUID();
  const newPassword = crypto.randomUUID();
  input('currentPassword').value = currentPassword;
  input('newPassword').value = newPassword;
  input('confirmation').value = currentPassword;
  await submit();
  expect(api.changeCloudPassword).not.toHaveBeenCalled();
  expect(host.textContent).toContain('stimmen nicht');
  input('confirmation').value = newPassword;
  api.changeCloudPassword.mockRejectedValueOnce(new Error('CLOUD_PASSWORD ' + currentPassword));
  await submit();
  expect(input('currentPassword').value).toBe('');
  expect(host.textContent).toContain('bisherige Passwort');
  expect(host.innerHTML).not.toContain(currentPassword);
  input('currentPassword').value = currentPassword;
  await submit();
  expect(api.changeCloudPassword).toHaveBeenLastCalledWith({ workspaceId: 'first', currentPassword, newPassword });
  expect(host.querySelector('form')).toBeNull();
  expect(host.textContent).toContain('Passwort geändert');
  expect(host.querySelectorAll('.team-account-sessions li')).toHaveLength(1);
});

it('ignores late responses after the project changes and removes stale sessions on failure', async () => {
  const { host, api, click, render } = await setup();
  let resolve!: (items: CloudSession[]) => void;
  api.cloudDeviceSessions.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await click('Sitzungen aktualisieren');
  api.cloudDeviceSessions.mockRejectedValueOnce(new Error('CLOUD_EXPIRED'));
  await render('second');
  await act(async () => resolve([local, other]));
  expect(host.querySelector('.team-account-sessions')).toBeNull();
  expect(host.textContent).toContain('abgelaufen');
  expect(api.revokeCloudSession).not.toHaveBeenCalled();
});

it('renews an expired session for the saved account with no invitation or preliminary logout', async () => {
  const { host, api, click, renewed, signedOut } = await setup();
  api.cloudDeviceSessions.mockRejectedValueOnce(new Error('CLOUD_EXPIRED'));
  await click('Sitzungen aktualisieren');
  const field = host.querySelector<HTMLInputElement>('.team-reconnect input[type=password]')!;
  const password = crypto.randomUUID();
  field.value = password;
  api.connectCloudAccount.mockRejectedValueOnce(new Error('CLOUD_INVALID ' + password));
  await click('Erneut anmelden');
  expect(field.value).toBe('');
  expect(host.textContent).not.toContain(password);
  expect(host.textContent).toContain('neue Einladung');
  expect(renewed).not.toHaveBeenCalled();
  field.value = password;
  await click('Erneut anmelden');
  expect(api.connectCloudAccount).toHaveBeenLastCalledWith({ username: 'Jo', password });
  expect(renewed).toHaveBeenCalledExactlyOnceWith('first');
  expect(host.querySelector('dialog')).toBeNull();
  expect(api.disconnectCloudAccount).not.toHaveBeenCalled();
  expect(signedOut).not.toHaveBeenCalled();
});
