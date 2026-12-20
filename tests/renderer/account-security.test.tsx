// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccountSecurity } from '../../src/renderer/components/AccountSecurity';
import { AccountDirectory } from '../../src/renderer/components/AccountDirectory';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { CloudSession } from '../../src/shared/cloud-account';

const current: CloudSession = { id: 'current', current: true, createdAt: null, lastUsedAt: '2026-03-03T10:00:00.000Z',
  expiresAt: '2026-03-04T10:00:00.000Z' };
const other = { ...current, id: 'other-handle', current: false, createdAt: '2026-03-03T09:00:00.000Z' };
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
function setup() {
  const personalDeviceSessions = vi.fn(async (_id: string) => [current, other]);
  const changePersonalPassword = vi.fn(async () => undefined);
  const revokePersonalSession = vi.fn(async () => undefined);
  const busy = vi.fn();
  vi.stubGlobal('studio', { personalDeviceSessions, changePersonalPassword, revokePersonalSession });
  const render = (id = 'owner') => act(async () => root.render(<AccountSecurity accountId={id} busy={busy} />));
  const click = (name: string) => act(async () => {
    const button = [...host.querySelectorAll('button')].find(item => item.textContent === name || item.getAttribute('aria-label') === name);
    expect(button, name).toBeTruthy();
    button!.click();
  });
  const field = (name: string) => host.querySelector<HTMLInputElement>('input[name="' + name + '"]')!;
  return { render, click, field, personalDeviceSessions, revokePersonalSession, changePersonalPassword, busy };
}

it.each([
  ['de', 'Passwort und Sitzungen', 'Sitzungen werden geladen…'],
  ['en', 'Password and sessions', 'Loading sessions…'],
  ['fr', 'Mot de passe et sessions', 'Chargement des sessions…'],
  ['zh-CN', '密码与会话', '正在加载会话…'],
  ['ru', 'Пароль и сеансы', 'Загрузка сеансов…'],
] as const)('renders %s account security without starting a request and keeps it out of signed-out directories', async (language, label, loading) => {
  const f = setup();
  const go = vi.fn();
  const props = { teams: [], go, open: vi.fn(), publish: vi.fn(), add: vi.fn(), signedOut: vi.fn() };
  const signedIn = { account: { id: 'id', displayName: 'Name', username: 'name', revision: 1, picture: null }, teams: [] };
  const dir = (loggedIn: boolean) => <UiLanguageContext.Provider value={language}>
    <AccountDirectory {...props} personal={loggedIn ? signedIn : null} /></UiLanguageContext.Provider>;
  expect(renderToStaticMarkup(dir(false))).not.toContain(label);
  const panel = renderToStaticMarkup(<UiLanguageContext.Provider value={language}>
    <AccountSecurity accountId="id" busy={f.busy} /></UiLanguageContext.Provider>);
  expect(panel).toContain(label);
  expect(panel).toContain(loading);
  await act(async () => root.render(dir(true)));
  await f.click(label);
  expect(go).toHaveBeenCalledWith('security');
  expect(f.personalDeviceSessions).not.toHaveBeenCalled();
});

it('confirms the selected other session only and disables repeated submissions until it ends', async () => {
  const f = setup();
  await f.render();
  expect(f.personalDeviceSessions).toHaveBeenCalledWith('owner');
  expect(host.querySelector('li:first-child button')).toBeNull();
  expect(host.querySelector('li:first-child')?.textContent).toContain('Diese Sitzung');
  await f.click('Abmelden');
  expect(f.revokePersonalSession).not.toHaveBeenCalled();
  expect(host.querySelector('[role="group"]')?.textContent).toContain('Team-Agent');
  expect(document.activeElement?.textContent).toBe('Abbrechen');
  await f.click('Abbrechen');
  expect(document.activeElement?.textContent).toBe('Abmelden');
  expect(f.revokePersonalSession).not.toHaveBeenCalled();
  await f.click('Abmelden');
  let done!: () => void;
  f.revokePersonalSession.mockImplementationOnce(() => new Promise<undefined>(resolve => { done = () => resolve(undefined); }));
  f.personalDeviceSessions.mockResolvedValueOnce([current]);
  await f.click('Sitzung beenden');
  expect(f.busy).toHaveBeenLastCalledWith(true);
  expect(host.querySelector<HTMLButtonElement>('.personal-session-confirm .secondary-button')?.disabled).toBe(true);
  await act(async () => done());
  expect(f.revokePersonalSession).toHaveBeenCalledExactlyOnceWith({ accountId: 'owner', sessionId: other.id });
  expect(f.busy).toHaveBeenLastCalledWith(false);
  expect(host.querySelectorAll('li')).toHaveLength(1);
  expect(host.textContent).toContain('Andere Sitzung abgemeldet.');
  expect(f.changePersonalPassword).not.toHaveBeenCalled();
});

