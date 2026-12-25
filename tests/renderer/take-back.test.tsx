// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TakeBackLook, TakeBackStop } from '../../src/shared/take-back';
import { TakeBack } from '../../src/renderer/components/TakeBack';
import { takeBackText } from '../../src/renderer/components/take-back-language';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const target = { projectId: 'p1', cardId: 'c1' };
const file = (path: string, status: 'added' | 'modified' | 'deleted' = 'modified') => ({ path, lines: [], status, added: 1, removed: 1, binary: false, hidden: 0 });
const look = (change: Partial<TakeBackLook> = {}): TakeBackLook => ({ scope: 'base', ignoreWhitespace: false, from: 'a'.repeat(40), head: { commit: 'b'.repeat(40), subject: 'work', at: '2026-12-25T10:00:00Z' }, fingerprint: 'f',
  files: [file('src/coins.luau', 'deleted'), file('src/shop.luau'), file('src/old.luau', 'added')], way: 'back', token: 'one', branch: 'main', stop: null, earlier: false, test: null, untested: false, studio: false, ...change });
const failure = (text: string) => new Error(`Error invoking remote method 'x': Error: ${text}`);

let host: HTMLElement, root: Root, studio: Record<string, ReturnType<typeof vi.fn>>;
const onDone = vi.fn(), onClose = vi.fn(), onOpenCard = vi.fn();
beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  studio = { lookAtTakeBack: vi.fn(async () => look()), expandTakeBack: vi.fn(), picturesOfTakeBack: vi.fn(async () => []), testTakeBack: vi.fn(async () => ({ passed: true, output: '' })),
    stopTakeBackTest: vi.fn(async () => undefined), takeBack: vi.fn(async () => ({ way: 'back', branch: 'main', commit: 'c'.repeat(40), column: 'Prüfen' })) };
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  Element.prototype.scrollIntoView ??= () => undefined;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.clearAllMocks(); });

const show = (props: Partial<Parameters<typeof TakeBack>[0]> = {}) => act(async () => root.render(<UiLanguageContext value="de">
  <TakeBack target={target} onDone={onDone} onClose={onClose} onOpenCard={onOpenCard} {...props} /></UiLanguageContext>));
const button = (text: string) => [...host.querySelectorAll('button')].find(item => item.textContent === text);
/** A question may only be answered once somebody could read it. */
const press = async (text: string) => { await vi.waitFor(() => expect(button(text)?.disabled).toBe(false)); await act(async () => button(text)!.click()); };
const said = () => host.querySelector('.adoption-bar > p')?.textContent;
const files = () => [...host.querySelectorAll('.take-back-files li')].map(item => item.textContent);

it('shows shortly what goes away, and takes it back with one click', async () => {
  await show();
  expect(said()).toBe('Aus dem Projekt zurücknehmen?Alles andere bleibt, wie es ist. Die Karte ist danach wieder offen.');
  expect(files()).toEqual(['src/coins.luauverschwindet', 'src/shop.luauwird wieder wie vorher', 'src/old.luaukommt zurück']);
  expect(host.textContent).not.toMatch(/Commit|Revert|Branch|Merge|HEAD/);
  expect(studio.takeBack).not.toHaveBeenCalled();
  await press('Zurücknehmen');
  expect(studio.testTakeBack).not.toHaveBeenCalled();
  expect(studio.takeBack).toHaveBeenCalledExactlyOnceWith({ ...target, token: 'one', confirm: true });
  expect(said()).toBe('Nicht mehr im ProjektDie Karte steht wieder unter „Prüfen“.');
  expect(onDone).toHaveBeenCalledExactlyOnceWith({ way: 'back', branch: 'main', commit: 'c'.repeat(40), column: 'Prüfen' });
});

it('cannot be answered before somebody could read it', async () => {
  await show();
  expect(button('Zurücknehmen')!.disabled).toBe(true);
  expect(button('Abbrechen')!.disabled).toBe(false);
  await press('Abbrechen');
  expect(onClose).toHaveBeenCalledOnce();
  expect(studio.takeBack).not.toHaveBeenCalled();
});

it('brings it back after somebody changed their mind, again with a short look first', async () => {
  await show(); await press('Zurücknehmen');
  studio.lookAtTakeBack.mockResolvedValue(look({ way: 'again', token: 'two', files: [file('src/coins.luau', 'added'), file('src/shop.luau')] }));
  studio.takeBack.mockResolvedValue({ way: 'again', branch: 'main', commit: 'd'.repeat(40), column: 'Fertig' });
  await press('Doch wieder übernehmen');
  expect(said()).toBe('Wieder ins Projekt übernehmen?Alles andere bleibt, wie es ist.');
  expect(files()).toEqual(['src/coins.luaukommt zurück', 'src/shop.luauändert sich wieder']);
  await press('Übernehmen');
  expect(studio.takeBack).toHaveBeenLastCalledWith({ ...target, token: 'two', confirm: true });
  expect(said()).toBe('Ins Projekt übernommen');
});

