// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { newOutput, SessionTerminal } from '../../src/renderer/components/SessionTerminal';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const screens = vi.hoisted(() => [] as { text: string; type(data: string): void }[]);
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }));
vi.mock('@xterm/xterm', () => ({
  // Answers a device query while it reads the text, like the real terminal does.
  Terminal: class {
    cols = 100; rows = 30; options = {}; text = ''; buffer = { active: { length: 0 } };
    private listener = (_data: string) => {};
    constructor() { screens.push(this); }
    loadAddon() {} attachCustomKeyEventHandler() {} open() {} focus() {} dispose() {} resize() {}
    reset() { this.text = ''; }
    onData(listener: (data: string) => void) { this.listener = listener; return { dispose() {} }; }
    type(data: string) { this.listener(data); }
    write(text: string, done?: () => void) {
      this.text += text;
      for (const _query of text.matchAll(/\x1b\[c/g)) this.listener('\x1b[?1;2c');
      done?.();
    }
  },
}));

async function mount() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const sent = vi.fn(async (_id: string, _data: string) => undefined as void);
  onTestFinished(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); screens.length = 0; });
  const show = (output: string, id = 'one', state: 'running' | 'exited' = 'running') => act(async () => root.render(<UiLanguageContext.Provider value="en">
    <SessionTerminal session={{ id, state, output }} onInput={sent} onResize={async () => undefined} /></UiLanguageContext.Provider>));
  return { host, sent, show, leave: () => act(async () => root.render(null)) };
}

it('answers a query once, not again each time the running terminal is opened', async () => {
  const { sent, show, leave } = await mount();
  await show('start\x1b[c');
  expect(sent).toHaveBeenCalledExactlyOnceWith('one', '\x1b[?1;2c');
  await leave();
  await show('start\x1b[c meanwhile');
  expect(screens).toHaveLength(2);
  expect(screens[1]!.text).toBe('start\x1b[c meanwhile');
  expect(sent).toHaveBeenCalledOnce();
  await leave();
  await show('start\x1b[c meanwhile\x1b[c');
  expect(sent).toHaveBeenCalledTimes(2);
  screens[2]!.type('dir\r');
  expect(sent).toHaveBeenLastCalledWith('one', 'dir\r');
});

it('adds only new text after the saved output was shortened at the front', async () => {
  const { sent, show } = await mount();
  const limit = 2_000;
  let output = '\x1b[c' + Array.from({ length: 120 }, (_, line) => `line ${line}\r\n`).join('');
  await show(output);
  for (let line = 0; line < 200; line++) {
    output = (output + `more ${line}\r\n`).slice(-limit);
    await show(output);
  }
  expect(screens).toHaveLength(1);
  expect(sent).toHaveBeenCalledOnce();
  expect(screens[0]!.text.match(/line 0\r/g)).toHaveLength(1);
  expect(screens[0]!.text.endsWith('more 198\r\nmore 199\r\n')).toBe(true);
  expect(screens[0]!.text.match(/more 7\r/g)).toHaveLength(1);
});

it('stays as it is when the saved output reaches further back than the shown one', async () => {
  const { sent, show } = await mount();
  // The window keeps the last 100,000 characters of a run, the database 200,000. Every refresh brings the longer text.
  const saved = 'start\x1b[c' + Array.from({ length: 120 }, (_, line) => `line ${line}\r\n`).join('');
  const shown = saved.slice(-800);
  await show(shown);
  await show(saved);
  await show(saved + 'next\r\n');
  await show((shown + 'next\r\nlast\r\n').slice(-800));
  expect(sent).not.toHaveBeenCalled();
  expect(screens).toHaveLength(1);
  expect(screens[0]!.text).toBe(shown + 'next\r\nlast\r\n');
});

it('starts over for unrelated text and names a failed input in the app language', async () => {
  const { host, sent, show } = await mount();
  await show('first session text');
  await show('a completely different text');
  expect(screens[0]!.text).toBe('a completely different text');
  sent.mockRejectedValueOnce(Error('closed'));
  await act(async () => screens[0]!.type('x'));
  expect(host.querySelector('[role=alert]')?.textContent).toBe('Terminal input failed: closed');
  expect(host.querySelector('.session-terminal')?.getAttribute('aria-label')).toBe('Interactive agent terminal');
});

it('finds the new part without long searches', () => {
  expect(newOutput('', 'abc')).toBe('abc');
  expect(newOutput('abc', 'abcd')).toBe('d');
  expect(newOutput('abc', 'xyz')).toBeNull();
  const repeated = 'ab'.repeat(50_000);
  const started = performance.now();
  expect(newOutput(repeated, repeated.slice(1) + '!')).toBe('!');
  expect(newOutput(repeated + 'c', repeated.slice(0, 90_000) + 'other')).toBeNull();
  expect(newOutput(repeated.slice(0, 50_000), 'start' + repeated)).toBe('');
  // Nobody shortens a text this short. What is shown is not the end of the other one, although it occurs there.
  expect(newOutput('ab', 'start' + repeated)).toBeNull();
  expect(newOutput(repeated.slice(0, 50_000) + 'c', repeated + 'other')).toBeNull();
  expect(performance.now() - started).toBeLessThan(1_000);
});
