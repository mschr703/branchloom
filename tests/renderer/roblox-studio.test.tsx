// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardStudioChoice, RobloxStudioSettings } from '../../src/renderer/components/RobloxStudio';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { STUDIO_STATES, type ProjectStudio, type SetCardStudioInput, type SetProjectStudioInput } from '../../src/shared/roblox-studio';

const garden = { key: 'place:4711', name: 'Synthetic Garden' }, unsaved = { key: 'name:Place1', name: 'Place1', saved: false };
let host: HTMLDivElement, root: Root, now: ProjectStudio, look: ReturnType<typeof vi.fn>, save: ReturnType<typeof vi.fn>, saveCard: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  now = { projectId: 'garden', shared: false, place: garden, state: 'ready', open: [{ ...garden, saved: true }] };
  look = vi.fn(async () => now);
  save = vi.fn(async ({ place, codex }: SetProjectStudioInput) => now = { ...now, place, codex });
  saveCard = vi.fn(async (input: SetCardStudioInput) => input);
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const render = (node: ReactNode, language: LanguagePreference = 'de', uses: boolean | null = true) => {
  vi.stubGlobal('studio', { projectStudio: look, setProjectStudio: save, cardStudio: async (input: object) => ({ ...input, uses }), setCardStudio: saveCard });
  return act(async () => root.render(<UiLanguageContext.Provider value={language}>{node}</UiLanguageContext.Provider>));
};
const settings = (allowed = true, language: LanguagePreference = 'de') => <RobloxStudioSettings projectId="garden" language={language} allowed={allowed} />;
const select = () => host.querySelector('select')!, options = () => [...select().options].map(item => [item.text, item.disabled]);
const choose = (value: string) => act(async () => { select().value = value; select().dispatchEvent(new Event('change', { bubbles: true })); });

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
  await act(async () => host.querySelector('button')!.click());
  expect(host.textContent).toContain('Testspiel');
});

it('offers only a saved local copy on a team device, with no inherited grant', async () => {
  const local = { key: 'file:garden', name: 'Garden.rbxl' };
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

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('speaks %s in every state', async (language) => {
  for (const state of STUDIO_STATES) for (const place of [garden, null]) {
    now = { ...now, state, place, open: [{ ...garden, saved: true }, unsaved] };
    await render(<div key={state + place?.key}>{settings(true, language)}<CardStudioChoice projectId="garden" cardId="tables" language={language} disabled={false} onChange={() => undefined} /></div>, language);
    expect(host.textContent, state).not.toMatch(/Spiel|Karte|Studio (ist|gibt|offen)|speichern|Fenster/);
    expect(host.textContent!.length).toBeGreaterThan(40);
  }
});