it('keeps saying that it is out when nobody brings it back after all', async () => {
  await show(); await press('Zurücknehmen');
  studio.lookAtTakeBack.mockResolvedValue(look({ way: 'again', token: 'two' }));
  await press('Doch wieder übernehmen'); await press('Abbrechen');
  expect(said()).toContain('Nicht mehr im Projekt');
  expect(onClose).not.toHaveBeenCalled();
});

it('tests first when something came in since, and goes on by itself once the test passed', async () => {
  studio.lookAtTakeBack.mockResolvedValue(look({ test: 'test' }));
  let finish: (result: { passed: boolean; output: string }) => void = () => undefined;
  studio.testTakeBack.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  await show();
  expect(said()).toContain('Seitdem kam Neues dazu. Deshalb läuft vorher der Test „npm run test“.');
  await press('Zurücknehmen');
  expect(studio.testTakeBack).toHaveBeenCalledExactlyOnceWith({ ...target, token: 'one' });
  expect(studio.takeBack).not.toHaveBeenCalled();
  await act(async () => finish({ passed: true, output: '' }));
  expect(studio.takeBack).toHaveBeenCalledExactlyOnceWith({ ...target, token: 'one', confirm: true });
});

it('changes nothing after a failed test, unless somebody wants it anyway', async () => {
  studio.lookAtTakeBack.mockResolvedValue(look({ test: 'test' }));
  studio.testTakeBack.mockResolvedValue({ passed: false, output: 'shop needs coins' });
  await show(); await press('Zurücknehmen');
  expect(said()).toBe('Danach besteht der Test nicht mehr. Geändert wurde nichts.');
  expect(host.querySelector('pre')!.textContent).toBe('shop needs coins');
  expect(studio.takeBack).not.toHaveBeenCalled();
  await press('Trotzdem zurücknehmen');
  expect(studio.testTakeBack).toHaveBeenCalledOnce();
  expect(studio.takeBack).toHaveBeenCalledExactlyOnceWith({ ...target, token: 'one', confirm: true, despiteTest: true });
});

it('stops a running test, and asks again without an error', async () => {
  studio.lookAtTakeBack.mockResolvedValue(look({ test: 'test' }));
  let fail: (reason: Error) => void = () => undefined;
  studio.testTakeBack.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
  await show(); await press('Zurücknehmen'); await press('Abbrechen');
  expect(studio.stopTakeBackTest).toHaveBeenCalledExactlyOnceWith({ token: 'one' });
  await act(async () => fail(failure('The test was stopped.')));
  expect(said()).toContain('Aus dem Projekt zurücknehmen?');
  expect(host.querySelector('.inline-error')).toBeNull();
  expect(studio.takeBack).not.toHaveBeenCalled();
});

it('says so when nobody tested it, and only then', async () => {
  await show();
  expect(host.querySelector('[data-warning]')).toBeNull();
  await act(async () => root.unmount()); root = createRoot(host);
  studio.lookAtTakeBack.mockResolvedValue(look({ untested: true }));
  await show();
  expect(host.querySelector('[data-warning]')!.textContent).toBe('Seitdem kam Neues dazu, und dieses Projekt hat keinen Test. Niemand hat geprüft, ob danach noch alles läuft.');
});

it('promises nothing about the game in Roblox Studio', async () => {
  studio.lookAtTakeBack.mockResolvedValue(look({ studio: true, earlier: true, files: [file('places/Garden.rbxl')] }));
  await show();
  const text = host.querySelector('[data-warning]')!.textContent;
  expect(text).toContain('Was der Agent direkt in Roblox Studio geändert hat, bleibt im Spiel.');
  expect(text).toContain('Ist „Garden.rbxl“ gerade in Roblox Studio offen, schließ es dort ohne Speichern und öffne es danach neu.');
  expect(text).toContain('Das gilt nur für die letzte Übernahme dieser Karte.');
});

