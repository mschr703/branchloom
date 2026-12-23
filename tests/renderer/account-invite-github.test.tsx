// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccountHub } from '../../src/renderer/components/AccountHub';
import { teamAccessText } from '../../src/renderer/components/team-access-language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { AccountInvitation, Membership, PersonalAccount } from '../../src/shared/personal-account';
import type { PersonalGithubAction, PersonalGithubResult } from '../../src/shared/account-github';

const octo = { id: '4711', login: 'octo-tester', connectedAt: '2026-12-01T10:00:00.000Z' };
const me: PersonalAccount = { account: { id: 'me', username: 'alex_1', displayName: 'Alex', picture: null, revision: 1 }, teams: [] };
const invite = { workspaceId: 'ws', workspaceName: 'New Studio', projectName: 'New editor', previewId: 'preview-1',
  expiresAt: '2099-01-01T00:00:00.000Z', role: 'developer', githubRequired: true } as const;
const join = 'Team beitreten';
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
const needsDialog = !HTMLDialogElement.prototype.showModal;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-22T09:00:00.000Z'), toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  if (needsDialog) {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  }
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); vi.unstubAllGlobals(); vi.useRealTimers();
  if (needsDialog) { Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close'); }
});

function setup({ invitation = invite as AccountInvitation, connection = null as typeof octo | null, available = true, teams = [] as Membership[],
  page = 'join' as 'join' | 'teams' } = {}) {
  const service = { invitation, connection, available, broken: false };
  const personalGithub = vi.fn(async (input: PersonalGithubAction): Promise<PersonalGithubResult> => {
    if (service.broken) throw new Error('CLOUD_UNAVAILABLE');
    if (input.action === 'start') return { action: 'start', attemptId: 'attempt', userCode: 'WDJB-MJHT',
      expiresAt: '2026-12-22T09:15:00.000Z', interval: 5 };
    if (input.action === 'check') { service.connection = octo; return { action: 'check', state: 'connected', connection: octo }; }
    if (input.action === 'cancel') return { action: 'cancel' };
    return { action: input.action, available: service.available, connection: service.connection };
  });
  let personal: PersonalAccount | null = { ...me, teams };
  const api = {
    personalGithub, openGithubVerification: vi.fn(async () => undefined), pendingTeamTransfers: vi.fn(async () => []),
    localTeamDirectory: vi.fn(async () => []), transferredProjects: vi.fn(async () => []),
    cloudAccountOrigin: vi.fn(async () => 'https://account.example'), personalAccountSupported: vi.fn(async () => true),
    inspectAccountInvitation: vi.fn(async () => service.invitation),
    personalAccount: vi.fn(async (input: { action: string }) => { void input; return personal; }),
  };
  vi.stubGlobal('studio', api);
  const none = vi.fn();
  const draw = (language: LanguagePreference = 'de') => root.render(<UiLanguageContext.Provider value={language}>
    <AccountHub target={page === 'join' ? { page, code: 'FAKE-CODE-FOR-TESTS' } : { page }} personal={personal} reload={async () => personal}
      replace={next => { personal = next; draw(language); }} connections={[]} teamProjects={[]} projects={[]} activeId={null} close={none}
      refresh={none} beforeTransfer={() => true} onSignedOut={none} onCreateLocal={none} onOpenLocal={none} onConnected={none} onOpen={none} />
  </UiLanguageContext.Provider>);
  const render = (language?: LanguagePreference) => act(async () => draw(language));
  const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
  const click = (label: string) => act(async () => { expect(button(label), label).toBeTruthy(); button(label)!.click(); });
  const wait = (seconds: number) => act(async () => { await vi.advanceTimersByTimeAsync(seconds * 1000); });
  const summary = () => host.querySelector('.team-code-summary')?.textContent ?? '';
  const name = () => host.querySelector<HTMLInputElement>('form input:not([type="checkbox"])');
  return { service, api, render, button, click, wait, summary, name };
}

it('shows the team first, then asks for GitHub and joins only after the confirmation', async () => {
  const f = setup();
  await f.render();
  for (const text of ['New Studio', 'New editor', 'Entwicklung', 'GitHub-Verbindung erforderlich']) expect(f.summary()).toContain(text);
  expect(host.textContent).toContain('Für diese Einladung brauchst du ein bestätigtes GitHub-Konto.');
  expect(f.button(join)).toBeUndefined();
  expect(f.name()).toBeNull();
  expect(f.api.personalGithub).toHaveBeenCalledExactlyOnceWith({ action: 'status', accountId: 'me' });

  await f.click('GitHub verbinden');
  expect(f.summary()).toContain('New Studio');
  expect(host.querySelector('output')?.textContent).toBe('WDJB-MJHT');
  await f.wait(5);
  expect(host.textContent).toContain('Du trittst mit dem GitHub-Konto octo-tester bei.');
  expect(document.activeElement).toBe(f.name());
  expect(f.api.personalAccount).not.toHaveBeenCalled();
  expect(f.api.inspectAccountInvitation).toHaveBeenCalledOnce();
  await f.click(join);
  expect(f.api.personalAccount).toHaveBeenCalledExactlyOnceWith({ action: 'accept', accountId: 'me', previewId: 'preview-1',
    displayName: 'Alex', sharePicture: false });
});

