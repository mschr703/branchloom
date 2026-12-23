// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { GithubDeadlineMember } from '../../src/shared/team-github-deadline';
import type { TeamProjectMember } from '../../src/main/team-remote-client';
import { AccountActions } from '../../src/renderer/components/AccountEntry';
import { GithubDeadlineNotice } from '../../src/renderer/components/GithubDeadlineNotice';
import { githubDeadlineText } from '../../src/renderer/components/github-deadline-language';
import { TeamGithubDeadlines } from '../../src/renderer/components/TeamGithubDeadlines';
import { TeamMemberOverview } from '../../src/renderer/components/TeamWorkspaceView';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { TeamProjects } from '../../src/renderer/use-team-projects';

const day = 86_400_000;
const now = Date.parse('2026-12-23T12:00:00.000Z');
const inDays = (days: number) => new Date(now + days * day).toISOString();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function mount(api: object, open = vi.fn()) {
  vi.stubGlobal('studio', api);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); });
  const render = (view: ReactNode, language: LanguagePreference = 'de') => act(async () => root.render(
    <UiLanguageContext.Provider value={language}><AccountActions.Provider value={{ open } as never}>{view}</AccountActions.Provider></UiLanguageContext.Provider>));
  const button = (label: string) => [...host.querySelectorAll('button')].find(item => (item.ariaLabel ?? item.textContent)!.startsWith(label));
  const click = (label: string) => act(async () => button(label)!.click());
  return { host, open, render, button, click };
}

type Team = NonNullable<ReturnType<TeamProjects['checked']['get']>>;
const team = (extra: Partial<Team>): Team => ({ memberId: 'me', workspaceName: 'Studio West', role: 'developer', ...extra });
const teams = (...rows: [string, Team | null][]) => new Map(rows);

it('shows the member the earliest date with a way to connect, and reports it once', async () => {
  const noteTeamGithubDeadline = vi.fn().mockResolvedValue(undefined);
  const { host, open, render, click } = mount({ noteTeamGithubDeadline });
  await render(<GithubDeadlineNotice teams={teams(['none', team({})], ['gone', null])} />);
  expect(host.textContent).toBe('');
  const both = () => <GithubDeadlineNotice teams={teams(['north', team({ workspaceName: 'Studio Nord', githubDue: inDays(20) })],
    ['west', team({ githubDue: inDays(14) })])} />;
  await render(both());
  expect(host.textContent).toContain('Bestätige bis 6. Januar 2027');
  expect(host.textContent).toContain('pausieren deine Codeaktionen im Team „Studio West“');
  expect(host.textContent).toContain('Planung und Teamzugang bleiben');
  expect(host.textContent).toContain('Das betrifft auch: Studio Nord.');
  await render(both());
  expect(noteTeamGithubDeadline.mock.calls).toEqual([[{ workspaceId: 'west', expectedMemberId: 'me', dueAt: inDays(14) }],
    [{ workspaceId: 'north', expectedMemberId: 'me', dueAt: inDays(20) }]]);
  await click('GitHub verbinden');
  expect(open).toHaveBeenCalledExactlyOnceWith({ page: 'github' });
  // Connecting removes the date at the service, and with it the notice.
  await render(<GithubDeadlineNotice teams={teams(['west', team({})])} />);
  expect(host.textContent).toBe('');
});

it('repeats a lost report and reports nothing while the window is hidden', async () => {
  const noteTeamGithubDeadline = vi.fn().mockRejectedValueOnce(new Error('Coordinator is unavailable.')).mockResolvedValue(undefined);
  const { render } = mount({ noteTeamGithubDeadline });
  const view = () => <GithubDeadlineNotice teams={teams(['west', team({ githubDue: inDays(7) })])} />;
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  onTestFinished(() => hidden.mockRestore());
  await render(view());
  expect(noteTeamGithubDeadline).not.toHaveBeenCalled();
  hidden.mockReturnValue(false);
  for (let poll = 0; poll < 4; poll++) await render(view());
  expect(noteTeamGithubDeadline).toHaveBeenCalledTimes(2);
});

