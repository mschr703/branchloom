// @vitest-environment jsdom
import { randomBytes } from 'node:crypto';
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
const recoveryCode = () => 'BLS1.' + randomBytes(32).toString('base64url');
let cleanup: () => Promise<void>;
afterEach(async () => { await cleanup?.(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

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
    issueCloudRecovery: vi.fn().mockImplementation(async () => ({ code: recoveryCode() })),
    recoverCloudPassword: vi.fn().mockResolvedValue(undefined),
    cloudAccountOrigin: vi.fn().mockResolvedValue('https://cloud.example.test'),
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
  const render = async (id: string, displayName = 'Jo') => act(async () => root.render(
    <TeamAccountButton workspaceId={id} displayName={displayName} onSignedOut={signedOut} onReconnected={renewed} />));
  const click = async (description: string) => {
    const button = Array.from((host.querySelector('dialog') ?? host).querySelectorAll('button'))
      .find(node => node.textContent === description || node.getAttribute('aria-label') === description);
    expect(button, description).toBeDefined();
    await act(async () => button!.click());
  };
  const field = (name: string) => host.querySelector<HTMLInputElement>('input[name="' + name + '"]')!;
  const escape = async () => act(async () => {
    host.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true }));
  });
  const issue = async () => {
    await click('Notfallcode');
    field('currentPassword').value = crypto.randomUUID();
    await click('Notfallcode erstellen');
  };
  await render('first');
  await click('Mein Konto');
  return { host, api, click, render, signedOut, renewed, field, escape, issue };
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
  expect(host.textContent).toContain('Notfallcode wird ungültig');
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
  expect(host.textContent).toContain('Notfallcode ist ungültig');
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

it('explains how to reconnect after rejoining elsewhere and never signs out without confirmation from the server', async () => {
  const { host, api, click, renewed, signedOut } = await setup();
  api.cloudDeviceSessions.mockRejectedValueOnce(new Error('CLOUD_EXPIRED'));
  await click('Sitzungen aktualisieren');
  const password = crypto.randomUUID();
  const field = host.querySelector<HTMLInputElement>('.team-reconnect input[type=password]')!;
  field.value = password;
  api.connectCloudAccount.mockRejectedValueOnce(new Error('CLOUD_CONFLICT ' + password));
  await click('Erneut anmelden');
  expect(field.value).toBe('');
  expect(host.textContent).not.toContain(password);
  expect(host.querySelector('[role=alert]')?.textContent).toContain('anderen Gerät');
  expect(host.textContent).toContain('„Anmelden“');
  expect(host.textContent).toContain('früheren Mitgliedschaft');
  expect(api.disconnectCloudAccount).not.toHaveBeenCalled();
  expect(renewed).not.toHaveBeenCalled();
  api.disconnectCloudAccount.mockRejectedValueOnce(new Error('CLOUD_UNAVAILABLE'));
  await click('Auf diesem Gerät abmelden');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('gespeichert');
  expect(signedOut).not.toHaveBeenCalled();
  await click('Auf diesem Gerät abmelden');
  expect(signedOut).toHaveBeenCalledExactlyOnceWith('first');
  expect(api.connectCloudAccount).toHaveBeenCalledTimes(1);
  expect(host.querySelector('dialog')).toBeNull();
});

it('clears password fields and ignores late renewal when the account changes in the same workspace', async () => {
  const { host, api, click, render, renewed } = await setup();
  await click('Passwort ändern');
  const fields = Array.from(host.querySelectorAll<HTMLInputElement>('input[type=password]'));
  expect(fields).toHaveLength(3);
  for (const field of fields) field.value = crypto.randomUUID();
  api.cloudDeviceSessions.mockRejectedValueOnce(new Error('CLOUD_EXPIRED'));
  await render('first', 'Ada');
  expect(fields.every(field => field.value === '')).toBe(true);
  let finish!: () => void;
  api.connectCloudAccount.mockReturnValueOnce(new Promise(resolve => {
    finish = () => resolve({ workspaceId: 'first', displayName: 'Ada' });
  }));
  host.querySelector<HTMLInputElement>('.team-reconnect input[type=password]')!.value = crypto.randomUUID();
  await click('Erneut anmelden');
  await render('first', 'Bea');
  await act(async () => finish());
  expect(host.querySelector('dialog h2')?.textContent).toBe('Bea');
  expect(renewed).not.toHaveBeenCalled();
});