const stops: [string, TakeBackStop, string, string[]][] = [
  ['a card that came later', { kind: 'later', cards: [{ id: 'c2', title: 'Dach' }], others: ['by hand'], files: ['src/a'] }, 'Darauf baut schon etwas auf, das auch im Projekt ist:Nimm zuerst das zurück, dann geht es hier weiter.', ['Dach', 'by hand']],
  ['changes that belong to no card', { kind: 'later', cards: [], others: ['by hand'], files: ['src/a'] }, 'Dieselben Stellen wurden danach noch einmal geändert:Damit davon nichts verloren geht, bleibt alles, wie es ist. Bitte den Agenten der Karte, es zu ändern.', ['by hand']],
  ['a card that follows', { kind: 'needed', cards: [{ id: 'c3', title: 'Fenster' }] }, 'Darauf baut schon etwas auf, das auch im Projekt ist:Nimm zuerst das zurück, dann geht es hier weiter.', ['Fenster']],
  ['own open files', { kind: 'open-files', files: ['src/mine.luau'] }, 'Diese Dateien hast du gerade selbst geändert. Das würde sie überschreiben.', ['src/mine.luau']],
  ['another branch', { kind: 'branch', branch: 'main' }, 'Das Ergebnis ist in main. Im Projektordner ist gerade ein anderer Branch offen.Wechsle zuerst dorthin, zum Beispiel in GitHub Desktop.', []],
  ['a working agent', { kind: 'agent' }, 'Hier arbeitet gerade ein Agent. Danach geht es.', []],
  ['a busy folder', { kind: 'busy' }, 'Im Projektordner läuft gerade ein anderer Schritt. Versuch es gleich noch einmal.', []],
];
it.each(stops)('stops for %s, says why, and looks again on request', async (_, stop, text, names) => {
  studio.lookAtTakeBack.mockResolvedValue(look({ stop }));
  await show();
  expect(said()).toContain(text);
  expect([...host.querySelectorAll('.adoption-more li')].map(item => item.textContent)).toEqual(names);
  expect(button('Zurücknehmen')).toBeUndefined();
  studio.lookAtTakeBack.mockResolvedValue(look());
  await press('Erneut prüfen');
  expect(said()).toContain('Aus dem Projekt zurücknehmen?');
  expect(studio.takeBack).not.toHaveBeenCalled();
});

it('opens the card that builds on it', async () => {
  studio.lookAtTakeBack.mockResolvedValue(look({ stop: { kind: 'later', cards: [{ id: 'c2', title: 'Dach' }], others: [], files: [] } }));
  await show(); await press('Dach');
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('c2');
});

it('looks again by itself when the project moved on in between', async () => {
  await show();
  studio.takeBack.mockRejectedValueOnce(failure('The project changed since it was shown. Nothing was changed.'));
  studio.lookAtTakeBack.mockResolvedValue(look({ token: 'two', files: [file('src/other.luau')] }));
  await press('Zurücknehmen');
  expect(said()).toContain('Gerade hat sich etwas geändert. Sieh es dir noch einmal an.');
  expect(files()).toEqual(['src/other.luauwird wieder wie vorher']);
  expect(onDone).not.toHaveBeenCalled();
});

it('shows an error in place and stays usable', async () => {
  await show();
  studio.takeBack.mockRejectedValueOnce(failure('This cannot be taken back right now. Nothing was changed.'));
  await press('Zurücknehmen');
  expect(host.querySelector('.inline-error')!.textContent).toBe('Das lässt sich gerade nicht zurücknehmen. Geändert wurde nichts.');
  await press('Zurücknehmen');
  expect(said()).toContain('Nicht mehr im Projekt');
});

it('offers quietly to bring something back, and stays out of the way otherwise', async () => {
  studio.lookAtTakeBack.mockResolvedValue(null);
  await show({ offer: true });
  expect(host.textContent).toBe('');
  await act(async () => root.unmount()); root = createRoot(host);
  studio.lookAtTakeBack.mockResolvedValue(look({ way: 'back' }));
  await show({ offer: true });
  expect(host.textContent).toBe('');
  await act(async () => root.unmount()); root = createRoot(host);
  studio.lookAtTakeBack.mockResolvedValue(look({ way: 'again' }));
  await show({ offer: true });
  expect(said()).toBe('Nicht mehr im Projekt');
  await press('Doch wieder übernehmen');
  expect(said()).toContain('Wieder ins Projekt übernehmen?');
  await press('Abbrechen');
  expect(said()).toBe('Nicht mehr im Projekt');
});

it('loads the exact changes only when somebody opens them', async () => {
  await show();
  expect(studio.lookAtTakeBack).toHaveBeenCalledOnce();
  await act(async () => { host.querySelector('details')!.open = true; host.querySelector('details')!.dispatchEvent(new Event('toggle')); });
  await vi.waitFor(() => expect(host.querySelector('.review-diff-head')!.textContent).toContain('Das ändert sich im Projekt'));
  expect(studio.lookAtTakeBack).toHaveBeenLastCalledWith({ ...target, view: { scope: 'base', ignoreWhitespace: false } });
});

it('names the branch when it is not the usual one', async () => {
  studio.lookAtTakeBack.mockResolvedValue(look({ branch: 'release' }));
  studio.takeBack.mockResolvedValue({ way: 'back', branch: 'release', commit: 'c'.repeat(40) });
  await show();
  expect(said()).toContain('Aus release zurücknehmen?');
  await press('Zurücknehmen');
  expect(said()).toBe('Nicht mehr in release');
});

it('has every sentence in all languages', () => {
  for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const) expect(takeBackText.text(language, 'Zurücknehmen')).not.toBe('Zurücknehmen');
});
