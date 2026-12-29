// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardStudioChoice, RobloxStudioSettings } from '../../src/renderer/components/RobloxStudio';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { STUDIO_STATES, type ProjectStudio, type SetCardStudioInput, type SetProjectStudioInput } from '../../src/shared/roblox-studio';

const garden = { key: 'place:4711', name: 'Synthetic Garden' }, unsaved = { key: 'name:Place1', name: 'Place1', saved: false };
const local = { key: 'file:garden', name: 'Garden.rbxl' };
let deviceTools: ReturnType<typeof vi.fn>;
let host: HTMLDivElement, root: Root, now: ProjectStudio, look: ReturnType<typeof vi.fn>, save: ReturnType<typeof vi.fn>, saveCard: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  now = { projectId: 'garden', shared: false, place: garden, state: 'ready', open: [{ ...garden, saved: true }] };
  look = vi.fn(async () => now);
  deviceTools = vi.fn(async () => ({ studio: true, tools: [], studioCopy: local.name }));
  save = vi.fn(async ({ place, codex }: SetProjectStudioInput) => now = { ...now, place, codex });
  saveCard = vi.fn(async (input: SetCardStudioInput) => input);
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const render = (node: ReactNode, language: LanguagePreference = 'de', uses: boolean | null = true) => {
  vi.stubGlobal('studio', { projectStudio: look, setProjectStudio: save, cardStudio: async (input: object) => ({ ...input, uses }), setCardStudio: saveCard, deviceTools });
  return act(async () => root.render(<UiLanguageContext.Provider value={language}>{node}</UiLanguageContext.Provider>));
};
const settings = (allowed = true, language: LanguagePreference = 'de') => <RobloxStudioSettings projectId="garden" language={language} allowed={allowed} />;
const select = () => host.querySelector('select')!, options = () => [...select().options].map(item => [item.text, item.disabled]);
const choose = (value: string) => act(async () => { select().value = value; select().dispatchEvent(new Event('change', { bubbles: true })); });
const createCopy = () => host.querySelector<HTMLButtonElement>('.setting-actions .secondary-button')!;
const search = () => host.querySelector<HTMLButtonElement>('.setting-actions .text-button')!;

it('stays away from people who do not have Roblox Studio', async () => {
  now = { ...now, place: null, open: [], state: 'missing' };
  await render(settings());
  expect(host.textContent).toBe('');
  now = { ...now, state: 'unsupported' };
  await render(<div key="again">{settings()}</div>);
  expect(host.textContent).toBe('');
});

it('offers the open games and keeps the chosen one at once', async () => {
  now = { ...now, place: null, state: 'elsewhere', open: [{ ...garden, saved: true }, unsaved] };
  await render(settings());
  expect(look).toHaveBeenCalledWith({ projectId: 'garden', look: true });
  expect(createCopy().textContent).toBe('Entwicklungskopie erstellen');
  expect(deviceTools).not.toHaveBeenCalled();
  expect(options()).toEqual([['Nicht verwenden', false], ['Synthetic Garden', false], ['Place1 (erst speichern)', true]]);
  expect(host.textContent).toContain('Wähle das Spiel');
  await choose(garden.key);
  expect(save).toHaveBeenCalledWith({ projectId: 'garden', shared: false, place: garden });
  expect(select().value).toBe(garden.key);
  expect(host.querySelector('[role=status]')!.textContent).toBe('Gespeichert');
  await choose('');
  expect(save).toHaveBeenLastCalledWith({ projectId: 'garden', shared: false, place: null });
});

it('says how to connect when nothing is open, and looks again when the person comes back from Studio', async () => {
  now = { ...now, open: [], state: 'closed' };
  await render(settings());
  expect(select().value).toBe(garden.key);
  expect(host.textContent).toContain('Studio als MCP-Server aktivieren');
  now = { ...now, open: [{ ...garden, saved: true }], state: 'ready' };
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(host.textContent).not.toContain('Studio als MCP-Server aktivieren');
  expect(host.textContent).toContain('Verbunden');
  now = { ...now, state: 'playing' };
  await act(async () => search().click());
  expect(host.textContent).toContain('Testspiel');
});

it('offers only a saved local copy on a team device, with no inherited grant', async () => {
  now = { ...now, shared: true, place: null, open: [{ ...garden, saved: true }, unsaved] };
  await render(settings());
  expect(options()).toEqual([['Nicht verwenden', false]]);
  expect(host.textContent).toContain('Teamagenten können Online-Spiele nicht bearbeiten');
  now = { ...now, open: [...now.open, { ...local, saved: true }] };
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(options()).toEqual([['Nicht verwenden', false], [local.name, false]]);
  await choose(local.key);
  expect(save).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', shared: true, place: local });
  expect(host.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked).toBe(false);
  expect(host.textContent).toContain('für jedes Gerät einzeln');
});

