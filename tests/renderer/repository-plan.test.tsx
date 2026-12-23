// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { ProjectRepository, RepoPlan, RepoRequest, RepoView } from '../../src/shared/project-repositories';
import { ProjectRepositories } from '../../src/renderer/components/ProjectRepositories';
import { useRepositoryAccess } from '../../src/renderer/components/RepositoryAccess';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';

const scope = { projectId: 'p', workspaceId: 'w', expectedMemberId: 'owner' };
const game: ProjectRepository = { id: '1', fullName: 'team/game', defaultBranch: 'main', visibility: 'private', ownerType: 'Organization',
  rules: 'Test every build', privatePaths: [], revision: 3 };
const notes: ProjectRepository = { ...game, id: '2', fullName: 'team/notes', ownerType: 'User', rules: '', revision: 1 };
const site: ProjectRepository = { ...game, id: '3', fullName: 'team/site', visibility: 'public', rules: '', revision: 1 };
const people = [{ id: 'ada', displayName: 'Ada', write: false }, { id: 'bea', displayName: 'Bea', write: true }];
const plan = (repositoryId: string, change: Partial<RepoPlan> = {}): RepoPlan =>
  ({ repositoryId, need: 'required', access: 'write', people: [], revision: 1, ...change });
const view: RepoView = { owner: true, identity: { id: '9', login: 'demo-owner' }, grants: [], local: {}, repositories: [game, notes, site],
  plans: [], people };

async function mount(run: (command: RepoRequest) => Promise<RepoView>, { member, language = 'de' }: { member?: string; language?: LanguagePreference } = {}) {
  function Rights({ id }: { id: string }) {
    const git = useRepositoryAccess(scope, false);
    return <div className="team-workspace-settings">{git.editor({ id, displayName: people.find(person => person.id === id)!.displayName })}{git.feedback}</div>;
  }
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { projectRepositories: run });
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<UiLanguageContext.Provider value={language}>
    {member ? <Rights id={member} /> : <ProjectRepositories {...scope} />}</UiLanguageContext.Provider>));
  const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
  const click = async (label: string) => {
    expect(button(label), label).toBeDefined();
    expect(button(label)!.disabled, label).toBe(false);
    await act(async () => button(label)!.click());
  };
  const field = (label: string) => [...host.querySelectorAll('label')].find(item => item.textContent?.trim().startsWith(label))!.querySelector('input')!;
  const tick = (label: string) => act(async () => field(label).click());
  const choose = (select: HTMLSelectElement, value: string) => act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const entry = (name: string) => [...host.querySelectorAll<HTMLElement>('.repo-entry')].find(item => item.textContent?.includes(name))!;
  const open = async (name: string) => {
    if (host.querySelector('.repo-title')?.getAttribute('aria-expanded') === 'false') await act(async () => host.querySelector<HTMLButtonElement>('.repo-title')!.click());
    await act(async () => entry(name).querySelector<HTMLButtonElement>('.repo-expand')!.click());
  };
  return { host, button, click, field, tick, choose, entry, open };
}

it('lets the owner choose who needs a repository and sends no invitation', async () => {
  const run = vi.fn(async (command: RepoRequest): Promise<RepoView> =>
    ({ ...view, plans: command.action === 'plan' ? [plan('2', { need: 'private', people: ['bea'] })] : [] }));
  const { host, click, tick, field, open, entry } = await mount(run);
  await open('team/notes');
  expect(entry('team/notes').textContent).toContain('Noch nicht festgelegt');
  await click('Zugriff festlegen');
  expect(host.textContent).toContain('verschickt keine Einladung');
  // A private repository of a personal account cannot be shared for reading only, so the form does not offer it.
  expect([...host.querySelectorAll<HTMLOptionElement>('.repo-plan select option')].map(option => option.value)).toEqual(['write']);
  expect(host.textContent).toContain('GitHub erlaubt hier nur');
  await tick('Privat für ausgewählte Personen');
  // Ada may only read, which GitHub does not offer here.
  expect(field('Ada').disabled).toBe(true);
  expect(host.textContent).toContain('Ada darf nur lesen');
  await tick('Bea');
  await click('Speichern');
  expect(run).toHaveBeenLastCalledWith({ ...scope, action: 'plan', repositoryId: '2', need: 'private', access: 'write', people: ['bea'], expectedRevision: 0 });
  expect(run.mock.calls.map(([command]) => command.action)).toEqual(['list', 'plan']);
  expect(host.querySelector('.repo-plan form')).toBeNull();
  expect(entry('team/notes').textContent).toContain('Privat für ausgewählte Personen');
});

