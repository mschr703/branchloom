// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { RoleLibrary } from '../../src/shared/custom-roles';
import { descriptors, type ExtensionState } from '../../src/shared/extensions';
import { builtInReviews, type SkillResponse } from '../../src/shared/review-skills';
import { ExtensionCatalog } from '../../src/renderer/components/ExtensionCatalog';
import type { LanguagePreference } from '../../src/renderer/language';
import { skillDevice } from './skill-shelf-device';

const plugins: ExtensionState[] = descriptors.map(entry => ({ ...entry, installed: entry.id === 'repository-report', enabled: entry.id === 'repository-report', review: false }));
const origin = 'https://github.com/example-owner/example-skills/blob/' + 'a'.repeat(40) + '/checks/SKILL.md';
const skills: SkillResponse = { revision: 2, active: [
  { role: 'design', criteria: ['Bleibt der Fokus sichtbar?', 'Ist die Aktion erreichbar?'], source: 'built-in', digest: 'b'.repeat(64) },
  { role: 'architecture', criteria: ['Welche Schnittstelle verbindet die Aufgaben?'], source: 'github', origin, digest: 'c'.repeat(64) },
  { role: 'qa', criteria: ['Welcher Nachweis passt zu dieser Version?'], source: 'file', digest: 'd'.repeat(64) },
] };
const library: RoleLibrary = { revision: 1, available: [], agents: [{ id: 'agent', name: 'Synthetic Codex', kind: 'codex', model: 'model-x' }], roles: [
  { id: 'role', name: 'Erster Käufer', mission: 'Teste den ersten Kauf aus Nutzersicht.', agentId: 'agent', mode: 'context', skills: ['design'], tools: ['proof'], advisor: null }] };