it.each([false, true])('creates a development copy only on request and waits for an explicit choice (shared %s)', async shared => {
  now = { ...now, shared, place: null, open: [], state: 'closed' };
  await render(settings());
  expect(host.textContent).toContain(shared ? 'Studio-Freigaben' : 'Speichere dein Spiel in Studio als Datei');
  expect(createCopy().textContent).toBe('Entwicklungskopie erstellen');
  expect(search().textContent).toBe('Erneut suchen');
  expect(deviceTools).not.toHaveBeenCalled();
  await act(async () => createCopy().click());
  expect(deviceTools).toHaveBeenCalledExactlyOnceWith({ action: 'copyStudio', projectId: 'garden', shared });
  expect(host.querySelector('p[role=status]')!.textContent).toContain('Öffne „Garden.rbxl“ in Roblox Studio und wähle die Kopie dann hier aus.');
  if (!shared) expect(host.textContent).toContain('Spielauswahl und Agentenrechte unverändert');
  expect(options()).toEqual([['Nicht verwenden', false]]);
  now = { ...now, state: 'elsewhere', open: [{ ...local, saved: true }, { ...garden, saved: true }] };
  await act(async () => search().click());
  expect(options()).toEqual([['Nicht verwenden', false], [local.name, false], ...(shared ? [] : [[garden.name, false]])]);
  expect(select().value).toBe('');
  expect(save).not.toHaveBeenCalled();
  await choose(local.key);
  expect(save).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', shared, place: local });
  expect(host.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked).toBe(false);
  expect(host.querySelector('p[role=status]')!.textContent).toBe('');
});

it('retains the original choice during copying and never carries its Codex grant to a new file', async () => {
  const original = { key: 'file:original', name: 'Original.rbxl' };
  now = { ...now, codex: true, place: original, open: [{ ...original, saved: true }] };
  await render(settings());
  await act(async () => createCopy().click());
  now = { ...now, open: [...now.open, { ...local, saved: true }] };
  await act(async () => search().click());
  const grant = () => host.querySelector<HTMLInputElement>('input[type=checkbox]')!;
  expect(select().value).toBe(original.key);
  expect(grant().checked).toBe(true);
  expect(save).not.toHaveBeenCalled();
  await choose(local.key);
  expect(save).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', shared: false, place: local });
  expect(grant().checked).toBe(false);
});

it('does not connect a file after a change of project scope', async () => {
  deviceTools.mockResolvedValueOnce({ failure: 'changed', studioCopy: local.name });
  await render(settings());
  await act(async () => createCopy().click());
  expect(host.querySelector('[role=alert]')!.textContent).toContain('Das Projekt hat sich geändert');
  expect(host.textContent).not.toContain(local.name);
  expect(select().value).toBe(garden.key);
  expect(save).not.toHaveBeenCalled();
});

it('cancels the copy silently and allows a retry after a failed request without exposing local details', async () => {
  now = { ...now, shared: true, place: local, open: [{ ...local, saved: true }] };
  deviceTools.mockResolvedValueOnce({ failure: 'cancelled' }).mockResolvedValueOnce({ failure: 'failed' })
    .mockRejectedValueOnce(new Error('private file details')).mockResolvedValueOnce({ studio: true, tools: [] });
  await render(settings());
  await act(async () => createCopy().click());
  expect(host.querySelector('[role=alert]')).toBeNull();
  expect(host.querySelector('p[role=status]')!.textContent).toBe('');
  for (let i = 0; i < 2; i++) {
    await act(async () => createCopy().click());
    expect(host.querySelector('[role=alert]')!.textContent).toContain('Die Kopie konnte nicht erstellt werden');
    expect(host.textContent).not.toContain('private file details');
    expect(createCopy().disabled).toBe(false);
  }
  await act(async () => createCopy().click());
  expect(host.querySelector('[role=alert]')).toBeNull();
  expect(select().value).toBe(local.key);
  expect(save).not.toHaveBeenCalled();
});

it.each([false, true])('does not duplicate a pending copy or show its filename in another project (shared %s)', async shared => {
  let finish!: (value: { studioCopy: string }) => void;
  deviceTools.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  now = { ...now, shared, place: null };
  await render(settings());
  await act(async () => { createCopy().click(); createCopy().click(); });
  expect(createCopy().disabled && search().disabled && select().disabled).toBe(true);
  expect(createCopy().getAttribute('aria-busy')).toBe('true');
  await act(async () => createCopy().click());
  expect(deviceTools).toHaveBeenCalledOnce();
  now = { ...now, projectId: 'orchard' };
  await render(<RobloxStudioSettings projectId="orchard" language="de" allowed />);
  await act(async () => finish({ studioCopy: local.name }));
  expect(host.textContent).not.toContain(local.name);
  expect(createCopy().disabled).toBe(false);
});

it.each([true, false])('requires a new selection after the same file opens in another window (shared %s)', async shared => {
  const reopened = { ...local, key: 'file:new-window' };
  now = { ...now, shared, codex: true, state: 'elsewhere', place: local, open: [{ ...reopened, saved: true }] };
  await render(settings());
  expect(options()).toEqual([['Nicht verwenden', false], ['Garden.rbxl (voriges Fenster)', true], ['Garden.rbxl', false]]);
  expect(host.textContent).toContain('Wähle die offene Kopie erneut aus');
  expect(host.querySelector('input[type=checkbox]')).toBeNull();
  expect(save).not.toHaveBeenCalled();
  await choose(reopened.key);
  expect(save).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', shared, place: reopened });
  expect(host.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked).toBe(false);
  expect(host.textContent).not.toContain('voriges Fenster');
});