it('starts from the saved rule, clears people when everybody needs the repository and keeps the form after a refusal', async () => {
  let fail = true;
  const run = vi.fn(async (command: RepoRequest): Promise<RepoView> => {
    if (command.action === 'plan' && fail) throw Error('changed');
    return { ...view, plans: [plan('1', { need: 'private', access: 'read', people: ['ada'], revision: 4 })] };
  });
  const { host, click, tick, field, open } = await mount(run);
  await open('team/game');
  await click('Zugriff festlegen');
  expect(field('Privat für ausgewählte Personen').checked).toBe(true);
  expect(field('Ada').checked).toBe(true);
  expect(host.querySelector<HTMLSelectElement>('.repo-plan select')!.value).toBe('read');
  await tick('Erforderlich');
  await click('Speichern');
  expect(run).toHaveBeenLastCalledWith({ ...scope, action: 'plan', repositoryId: '1', need: 'required', access: 'read', people: [], expectedRevision: 4 });
  expect(host.querySelector('[role=alert]')?.textContent).toContain('nicht bestätigt');
  expect(field('Erforderlich').checked).toBe(true);
  fail = false;
  await click('Abbrechen');
  await click('Zugriff festlegen');
  expect(field('Privat für ausgewählte Personen').checked).toBe(true);
});

it('shows each person with what was granted, what GitHub reports and what is missing', async () => {
  const run = vi.fn(async (command: RepoRequest): Promise<RepoView> => ({ ...view, plans: [plan('1'), plan('2'), plan('3', { need: 'optional' })],
    own: { '1': { state: 'connected' }, '2': { state: 'setup' }, '3': { state: 'missing', permission: 'none', checkedAt: '2026-12-23T08:05:00.000Z' } },
    grants: [{ repositoryId: '1', memberId: 'bea', login: 'bea-example', access: 'write', status: 'invited',
      ...(command.action === 'check' ? { state: 'missing', permission: 'none', checkedAt: '2026-12-23T08:05:00.000Z' } : { state: 'invited' }) }] }));
  const { click, open, entry } = await mount(run);
  await open('team/game');
  const text = (name: string) => entry(name).textContent!;
  expect(text('team/game')).toContain('Bereits verbunden');
  expect(text('team/game')).toContain('Erforderlich');
  expect(text('team/notes')).toContain('Lokal noch einrichten');
  expect(text('team/site')).toContain('Optional');
  expect(text('team/site')).toContain('Zugriff fehlt');
  const row = (name: string) => [...entry('team/game').querySelectorAll('.repo-person')].find(item => item.textContent!.startsWith(name))!.textContent!;
  expect(row('Bea')).toContain('@bea-example');
  expect(row('Bea')).toContain('Lesen und schreiben');
  expect(row('Bea')).toContain('Einladung offen');
  expect(row('Bea')).not.toContain('Bei GitHub');
  expect(row('Ada')).toContain('Zugriff fehlt');
  expect(text('team/game')).toContain('Zugriff fehlt bei 1');
  await click('Auf GitHub prüfen');
  expect(run).toHaveBeenLastCalledWith({ ...scope, action: 'check', repositoryId: '1' });
  expect(row('Bea')).toContain('Zugriff fehlt');
  expect(row('Bea')).toContain('Bei GitHub: Kein Zugriff');
  expect(row('Bea')).toContain('nicht mehr offen');
  expect(text('team/game')).toContain('Zugriff fehlt bei 2');
});

it('keeps the last known state in view when GitHub cannot be reached', async () => {
  const { host, open, click, entry } = await mount(async command => {
    if (command.action === 'check') throw Error('offline');
    return { ...view, own: { '1': { state: 'connected' } } };
  });
  await open('team/game');
  await click('Auf GitHub prüfen');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('GitHub hat den Stand nicht bestätigt');
  expect(entry('team/game').textContent).toContain('Bereits verbunden');
});

