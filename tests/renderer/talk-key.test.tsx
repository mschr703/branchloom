// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ShortcutSettings } from '../../src/renderer/components/ShortcutSettings';
import { comboLabel } from '../../src/renderer/shortcut-language';
import { freeShortcuts, isShortcut, resetAllShortcuts, saveShortcut, shortcutKeys, shortcutProblem } from '../../src/renderer/shortcuts';
import { isCombo, mouseCombo } from '../../src/shared/shortcuts';

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  localStorage.clear(); resetAllShortcuts(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<ShortcutSettings language="de" />));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); resetAllShortcuts(); vi.unstubAllGlobals(); });
const button = (name: string) => [...host.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent)!.startsWith(name))!;
const click = (name: string) => act(async () => button(name).click());
const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });

it('starts without a talk key', () => expect(shortcutKeys('dictate')).toEqual([]));

it('accepts the side and middle buttons of a mouse for talking only', () => {
  expect([0, 1, 2, 3, 4, 5].map(mouseCombo)).toEqual([null, 'Mouse3', null, 'Mouse4', 'Mouse5', null]);
  expect(isCombo('Mouse4')).toBe(true);
  expect(isCombo('Mod+Mouse4')).toBe(false);
  expect(isCombo('Mouse1')).toBe(false);
  expect(saveShortcut('dictate', ['Mouse4'])).toBeNull();
  expect(shortcutKeys('dictate')).toEqual(['Mouse4']);
  expect(shortcutProblem('search', 'Mouse5')).toMatchObject({ kind: 'reserved' });
  expect(comboLabel('Mouse4', 'de')).toBe('Maustaste 4 (Zurück)');
});

it('takes no key another action needs while writing', () => {
  expect(shortcutProblem('dictate', 'Mod+Enter')).toMatchObject({ kind: 'taken', by: 'send' });
  expect(shortcutProblem('dictate', 'Mod+K')).toMatchObject({ kind: 'taken', by: 'search' });
  expect(shortcutProblem('dictate', 'D')).toMatchObject({ kind: 'modifier' });
  expect(saveShortcut('dictate', ['F8'])).toBeNull();
  expect(shortcutProblem('send', 'F8')).toMatchObject({ kind: 'taken', by: 'dictate' });
  expect(freeShortcuts('dictate', 'Mod+K').length).toBe(2);
});

it('records a mouse button for talking and leaves every other action to the keyboard', async () => {
  await click('Ändern: Diktieren'); await click('Kürzel: Aufnehmen');
  expect(host.textContent).toContain('Taste oder Maustaste drücken');
  const press = new MouseEvent('mousedown', { button: 3, bubbles: true, cancelable: true });
  await act(async () => { host.dispatchEvent(press); });
  expect(press.defaultPrevented).toBe(true);
  expect(shortcutKeys('dictate')).toEqual(['Mouse4']);
  await click('Ändern: Im Projekt suchen'); await click('Kürzel: Aufnehmen');
  const other = new MouseEvent('mousedown', { button: 3, bubbles: true, cancelable: true });
  await act(async () => { host.dispatchEvent(other); });
  expect(other.defaultPrevented).toBe(false);
  expect(shortcutKeys('search')).toEqual(['Mod+K']);
});

it('triggers nothing while a key is being recorded', async () => {
  saveShortcut('dictate', ['F8']);
  expect(isShortcut('dictate', key({ key: 'F8' }))).toBe(true);
  await click('Ändern: Diktieren'); await click('Kürzel: Aufnehmen');
  expect(isShortcut('dictate', key({ key: 'F8' }))).toBe(false);
  await act(async () => { window.dispatchEvent(key({ key: 'Escape' })); });
  expect(isShortcut('dictate', key({ key: 'F8' }))).toBe(true);
});
