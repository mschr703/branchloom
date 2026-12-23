// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { LanguagePreference } from '../../src/renderer/language';

const KEY = 'jarvis-studio:theme';
let systemDark = false;
const watchers = new Set<() => void>();
const system = (dark: boolean) => act(async () => { systemDark = dark; watchers.forEach(notify => notify()); });

beforeEach(() => {
  localStorage.clear(); watchers.clear(); systemDark = false;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', (query: string) => ({ get matches() { return query === '(prefers-color-scheme: dark)' && systemDark; },
    addEventListener: (_type: string, notify: () => void) => watchers.add(notify),
    removeEventListener: (_type: string, notify: () => void) => watchers.delete(notify) }));
});

/** A fresh import is a fresh start of the app. */
async function open(language: LanguagePreference = 'en') {
  vi.resetModules();
  const { useTheme } = await import('../../src/renderer/theme');
  const { ThemeSettings } = await import('../../src/renderer/components/ThemeSettings');
  function Page() {
    const [theme, setTheme, toggle] = useTheme();
    return <><button id="toggle" type="button" onClick={toggle}>{theme}</button><ThemeSettings theme={theme} language={language} onChange={setTheme} /></>;
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<Page />));
  const close = () => { act(() => root.unmount()); host.remove(); };
  onTestFinished(() => { close(); vi.unstubAllGlobals(); });
  return { host, close, shown: () => host.querySelector('#toggle')!.textContent,
    checked: () => [...host.querySelectorAll<HTMLInputElement>('.theme-settings-choice input:checked')].map(input => input.value),
    pick: (value: string) => act(async () => host.querySelector<HTMLInputElement>(`input[value="${value}"]`)!.click()),
    follow: () => act(async () => host.querySelector<HTMLInputElement>('.theme-settings-system input')!.click()),
    press: (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click()) };
}

it('starts light, even on a dark system, until someone chooses otherwise', async () => {
  systemDark = true;
  const { shown, checked, host } = await open();
  expect(shown()).toBe('light');
  expect(checked()).toEqual(['light']);
  expect(host.querySelector<HTMLInputElement>('.theme-settings-system input')!.checked).toBe(false);
});

it.each([['light', 'stone'], ['dark', 'ink']])('keeps a design that was chosen before this version: %s and %s', async (...saved) => {
  for (const theme of saved) {
    localStorage.setItem(KEY, theme);
    const { shown, checked, close } = await open();
    expect(shown()).toBe(theme);
    expect(checked()).toEqual([theme]);
    close();
  }
});

it('takes over a design that another window of the app has stored', async () => {
  const { shown, checked } = await open();
  const stored = (key: string, value: string) => act(async () => { localStorage.setItem(key, value); window.dispatchEvent(new StorageEvent('storage', { key })); });
  await stored(KEY, 'slate');
  expect(shown()).toBe('slate'); expect(checked()).toEqual(['slate']);
  await stored('branchloom:theme-choice', JSON.stringify({ light: 'mist', dark: 'slate', system: true }));
  expect(shown()).toBe('mist');
});

it('offers light and dark designs in two named groups with the same card as preview', async () => {
  const { host } = await open('de');
  const groups = [...host.querySelectorAll('fieldset')].map(group => [group.querySelector('legend')!.textContent,
    [...group.querySelectorAll('input')].map(input => input.value)]);
  expect(groups).toEqual([['Hell', ['light', 'stone', 'mist']], ['Dunkel', ['dark', 'umber', 'slate', 'ink']]]);
  const cards = [...host.querySelectorAll('.theme-settings-choice .task-card')].map(card => card.outerHTML);
  expect(cards).toHaveLength(7);
  expect(new Set(cards).size).toBe(1);
  expect(host.querySelector('.theme-settings-choice .task-card')!.closest('[aria-hidden="true"]')).toBeTruthy();
});

it('returns to the design someone used before when switching between light and dark', async () => {
  const { pick, press, shown, close } = await open();
  await pick('stone'); await pick('slate');
  await press('#toggle');
  expect(shown()).toBe('stone');
  await press('#toggle');
  expect(shown()).toBe('slate');
  close();
  const again = await open();
  expect(again.shown()).toBe('slate');
  await again.press('#toggle');
  expect(again.shown()).toBe('stone');
});

it('follows the system with one design for the day and one for the night', async () => {
  const { pick, follow, shown, checked, close } = await open();
  await pick('mist');
  await follow();
  expect(shown()).toBe('mist');
  expect(checked()).toEqual(['mist', 'dark']);
  await system(true);
  expect(shown()).toBe('dark');
  await pick('umber');
  expect(shown()).toBe('umber');
  await pick('stone');
  expect(shown()).toBe('umber');
  expect(checked()).toEqual(['stone', 'umber']);
  await system(false);
  expect(shown()).toBe('stone');
  close();
  systemDark = true;
  const again = await open();
  expect(again.shown()).toBe('umber');
  await again.follow();
  expect(again.shown()).toBe('umber');
  await system(false);
  expect(again.shown()).toBe('umber');
});

it('stops following the system when someone switches by hand', async () => {
  const { follow, press, shown, host } = await open();
  await follow();
  await press('#toggle');
  expect(shown()).toBe('dark');
  expect(host.querySelector<HTMLInputElement>('.theme-settings-system input')!.checked).toBe(false);
  await system(true); await system(false);
  expect(shown()).toBe('dark');
});

it('leads back to the design from before the visit, including the system choice', async () => {
  localStorage.setItem(KEY, 'stone');
  const { host, pick, follow, press, shown } = await open('de');
  expect(host.querySelector('.theme-settings-back')).toBeNull();
  await pick('ink'); await follow();
  expect(host.querySelector('.theme-settings-back')!.textContent).toBe('Vorherige Auswahl wiederherstellen');
  await press('.theme-settings-back');
  expect(shown()).toBe('stone');
  expect(host.querySelector('.theme-settings-back')).toBeNull();
  expect(host.querySelector<HTMLInputElement>('.theme-settings-system input')!.checked).toBe(false);
  expect(document.activeElement).toBe(host.querySelector('input[value="stone"]'));
});

it('reads a damaged entry as the saved single design and keeps working without storage', async () => {
  localStorage.setItem(KEY, 'dark');
  for (const entry of ['{', 'null', '{"system":"yes","light":"ink","dark":"stone"}']) {
    localStorage.setItem('branchloom:theme-choice', entry);
    const { shown, checked, press, close } = await open();
    expect(shown()).toBe('dark');
    expect(checked()).toEqual(['dark']);
    await press('#toggle');
    expect(shown()).toBe('light');
    localStorage.setItem(KEY, 'dark');
    close();
  }
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw Error('blocked'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('blocked'); });
  onTestFinished(() => { vi.restoreAllMocks(); });
  const { pick, shown } = await open();
  await pick('mist');
  expect(shown()).toBe('mist');
});

it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('names everything in %s', async language => {
  const { host, pick } = await open(language);
  await pick('umber');
  const names = [...host.querySelectorAll('.theme-settings-name')].map(name => name.textContent!);
  expect(new Set(names).size).toBe(7);
  expect(host.textContent).not.toMatch(/undefined|\{/);
  if (language !== 'de') expect(host.textContent).not.toMatch(/[äöß„]|Hell|Dunkel|Vorherige/);
});
