// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

const created = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }));
vi.mock('@xterm/xterm', () => ({ Terminal: class {
  cols = 100; rows = 30; options = {};
  constructor(options: Record<string, unknown>) { created.push(options); }
  loadAddon() {} open() {} focus() {} reset() {} write() {} dispose() {} attachCustomKeyEventHandler() {}
  onData() { return { dispose() {} }; }
} }));

afterEach(() => {
  created.length = 0;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, 'studio');
});

async function terminalOptions(studio: object) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.assign(window, { studio });
  const { SessionTerminal } = await import('../../src/renderer/components/SessionTerminal');
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(createElement(SessionTerminal, { session: { id: 's', state: 'exited', output: '' } })); });
  await act(async () => { root.unmount(); });
  expect(created).toHaveLength(1);
  return created[0]!;
}

it('tells the terminal about the older Windows console, which breaks long lines itself', async () => {
  expect((await terminalOptions({ windowsBuild: () => 19045 })).windowsPty).toEqual({ backend: 'conpty', buildNumber: 19045 });
});

it.each([['Windows 11', { windowsBuild: () => 26200 }], ['another system', { windowsBuild: () => null }], ['an older bridge', {}]])(
  'keeps the usual line handling on %s', async (_name, studio) => {
    expect(await terminalOptions(studio)).not.toHaveProperty('windowsPty');
  });