it('returns on the next day, with a new date and once code actions pause', async () => {
  const { host, render, click } = mount({ noteTeamGithubDeadline: vi.fn().mockResolvedValue(undefined) });
  const show = (extra: Partial<Team>) => render(<GithubDeadlineNotice teams={teams(['west', team(extra)])} />);
  await show({ githubDue: inDays(7) });
  await click('Morgen erinnern');
  expect(host.textContent).toBe('');
  await show({ githubDue: inDays(7) });
  expect(host.textContent).toBe('');
  await show({ githubDue: inDays(14) });
  expect(host.textContent).toContain('Bestätige bis');
  await show({ githubDue: inDays(7) });
  vi.setSystemTime(now + day);
  await show({ githubDue: inDays(7) });
  expect(host.textContent).toContain('Bestätige bis');
  await click('Morgen erinnern');
  await show({ codePaused: true });
  expect(host.textContent).toContain('Deine Codeaktionen im Team „Studio West“ pausieren.');
  expect(host.textContent).toContain('sobald du ein GitHub-Konto bestätigst');
});

const person = (memberId: string, extra: Partial<GithubDeadlineMember> = {}): GithubDeadlineMember =>
  ({ memberId, displayName: memberId, role: 'developer', state: 'open', ...extra });
const scope = { workspaceId: 'west', expectedMemberId: 'owner' };

function owner(first: GithubDeadlineMember[]) {
  const teamGithubDeadlines = vi.fn().mockResolvedValue(first);
  const onChanged = vi.fn();
  const context = mount({ teamGithubDeadlines });
  const { host } = context;
  const boxes = () => Object.fromEntries([...host.querySelectorAll<HTMLInputElement>('input[type=checkbox]')]
    .map(box => [box.closest('li')!.querySelector('strong')!.textContent, box]));
  const check = (name: string) => act(async () => boxes()[name]!.click());
  const pick = (days: number) => act(async () => [...host.querySelectorAll<HTMLInputElement>('input[type=radio]')]
    .find(radio => radio.parentElement!.textContent === `${days} Tage`)!.click());
  return { ...context, teamGithubDeadlines, onChanged, boxes, check, pick,
    show: (language?: LanguagePreference) => context.render(<TeamGithubDeadlines {...scope} onChanged={onChanged} />, language) };
}

it('lets the owner set a date after showing when it applies and what follows', async () => {
  const { host, teamGithubDeadlines, onChanged, show, button, click, boxes, check, pick } = owner([person('Kim'), person('Robin'),
    person('Lea', { state: 'required', github: { id: '7', login: 'lea-example' } })]);
  await show();
  expect(button('GitHub für Coderechte')!.textContent).toContain('2 ohne Frist');
  expect(host.querySelector('.github-deadlines-content')!.hasAttribute('hidden')).toBe(true);
  await click('GitHub für Coderechte');
  expect(Object.entries(boxes()).map(([name, box]) => [name, box.checked])).toEqual([['Kim', true], ['Robin', true]]);
  expect(host.textContent).toContain('Ohne Frist gilt die Bedingung schon für: Lea.');
  expect(host.textContent).toContain('Termin: 6. Januar 2027');
  expect(host.textContent).toContain('Bis dahin ändert sich nichts.');
  expect(teamGithubDeadlines).toHaveBeenCalledTimes(1);
  await check('Kim');
  await pick(30);
  expect(host.textContent).toContain('Termin: 22. Januar 2027');
  teamGithubDeadlines.mockResolvedValueOnce([person('Kim'), person('Robin', { state: 'deadline', dueAt: inDays(30) })]);
  await click('Frist setzen · 1');
  expect(teamGithubDeadlines).toHaveBeenLastCalledWith({ ...scope, change: { action: 'set', days: 30,
    members: [{ memberId: 'Robin', expectedDueAt: null }] } });
  expect(onChanged).toHaveBeenCalledOnce();
  expect(host.textContent).toContain('Die Frist läuft bis 22. Januar 2027');
  expect(host.textContent).toContain('Frist bis 22.01.2027 · Hinweis noch nicht angezeigt');
  expect(button('GitHub für Coderechte')!.textContent).toContain('1 ohne Frist · 1 mit Frist');
});