it('keeps an unconfirmed logout visible when an older session list arrives', async () => {
  const { host, api, click, signedOut } = await setup();
  let finish!: (items: CloudSession[]) => void;
  api.cloudDeviceSessions.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await click('Sitzungen aktualisieren');
  api.disconnectCloudAccount.mockRejectedValueOnce(new Error('CLOUD_UNAVAILABLE'));
  await click('Auf diesem Gerät abmelden');
  await act(async () => finish([local]));
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Abmeldung nicht bestätigt');
  expect(host.querySelector('.team-account-sessions')).toBeNull();
  expect(signedOut).not.toHaveBeenCalled();
});

it('reports delayed sign-out for the original workspace without dismissing the next dialog', async () => {
  const { host, api, click, render, signedOut } = await setup();
  let finish!: () => void;
  api.disconnectCloudAccount.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  await click('Auf diesem Gerät abmelden');
  await render('second', 'Bea');
  await act(async () => finish());
  expect(signedOut).toHaveBeenCalledExactlyOnceWith('first');
  expect(host.querySelector('dialog h2')?.textContent).toBe('Bea');
});

it('requires a current session and password, reveals only on request and never stores or copies a code', async () => {
  const { host, api, click, field } = await setup();
  const clipboard = { writeText: vi.fn(), write: vi.fn() };
  vi.stubGlobal('navigator', { clipboard });
  const stored = vi.spyOn(Storage.prototype, 'setItem');
  api.cloudDeviceSessions.mockResolvedValueOnce([other]);
  await click('Sitzungen aktualisieren');
  expect(host.textContent).not.toContain('Notfallcode');
  await click('Sitzungen aktualisieren');
  await click('Notfallcode');
  expect(host.textContent).toContain('erneuter Teambeitritt');
  const password = field('currentPassword');
  expect(document.activeElement).toBe(password);
  password.value = 'short';
  await click('Notfallcode erstellen');
  expect(api.issueCloudRecovery).not.toHaveBeenCalled();
  const currentPassword = crypto.randomUUID();
  const code = recoveryCode();
  api.issueCloudRecovery.mockResolvedValueOnce({ code });
  password.value = currentPassword;
  await click('Notfallcode erstellen');
  expect(api.issueCloudRecovery).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'first', currentPassword });
  expect(password.value).toBe('');
  expect(host.querySelector('textarea')).toBeNull();
  expect(document.activeElement?.textContent).toBe('Code anzeigen');
  await click('Code anzeigen');
  const output = host.querySelector('textarea')!;
  expect(output.readOnly && output.value === code).toBe(true);
  expect(document.activeElement).toBe(output);
  expect(host.innerHTML.includes(code) || host.innerHTML.includes(currentPassword)).toBe(false);
  await click('Code ausblenden');
  expect(output.value).toBe('');
  expect(host.querySelector('textarea')).toBeNull();
  await click('Fertig');
  expect(document.activeElement?.textContent).toBe('Notfallcode');
  await click('Auf diesem Gerät abmelden');
  expect(host.querySelector('dialog')).toBeNull();
  expect(clipboard.writeText).not.toHaveBeenCalled();
  expect(clipboard.write).not.toHaveBeenCalled();
  expect(stored).not.toHaveBeenCalled();
});

