// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccountGithub, useGithubAccount } from '../../src/renderer/components/AccountGithub';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { PersonalGithubAction, PersonalGithubResult } from '../../src/shared/account-github';

const octo = { id: '4711', login: 'octo-tester', connectedAt: '2026-12-01T10:00:00.000Z' };
const start = Date.parse('2026-12-22T09:00:00.000Z');
const code = 'WDJB-MJHT';
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.useFakeTimers({ now: start });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); vi.unstubAllGlobals(); vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'clipboard');
});

function setup(connection: typeof octo | null = null, available = true) {
  const service = { connection, available, attempts: 0 };
  const status = () => ({ available: service.available, connection: service.connection });
  const answers: Array<() => PersonalGithubResult | Promise<PersonalGithubResult>> = [];
  const personalGithub = vi.fn(async (input: PersonalGithubAction): Promise<PersonalGithubResult> => {
    switch (input.action) {
      case 'status': return { action: 'status', ...status() };
      case 'start': return { action: 'start', attemptId: 'attempt-' + ++service.attempts, userCode: code,
        expiresAt: new Date(Date.now() + 900_000).toISOString(), interval: 5 };
      case 'check': return answers.shift()?.() ?? { action: 'check', state: 'pending', retryAfter: 5 };
      case 'cancel': return { action: 'cancel' };
      case 'disconnect': service.connection = null; return { action: 'disconnect', ...status() };
    }
  });
  const openGithubVerification = vi.fn(async () => undefined);
  const writeText = vi.fn(async (_text: string) => undefined);
  vi.stubGlobal('studio', { personalGithub, openGithubVerification });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const busy = vi.fn();
  function Page({ accountId }: { accountId: string }) {
    return <AccountGithub accountId={accountId} github={useGithubAccount(accountId)} busy={busy} />;
  }
  const render = (language: LanguagePreference = 'de', accountId = 'me') => act(async () => root.render(
    <UiLanguageContext.Provider value={language}><Page key={accountId} accountId={accountId} /></UiLanguageContext.Provider>));
  const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent === label);
  const click = (label: string) => act(async () => { expect(button(label), label).toBeTruthy(); button(label)!.click(); });
  const wait = (seconds: number) => act(async () => { await vi.advanceTimersByTimeAsync(seconds * 1000); });
  const sent = (action: PersonalGithubAction['action']) => personalGithub.mock.calls.map(([input]) => input).filter(input => input.action === action);
  const connected = (): PersonalGithubResult => { service.connection = octo; return { action: 'check', state: 'connected', connection: octo }; };
  return { service, answers, personalGithub, openGithubVerification, writeText, busy, render, button, click, wait, sent, connected };
}

it('starts only on request, shows the code and opens nothing but GitHub’s own page', async () => {
  const f = setup();
  await f.render();
  expect(f.personalGithub.mock.calls).toEqual([[{ action: 'status', accountId: 'me' }]]);
  expect(host.textContent).toContain('Lokal und für reine Planung brauchst du das nicht.');
  await f.click('GitHub verbinden');
  expect(f.sent('start')).toEqual([{ action: 'start', accountId: 'me' }]);
  expect(f.busy.mock.calls).toEqual([[true], [false]]);
  expect(host.querySelector('output')?.textContent).toBe(code);
  expect(host.textContent).toContain('github.com/login/device');
  expect(f.openGithubVerification).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(f.button('Code kopieren und GitHub öffnen'));
  await f.click('Code kopieren und GitHub öffnen');
  expect(f.writeText).toHaveBeenCalledExactlyOnceWith(code);
  expect(f.openGithubVerification).toHaveBeenCalledExactlyOnceWith();
  expect(host.textContent).toContain('Code kopiert.');
});

it('helps when copying or opening fails, because the code also works on another device', async () => {
  const f = setup();
  await f.render();
  await f.click('GitHub verbinden');
  f.writeText.mockRejectedValueOnce(new Error('private diagnostics'));
  await f.click('Code kopieren und GitHub öffnen');
  expect(f.openGithubVerification).toHaveBeenCalledOnce();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Kopieren ging nicht. Gib den Code von Hand ein.');
  f.openGithubVerification.mockRejectedValueOnce(new Error('private diagnostics'));
  await f.click('Code kopieren und GitHub öffnen');
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('GitHub ließ sich nicht öffnen. Rufe die Adresse selbst im Browser auf.');
  expect(host.textContent).not.toContain('private diagnostics');
  expect(host.querySelector('output')?.textContent).toBe(code);
});

