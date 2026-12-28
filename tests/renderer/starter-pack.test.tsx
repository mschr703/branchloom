// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StarterPack, StarterPackButton } from '../../src/renderer/components/StarterPack';
import type { LanguagePreference } from '../../src/renderer/language';
import { columnPurposes, starterTemplates } from '../../src/renderer/starter-templates';
import { starterPhrases } from '../../src/renderer/starter-pack-language';
import type { SharedExtensions } from '../../src/renderer/team-extensions';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { withheldCardDescription } from '../../src/main/team-card-brief';
import { builtInSkillCatalog } from '../../src/main/skill-catalog-data';
import { suspiciousTeamPlanText } from '../../src/main/team-plan-snapshot';
import { AGENT_RULE_LENGTH } from '../../src/shared/team-agent-context';
import type { RoleScope } from '../../src/shared/custom-roles';
import type { SkillLibraryResponse } from '../../src/shared/skill-library';

import { MAX_STARTER_CARDS, MAX_STARTER_RULES, STARTER_KINDS, STARTER_RULE, STARTER_TITLE, type StarterCards, type StarterCardsCall } from '../../src/shared/starter-pack';
import { madeUpCatalog, madeUpPack, madeUpSkill, skillDevice } from './skill-shelf-device';

const languages: LanguagePreference[] = ['de', 'en', 'fr', 'zh-CN', 'ru'];
const own: RoleScope = { projectId: 'cafe' }, cloud: RoleScope = { projectId: 'cafe', team: { workspaceId: 'team', expectedMemberId: 'me' } };
const names = ['To Do', 'Planning', 'Mein Regal'];
const catalog = madeUpCatalog({ skills: [madeUpSkill('colour', 'design'), madeUpSkill('copy', 'design')], packs: [madeUpPack({ id: 'website', skills: ['colour', 'copy'] })] });
const command = { name: 'test', steps: ['node --test'], fingerprint: 'print' };

let host: HTMLDivElement, root: ReturnType<typeof createRoot>, restore: Array<() => void>, cards: { title: string; archivedAt: string | null }[], bodies: string[], order: string[];
let device: ReturnType<typeof skillDevice>, work: StarterCards, answer: (call: Extract<StarterCardsCall, { action: 'create' }>) => StarterCards;
const onChanged = vi.fn(), onExtensions = vi.fn(), plan = vi.fn(() => true), studioRights = vi.fn(() => true);
const settings = { revision: 4, settings: { tests: null, pages: null }, tests: { state: 'off', script: null, command: null, scripts: ['test'], offer: command }, reviewer: null, reviewers: [{ id: 'claude', name: 'Claude Code', kind: 'claude', model: null }] };
const api = {
  snapshot: vi.fn(), reviewRules: vi.fn(async () => bodies.map(body => ({ body }))), gitDefaults: vi.fn(), designCheck: vi.fn(), projectStudio: vi.fn(), setProjectStudio: vi.fn(async () => { order.push('game'); }),
  starterCards: vi.fn(async (call: StarterCardsCall): Promise<StarterCards> => {
    if (call.action === 'drop') work = { cards: [] };
    if (call.action !== 'create') return work;
    order.push('cards');
    return answer(call);
  }),
  addStarterRules: vi.fn(async ({ rules }: { rules: string[] }) => { order.push('rules'); bodies = [...rules, ...bodies]; return []; }),
  applyColumnPlan: vi.fn(async () => { order.push('purposes'); }), saveGitDefaults: vi.fn(async () => { order.push('folder'); }), setIntegrationTestScript: vi.fn(async () => { order.push('script'); return 'test'; }),
  teamBoard: vi.fn(), teamWorkspace: vi.fn(), teamAgentRules: vi.fn(), setTeamAgentRules: vi.fn(), applyTeamColumnPlan: vi.fn(),
};
const shared = (change: Partial<SharedExtensions> = {}) => ({ team: 'Garten', readOnly: false, list: { canAdd: true, entries: [] }, loading: false, change: vi.fn(async () => null), refresh: vi.fn(), ...change }) as unknown as SharedExtensions;

