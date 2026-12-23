// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { SessionTerminal } from '../../src/renderer/components/SessionTerminal';
import type { LanguagePreference } from '../../src/renderer/language';
import { resetAllShortcuts, saveShortcut } from '../../src/renderer/shortcuts';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const screen = vi.hoisted(() => ({ key: (_event: KeyboardEvent): boolean => true }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }));
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 100; rows = 30; options = {}; buffer = { active: { length: 0 } }; textarea = document.createElement('textarea');
    loadAddon() {} dispose() {} resize() {} reset() {} onData() { return { dispose() {} }; }
    open(host: HTMLElement) { host.append(this.textarea); }
    focus() { this.textarea.focus(); }
    attachCustomKeyEventHandler(handler: (event: KeyboardEvent) => boolean) { screen.key = handler; }
    write(_text: string, done?: () => void) { done?.(); }
  },
}));

async function mount(state: 'running' | 'exited', allowInput = true, language: LanguagePreference = 'de') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <button id="header" type="button">Header</button><button id="stop" type="button">Stop</button><button type="button" disabled>Later</button>
    <SessionTerminal session={{ id: 'one', state, output: '' }} allowInput={allowInput} onInput={async () => undefined} onResize={async () => undefined} />
    <button id="after" type="button">After</button></UiLanguageContext.Provider>));
  const press = (key: string, more: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, cancelable: true, ...more });
    return { forShell: screen.key(event), prevented: event.defaultPrevented };
  };
  return { host, press };
}

it('leaves a running terminal with F6 to the control right before it', async () => {
  const { host, press } = await mount('running');
  expect(document.activeElement).toBe(host.querySelector('textarea'));
  expect(press('Tab')).toEqual({ forShell: true, prevented: false });
  expect(press('F6', { ctrlKey: true }).forShell).toBe(true);
  expect(document.activeElement).toBe(host.querySelector('textarea'));
  expect(press('F6')).toEqual({ forShell: false, prevented: true });
  expect(document.activeElement?.id).toBe('stop');
});

it.each([['an ended', 'exited', true], ['a read-only', 'running', false]] as const)('lets Tab pass through %s terminal', async (_name, state, allowInput) => {
  const { host, press } = await mount(state, allowInput);
  // Neither the shell nor the terminal takes the key, so the browser moves on.
  expect(press('Tab')).toEqual({ forShell: false, prevented: false });
  expect(press('Tab', { shiftKey: true })).toEqual({ forShell: false, prevented: false });
  expect(host.textContent).not.toContain('F6');
});

it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('says how to leave the running terminal in %s', async language => {
  const { host } = await mount('running', true, language);
  expect(host.querySelector('.session-terminal-leave')?.textContent).toContain('F6');
  expect(host.querySelector('textarea')?.getAttribute('aria-description')).toBe(host.querySelector('.session-terminal-leave')?.textContent);
});

it('leaves with the chosen key instead and hands F6 back to the program', async () => {
  onTestFinished(() => { resetAllShortcuts(); });
  saveShortcut('leaveTerminal', ['Shift+F8', 'Mod+Shift+L']);
  const { host, press } = await mount('running');
  expect(host.querySelector('.session-terminal-leave')?.textContent).toBe('Mit Umschalt+F8 verlässt du das Terminal.');
  expect(press('F6')).toEqual({ forShell: true, prevented: false });
  expect(document.activeElement).toBe(host.querySelector('textarea'));
  expect(press('L', { ctrlKey: true, shiftKey: true })).toEqual({ forShell: false, prevented: true });
  expect(document.activeElement?.id).toBe('stop');
  // A change also reaches a terminal that is already open.
  await act(async () => { saveShortcut('leaveTerminal', ['F9']); });
  expect(host.querySelector('.session-terminal-leave')?.textContent).toContain('F9');
  expect(press('F9').forShell).toBe(false);
});