it('validates and clears secret inputs before the response, refreshes other sessions and makes no recovery claims', async () => {
  const f = setup();
  const currentPassword = crypto.randomUUID(), newPassword = crypto.randomUUID();
  await f.render();
  await f.click('Passwort ändern');
  expect(document.activeElement).toBe(f.field('currentPassword'));
  expect(host.textContent).toContain('Du bleibst hier angemeldet');
  expect(host.textContent).not.toContain('Notfallcode');
  const currentField = f.field('currentPassword');
  currentField.value = currentPassword;
  f.field('newPassword').value = currentPassword;
  await f.click('Passwort ändern');
  expect(host.textContent).toContain('15 bis 128');
  f.field('newPassword').value = newPassword;
  await f.click('Passwort ändern');
  expect(host.textContent).toContain('stimmen nicht überein');
  expect(f.changePersonalPassword).not.toHaveBeenCalled();
  f.field('repeatPassword').value = newPassword;
  let finish!: () => void;
  f.changePersonalPassword.mockImplementationOnce(() => new Promise<undefined>(resolve => { finish = () => resolve(undefined); }));
  f.personalDeviceSessions.mockResolvedValueOnce([current]);
  await f.click('Passwort ändern');
  expect([...host.querySelectorAll('input')].every(input => !input.value && input.disabled)).toBe(true);
  expect(f.changePersonalPassword).toHaveBeenCalledExactlyOnceWith({ accountId: 'owner', currentPassword, newPassword });
  await act(async () => finish());
  expect(host.textContent).toContain('Passwort geändert.');
  expect(host.textContent).not.toContain('Notfallcode');
  expect(host.querySelectorAll('li')).toHaveLength(1);
  expect(host.querySelector('form')).toBeNull();
});

it('keeps transport error details private and clears inaccessible sessions on refresh', async () => {
  const f = setup();
  await f.render();
  await f.click('Passwort ändern');
  f.field('currentPassword').value = crypto.randomUUID();
  f.field('newPassword').value = f.field('repeatPassword').value = crypto.randomUUID();
  f.changePersonalPassword.mockRejectedValueOnce(new Error('CLOUD_PASSWORD private-diagnostic'));
  await f.click('Passwort ändern');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Passwort stimmt nicht');
  expect(host.textContent).not.toContain('private-diagnostic');
  expect(f.field('currentPassword').value).toBe('');
  await f.click('Abbrechen');
  f.personalDeviceSessions.mockRejectedValueOnce(new Error('CLOUD_EXPIRED'));
  await f.click('Sitzungen aktualisieren');
  expect(host.querySelector('li')).toBeNull();
  expect(host.textContent).toContain('Sitzung ist abgelaufen');
  await f.click('Sitzungen aktualisieren');
  expect(host.querySelectorAll('li')).toHaveLength(2);
});

