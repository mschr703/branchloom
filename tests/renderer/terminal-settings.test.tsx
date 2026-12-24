// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';

const KEY = 'branchloom:terminal-look';
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

/** The look is read once when the app starts, so every case starts the module again. */
async function start(saved?: unknown) {
  vi.resetModules();
  if (saved !== undefined) window.localStorage.setItem(KEY, typeof saved === 'string' ? saved : JSON.stringify(saved));
  return import('../../src/renderer/terminal-look');
}
async function show(language: LanguagePreference = 'de') {
  const { TerminalSettings } = await import('../../src/renderer/components/TerminalSettings');
  await act(async () => root.render(<TerminalSettings language={language} theme="light" />));
}
const choose = (name: string, value: string) => act(async () => {
  const select = host.querySelector<HTMLSelectElement>(`select[name="${name}"]`)!;
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
});

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  window.localStorage.clear();
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); window.localStorage.clear(); vi.unstubAllGlobals(); });

it('keeps the chosen look after a restart and forgets it with the reset', async () => {
  const first = await start();
  expect(first.terminalLook()).toEqual(first.defaultTerminalLook);
  await show();
  expect([...host.querySelectorAll('button')].some(button => button.textContent === 'Zurücksetzen')).toBe(false);
  await choose('terminal-size', '16');
  await choose('terminal-lines', '20000');
  await choose('terminal-shell', 'cmd');
  expect(host.querySelector<HTMLElement>('.terminal-look-preview')!.style.fontSize).toBe('16px');

  const again = await start();
  expect(again.terminalLook()).toMatchObject({ size: 16, scrollback: 20_000, shell: 'cmd', cursor: 'block' });
  await act(async () => root.unmount()); root = createRoot(host);
  await show();
  expect(host.querySelector<HTMLSelectElement>('select[name="terminal-size"]')!.value).toBe('16');
  await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Zurücksetzen')!.click());
  expect(again.terminalLook()).toEqual(again.defaultTerminalLook);
  expect(window.localStorage.getItem(KEY)).toBeNull();
});

it.each([
  ['broken text', '{"size":'],
  ['nothing', 'null'],
  ['values it does not know', { size: 900, cursor: 'beam', scrollback: -1, blink: 'yes', colors: 'neon', shell: 'bash', font: "x'; background: url(a)" }],
])('starts with the usual look when it finds %s', async (_, saved) => {
  const look = await start(saved);
  expect(look.terminalLook()).toEqual(look.defaultTerminalLook);
});

it('still names a saved font that this device no longer has', async () => {
  await start({ font: 'Fira Code' });
  await show();
  const fonts = host.querySelector<HTMLSelectElement>('select[name="terminal-font"]')!;
  expect(fonts.value).toBe('Fira Code');
  expect(fonts.selectedOptions[0]!.textContent).toContain('Fira Code');
});

it('follows the app only when asked and stays readable on light paper', async () => {
  const { terminalColors } = await start();
  expect(terminalColors('dark', 'light')).toEqual(terminalColors('app', 'dark'));
  expect(terminalColors('app', 'light')).toEqual(terminalColors('light', 'dark'));
  expect(terminalColors('light', 'light').minimumContrastRatio).toBe(4.5);
});

it('is written in all five languages', async () => {
  await start();
  const texts = new Set<string>();
  for (const { value } of LANGUAGE_OPTIONS) {
    await show(value);
    texts.add([...host.querySelectorAll('h3, h4, legend, .setting-label')].map(node => node.textContent).join('|') || host.textContent!);
  }
  expect(texts.size).toBe(LANGUAGE_OPTIONS.length);
});