it('explains why a role gets nothing where GitHub only offers writing', async () => {
  const { entry, open } = await mount(async () => ({ ...view, plans: [plan('2')] }));
  await open('team/notes');
  expect(entry('team/notes').textContent).toContain('Ada darf nur lesen');
});

it('keeps the old view for a service without rules', async () => {
  const { plans, people: known, ...older } = view;
  const { host, open, button } = await mount(async () => older);
  await open('team/game');
  expect(button('Zugriff festlegen')).toBeUndefined();
  expect(host.textContent).not.toContain('Noch nicht festgelegt');
});

it('tells a member that required access is missing without naming the repository', async () => {
  const waiting = (count: number) => mount(async () => ({ owner: false, repositories: [], grants: [], local: {}, plans: [], waiting: count }));
  const one = await waiting(1);
  expect(one.host.textContent).toContain('ein erforderliches Repository');
  expect(one.host.textContent).toContain('Planen kannst du weiter');
  expect((await waiting(2)).host.textContent).toContain('2 erforderliche Repositories');
  expect((await waiting(0)).host.textContent).toBe('');
});

it('shows a member the own state and lets them check it', async () => {
  const run = vi.fn(async (command: RepoRequest): Promise<RepoView> => ({ ...view, owner: false, people: undefined, repositories: [notes],
    plans: [plan('2', { need: 'private' })], waiting: 0, grants: [{ repositoryId: '2', memberId: 'bea', login: 'bea-example', access: 'write', status: 'invited', state: 'invited' }],
    own: { '2': command.action === 'check' ? { state: 'setup', permission: 'write', checkedAt: '2026-12-23T08:05:00.000Z' } : { state: 'invited' } } }));
  const { host, click, button, entry } = await mount(run);
  expect(entry('team/notes').textContent).toContain('Einladung offen');
  expect(button('Einladung annehmen')).toBeDefined();
  await act(async () => host.querySelector<HTMLButtonElement>('.repo-expand')!.click());
  expect(button('Zugriff festlegen')).toBeUndefined();
  await click('Auf GitHub prüfen');
  expect(entry('team/notes').textContent).toContain('Lokal noch einrichten');
  expect(entry('team/notes').textContent).toContain('Dein Zugriff bei GitHub: Lesen und schreiben');
  // The invitation was accepted in the browser. Asking again would only confuse.
  expect(button('Einladung annehmen')).toBeUndefined();
});

