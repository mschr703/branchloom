import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (event: { sender: unknown; senderFrame: unknown }, ...args: unknown[]) => unknown;
interface FakeWindow extends EventEmitter { options: Record<string, never> & { x?: number; y?: number; webPreferences: Record<string, unknown> }; webContents: EventEmitter & { mainFrame: object; sent: unknown[] }; views: unknown[]; shown: number; gone: boolean; menu: boolean; minimized: boolean; loaded: string }
const mocked = vi.hoisted(() => ({ handlers: new Map<string, unknown>(), windows: [] as unknown[] }));
const windows = mocked.windows as FakeWindow[], handlers = mocked.handlers as Map<string, Handler>;

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  class Contents extends EventEmitter {
    mainFrame = {}; sent: unknown[] = []; denied = false;
    send(...message: unknown[]) { this.sent.push(message); } setWindowOpenHandler(handler: () => { action: string }) { this.denied = handler().action === 'deny'; }
  }
  return {
    app: { getPath: () => '/nowhere/branchloom', isPackaged: true }, screen: { getAllDisplays: () => [], getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }), on: () => undefined, removeListener: () => undefined },
    ipcMain: { handle: (name: string, handler: unknown) => { mocked.handlers.set(name, handler); } },
    BrowserWindow: class extends EventEmitter {
      webContents = new Contents(); views: unknown[] = []; shown = 0; gone = false; menu = true; minimized = false; loaded = '';
      contentView = { addChildView: (view: unknown) => { this.views.push(view); }, removeChildView: (view: unknown) => { this.views.splice(this.views.indexOf(view), 1); } };
      constructor(public options: unknown) { super(); mocked.windows.push(this); }
      getContentSize() { return [1000, 700]; } getNormalBounds() { return { x: 100, y: 80, width: 1000, height: 700 }; } isMaximized() { return false; } isDestroyed() { return this.gone; } isMinimized() { return this.minimized; }
      restore() { this.minimized = false; } show() { this.shown++; } focus() {} maximize() {} setBounds() {} removeMenu() { this.menu = false; }
      async loadFile(path: string) { this.loaded = path; }
      close() { if (this.gone) return; this.emit('close'); this.gone = true; this.emit('closed'); }
    },
  };
});

import { PageWindows } from '../../src/main/page-window';
import type { PageFrame } from '../../src/main/browser';

const page = (id: string) => ({ id, url: `http://127.0.0.1:5173/${id}`, card: { id, title: id } });
function fakeBrowser() {
  const frames = new Map<string, PageFrame>(), views = new Map<string, { webContents: EventEmitter; bounds: unknown[]; setBounds(bounds: unknown): void }>(), calls: string[] = [];
  const state = () => ({ windows: [...frames.keys()].map(page) });
  return { frames, views, calls, state, float: (id: string, open: (view: never) => PageFrame) => {
    const view = { webContents: Object.assign(new EventEmitter(), { isDestroyed: () => false }), bounds: [] as unknown[], setBounds(bounds: unknown) { this.bounds.push(bounds); } };
    views.set(id, view); frames.set(id, open(view as never)); return state(); },
  dock: (id: string) => { calls.push(`dock ${id}`); const frame = frames.get(id); frames.delete(id); frame?.close(); return state(); },
  focusCard: (id: string) => { frames.get(id)?.focus(); return state(); },
  back: (id: string) => { calls.push(`back ${id}`); }, forward: (id: string) => { calls.push(`forward ${id}`); }, reload: (id: string) => { calls.push(`reload ${id}`); } };
}
let browser: ReturnType<typeof fakeBrowser>, pages: { open: ReturnType<typeof vi.fn> }, own: PageWindows;
const from = (window: FakeWindow) => ({ sender: window.webContents, senderFrame: window.webContents.mainFrame });
const call = (window: FakeWindow, name: string, ...args: unknown[]) => handlers.get(`page-window:${name}`)!(from(window), ...args);
beforeEach(() => { windows.length = 0; handlers.clear(); browser = fakeBrowser(); pages = { open: vi.fn(async () => undefined) }; own = new PageWindows({ browser: () => browser as never, pages: pages as never }); });