it('goes straight to the name when the account is already confirmed', async () => {
  const f = setup({ connection: octo });
  await f.render();
  expect(host.textContent).toContain('Du trittst mit dem GitHub-Konto octo-tester bei.');
  expect(f.button(join)).toBeTruthy();
  expect(f.button('GitHub verbinden')).toBeUndefined();
});

it.each(['timer', 'visibilitychange', 'click'] as const)('blocks an open invitation when its expiry is detected by %s', async trigger => {
  const deadline = Date.now() + 5000;
  const f = setup({ connection: octo, invitation: { ...invite, expiresAt: new Date(deadline).toISOString() } });
  await f.render();
  await f.wait(4.999);
  expect(f.button(join)?.disabled).toBe(false);
  expect(host.textContent).not.toContain(teamAccessText.de.inviteExpired);

  if (trigger === 'timer') {
    await f.wait(0.001);
  } else {
    // A suspended window can resume after the deadline before its timer runs.
    vi.setSystemTime(deadline + 1000);
    if (trigger === 'visibilitychange') {
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    } else {
      await f.click(join);
    }
  }

  expect(f.api.personalAccount).not.toHaveBeenCalled();
  expect(host.textContent).toContain(teamAccessText.de.inviteExpired);
  expect(f.button(join)?.disabled).not.toBe(false);
  await f.click(teamAccessText.de.changeCode);
  expect(host.textContent).not.toContain(teamAccessText.de.inviteExpired);
});

it('lets a planning code without the condition join without GitHub and names the limits', async () => {
  const f = setup({ invitation: { ...invite, planningOnly: true, githubRequired: false } });
  await f.render();
  expect(f.summary()).toContain('Nur Planung');
  expect(f.summary()).not.toContain('Entwicklung');
  expect(f.summary()).toContain('Du kannst mitplanen. Quellcode, Code-Belege und Agentenstarts sind für dich gesperrt.');
  expect(f.summary()).toContain('Ohne GitHub-Verbindung möglich');
  expect(f.summary()).not.toContain('Freigabe des Owners');
  expect(host.textContent).not.toContain('Du trittst mit dem GitHub-Konto');
  expect(f.button(join)).toBeTruthy();
});

it('asks nothing about GitHub when an older service does not mention it', async () => {
  const f = setup({ invitation: { ...invite, githubRequired: undefined } });
  await f.render();
  expect(f.summary()).not.toContain('GitHub');
  expect(f.button(join)).toBeTruthy();
});

it('keeps the preview when the GitHub status cannot be read and tries again on request', async () => {
  const f = setup();
  f.service.broken = true;
  await f.render();
  expect(f.summary()).toContain('New Studio');
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Der GitHub-Status konnte nicht geladen werden.');
  expect(f.button(join)).toBeUndefined();
  f.service.broken = false; f.service.connection = octo;
  await f.click('Erneut versuchen');
  expect(f.button(join)).toBeTruthy();
});

it('says so when the service cannot confirm an account that the code requires', async () => {
  const f = setup({ available: false });
  await f.render();
  expect(host.textContent).toContain('Dieser Dienst bestätigt noch keine GitHub-Konten.');
  expect(f.button('GitHub verbinden')).toBeUndefined();
  expect(f.button(join)).toBeUndefined();
  expect(f.button('Code ändern')).toBeTruthy();
});

it('returns to the connection when it was removed elsewhere just before joining', async () => {
  const f = setup({ connection: octo });
  await f.render();
  f.api.personalAccount.mockRejectedValueOnce(new Error('CLOUD_INVITE_GITHUB private diagnostics'));
  f.service.connection = null;
  await f.click(join);
  expect([...host.querySelectorAll('[role="alert"]')].map(item => item.textContent)).toEqual([
    'Dein GitHub-Konto ist nicht mehr verbunden. Verbinde es erneut, dann kannst du beitreten.']);
  expect(host.textContent).not.toContain('private diagnostics');
  expect(f.summary()).toContain('New Studio');
  expect(f.button(join)).toBeUndefined();
  await f.click('GitHub verbinden');
  await f.wait(5);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await f.click(join);
  expect(f.api.personalAccount).toHaveBeenCalledTimes(2);
});

it('names planning only in the list of teams', async () => {
  const team: Membership = { workspaceId: 'ws', workspaceName: 'New Studio', memberId: 'member', displayName: 'Alex', role: 'developer',
    planningOnly: true, projects: [{ id: 'editor', name: 'Editor' }] };
  const f = setup({ page: 'teams', teams: [team] });
  await f.render();
  expect(host.querySelector('.account-team')?.textContent).toContain('Cloud · Nur Planung');
});

it.each([
  ['en', 'You need a confirmed GitHub account for this invitation.', 'GitHub connection required'],
  ['fr', 'Cette invitation demande un compte GitHub confirmé.', 'Connexion GitHub obligatoire'],
  ['zh-CN', '此邀请需要已确认的 GitHub 账号。', '需要关联 GitHub'],
  ['ru', 'Для этого приглашения нужен подтверждённый аккаунт GitHub.', 'Требуется подключение GitHub'],
] as const)('explains the condition in %s', async (language, intro, condition) => {
  const f = setup();
  await f.render(language);
  expect(host.textContent).toContain(intro);
  expect(f.summary()).toContain(condition);
});