it('removes a revealed code two minutes after issuance even if the user toggles it', async () => {
  const { host, api, click, issue, field } = await setup();
  vi.useFakeTimers();
  await issue();
  await click('Code anzeigen');
  await act(async () => { vi.advanceTimersByTime(119_000); });
  const firstView = host.querySelector('textarea')!;
  await act(async () => { window.dispatchEvent(new Event('blur')); });
  expect(firstView.value).toBe('');
  expect(host.querySelector('textarea')).toBeNull();
  await click('Code anzeigen');
  const output = host.querySelector('textarea')!;
  expect(output.value.length).toBe(48);
  await act(async () => { vi.advanceTimersByTime(1_000); });
  expect(output.value).toBe('');
  expect(host.querySelector('textarea')).toBeNull();
  expect(host.textContent).toContain('Anzeige ist beendet');
  expect(document.activeElement).toBe(field('currentPassword'));
  expect(api.issueCloudRecovery).toHaveBeenCalledTimes(1);
});

it('clears password and code fields on Escape, returns focus, and scrubs detached fields on close or account change', async () => {
  const { host, api, click, issue, escape, field, render } = await setup();
  await click('Passwort ändern');
  const password = field('currentPassword');
  password.value = crypto.randomUUID();
  await escape();
  expect(password.value).toBe('');
  expect(document.activeElement?.textContent).toBe('Passwort ändern');
  expect(api.changeCloudPassword).not.toHaveBeenCalled();
  await click('Notfallcode');
  const input = field('currentPassword');
  input.value = crypto.randomUUID();
  await click('Konto');
  expect(input.value).toBe('');
  expect(api.issueCloudRecovery).not.toHaveBeenCalled();
  for (const leave of [escape, () => render('first', 'Ada'), () => click('Schließen')]) {
    await issue();
    await click('Code anzeigen');
    const output = host.querySelector('textarea')!;
    expect(output.value.length).toBe(48);
    await leave();
    expect(output.value).toBe('');
    expect(host.querySelector('textarea')).toBeNull();
    expect(host.textContent).not.toContain('Code anzeigen');
  }
});

it('blocks repeat requests and dialog cancellation in flight, then ignores a late code for another user', async () => {
  const { host, api, click, issue, render, escape } = await setup();
  let finish!: () => void;
  api.issueCloudRecovery.mockReturnValueOnce(new Promise(resolve => {
    finish = () => resolve({ code: recoveryCode() });
  }));
  await issue();
  await escape();
  await click('Konto');
  await click('Schließen');
  expect(host.querySelector('form button:disabled')).not.toBeNull();
  expect(api.issueCloudRecovery).toHaveBeenCalledTimes(1);
  await render('first', 'Bea');
  await act(async () => finish());
  expect(host.querySelector('dialog h2')?.textContent).toBe('Bea');
  expect(host.textContent).not.toContain('Code anzeigen');
});

it.each([
  ['CLOUD_INVALID', 'aktuelles Passwort'],
  ['CLOUD_PASSWORD', 'aktuelles Passwort'],
  ['CLOUD_LIMIT', 'Zu viele Versuche'],
  ['CLOUD_ACTIVE', 'Team-Agenten'],
  ['CLOUD_UPDATE', 'neuere Serverversion'],
  ['CLOUD_UNAVAILABLE', 'bisherige Notfallcode kann bereits ungültig sein'],
  ['CLOUD_RECOVERY_CHANGED', 'neuesten Code'],
  ['CLOUD_EXPIRED', 'abgelaufen'],
  ['CLOUD_LOCKED', 'nicht aktiv'],
  ['CLOUD_CONFLICT', 'Zugang hat sich geändert'],
])('filters raw issuance errors and handles %s without implicit retry', async (error, message) => {
  const { host, api, issue } = await setup();
  const secret = recoveryCode();
  api.issueCloudRecovery.mockRejectedValueOnce(new Error(error + ' ' + secret));
  await issue();
  expect(host.querySelector('[role=alert]')?.textContent).toContain(message);
  expect(host.innerHTML.includes(secret)).toBe(false);
  expect(host.textContent).not.toContain('Code anzeigen');
  expect(api.issueCloudRecovery).toHaveBeenCalledTimes(1);
  if (['CLOUD_EXPIRED', 'CLOUD_LOCKED', 'CLOUD_CONFLICT'].includes(error)) {
    expect(host.querySelector('.team-account-sessions')).toBeNull();
    expect(host.textContent).not.toContain('Notfallcode erstellen');
    expect(Boolean(host.querySelector('.team-reconnect'))).toBe(error === 'CLOUD_EXPIRED');
  } else expect(host.querySelector<HTMLInputElement>('input[type=password]')!.value).toBe('');
});