it('waits as long as the service asks, checks when the window returns and shows the confirmed account', async () => {
  const f = setup();
  await f.render();
  await f.click('GitHub verbinden');
  await f.wait(4);
  expect(f.sent('check')).toHaveLength(0);
  f.answers.push(() => ({ action: 'check', state: 'pending', retryAfter: 12 }));
  await f.wait(1);
  expect(f.sent('check')).toEqual([{ action: 'check', accountId: 'me', attemptId: 'attempt-1' }]);
  await f.wait(11);
  expect(f.sent('check')).toHaveLength(1);
  f.answers.push(f.connected);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(f.sent('check')).toHaveLength(2);
  expect(host.textContent).toContain('octo-tester');
  expect(host.textContent).not.toContain(code);
  expect(document.activeElement?.textContent).toContain('octo-tester');
  await f.wait(900);
  expect(f.sent('check')).toHaveLength(2);
  expect(f.sent('cancel')).toHaveLength(0);
  await act(async () => root.render(null));
  expect(f.sent('cancel')).toHaveLength(0);
});

it('ends the attempt on request and when the page closes, and never shows a late answer as its own', async () => {
  const f = setup();
  await f.render();
  await f.click('GitHub verbinden');
  let late!: () => void;
  f.answers.push(() => new Promise(resolve => { late = () => resolve({ action: 'check', state: 'denied' }); }));
  await f.wait(5);
  await f.click('Abbrechen');
  expect(f.sent('cancel')).toEqual([{ action: 'cancel', accountId: 'me', attemptId: 'attempt-1' }]);
  expect(document.activeElement).toBe(f.button('GitHub verbinden'));
  await act(async () => late());
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await f.wait(60);
  expect(f.sent('check')).toHaveLength(1);

  await f.click('GitHub verbinden');
  await f.render('de', 'someone-else');
  expect(f.sent('cancel').at(-1)).toEqual({ action: 'cancel', accountId: 'me', attemptId: 'attempt-2' });
  expect(host.textContent).not.toContain(code);
});

it('shows a connection that was stored just before the attempt was cancelled', async () => {
  const f = setup();
  await f.render();
  await f.click('GitHub verbinden');
  f.service.connection = octo;
  await f.click('Abbrechen');
  expect(host.textContent).toContain('octo-tester');
  expect(f.button('GitHub verbinden')).toBeUndefined();
});

it.each([
  ['a refusal', () => ({ action: 'check', state: 'denied' }), 'Du hast die Anfrage bei GitHub abgelehnt. Es wurde nichts verbunden.'],
  ['an expired code', () => ({ action: 'check', state: 'expired' }), 'Der Code gilt nicht mehr. Es wurde nichts verbunden.'],
  ['an account of someone else', () => { throw new Error('CLOUD_GITHUB_TAKEN private diagnostics'); },
    'Dieses GitHub-Konto gehört schon zu einem anderen Branchloom-Profil.'],
  ['an ended session', () => { throw new Error('CLOUD_EXPIRED private diagnostics'); }, 'Die Sitzung ist abgelaufen oder wurde beendet.'],
] as const)('explains %s and starts again only with a new code', async (_name, answer, message) => {
  const f = setup();
  await f.render();
  await f.click('GitHub verbinden');
  f.answers.push(answer as () => PersonalGithubResult);
  await f.wait(5);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(message);
  expect(host.textContent).not.toContain('private diagnostics');
  expect(host.textContent).not.toContain(code);
  await f.wait(60);
  expect(f.sent('check')).toHaveLength(1);
  expect(f.sent('start')).toHaveLength(1);
  await f.click('GitHub verbinden');
  expect(f.sent('start')).toHaveLength(2);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.querySelector('output')?.textContent).toBe(code);
});

