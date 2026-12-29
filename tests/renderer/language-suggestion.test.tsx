// @vitest-environment jsdom
import './native-dialog';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import { LanguageSuggestion } from '../../src/renderer/components/LanguageSuggestion';
import { LANGUAGE_STORAGE_KEY, persistLanguage, type LanguagePreference } from '../../src/renderer/language';

let host: HTMLDivElement;
let root: Root;
let previousLanguage: string;
const windowsLanguage = vi.fn<() => Promise<string | null>>();
const suggestion = () => host.querySelector<HTMLElement>('.language-suggestion');

beforeEach(() => {
  previousLanguage = document.documentElement.lang;
  windowsLanguage.mockReset().mockResolvedValue('en-GB');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    projects: async () => [],
    projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    onBrowserSearchShortcut: () => () => undefined,
    windowsDisplayLanguage: windowsLanguage,
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.documentElement.lang = previousLanguage;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function show(language: LanguagePreference = 'de') {
  await act(async () => root.render(<StrictMode>
    <LanguageSuggestion language={language} onChange={persistLanguage} />
  </StrictMode>));
}

async function restart() {
  await act(async () => root.unmount());
  root = createRoot(host);
}

it.each([
  ['de-AT', 'en', 'de', 'Auf Deutsch wechseln'],
  ['en-GB', 'de', 'en', 'Switch to English'],
  ['fr-CA', 'de', 'fr', 'Passer au français'],
  ['ru-RU', 'de', 'ru', 'Перейти на русский'],
  ['zh-Hans-SG', 'de', 'zh-CN', '切换到简体中文'],
] as const)('offers %s in the matching language and script', async (tag, language, target, label) => {
  windowsLanguage.mockResolvedValue(tag);
  await show(language);
  expect(suggestion()?.lang).toBe(target);
  expect(suggestion()?.querySelector('.primary-button')?.textContent).toBe(label);
  expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBeNull();
});

it.each(['de-AT', 'de-DE', 'zh-TW', 'zh-Hant-HK', 'es-ES', 'und', 'not_a_locale', null])(
  'ignores matching, unsupported or unavailable Windows languages (%s)', async tag => {
    windowsLanguage.mockResolvedValue(tag);
    await show();
    expect(suggestion()).toBeNull();
    await restart();
    windowsLanguage.mockResolvedValue('fr-FR');
    await show();
    expect(suggestion()?.lang).toBe('fr');
  },
);

it.each(['de', 'fr'])('respects a legacy %s setting, including the former default', async saved => {
  localStorage.setItem(LANGUAGE_STORAGE_KEY, saved);
  await act(async () => root.render(<App />));
  expect(suggestion()).toBeNull();
  expect(windowsLanguage).not.toHaveBeenCalled();
  expect(document.documentElement.lang).toBe(saved);
});

it.each(['.text-button', 'button[aria-label="Close"]', null])(
  'offers only once even after a restart (%s)', async selector => {
    await show();
    expect(suggestion()?.textContent).toContain('Use Branchloom in English?');
    if (selector) {
      await act(async () => suggestion()!.querySelector<HTMLButtonElement>(selector)!.click());
      expect(suggestion()).toBeNull();
    }
    expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBeNull();
    await restart();
    windowsLanguage.mockResolvedValue('ru-RU');
    await show();
    expect(suggestion()).toBeNull();
  },
);

it('distinguishes an automatic default from deliberately selecting that same language', async () => {
  windowsLanguage.mockResolvedValue('de-AT');
  await act(async () => root.render(<App />));
  expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Einstellungen"]')!.click());
  await act(async () => host.querySelector<HTMLInputElement>('input[name="app-language"][value="de"]')!.click());
  expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('de');
  await restart();
  windowsLanguage.mockResolvedValue('fr-FR');
  await act(async () => root.render(<App />));
  expect(suggestion()).toBeNull();
});

it('lets a manual choice supersede an in-flight Windows query', async () => {
  let resolve!: (tag: string) => void;
  windowsLanguage.mockReturnValue(new Promise<string>(done => { resolve = done; }));
  await act(async () => root.render(<App />));
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Einstellungen"]')!.click());
  await act(async () => host.querySelector<HTMLInputElement>('input[name="app-language"][value="fr"]')!.click());
  await act(async () => resolve('en-US'));
  expect(suggestion()).toBeNull();
  expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('fr');
});

it('withdraws a visible offer when the user explicitly keeps the active language', async () => {
  await show();
  expect(suggestion()).toBeTruthy();
  await act(async () => persistLanguage('de'));
  expect(suggestion()).toBeNull();
});

it('switches in place, keeping the open project dialog and both unsaved fields', async () => {
  await act(async () => root.render(<App />));
  await act(async () => host.querySelector<HTMLButtonElement>('.welcome-existing')!.click());
  const form = host.querySelector<HTMLFormElement>('form.dialog')!;
  const fields = [...form.querySelectorAll('input')];
  const draft = ['Draft', 'C:\\fixture\\draft'];
  await act(async () => fields.forEach((field, index) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, draft[index]);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }));
  await act(async () => suggestion()!.querySelector<HTMLButtonElement>('.primary-button')!.click());
  expect(suggestion()).toBeNull();
  expect(host.querySelector('form.dialog')).toBe(form);
  expect(form.querySelector('label[for="new-project-folder"]')?.textContent).toBe('Existing code folder');
  expect([...form.querySelectorAll('input')].map(field => field.value)).toEqual(draft);
  expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('en');
  await restart();
  windowsLanguage.mockResolvedValue('fr-CA');
  await act(async () => root.render(<App />));
  expect(document.documentElement.lang).toBe('en');
  expect(suggestion()).toBeNull();
});

it('stays quiet if the Windows query or the one-time marker fails', async () => {
  windowsLanguage.mockRejectedValue(new Error('unavailable'));
  await show();
  expect(suggestion()).toBeNull();
  await restart();
  windowsLanguage.mockResolvedValue('en-US');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  await show();
  expect(suggestion()).toBeNull();
});