it('allows removal of an old local file missing from the team’s approved copies without granting access', async () => {
  now = { ...now, shared: true, place: local, state: 'elsewhere', open: [{ ...garden, saved: true }] };
  await render(settings());
  expect(options()).toEqual([['Nicht verwenden', false], [local.name, true]]);
  expect(host.querySelector('input[type=checkbox]')).toBeNull();
  await choose(local.key);
  expect(save).not.toHaveBeenCalled();
  await choose('');
  expect(save).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', shared: true, place: null });
});

it('lets the user remove a previous online binding without offering a grant or relinking', async () => {
  now = { ...now, shared: true, codex: true };
  await render(settings());
  expect(host.textContent).toContain('Dieses Online-Spiel ist noch verbunden');
  expect(host.querySelector('input[type=checkbox]')).toBeNull();
  expect(options()).toEqual([['Nicht verwenden', false], ['Synthetic Garden', true]]);
  expect(select().value).toBe(garden.key);
  await choose(garden.key);
  expect(save).not.toHaveBeenCalled();
  await choose('');
  expect(save).toHaveBeenCalledExactlyOnceWith({ projectId: 'garden', shared: true, place: null });
  expect(options()).toEqual([['Nicht verwenden', false]]);
});

it('asks to save a game first that nothing could bring back', async () => {
  now = { ...now, place: null, state: 'elsewhere', open: [unsaved] };
  await render(settings());
  expect(host.textContent).toContain('Speichere dein Spiel in Studio zuerst, bei Roblox oder als Datei.');
});

it('keeps the Codex grant separate from the Claude permission and resets it with the game', async () => {
  await render(settings(false));
  expect(select().disabled).toBe(false);
  expect(host.textContent).toContain('„Dateien und Befehle“');
  const box = host.querySelector<HTMLInputElement>('input[type=checkbox]')!;
  expect(box.checked).toBe(false);
  await act(async () => box.click());
  expect(save).toHaveBeenCalledWith({ projectId: 'garden', shared: false, place: garden, codex: true });
  expect(box.checked).toBe(true);
  await choose('');
  expect(host.querySelector('input[type=checkbox]')).toBeNull();
  await choose(garden.key);
  expect(host.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked).toBe(false);
});

it('shows a refused choice in the language of the reader and keeps the old one', async () => {
  save.mockRejectedValueOnce(new Error('Das Projekt gehört inzwischen zu einem Team oder nicht mehr dazu. Bitte neu öffnen und noch einmal wählen.'));
  await render(settings(true, 'en'), 'en');
  await choose('');
  expect(select().value).toBe(garden.key);
  expect(host.querySelector('[role=alert]')!.textContent).toBe('The project now belongs to a team or no longer does. Open it again and choose once more.');
});

it('lets a card run without Studio, only where the project uses it', async () => {
  const changed = vi.fn(), card = <CardStudioChoice projectId="garden" cardId="tables" language="de" disabled={false} onChange={changed} />;
  await render(card, 'de', null);
  expect(host.textContent).toBe('');
  await render(<div key="again">{card}</div>);
  const box = () => host.querySelector<HTMLInputElement>('input[type=checkbox]')!;
  expect(box().checked).toBe(true);
  expect(changed).not.toHaveBeenCalled();
  await act(async () => box().click());
  expect(saveCard).toHaveBeenCalledWith({ projectId: 'garden', cardId: 'tables', uses: false });
  expect(box().checked).toBe(false);
  expect(changed).toHaveBeenCalledOnce();
});

it.each([
  ['en', 'Create development copy', 'select the copy here'],
  ['fr', 'Créer une copie de développement', 'sélectionnez cette copie ici'],
  ['zh-CN', '创建开发副本', '在此处选择该副本'],
  ['ru', 'Создать копию для разработки', 'выберите эту копию здесь'],
] as const)('explains how to open the created file in %s', async (language, create, instruction) => {
  now = { ...now, shared: true, place: null, open: [] };
  await render(settings(true, language), language);
  expect(createCopy().textContent).toBe(create);
  expect(host.textContent).not.toContain('Studio-Freigaben');
  await act(async () => createCopy().click());
  expect(host.textContent).toContain(instruction);
  expect(host.textContent).toContain(local.name);
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('speaks %s in every state', async (language) => {
  for (const state of STUDIO_STATES) for (const place of [garden, null]) {
    now = { ...now, state, place, open: [{ ...garden, saved: true }, unsaved] };
    await render(<div key={state + place?.key}>{settings(true, language)}<CardStudioChoice projectId="garden" cardId="tables" language={language} disabled={false} onChange={() => undefined} /></div>, language);
    expect(host.textContent, state).not.toMatch(/Spiel|Karte|Studio (ist|gibt|offen)|speichern|Fenster/);
    expect(host.textContent!.length).toBeGreaterThan(40);
  }
});