it('keeps asking while the connection is down, but not beyond the end of the code', async () => {
  const f = setup();
  await f.render();
  await f.click('GitHub verbinden');
  const offline = () => { throw new Error('CLOUD_UNAVAILABLE private diagnostics'); };
  f.answers.push(offline);
  await f.wait(5);
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Gerade kommt keine Antwort. Branchloom fragt weiter nach.');
  expect(host.querySelector('output')?.textContent).toBe(code);
  await f.wait(5);
  expect(f.sent('check')).toHaveLength(2);
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Warte auf deine Bestätigung bei GitHub…');
  for (let i = 0; i < 400; i++) f.answers.push(offline);
  await f.wait(895);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Der Code gilt nicht mehr. Es wurde nichts verbunden.');
  const asked = f.sent('check').length;
  await f.wait(120);
  expect(f.sent('check')).toHaveLength(asked);
});

it('names the consequences before disconnecting exactly the account that was shown', async () => {
  const f = setup(octo);
  await f.render();
  expect(host.textContent).toContain('octo-tester');
  expect(host.querySelector('time')?.dateTime).toBe(octo.connectedAt);
  await f.click('Verbindung trennen');
  expect(f.sent('disconnect')).toHaveLength(0);
  expect(host.textContent).toContain('Deine Rechte bei GitHub ändern sich dadurch nicht.');
  expect(document.activeElement).toBe(f.button('Abbrechen'));
  await f.click('Abbrechen');
  expect(document.activeElement).toBe(f.button('Verbindung trennen'));
  await f.click('Verbindung trennen');
  let finish!: () => void;
  f.personalGithub.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ action: 'disconnect', available: true, connection: null });
  }));
  await f.click('Verbindung trennen');
  expect(f.busy).toHaveBeenLastCalledWith(true);
  expect([...host.querySelectorAll('button')].every(item => item.disabled)).toBe(true);
  await act(async () => finish());
  expect(f.sent('disconnect')).toEqual([{ action: 'disconnect', accountId: 'me', githubId: '4711' }]);
  expect(f.busy).toHaveBeenLastCalledWith(false);
  expect(host.textContent).not.toContain('octo-tester');
  expect(f.button('GitHub verbinden')).toBeTruthy();
});

it('reads the stored state again when an answer got lost or another device was faster', async () => {
  const f = setup(octo);
  await f.render();
  await f.click('Verbindung trennen');
  f.personalGithub.mockRejectedValueOnce(new Error('CLOUD_UNAVAILABLE private diagnostics'));
  await f.click('Verbindung trennen');
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Der Dienst hat nicht geantwortet. Hier siehst du den gespeicherten Stand.');
  expect(host.textContent).toContain('octo-tester');
  expect(f.sent('status')).toHaveLength(2);

  const other = setup();
  await other.render('de', 'second');
  other.service.connection = octo;
  other.personalGithub.mockRejectedValueOnce(new Error('CLOUD_GITHUB_CONNECTED'));
  await other.click('GitHub verbinden');
  expect(host.textContent).toContain('octo-tester');
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).not.toContain(code);
});

it('offers no start where the service cannot confirm accounts, and lets a failed request be repeated', async () => {
  const f = setup(null, false);
  await f.render();
  expect(host.textContent).toContain('Dieser Dienst bestätigt noch keine GitHub-Konten.');
  expect(host.querySelector('button')).toBeNull();
  const old = setup(octo, false);
  await old.render('de', 'old');
  expect(host.textContent).toContain('octo-tester');
  expect(old.button('Verbindung trennen')).toBeTruthy();
  const broken = setup();
  broken.personalGithub.mockRejectedValueOnce(new Error('CLOUD_UNAVAILABLE private diagnostics'));
  await broken.render('de', 'broken');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Der GitHub-Status konnte nicht geladen werden.');
  await broken.click('Erneut versuchen');
  expect(broken.button('GitHub verbinden')).toBeTruthy();
});

it.each([
  ['de', 'GitHub verbinden', 'Warte auf deine Bestätigung bei GitHub…'],
  ['en', 'Connect GitHub', 'Waiting for your confirmation on GitHub…'],
  ['fr', 'Connecter GitHub', 'En attente de votre confirmation sur GitHub…'],
  ['zh-CN', '关联 GitHub', '正在等待你在 GitHub 上确认…'],
  ['ru', 'Подключить GitHub', 'Ждём подтверждения на GitHub…'],
] as const)('speaks %s while it waits', async (language, connect, waiting) => {
  const f = setup();
  await f.render(language);
  await f.click(connect);
  expect(host.querySelector('[role="status"]')?.textContent).toBe(waiting);
  expect(host.querySelector('output')?.textContent).toBe(code);
});