function Shown({ scope, list, first }: { scope: RoleScope; list?: SharedExtensions; first: boolean }) {
  const [open, setOpen] = useState(first);
  return <><StarterPackButton onOpen={() => setOpen(true)} /><StarterPack onStudio={studioRights} onPlanWithManager={plan} scope={scope} shared={list} open={open} onOpen={setOpen} onChanged={onChanged} onExtensions={onExtensions} /></>;
}
const show = async (scope: RoleScope = own, { language = 'de', list, first = true }: { language?: LanguagePreference; list?: SharedExtensions; first?: boolean } = {}) => {
  await act(async () => root.render(<UiLanguageContext.Provider value={language}><Shown scope={scope} list={list} first={first} /></UiLanguageContext.Provider>));
};
const dialog = () => host.querySelector<HTMLDialogElement>('dialog.starter-pack');
const all = () => [...host.querySelectorAll<HTMLElement>('button, input, textarea, select')];
const label = (item: HTMLElement) => item.getAttribute('aria-label') ?? item.closest('label')?.textContent ?? item.textContent;
const find = <T extends HTMLElement = HTMLInputElement>(name: string) => all().find(item => label(item) === name || item.querySelector('strong')?.textContent === name) as T;
const press = async (name: string) => { if (!find(name)) throw Error('Missing: ' + name); await act(async () => find(name).click()); };
const type = (field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});
const goal = () => host.querySelector<HTMLInputElement>('.starter-goal input')!;
const section = (title: string) => [...host.querySelectorAll('section')].find(item => item.querySelector('h3')!.textContent === title)!;
const summary = () => host.querySelector('.starter-pack > footer [role=status]')!.textContent;
const created = () => api.starterCards.mock.calls.map(([call]) => call).filter(call => call.action === 'create');
const website = async (scope?: RoleScope, options?: Parameters<typeof show>[1]) => { await show(scope, options); await press('Webseite'); };

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.clearAllMocks(); localStorage.clear();
  cards = []; bodies = []; order = []; work = { cards: [] }; device = skillDevice({ catalog });
  answer = call => { cards = call.cards.map(({ title }) => ({ title, archivedAt: null })); return { cards: call.cards.map(({ key, title }) => ({ key, title, cardId: key })) }; };
  const columns = names.map((name, index) => ({ id: 'c' + index, name, position: index, autoStart: false, purpose: '', symbol: 'default', tint: 'default' }));
  api.snapshot.mockImplementation(async () => ({ columns, cards, columnOrderRevision: 'r1', queue: { state: 'idle' }, team: null }));
  api.gitDefaults.mockResolvedValue({ repositoryId: 'repo', branches: ['main'], defaults: { ownFolder: false } });
  api.designCheck.mockImplementation(async ({ action }: { action: string }) => { if (action === 'save') order.push('check'); return settings; });
  api.projectStudio.mockResolvedValue({ projectId: 'cafe', shared: false, place: null, state: 'elsewhere', open: [{ key: 'garden', name: 'Garden.rbxlx', saved: true }] });
  api.teamBoard.mockImplementation(async () => ({ columns: columns.map(({ autoStart: _, ...column }) => ({ ...column, startsAgent: false })), cards, columnOrderRevision: 'r1', supportsColumnPlan: true, queueState: 'idle' }));
  api.teamWorkspace.mockResolvedValue({ member: { role: 'owner' }, projects: [{ id: 'cafe', canAcceptPlan: true, canStartAgent: true, canManageTask: true, archived: false }] });
  api.teamAgentRules.mockImplementation(async () => ({ revision: 7, rules: bodies.map(body => ({ body, enabled: true })) }));
  vi.stubGlobal('studio', { ...api, skillLibrary: device });
  restore = (['showModal', 'close'] as const).map(method => {
    const saved = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, method);
    Object.defineProperty(HTMLDialogElement.prototype, method, { configurable: true, value() { this.open = method === 'showModal'; } });
    return () => saved ? Object.defineProperty(HTMLDialogElement.prototype, method, saved) : Reflect.deleteProperty(HTMLDialogElement.prototype, method);
  });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); restore.forEach(undo => undo()); vi.unstubAllGlobals(); });