async function mount({ project = { projectId: 'island' }, language = 'de', studio = {}, manager }: {
  manager?: boolean;
  project?: Parameters<typeof ExtensionCatalog>[0]['project'] | null; language?: LanguagePreference; studio?: object;
} = {}) {
  const api = { extensionCatalog: vi.fn(async () => plugins), changeExtension: vi.fn(), skillLibrary: skillDevice(),
    reviewSkills: vi.fn(async (): Promise<SkillResponse> => skills), customRoles: vi.fn(async (): Promise<RoleLibrary> => library), ...studio };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const proto = HTMLDialogElement.prototype;
  const restore = (['showModal', 'close'] as const).map(method => {
    const saved = Object.getOwnPropertyDescriptor(proto, method);
    Object.defineProperty(proto, method, { configurable: true, value() {} });
    return () => saved ? Object.defineProperty(proto, method, saved) : Reflect.deleteProperty(proto, method);
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => { act(() => root.unmount()); host.remove(); restore.forEach(undo => undo()); vi.unstubAllGlobals(); });
  const onManage = vi.fn(), onClose = vi.fn();
  const render = (next: typeof project) => act(async () => root.render(<ExtensionCatalog language={language} project={next ?? undefined} manager={manager} onClose={onClose} onManage={next ? onManage : undefined} />));
  await render(project);
  const click = (name: string, within: ParentNode = host) => act(async () => {
    const button = [...within.querySelectorAll('button')].find(item => item.textContent?.trim() === name);
    if (!button) throw Error('Missing button: ' + name);
    button.click();
  });
  const set = (selector: string, value: string) => act(async () => {
    const field = host.querySelector<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const titles = () => [...host.querySelectorAll('article h3')].map(item => item.textContent);
  const entry = (title: string) => [...host.querySelectorAll('article')].find(item => item.querySelector('h3')?.textContent === title)!;
  return { api, host, render, click, titles, entry, onManage, onClose, search: (value: string) => set('input[type=search]', value) };
}

it('explains each active set of questions with its checks and where it came from', async () => {
  const { api, click, titles, entry, onManage } = await mount();
  expect(api.reviewSkills).toHaveBeenCalledExactlyOnceWith({ projectId: 'island', action: 'list' });
  await click('Prüffragen');
  expect(titles()).toEqual(['Design', 'Architektur', 'Qualität', 'Datenschutz und Sicherheit', 'Eigene Prüffragen anlegen']);
  expect(entry('Design').textContent).toContain('Aktiv · Mitgeliefert mit Branchloom');
  expect(entry('Datenschutz und Sicherheit').textContent).not.toContain('Aktiv');
  expect(entry('Architektur').textContent).toContain('GitHub · example-owner/example-skills');
  expect(entry('Qualität').textContent).toContain('Eigene Datei');
  expect(entry('Architektur').textContent).not.toContain(origin);
  await click('Architektur');
  const details = entry('Architektur').querySelector('section')!;
  expect(entry('Architektur').querySelector('[aria-expanded=true]')).toBeTruthy();
  expect(details.textContent).toContain('Welche Schnittstelle verbindet die Aufgaben?');
  expect(details.textContent).toContain(origin);
  expect(details.querySelector('a')).toBeNull();
  await click('Im Projekt öffnen', entry('Architektur'));
  expect(onManage).toHaveBeenCalledExactlyOnceWith({ panel: 'skills', skill: 'architecture' });
});

it('explains a saved role with its job, agent and use', async () => {
  const { click, titles, entry, onManage } = await mount();
  await click('Rollen');
  expect(titles()).toEqual(['Erster Käufer', 'Nutzertester', 'Prüfer', 'Eigene Rolle anlegen']);
  expect(entry('Erster Käufer').textContent).toContain('In diesem Projekt angelegt');
  await click('Erster Käufer');
  const details = entry('Erster Käufer').querySelector('section')!.textContent;
  for (const text of ['Teste den ersten Kauf', 'Synthetic Codex · model-x', 'Auch in Workflows', 'Design', 'Abnahmekriterien und Browser-QA'])
    expect(details).toContain(text);
  await click('Im Projekt öffnen', entry('Erster Käufer'));
  expect(onManage).toHaveBeenCalledExactlyOnceWith({ panel: 'roles' });
});

it('explains a ready-made check or role and opens its own form filled in', async () => {
  const { api, click, entry, onManage } = await mount();
  const privacy = () => entry('Datenschutz und Sicherheit'), tester = () => entry('Nutzertester');
  await click('Prüffragen');
  expect(privacy().querySelector('p')?.textContent).toBe('Fragt, wer Daten sehen und weitergeben darf und was nach einem Rechteentzug bleibt.');
  await click('Datenschutz und Sicherheit');
  for (const line of [...builtInReviews.disclosure.de, 'Mitgeliefert mit Branchloom', 'Gilt für dieses Projekt auf diesem Gerät.'])
    expect(privacy().querySelector('section')!.textContent).toContain(line);
  await click('Einrichten', privacy());
  expect(onManage).toHaveBeenLastCalledWith({ panel: 'skills', skill: 'disclosure', start: 'template' });
  await click('Rollen');
  await click('Nutzertester');
  expect(tester().querySelector('section')!.textContent).toContain('Aufgezeichnete Nutzertests');
  await click('Einrichten', tester());
  expect(onManage).toHaveBeenLastCalledWith({ panel: 'roles', start: 'user' });
  // Nothing is saved from here. Both lists were only read.
  expect(api.reviewSkills).toHaveBeenCalledExactlyOnceWith({ projectId: 'island', action: 'list' });
  expect(api.customRoles).toHaveBeenCalledExactlyOnceWith({ projectId: 'island', action: 'list' });
});

it('stops offering what the project already uses, also under its name in another language', async () => {
  const { click, titles, entry, onManage } = await mount({ studio: {
    reviewSkills: async () => ({ revision: 4, active: [...skills.active, { ...skills.active[0]!, role: 'disclosure' as const }] }),
    customRoles: async () => ({ ...library, roles: [{ ...library.roles[0]!, name: 'Verifier' }] }) } });
  await click('Prüffragen');
  expect(titles()).toEqual(['Design', 'Architektur', 'Qualität', 'Datenschutz und Sicherheit', 'Eigene Prüffragen anlegen']);
  await click('Anlegen', entry('Eigene Prüffragen anlegen'));
  expect(onManage).toHaveBeenLastCalledWith({ panel: 'skills', skill: undefined, start: 'own' });
  await click('Rollen');
  expect(titles()).toEqual(['Verifier', 'Nutzertester', 'Eigene Rolle anlegen']);
});

it.each([[true, ['Design', 'Datenschutz und Sicherheit', 'Eigene Prüffragen anlegen']], [false, ['Design', 'Eigene Prüffragen anlegen']]])(
  'offers a team only the checks this device can use, with a manager here: %s', async (manager, offered) => {
  const { click, titles, entry } = await mount({ manager, project: { projectId: 'shared', team: { workspaceId: 'team', expectedMemberId: 'owner' } },
    studio: { reviewSkills: async () => ({ revision: 0, active: [] }) } });
  await click('Prüffragen');
  expect(titles()).toEqual(offered);
  await click('Rollen');
  await click('Prüfer');
  expect(entry('Prüfer').querySelector('section')!.textContent).not.toContain('Prüfbelege');
});

it('lists what is in use in this project and names the origin of a plugin', async () => {
  const { host, click, titles, entry } = await mount();
  const groups = () => [...host.querySelectorAll('.extension-group')].map(item => item.textContent);
  // Without a team there is nobody else it could count for.
  expect([...host.querySelectorAll('.extension-filters button')].map(item => item.textContent)).toEqual(['In diesem Projekt', 'Skills', 'Plugins', 'Rollen', 'Prüffragen']);
  await click('Plugins');
  expect(titles()).toEqual(['Studio Models', 'Repository Report']);
  await click('In diesem Projekt');
  expect(titles()).toEqual(['Repository Report', 'Erster Käufer', 'Design', 'Architektur', 'Qualität']);
  expect(groups()).toEqual(['Plugins', 'Rollen', 'Prüffragen']);
  await click('Repository Report');
  const details = entry('Repository Report').querySelector('section')!.textContent;
  expect(details).toContain('Branchloom-Katalog · mschr703 · Version 1.0.0');
  expect(details).toContain('Dateinamen im lokalen Git-Stand lesen');
});

it('searches the open list and offers a way out of an empty result', async () => {
  const { host, click, titles, search } = await mount();
  await click('In diesem Projekt');
  await search('ersten KAUF');
  expect(titles()).toEqual(['Erster Käufer']);
  await search('example-owner');
  expect(titles()).toEqual(['Architektur']);
  await click('Prüffragen');
  await search('VERTRAULICHEN Angaben');
  expect(titles()).toEqual(['Datenschutz und Sicherheit']);
  await click('Rollen');
  await search('Hindernisse');
  expect(titles()).toEqual(['Nutzertester']);
  await search('gibt es nicht');
  expect(titles()).toEqual([]);
  expect(host.querySelector('[role=status]')?.textContent).toContain('Keine passenden Erweiterungen.');
  await click('Filter zurücksetzen');
  expect(titles()).toHaveLength(4);
  expect(host.querySelector<HTMLInputElement>('input[type=search]')!.value).toBe('');
  expect(document.activeElement).toBe(host.querySelector('input[type=search]'));
});

it('says that nothing is installed instead of blaming a filter', async () => {
  const { host, click } = await mount({ studio: {
    extensionCatalog: async () => plugins.map(entry => ({ ...entry, installed: false, enabled: false })),
    reviewSkills: async () => ({ revision: 0, active: [] }), customRoles: async () => ({ ...library, roles: [] }) } });
  await click('In diesem Projekt');
  expect(host.querySelector('[role=status]')?.textContent).toBe('Noch nichts installiert. Bibliothek öffnen');
  await click('Bibliothek öffnen');
  expect(host.querySelectorAll('.skill-cell').length).toBeGreaterThan(0);
});

it('keeps plugins usable without a project and never asks for its library', async () => {
  const { api, host, click, titles } = await mount({ project: null });
  expect(api.reviewSkills).not.toHaveBeenCalled();
  expect(api.customRoles).not.toHaveBeenCalled();
  await click('Plugins');
  expect(titles()).toEqual(['Studio Models', 'Repository Report']);
  await click('Prüffragen');
  expect(titles()).toEqual(['Design', 'Datenschutz und Sicherheit', 'Qualität', 'Architektur', 'Eigene Prüffragen anlegen']);
  expect(host.textContent).toContain('Öffne zuerst ein Projekt.');
  expect([...host.querySelectorAll('.extension-actions button')]).toEqual([]);
});

it('separates missing rights from a failed read and repeats only on request', async () => {
  const team = { projectId: 'shared', team: { workspaceId: 'team', expectedMemberId: 'member' } };
  const reviewSkills = vi.fn(async (): Promise<SkillResponse> => { throw Error("Error invoking remote method 'studio:reviewSkills': Error: SKILL_ACCESS"); });
  const customRoles = vi.fn(async (): Promise<RoleLibrary> => { throw Error('timeout'); });
  const { host, click, titles } = await mount({ project: team, studio: { reviewSkills, customRoles } });
  expect(reviewSkills).toHaveBeenCalledWith({ ...team, action: 'list' });
  await click('Prüffragen');
  expect(host.textContent).toContain('Für diese Einstellungen fehlt dir die Projektfreigabe.');
  expect(titles()).toEqual([]);
  expect(host.textContent).not.toMatch(/SKILL_ACCESS|timeout/);
  await click('Rollen');
  expect(host.querySelector('.extension-content [role=alert]')?.textContent).toContain('Rollen konnten nicht gelesen werden.');
  expect(titles()).toEqual(['Eigene Rolle anlegen']);
  customRoles.mockResolvedValueOnce(library);
  await click('Neu laden');
  expect(titles()).toEqual(['Erster Käufer', 'Nutzertester', 'Prüfer', 'Eigene Rolle anlegen']);
  expect(host.querySelector('[role=alert]')).toBeNull();
});

it('never shows the library of the previous project', async () => {
  let answer!: (value: SkillResponse) => void;
  const reviewSkills = vi.fn(async (): Promise<SkillResponse> => skills);
  const { click, titles, render } = await mount({ studio: { reviewSkills, customRoles: async () => ({ ...library, roles: [] }) } });
  await click('Prüffragen');
  expect(titles()).toHaveLength(5);
  reviewSkills.mockImplementationOnce(() => new Promise(done => { answer = done; }));
  await render({ projectId: 'other' });
  expect(titles()).toEqual(['Eigene Prüffragen anlegen']);
  await act(async () => answer({ revision: 0, active: [skills.active[0]!] }));
  expect(titles()).toEqual(['Design', 'Datenschutz und Sicherheit', 'Qualität', 'Architektur', 'Eigene Prüffragen anlegen']);
});

const german = /[äöß]|(?<!\p{L})(?:Herkunft|Auftrag|Einsatz|Mitgeliefert|Katalog|Prüfer|anlegen|Einrichten|Bibliothek|Nur für|Quelle|Fassung|Lizenz|Alles für|Kurz:)(?!\p{L})/u;
it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('shows details in %s without German labels', async language => {
  const { host } = await mount({ language, studio: { reviewSkills: async () => ({ revision: 1, active: [{ ...skills.active[1]!, criteria: ['Synthetic check'] }] }),
    customRoles: async () => ({ ...library, roles: [{ ...library.roles[0]!, name: 'Buyer', mission: 'Test a purchase' }] }) } });
  for (const tab of [...host.querySelectorAll<HTMLButtonElement>('.extension-filters button')]) {
    await act(async () => tab.click());
    expect(host.textContent).not.toMatch(german);
    for (const button of host.querySelectorAll<HTMLButtonElement>('.extension-title')) {
      await act(async () => button.click());
      expect(button.closest('article')!.querySelector('section')).toBeTruthy();
      expect(host.textContent).not.toMatch(german);
    }
  }
  await act(async () => host.querySelectorAll<HTMLButtonElement>('.extension-filters button')[1]!.click());
  for (const open of ['.skill-packs button', '.skill-cell']) {
    await act(async () => host.querySelector<HTMLButtonElement>(open)!.click());
    expect(host.querySelector('.skill-review')!.textContent).toMatch(/Read this about|Colour/);
    expect(host.querySelector('.skill-review')!.textContent).not.toMatch(german);
    await act(async () => host.querySelector<HTMLButtonElement>('.skill-back')!.click());
  }
});