describe('the window of its own', () => {
  it('shows the page of its card and starts without rights to the app', () => {
    const state = own.run({ cardId: 'a', action: 'open' });
    expect(state.windows).toEqual([page('a')]); expect(windows).toHaveLength(1);
    const [window] = windows as [FakeWindow];
    expect(window.options.webPreferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false });
    expect(String(window.options.webPreferences.preload)).toMatch(/page-window-preload\.js$/u);
    expect(window.loaded).toMatch(/index\.html$/u); expect(window.menu).toBe(false); expect((window.webContents as never as { denied: boolean }).denied).toBe(true);
    const stay = { preventDefault: vi.fn() }; window.webContents.emit('will-navigate', stay); expect(stay.preventDefault).toHaveBeenCalled();
    expect(window.shown).toBe(0); window.emit('ready-to-show'); expect(window.shown).toBe(1);
  });

  it('places the page only inside itself and hides it on request', () => {
    own.run({ cardId: 'a', action: 'open' });
    const [window] = windows as [FakeWindow], view = browser.views.get('a')!;
    expect(window.views).toEqual([]);
    call(window, 'setBounds', { x: 0, y: 50, width: 5000, height: 5000 }); expect(window.views).toEqual([]);
    call(window, 'setVisible', true); expect(window.views).toEqual([view]); expect(view.bounds.at(-1)).toEqual({ x: 0, y: 50, width: 1000, height: 650 });
    call(window, 'setVisible', false); expect(window.views).toEqual([]);
    expect(() => call(window, 'setBounds', { x: Number.NaN, y: 0, width: 1, height: 1 })).toThrow('Ungültige');
  });

  it('acts on its own card only', async () => {
    own.run({ cardId: 'a', action: 'open' }); own.run({ cardId: 'b', action: 'open' });
    const [first, second] = windows as [FakeWindow, FakeWindow];
    call(first, 'reload'); call(second, 'back'); call(second, 'forward');
    expect(browser.calls).toEqual(['reload a', 'back b', 'forward b']);
    await call(second, 'open', 'localhost:3000'); await call(first, 'open', null);
    expect(pages.open.mock.calls).toEqual([[{ cardId: 'b', address: 'localhost:3000' }], [{ cardId: 'a', address: null }]]);
    expect(await call(second, 'state')).toEqual(page('b'));
  });

  it('listens to nobody else', () => {
    own.run({ cardId: 'a', action: 'open' });
    const [window] = windows as [FakeWindow];
    expect(() => handlers.get('page-window:reload')!({ sender: {}, senderFrame: {} })).toThrow('Ungültiger IPC-Absender');
    expect(() => handlers.get('page-window:reload')!({ sender: window.webContents, senderFrame: {} })).toThrow('Ungültiger IPC-Absender');
    window.close();
    expect(() => call(window, 'reload')).toThrow('Ungültiger IPC-Absender');
    expect(browser.calls).toEqual(['dock a']);
  });

  it('gives the page back however it closes', () => {
    own.run({ cardId: 'a', action: 'open' }); own.run({ cardId: 'b', action: 'open' });
    const [first, second] = windows as [FakeWindow, FakeWindow];
    for (const window of [first, second]) { call(window, 'setBounds', { x: 0, y: 50, width: 900, height: 600 }); call(window, 'setVisible', true); }
    first.close(); expect(first.views).toEqual([]); expect(browser.calls).toEqual(['dock a']); expect(browser.frames.has('a')).toBe(false);
    expect(own.run({ cardId: 'b', action: 'dock' }).windows).toEqual([]); expect(second.gone).toBe(true); expect(second.views).toEqual([]);
    expect(browser.calls).toEqual(['dock a', 'dock b']);
  });

  it('comes to the front, tells news and opens next to the one before', () => {
    own.run({ cardId: 'a', action: 'open' }); own.run({ cardId: 'b', action: 'open' });
    const [first, second] = windows as [FakeWindow, FakeWindow];
    expect(second.options).toMatchObject({ x: 128, y: 108, width: 1000, height: 700 });
    first.emit('ready-to-show'); first.minimized = true; own.run({ cardId: 'a', action: 'focus' });
    expect(first.minimized).toBe(false); expect(first.shown).toBe(2);
    browser.frames.get('a')!.update(page('a') as never); expect(first.webContents.sent).toEqual([['page-window:changed', page('a')]]); expect(second.webContents.sent).toEqual([]);
    expect(() => own.run({ cardId: 'a', action: 'close' } as never)).toThrow('Diese Auswahl gibt es nicht.');
  });

  it('reloads the page and not itself with the usual keys', () => {
    own.run({ cardId: 'a', action: 'open' });
    const [window] = windows as [FakeWindow], view = browser.views.get('a')!, stop = vi.fn();
    const press = (target: EventEmitter, input: object) => target.emit('before-input-event', { preventDefault: stop }, { type: 'keyDown', key: '', control: false, meta: false, ...input });
    press(view.webContents, { key: 'F5' }); press(window.webContents, { key: 'r', control: true }); expect(browser.calls).toEqual(['reload a', 'reload a']); expect(stop).toHaveBeenCalledTimes(2);
    press(view.webContents, { key: 'r' }); press(view.webContents, { key: 'F5', type: 'keyUp' }); expect(browser.calls).toHaveLength(2);
    window.close(); press(view.webContents, { key: 'F5' }); expect(browser.calls).toEqual(['reload a', 'reload a', 'dock a']);
  });
});