it('only extends or removes a date, and tells whether the notice was shown', async () => {
  const running = person('Robin', { state: 'deadline', dueAt: inDays(10), seenAt: inDays(-1) });
  const { host, teamGithubDeadlines, show, button, click, check, pick } = owner([running,
    person('Kim', { state: 'deadline', dueAt: inDays(-2), codePaused: true }),
    person('Noa', { state: 'deadline', dueAt: inDays(-2), github: { id: '9', login: 'noa-example' } })]);
  await show();
  expect(button('GitHub für Coderechte')!.textContent).toContain('2 mit Frist · 1 pausiert');
  await click('GitHub für Coderechte');
  expect(host.textContent).toContain('Frist bis 02.01.2027 · Hinweis angezeigt am 22.12.2026');
  expect(host.textContent).toContain('Codeaktionen pausieren seit 21.12.2026');
  expect(host.textContent).toContain('@noa-example bestätigt · Bedingung gilt seit 21.12.2026');
  // Nobody is chosen who already has a date.
  expect(button('Frist setzen')!.disabled).toBe(true);
  expect(button('Frist aufheben')).toBeUndefined();
  await check('Robin');
  await pick(7);
  expect(host.textContent).toContain('Für Robin gilt schon ein späterer Termin.');
  expect(button('Frist setzen')!.disabled).toBe(true);
  await pick(14);
  expect(button('Frist setzen')!.disabled).toBe(false);
  teamGithubDeadlines.mockResolvedValueOnce([person('Robin')]);
  await click('Frist aufheben');
  expect(teamGithubDeadlines).toHaveBeenLastCalledWith({ ...scope, change: { action: 'lift',
    members: [{ memberId: 'Robin', expectedDueAt: inDays(10) }] } });
  expect(host.textContent).toContain('Die Frist ist aufgehoben.');
});

it('shows what applies now after a refused or lost answer and does not repeat the change by itself', async () => {
  const { host, teamGithubDeadlines, onChanged, show, click, button } = owner([person('Robin')]);
  await show();
  await click('GitHub für Coderechte');
  teamGithubDeadlines.mockRejectedValueOnce(new Error('Team data changed. Reload before retrying.'))
    .mockResolvedValueOnce([person('Robin', { state: 'deadline', dueAt: inDays(14) })]);
  await click('Frist setzen');
  expect(host.querySelector('[role=alert]')!.textContent).toContain('Die Teamdaten haben sich inzwischen geändert');
  expect(host.textContent).toContain('Frist bis 06.01.2027');
  expect(button('Frist setzen')!.disabled).toBe(true);
  expect(onChanged).toHaveBeenCalledOnce();
  expect(teamGithubDeadlines).toHaveBeenCalledTimes(3);
  // Without any connection the last list and the choice stay.
  teamGithubDeadlines.mockRejectedValue(new Error('Coordinator is unavailable.'));
  await click('Fristen aktualisieren');
  expect(host.querySelector('[role=alert]')!.textContent).toContain('Die Fristen konnten nicht geladen werden.');
  expect(host.textContent).toContain('Frist bis 06.01.2027');
});

it('stays away when nobody is left to convert', async () => {
  const { host, show } = owner([person('Lea', { state: 'required' })]);
  await show();
  expect(host.textContent).toBe('');
});

it('names the date in the member list for the people who may see it', async () => {
  const row: TeamProjectMember = { id: 'dev', displayName: 'Bea', role: 'developer', projectAccess: 'edit', canStartAgent: false,
    canManageTask: false, canEditDraft: true, roleRevision: 0, githubDue: inDays(14) };
  const { host, render } = mount({});
  await render(<TeamMemberOverview hosted={null} projectMembers={[row, { ...row, id: 'two', displayName: 'Cem', githubDue: undefined }]}
    currentMemberId="dev" presence={[]} presenceState="live" />);
  expect([...host.querySelectorAll('.team-member-github')].map(item => item.textContent)).toEqual(['GitHub bis 06.01.2027']);
});

it('is complete in every language', async () => {
  for (const { value: language } of LANGUAGE_OPTIONS) {
    const { host, show, render } = owner([person('Robin', { state: 'deadline', dueAt: inDays(14) }), person('Kim'), person('Lea', { state: 'required' })]);
    await show(language);
    expect(host.textContent).toContain(githubDeadlineText(language)('title'));
    expect(host.textContent).not.toMatch(/[{}]|undefined|Invalid/);
    await render(<GithubDeadlineNotice teams={teams(['west', team({ codePaused: true })], ['north', team({ codePaused: true, workspaceName: undefined })])} />, language);
    expect(host.textContent).toContain('Studio West');
    expect(host.textContent).not.toMatch(/[{}]|undefined|Invalid/);
  }
});