it('discards late list results, unfinished confirmations and password inputs when identities change', async () => {
  const f = setup();
  let resolve!: (value: CloudSession[]) => void;
  f.personalDeviceSessions.mockImplementationOnce(() => new Promise<CloudSession[]>(done => { resolve = done; }));
  await f.render();
  f.personalDeviceSessions.mockResolvedValueOnce([current]);
  await f.render('second');
  await act(async () => resolve([current, other]));
  expect(host.querySelectorAll('li')).toHaveLength(1);
  await f.render('third');
  await f.click('Abmelden');
  await f.render('fourth');
  expect(host.querySelector('[role="group"]')).toBeNull();
  await f.click('Passwort ändern');
  f.field('currentPassword').value = crypto.randomUUID();
  await f.render('fifth');
  expect(host.querySelector('input')).toBeNull();
  expect(f.changePersonalPassword).not.toHaveBeenCalled();
  expect(f.revokePersonalSession).not.toHaveBeenCalled();
});

it('shows the setup key and then the recovery code once and reloads devices after confirmation', async () => {
  const { render, field, click, busy, personalDeviceSessions, changePersonalPassword } = setup();
  const secret = 'BASE'.repeat(8), backupCode = 'BLM1.' + 'x'.repeat(43);
  const personalMfa = vi.fn()
    .mockResolvedValueOnce({ action: 'status', enabled: false, setupAvailable: true })
    .mockResolvedValueOnce({ action: 'setup', secret, expiresAt: new Date(Date.now() + 300000).toISOString() })
    .mockResolvedValueOnce({ action: 'confirm', backupCode })
    .mockResolvedValue({ action: 'status', enabled: true, setupAvailable: true });
  Object.assign(window.studio, { personalMfa });
  await render();
  await click('Anmeldung in zwei SchrittenEinrichten');
  const currentPassword = 'An example phrase 42';
  const password = field('currentPassword');
  password.value = currentPassword;
  await click('Einrichten');
  expect(personalMfa).toHaveBeenLastCalledWith({ action: 'setup', accountId: 'owner', currentPassword });
  const key = host.querySelector<HTMLInputElement>('.personal-one-time')!;
  expect(key.value).toBe(secret);
  expect(host.innerHTML).not.toContain(secret);
  field('totp').value = '123456';
  await click('Code prüfen und aktivieren');
  expect(personalMfa).toHaveBeenLastCalledWith({ action: 'confirm', accountId: 'owner', currentPassword, totp: '123456' });
  expect(busy).toHaveBeenLastCalledWith(false);
  expect(personalDeviceSessions).toHaveBeenCalledTimes(2);
  expect(password.value).toBe('');
  expect(key.value).toBe('');
  const recovery = host.querySelector<HTMLInputElement>('.personal-one-time')!;
  expect(recovery.value).toBe(backupCode);
  expect(host.innerHTML).not.toContain(backupCode);
  await click('Ersatzcode gesichert');
  expect(recovery.value).toBe('');
  await act(async () => host.querySelectorAll<HTMLButtonElement>('.account-project')[1]!.click());
  field('currentPassword').value = currentPassword;
  field('newPassword').value = field('repeatPassword').value = currentPassword + '!';
  await act(async () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
  expect(changePersonalPassword).not.toHaveBeenCalled();
  field('totp').value = '001234';
  await act(async () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
  expect(changePersonalPassword).toHaveBeenCalledWith({ accountId: 'owner', currentPassword, newPassword: currentPassword + '!', totp: '001234' });
});

it('treats a late setup response as belonging to the former user', async () => {
  const { render, click, field } = setup();
  let resolve!: (value: object) => void;
  const personalMfa = vi.fn().mockResolvedValueOnce({ action: 'status', enabled: false, setupAvailable: true })
    .mockImplementationOnce(() => new Promise(done => { resolve = done; }))
    .mockResolvedValue({ action: 'status', enabled: false, setupAvailable: false });
  Object.assign(window.studio, { personalMfa });
  await render();
  await click('Anmeldung in zwei SchrittenEinrichten');
  const password = field('currentPassword');
  password.value = 'An example phrase 42';
  await click('Einrichten');
  await render('other');
  await act(async () => resolve({ action: 'setup', secret: 'BASE'.repeat(8), expiresAt: new Date(Date.now() + 60000).toISOString() }));
  expect(host.querySelector('.personal-one-time')).toBeNull();
  expect(host.querySelector('.personal-factor')).toBeNull();
  expect(password.value).toBe('');
});
