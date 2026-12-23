// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { SessionTerminal } from '../../src/renderer/components/SessionTerminal';
import { dictationField, fieldLabel, insertDictation } from '../../src/renderer/dictation-field';

vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }));
vi.mock('@xterm/xterm', () => ({
  /** Like the real one, `paste` hands the text to whoever listens for typed input. */
  Terminal: class {
    cols = 100; rows = 30; options = {}; buffer = { active: { length: 0 } }; textarea = document.createElement('textarea');
    typed = (_text: string) => {};
    loadAddon() {} dispose() {} resize() {} reset() {} attachCustomKeyEventHandler() {}
    open(host: HTMLElement) { const screen = document.createElement('div'); screen.className = 'xterm'; screen.append(this.textarea); host.append(screen); }
    focus() { this.textarea.focus(); }
    onData(listener: (text: string) => void) { this.typed = listener; return { dispose() {} }; }
    paste(text: string) { this.typed(text); }
    write(_text: string, done?: () => void) { done?.(); }
  },
}));

async function mount(state: 'running' | 'exited', allowInput = true) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const host = document.createElement('div'), root = createRoot(host), onInput = vi.fn(async () => undefined);
  document.body.append(host);
  onTestFinished(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const render = (next: typeof state) => act(async () => root.render(<SessionTerminal session={{ id: 'one', state: next, output: '' }} allowInput={allowInput} ariaLabel="Befehlsterminal" onInput={onInput} onResize={async () => undefined} />));
  await render(state);
  return { area: host.querySelector('textarea')!, onInput, render };
}

it('takes dictated words like typed ones while it runs', async () => {
  const { area, onInput, render } = await mount('running');
  expect(dictationField(area)).toBe(area);
  expect(fieldLabel(area)).toBe('Befehlsterminal');
  expect(insertDictation(area, 'git status', 'de')).toBe(true);
  expect(onInput).toHaveBeenCalledWith('one', 'git status');
  await render('exited');
  expect(dictationField(area)).toBeNull();
  expect(insertDictation(area, 'noch mehr', 'de')).toBe(false);
  expect(onInput).toHaveBeenCalledTimes(1);
});

it.each([['an ended', 'exited', true], ['a read-only', 'running', false]] as const)('is no place for dictation as %s terminal', async (_name, state, allowInput) => {
  const { area } = await mount(state, allowInput);
  expect(dictationField(area)).toBeNull();
});