const user = { id: '101', login: 'bea-example' };
async function rights(change: Partial<RepoView>, member = 'bea') {
  const run = vi.fn(async (command: RepoRequest): Promise<RepoView> => ({ ...view, ...change, ...(command.action === 'user' && { user }) }));
  const page = await mount(run, { member });
  const selects = () => Object.fromEntries([...page.host.querySelectorAll<HTMLSelectElement>('.repo-choice select')].map(select =>
    [select.getAttribute('aria-label')!.split(' · ')[1], { value: select.value, options: [...select.options].map(option => option.value) }]));
  const review = async () => {
    await act(async () => {
      const login = page.host.querySelector<HTMLInputElement>('input[placeholder="@username"]')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(login, user.login);
      login.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.click('Einladung prüfen');
  };
  return { ...page, run, selects, review, sent: () => run.mock.calls.map(([command]) => command).filter(command => command.action === 'invite') };
}

it('prepares what the rule suggests for this person and never more than their role allows', async () => {
  const plans = [plan('1'), plan('2', { need: 'private', people: ['bea'] }), plan('3', { need: 'optional', access: 'read' })];
  const bea = await rights({ plans });
  expect(bea.host.textContent).toContain('team/game');
  expect(bea.host.textContent).toContain('Zugriff fehlt');
  expect(bea.sent()).toEqual([]);
  await bea.click('GitHub-Zugriff');
  expect(bea.selects()).toEqual({ 'team/game': { value: 'write', options: ['', 'read', 'write'] },
    'team/notes': { value: 'write', options: ['', 'write'] }, 'team/site': { value: '', options: ['', 'read'] } });
  const ada = await rights({ plans: [plan('1'), plan('2')] }, 'ada');
  await ada.click('GitHub-Zugriff');
  expect(ada.selects()).toEqual({ 'team/game': { value: 'read', options: ['', 'read'] }, 'team/site': { value: '', options: ['', 'read'] } });
  expect(ada.host.textContent).toContain('Ada darf nur lesen');
});

it('asks once more for each private repository that nobody had meant for this person', async () => {
  const { host, click, tick, choose, review, button, sent } = await rights({ plans: [plan('1'), plan('2', { need: 'private' }), plan('3')] });
  await click('GitHub-Zugriff');
  await choose(host.querySelector<HTMLSelectElement>('select[aria-label$="team/notes"]')!, 'write');
  await review();
  await tick('Ich habe die GitHub-ID');
  expect(button('Auf GitHub einladen')!.disabled).toBe(true);
  await tick('team/game ist bei GitHub privat');
  expect(button('Auf GitHub einladen')!.disabled).toBe(true);
  expect(host.textContent).not.toContain('team/site ist bei GitHub privat');
  await tick('team/notes war für Bea nicht vorgesehen');
  await click('Auf GitHub einladen');
  expect(sent()).toEqual([{ ...scope, action: 'invite', target: { memberId: 'bea' }, user, confirmed: true, apart: ['1', '2'], choices: [
    { repositoryId: '1', revision: 3, access: 'write', plan: 1 }, { repositoryId: '2', revision: 1, access: 'write', plan: 1 },
    { repositoryId: '3', revision: 1, access: 'write', plan: 1 }] }]);
});

it('drops every confirmation when the selection changes', async () => {
  const { click, tick, review, button, field } = await rights({ plans: [plan('1')] });
  await click('GitHub-Zugriff');
  await review();
  await tick('Ich habe die GitHub-ID');
  await tick('team/game ist bei GitHub privat');
  expect(button('Auf GitHub einladen')!.disabled).toBe(false);
  await click('Auswahl ändern');
  await click('Einladung prüfen');
  expect(field('Ich habe die GitHub-ID').checked).toBe(false);
  expect(field('team/game ist bei GitHub privat').checked).toBe(false);
});

it('does not offer a repository again that the person already has', async () => {
  const { host, click, selects } = await rights({ plans: [plan('1')], grants: [
    { repositoryId: '1', memberId: 'bea', login: 'bea-example', access: 'write', status: 'invited', state: 'invited' },
    { repositoryId: '3', memberId: 'bea', login: 'bea-example', access: 'write', status: 'failed', state: 'missing' }] });
  expect(host.textContent).toContain('Einladung offen');
  await click('GitHub-Zugriff');
  expect(Object.keys(selects())).toEqual(['team/notes', 'team/site']);
});

it('keeps the single confirmation for a project without rules', async () => {
  const { host, click, tick, choose, review, sent } = await rights({ plans: undefined, people: undefined });
  await click('GitHub-Zugriff');
  await choose(host.querySelector<HTMLSelectElement>('select[aria-label$="team/notes"]')!, 'write');
  await review();
  await tick('Ich habe die GitHub-ID');
  await click('Auf GitHub einladen');
  expect(sent()).toEqual([{ ...scope, action: 'invite', target: { memberId: 'bea' }, user, confirmed: true,
    choices: [{ repositoryId: '2', revision: 1, access: 'write' }] }]);
});

it.each(LANGUAGE_OPTIONS)('leaves no gap in the wording in $label', async ({ value }) => {
  const { host, open } = await mount(async () => ({ ...view, plans: [plan('2')], own: { '2': { state: 'missing', permission: 'none', checkedAt: '2026-12-23T08:05:00.000Z' } },
    grants: [{ repositoryId: '2', memberId: 'bea', login: 'bea-example', access: 'write', status: 'invited', state: 'missing', permission: 'none', checkedAt: '2026-12-23T08:05:00.000Z' }] }), { language: value });
  await open('team/notes');
  expect(host.textContent).not.toMatch(/undefined|\{\w+\}/);
});