it('refuses to display unexpected or incomplete code responses', async () => {
  const { host, api, issue, field, click } = await setup();
  api.issueCloudRecovery.mockResolvedValueOnce({ code: recoveryCode().replace('BLS1.', 'BLC1.') })
    .mockResolvedValueOnce({ code: recoveryCode().slice(0, -1) });
  await issue();
  expect(host.textContent).not.toContain('Code anzeigen');
  field('currentPassword').value = crypto.randomUUID();
  await click('Notfallcode erstellen');
  expect(host.textContent).not.toContain('Code anzeigen');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('nicht bestätigen');
});

it('returns from recovery to the expired account login with clean fields on Back or Escape', async () => {
  const { host, api, click, field, escape, render } = await setup();
  api.cloudDeviceSessions.mockRejectedValueOnce(new Error('CLOUD_EXPIRED'));
  await render('first', 'Ada');
  for (const leave of [() => click('Zurück zur Anmeldung'), escape]) {
    const login = host.querySelector<HTMLInputElement>('.team-reconnect input[type=password]')!;
    login.value = crypto.randomUUID();
    await click('Passwort vergessen?');
    expect(login.value).toBe('');
    expect(host.querySelectorAll('form')).toHaveLength(1);
    expect(host.querySelector('.team-reconnect')).toBeNull();
    expect(host.querySelector('.team-account-actions')).toBeNull();
    expect(host.querySelector('input[name=username]')).toBeNull();
    const code = field('recoveryCode');
    expect(document.activeElement).toBe(code);
    code.value = recoveryCode();
    await leave();
    expect(code.value).toBe('');
    expect(document.activeElement).toBe(host.querySelector('.team-reconnect input[type=password]'));
  }
  expect(api.recoverCloudPassword).not.toHaveBeenCalled();
  expect(api.cloudDeviceSessions).toHaveBeenCalledTimes(2);
});

it('keeps recovery bound to the saved user, blocks busy dismissal and requires an explicit new sign-in', async () => {
  const { host, api, click, field, escape, render, renewed, signedOut } = await setup();
  api.cloudDeviceSessions.mockRejectedValueOnce(new Error('CLOUD_EXPIRED'));
  await render('first', 'Ada');
  await click('Passwort vergessen?');
  let finish!: () => void;
  api.recoverCloudPassword.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  const proof = recoveryCode();
  const newPassword = crypto.randomUUID();
  field('recoveryCode').value = proof;
  field('newPassword').value = field('confirmation').value = newPassword;
  await click('Passwort zurücksetzen');
  expect(api.recoverCloudPassword).toHaveBeenCalledExactlyOnceWith({ username: 'Ada', code: proof, newPassword });
  await escape();
  await click('Schließen');
  await click('Zurück zur Anmeldung');
  expect(field('recoveryCode').value).toBe('');
  await act(async () => finish());
  expect(host.querySelector('[role=status]')?.textContent).toContain('Passwort zurückgesetzt');
  const login = host.querySelector<HTMLInputElement>('.team-reconnect input[type=password]')!;
  expect(document.activeElement).toBe(login);
  expect(login.value).toBe('');
  expect(api.connectCloudAccount).not.toHaveBeenCalled();
  expect(api.disconnectCloudAccount).not.toHaveBeenCalled();
  expect(renewed).not.toHaveBeenCalled();
  expect(signedOut).not.toHaveBeenCalled();
});