describe('a project of one’s own', () => {
  it('offers the same optional Git setup at the start without requiring a repository to continue', async () => {
    const plain = { path: '/synthetic/cafe', root: null, status: 'plain' };
    const projectGitSetup = vi.fn().mockResolvedValue(plain);
    Object.assign(window.studio, { projectGitSetup });
    api.gitDefaults.mockRejectedValue(new Error('No repository'));
    await show();
    expect(projectGitSetup).toHaveBeenCalledExactlyOnceWith({ projectId: 'cafe', action: 'read' });
    expect(find('Vorhandenes Repository auswählen')).toBeTruthy();
    projectGitSetup.mockResolvedValueOnce({ ...plain, preview: { kind: 'create', included: ['site.html'], excluded: ['.env'], token: 'seen' } });
    await press('Git hier einrichten');
    expect(dialog()!.textContent).toContain('site.html');
    expect(dialog()!.textContent).toContain('Es wird nichts hochgeladen.');
    await press('Abbrechen');
    await press('Ohne Startpaket weiter');
    expect(dialog()).toBeNull();
    expect(projectGitSetup.mock.calls.map(([call]) => call.action)).toEqual(['read', 'preview', 'read']);
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('keeps local folder setup out of team projects', async () => {
    const projectGitSetup = vi.fn();
    Object.assign(window.studio, { projectGitSetup });
    await show(cloud);
    expect(projectGitSetup).not.toHaveBeenCalled();
    expect(find('Git hier einrichten')).toBeUndefined();
  });

  it('shows everything first and changes nothing before it is accepted', async () => {
    await website();
    expect(summary()).toBe('6 Regeln, 2 Einstellungen und 2 Skills');
    expect(find('Karte anlegen: Startseite bauen').checked).toBe(false);
    const examples = dialog()!.querySelector('details.starter-examples')!;
    expect(examples.textContent).toContain('Jede ausgewählte Beispielkarte wird zu einer echten Aufgabe');
    expect(section('Regeln').compareDocumentPosition(examples) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(section('Skills').compareDocumentPosition(examples) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(section('Skills').textContent).toContain('Read this about Colour');
    expect(section('Einstellungen').textContent).toContain('Geplante Aufgaben.');
    expect(find('Test nach jeder Arbeit').checked).toBe(false); expect(find('Ein Agent prüft das Aussehen').checked).toBe(false);
    await press('Schließen');
    expect(dialog()).toBeNull(); expect(order).toEqual([]); expect(created()).toEqual([]);
    expect(device.mock.calls.some(([request]) => request.action === 'install')).toBe(false);
  });

  it.each([
    ['Webseite', 'Unsere Speisekarte mit Tagesangeboten'],
    ['App oder Programm', 'Gießzeit für meinen Balkon'],
    ['Roblox-Spiel', 'Eine Fahrt im Zug mit Aussicht'],
    ['Roblox-Spiel', 'Pizza im Holzofen backen'],
    ['Etwas anderes', 'Ein Handbuch für den ersten Arbeitstag'],
  ])('opens an editable goal from %s without setup or any cards', async (kind, wish) => {
    await show(); await press(kind); await type(goal(), wish);
    expect(summary()).not.toContain('Karte');
    expect(dialog()!.querySelector('details.starter-examples[open]')).toBeNull();
    await press('Mit dem Teammanager planen');
    expect(plan).toHaveBeenCalledExactlyOnceWith(kind + '\n' + wish);
    expect(created()).toEqual([]);
    expect(order).toEqual([]);
    expect(dialog()).toBeNull();
  });

  it('offers Dev by default and switches to the MVP skill set without installing either', async () => {
    const packs = [madeUpPack({ id: 'roblox-dev', skills: ['colour'] }), madeUpPack({ id: 'roblox-game', skills: ['colour', 'copy'] })];
    device = skillDevice({ catalog: madeUpCatalog({ skills: catalog.skills, packs }) });
    vi.stubGlobal('studio', { ...api, skillLibrary: device });
    await show(cloud); await press('Roblox-Spiel');
    const field = host.querySelector<HTMLSelectElement>('.starter-roblox select')!;
    expect(field.value).toBe('roblox-dev');
    expect(section('Skills').querySelectorAll('li')).toHaveLength(1);
    await type(field, 'roblox-game');
    expect(section('Skills').querySelectorAll('li')).toHaveLength(2);
    expect(device.mock.calls.some(([request]) => request.action === 'install')).toBe(false);
    expect(created()).toEqual([]);
  });

  it('creates what is ticked, with the changed words, and settings and rules before the cards', async () => {
    await website();
    await press('Erste Karten: alle auswählen');
    await type(goal(), ' Eine Seite für unser Café '); await press('Karte anlegen: Aussehen festlegen');
    await type(section('Erste Karten').querySelector<HTMLInputElement>('input:not([type])')!, 'Speisekarte planen');
    await press('Regel übernehmen: Jede Seite funktioniert ab 360 Pixel Breite, ohne seitlich zu scrollen.');
    await press('Skill übernehmen: Copy'); await press('Test nach jeder Arbeit');
    expect(summary()).toBe('5 Karten, 6 Regeln, 3 Einstellungen und 1 Skill');
    await press('Übernehmen');
    expect(order).toEqual(['purposes', 'folder', 'script', 'check', 'rules', 'cards']);
    expect(api.addStarterRules.mock.calls[0]![0].rules).toHaveLength(6);
    expect(api.addStarterRules.mock.calls[0]![0].rules[0]).toBe('Ziel des Projekts: Eine Seite für unser Café');
    expect(api.designCheck).toHaveBeenCalledWith(expect.objectContaining({ action: 'save', revision: 4, settings: { tests: 'print', pages: null } }));
    expect(api.applyColumnPlan).toHaveBeenCalledWith(expect.objectContaining({ expectedOrder: 'r1', columns: [expect.objectContaining({ purpose: 'Geplante Aufgaben. Oben steht, was als Nächstes drankommt.' }), expect.anything(), expect.objectContaining({ name: 'Mein Regal', purpose: '' })] }));
    const [call] = created();
    expect(call).toMatchObject({ projectId: 'cafe', columnId: 'c0', ordered: true });
    // The card between them was left out, so the next one waits for the one before it.
    expect(call!.cards.map(({ key, title, after }) => [key, title, ...after])).toEqual([['pages', 'Speisekarte planen'], ['home', 'Startseite bauen', 'pages'], ['contact', 'Kontakt und Pflichtangaben ergänzen', 'home'],
      ['phone', 'Auf dem Handy prüfen', 'contact'], ['publish', 'Veröffentlichen vorbereiten', 'phone']]);
    expect(device.mock.calls.map(([request]) => request).find(request => request.action === 'install')).toMatchObject({ scope: own, tickets: [expect.any(String)] });
    expect(onChanged).toHaveBeenLastCalledWith('Übernommen: 5 Karten, 6 Regeln, 3 Einstellungen und 1 Skill.');
    expect(dialog()).toBeNull(); expect(localStorage.length).toBe(0);
  });

  it('keeps choices and changed words until the next time, also in another pack', async () => {
    await website();
    await press('Erste Karten: alle auswählen');
    await type(goal(), 'Ein Café'); await press('Karte anlegen: Aussehen festlegen'); await press('Schließen'); await act(async () => root.unmount());
    root = createRoot(host); await show(own, { first: false }); await press('Startpaket ansehen');
    expect(goal().value).toBe('Ein Café'); expect(find('Karte anlegen: Aussehen festlegen').checked).toBe(false);
    await press('Andere Auswahl'); await press('Etwas anderes');
    expect(goal().value).toBe('Ein Café'); expect(summary()).toBe('5 Regeln und 2 Einstellungen');
  });

  it('marks what is there already and does not offer it again', async () => {
    cards = [{ title: 'startseite bauen ', archivedAt: null }, { title: 'Aussehen festlegen', archivedAt: '2026-12-01' }];
    bodies = ['Ziel des Projekts: Ein Café', 'Keine Platzhaltertexte. Fehlt ein Text, frag danach oder schreib einen echten Vorschlag.'];
    await website();
    expect(find('Karte anlegen: Startseite bauen')).toBeUndefined(); expect(find('Karte anlegen: Aussehen festlegen').checked).toBe(false);
    expect(section('Erste Karten').textContent).toContain('In diesem Projekt gibt es schon etwas.');
    expect(goal()).toBeNull(); expect(section('Regeln').querySelectorAll('[data-there]')).toHaveLength(2);
    await press('Erste Karten: alle auswählen');
    expect(summary()).toBe('5 Karten, 5 Regeln, 2 Einstellungen und 2 Skills');
  });

  it('keeps the window open with what failed and takes over only the rest', async () => {
    answer = () => ({ cards: [], failure: 'Jede Karte braucht einen kurzen Titel.' }); await website();
    await press('Erste Karten: alle auswählen');
    await press('Übernehmen');
    expect(section('Erste Karten').querySelector('[role=alert]')!.textContent).toBe('Jede Karte braucht einen kurzen Titel.');
    expect(onChanged).toHaveBeenLastCalledWith(); expect(section('Regeln').querySelectorAll('[data-there]')).toHaveLength(6);
    answer = call => ({ cards: call.cards.map(({ key, title }) => ({ key, title, cardId: key })) }); order = [];
    await press('Rest übernehmen');
    expect(order.filter(step => step === 'cards' || step === 'rules')).toEqual(['cards']); expect(dialog()).toBeNull();
  });

  it('drops the old ticket during a same-id catalogue refresh, retaining unaffected previews', async () => {
    const fresh = madeUpCatalog({ ...catalog, number: catalog.number + 1,
      skills: [{ ...catalog.skills[0]!, digest: 'c'.repeat(64), revision: 'd'.repeat(40) }, catalog.skills[1]!] });
    const refresh = Promise.withResolvers<SkillLibraryResponse>(), preview = Promise.withResolvers<SkillLibraryResponse>();
    const latest = skillDevice({ catalog: fresh, preview: () => ({ files: [{ path: 'SKILL.md', text: 'Updated colour' }], ticket: 'new-colour' }) });
    let updated = false;
    device = skillDevice({ catalog, preview: skill => ({ ticket: 'old-' + skill.title }), answer: request => {
      if (request.action === 'catalog' && request.refresh) return refresh.promise;
      if (request.action === 'preview' && updated) return preview.promise;
      if (request.action === 'install') return { skills: [] };
    } });
    vi.stubGlobal('studio', { ...api, skillLibrary: device }); await website();
    expect(section('Skills').textContent).toContain('Read this about Colour');
    updated = true;
    await act(async () => refresh.resolve({ catalog: { catalog: fresh, checkedAt: 1, source: 'online', failed: false } }));
    expect(section('Skills').textContent).not.toContain('Read this about Colour');
    expect(section('Skills').textContent).toContain('Read this about Copy');
    expect(find('Nur einrichten').disabled).toBe(true);
    await act(async () => preview.resolve(await latest({ action: 'preview', scope: own, source: { from: 'catalog', id: 'colour' } })));
    expect(section('Skills').textContent).toContain('Updated colour');
    expect(device.mock.calls.filter(([r]) => r.action === 'preview')).toHaveLength(3);
    await press('Nur einrichten');
    expect(device).toHaveBeenCalledWith({ action: 'install', scope: own, tickets: ['new-colour', 'old-Copy'] });
  });

  it('says why a skill is missing, saves the others and asks for it again', async () => {
    let lost = true;
    device = skillDevice({ catalog, answer: request => lost && request.action === 'preview' && 'id' in request.source && request.source.id === 'copy' ? { error: 'network' } : undefined });
    vi.stubGlobal('studio', { ...api, skillLibrary: device }); await website();
    await press('Erste Karten: alle auswählen');
    await press('Übernehmen');
    expect(section('Skills').querySelector('[role=alert]')!.textContent).toContain('GitHub ist gerade nicht erreichbar.');
    expect(section('Skills').querySelectorAll('[data-there]')).toHaveLength(1); expect(created()).toHaveLength(1);
    lost = false; await press('Noch einmal');
    expect(section('Skills').querySelector('[role=alert]')).toBeNull();
    // Cards that failed nowhere are on the board now.
    expect(summary()).toContain('1 Skill'); await press('Rest übernehmen');
    expect(created()).toHaveLength(1); expect(dialog()).toBeNull();
  });

  it.each([cloud, own])('requires an explicit saved local copy on this device for shared project %j', async scope => {
    const place = { key: 'file:garden', name: 'Garden with a long name – local copy.rbxl' };
    api.projectStudio.mockResolvedValue({ projectId: 'cafe', shared: true, place: null, state: 'elsewhere', open: [
      { key: 'online:123', name: 'Published', saved: true }, { ...place, saved: true }, { key: 'file:other', name: 'Other', saved: false },
    ] });
    await show(scope); await press('Roblox-Spiel');
    const copy = 'Lokale Spielkopie für dieses Gerät';
    expect(find(copy).checked).toBe(false);
    const field = find<HTMLSelectElement>('Spiel in Roblox Studio');
    expect([...field.options].map(item => item.value)).toEqual(['', 'file:garden']);
    expect(field.value).toBe('');
    await type(field, 'file:garden');
    expect(find(copy).checked).toBe(true);
    expect(host.querySelector('.starter-studio bdi')?.textContent).toBe(place.name);
    expect(api.setProjectStudio).not.toHaveBeenCalled();
    await press('Nur einrichten');
    expect(api.setProjectStudio).toHaveBeenCalledExactlyOnceWith({ projectId: 'cafe', shared: true, place });
    expect(created()).toEqual([]);
  });

  it('does not silently substitute a different team copy when the selected game closes', async () => {
    const state = { projectId: 'cafe', shared: true, place: null, state: 'elsewhere' };
    api.projectStudio.mockResolvedValue({ ...state, open: [{ key: 'file:one', name: 'Garden', saved: true }] });
    await show(cloud); await press('Roblox-Spiel');
    await type(find<HTMLSelectElement>('Spiel in Roblox Studio'), 'file:one');
    api.projectStudio.mockResolvedValue({ ...state, open: [{ key: 'file:two', name: 'Garden 2', saved: true }] });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(find<HTMLSelectElement>('Spiel in Roblox Studio').value).toBe('');
    await press('Nur einrichten');
    expect(api.setProjectStudio).not.toHaveBeenCalled();
  });

  it('requires a new choice after reopening a development file in a different window', async () => {
    const place = { key: 'file:old', name: 'Garden.rbxl' };
    api.projectStudio.mockResolvedValue({ projectId: 'cafe', shared: true, place, state: 'elsewhere',
      open: [{ ...place, key: 'file:new', saved: true }] });
    await show(cloud); await press('Roblox-Spiel');
    const field = find<HTMLSelectElement>('Spiel in Roblox Studio');
    expect(field.value).toBe('');
    expect(section('Einstellungen').textContent).toContain('erneut');
    await type(field, 'file:new');
    await press('Nur einrichten');
    expect(api.setProjectStudio).toHaveBeenCalledWith({ projectId: 'cafe', shared: true, place: { key: 'file:new', name: 'Garden.rbxl' } });
  });

  it('links to Studio permissions without applying setup or reusing an online game in a team', async () => {
    const published = { key: 'online:123', name: 'Published' };
    api.projectStudio.mockResolvedValue({ projectId: 'cafe', shared: true, place: published, state: 'ready', open: [{ ...published, saved: true }] });
    await show(cloud); await press('Roblox-Spiel');
    expect(section('Einstellungen').textContent).toContain('Teamagenten können Online-Spiele nicht bearbeiten');
    expect(find('Spiel in Roblox Studio')).toBeUndefined();
    await press('Studio-Freigaben öffnen');
    expect(studioRights).toHaveBeenCalledOnce();
    expect(api.setProjectStudio).not.toHaveBeenCalled();
    expect(order).toEqual([]);
    expect(dialog()).toBeNull();
  });

  it('keeps Studio inactive without start access or with a different project scope', async () => {
    api.teamWorkspace.mockResolvedValueOnce({ member: { role: 'admin' }, projects: [{ id: 'cafe', canStartAgent: false }] });
    await show(cloud); await press('Roblox-Spiel');
    expect(api.projectStudio).not.toHaveBeenCalled();
    await press('Schließen'); await press('Startpaket ansehen');
    expect(api.projectStudio).toHaveBeenCalled();
    expect(find('Spiel in Roblox Studio')).toBeUndefined();
    expect(find('Studio-Freigaben öffnen')).toBeUndefined();
  });

  it('builds in the open Roblox game and says when none is open', async () => {
    await show(); await press('Roblox-Spiel');
    expect(find('Karten bauen in deinem offenen Spiel').checked).toBe(true); expect(find<HTMLSelectElement>('Spiel in Roblox Studio').value).toBe('garden');
    api.projectStudio.mockResolvedValue({ projectId: 'cafe', shared: false, place: null, state: 'closed', open: [] });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(find('Karten bauen in deinem offenen Spiel').disabled).toBe(true); expect(section('Einstellungen').textContent).toContain('Öffne dein gespeichertes Spiel in Roblox Studio');
    api.projectStudio.mockResolvedValue({ projectId: 'cafe', shared: false, place: null, state: 'elsewhere', open: [{ key: 'garden', name: 'Garden.rbxlx', saved: true }, { key: 'pizza', name: 'Pizza', saved: true }, { key: 'new', name: 'Place1', saved: false }] });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(find('Karten bauen in deinem offenen Spiel').checked).toBe(false); await type(find<HTMLSelectElement>('Spiel in Roblox Studio'), 'pizza');
    await press('Nur einrichten');
    expect(created()).toHaveLength(0);
    expect(api.setProjectStudio).toHaveBeenCalledWith({ projectId: 'cafe', shared: false, place: { key: 'pizza', name: 'Pizza' } });
  });

  it('offers no card where an agent would start by itself', async () => {
    api.snapshot.mockResolvedValue({ columns: [{ id: 'a', name: 'To Do', position: 0, autoStart: true }], cards: [], columnOrderRevision: 'r1', queue: { state: 'idle' }, team: null });
    await website();
    expect(section('Erste Karten').textContent).toContain('In jeder Spalte startet gerade von selbst ein Agent.'); expect(summary()).not.toContain('Karten');
  });

  it('can be read again after an error', async () => {
    api.snapshot.mockRejectedValueOnce(new Error('Kaputt')); await website();
    expect(dialog()!.querySelector('[role=alert]')!.textContent).toContain('Das Projekt lässt sich gerade nicht lesen.');
    await press('Noch einmal'); expect(summary()).toContain('6 Regeln');
  });

  it('leads to the extensions and closes', async () => {
    await website(); await press('Mehr unter Erweiterungen');
    expect(dialog()).toBeNull(); expect(onExtensions).toHaveBeenCalledOnce();
  });
});

describe('a project in the cloud', () => {
  it('shares skills with everyone and puts the rules before those of the team', async () => {
    bodies = ['Alte Regel']; const list = shared();
    await website(cloud, { list }); await type(goal(), 'Ein Café');
    await press('Erste Karten: alle auswählen');
    expect(section('Einstellungen').querySelectorAll('li')).toHaveLength(1);
    await press('Übernehmen');
    expect(list.change).toHaveBeenCalledTimes(2); expect(list.change).toHaveBeenCalledWith(expect.objectContaining({ action: 'put', expected: null, item: expect.objectContaining({ kind: 'agent-skill' }) }));
    expect(api.setTeamAgentRules.mock.calls[0]![0]).toMatchObject({ expectedRevision: 7, workspaceId: 'team', expectedMemberId: 'me' });
    const saved = api.setTeamAgentRules.mock.calls[0]![0].rules.map(({ body }: { body: string }) => body);
    expect([saved.length, saved[0], saved.at(-1)]).toEqual([8, 'Ziel des Projekts: Ein Café', 'Alte Regel']);
    expect(created()[0]).toMatchObject(cloud); expect(api.applyTeamColumnPlan).toHaveBeenCalledOnce();
  });

  it('takes the skills only for oneself when that is chosen', async () => {
    const list = shared(); await website(cloud, { list });
    await type(find<HTMLSelectElement>('Skills'), 'mine'); await press('Nur einrichten');
    expect(created()).toEqual([]);
    expect(list.change).not.toHaveBeenCalled(); expect(device.mock.calls.filter(([request]) => request.action === 'install')).toHaveLength(1);
  });

  it('says what an admin may not change', async () => {
    api.teamWorkspace.mockResolvedValue({ member: { role: 'admin' }, projects: [{ id: 'cafe', canAcceptPlan: true, canStartAgent: false, canManageTask: false, archived: false }] });
    api.teamAgentRules.mockRejectedValue(new Error('no'));
    await website(cloud, { list: shared({ list: { canAdd: false, entries: [] } as unknown as SharedExtensions['list'] }) });
    expect(section('Erste Karten').textContent).toContain('In diesem Projekt darfst du keine Karten mit Beschreibung anlegen.');
    expect(section('Regeln').textContent).toContain('Regeln für alle legt der Team-Owner fest.'); expect(section('Einstellungen')).toBeUndefined();
    expect(goal()).toBeNull(); expect(find('Skills')).toBeUndefined(); expect(summary()).toBe('2 Skills');
  });

  it('leaves a pending description update in Ideas without treating it as missing starter cards', async () => {
    work = { cards: [], pendingAppend: true };
    await show(cloud, { first: false });
    expect(dialog()).toBeNull();
    await press('Startpaket ansehen');
    expect(dialog()!.textContent).toContain('Setze sie im Ideenraum fort.');
    expect(find('Rest anlegen')).toBeUndefined();
    expect(find('Rest nicht anlegen')).toBeUndefined();
    expect(created()).toEqual([]);
  });

  it('opens by itself after an interruption and creates or drops the rest', async () => {
    work = { cards: [{ key: 'pages', title: 'Seiten planen', cardId: 'k1' }, { key: 'home', title: 'Startseite bauen', cardId: null }] };
    answer = () => ({ cards: work.cards, failure: 'Der Teamserver ist gerade nicht erreichbar. Prüfe deine Internetverbindung.' });
    await show(cloud, { first: false });
    expect(dialog()!.textContent).toContain('1 von 2 Karten sind angelegt.'); await press('Rest anlegen');
    expect(created()).toEqual([{ ...cloud, action: 'create', columnId: '', cards: [], ordered: true }]);
    expect(dialog()!.querySelector('[role=alert]')!.textContent).toContain('Der Teamserver ist gerade nicht erreichbar.');
    answer = () => { const done = work.cards.map(card => ({ ...card, cardId: 'k' })); work = { cards: [] }; return { cards: done, unordered: true }; };
    await press('Rest anlegen');
    expect(onChanged).toHaveBeenLastCalledWith('Übernommen: 2 Karten. Die Karten sind da, warten aber nicht aufeinander. Die Reihenfolge kannst du an jeder Karte festlegen.'); expect(dialog()).toBeNull();
  });

  it('offers the suggestions again once the rest was dropped', async () => {
    work = { cards: [{ key: 'home', title: 'Startseite bauen', cardId: null }] };
    await show(cloud, { first: false }); await press('Webseite');
    expect(find('Karte anlegen: Startseite bauen')).toBeUndefined(); await press('Rest nicht anlegen');
    expect(find('Karte anlegen: Startseite bauen').checked).toBe(false);
  });
});

describe('the suggestions', () => {
  it.each(languages)('fit every limit and are safe to send in %s', async language => {
    const { t } = { t: starterPhrases.speak(language) };
    for (const kind of STARTER_KINDS) {
      const { rules, cards: suggested, packs } = starterTemplates[kind], keys = Object.keys(suggested);
      const lines = Object.values(rules).map(text => t(text));
      expect(lines.length).toBeLessThanOrEqual(9); expect(lines.length).toBeLessThan(MAX_STARTER_RULES); expect(keys.length).toBeLessThan(MAX_STARTER_CARDS);
      // With the longest goal all of them still reach an agent when a card starts.
      expect(lines.join('').length + 330).toBeLessThan(2_000);
      for (const line of lines) { expect(line.length).toBeLessThanOrEqual(Math.min(STARTER_RULE, AGENT_RULE_LENGTH)); expect(suspiciousTeamPlanText(line), line).toBe(false); }
      Object.values(suggested).forEach(([title, text, ...after], index) => {
        expect(t(title).length).toBeLessThanOrEqual(STARTER_TITLE); expect(withheldCardDescription(t(text)), t(text)).toBe(false); expect(suspiciousTeamPlanText(t(title))).toBe(false);
        // Only cards further up, so nothing waits in a circle.
        for (const before of after) expect(keys.slice(0, index)).toContain(before);
      });
      for (const pack of packs) expect(builtInSkillCatalog.packs.map(({ id }) => id)).toContain(pack);
    }
    for (const text of Object.values(columnPurposes)) expect(t(text).length).toBeLessThanOrEqual(160);
  });

  it.each(languages)('stand in the window in %s', async language => {
    const t = starterPhrases.speak(language); await show(own, { language });
    await press(t('Roblox-Spiel'));
    expect(dialog()!.querySelector('h2')!.textContent).toBe(t('Startpaket: {0}', t('Roblox-Spiel')));
    for (const text of Object.values(starterTemplates.roblox.rules)) expect(dialog()!.innerHTML).toContain(t(text).replaceAll('&', '&amp;'));
    if (language !== 'de') expect(dialog()!.textContent).not.toMatch(/Karte|Regel|Einstellung|Übernehmen/);
  });
});
