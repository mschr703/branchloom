import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeFolder } from '../../src/main/remove-folder';
import { LOOK, type QuestionLook } from '../../src/shared/question';
import type { FeedbackBar } from '../../src/shared/feedback-round';

const state = vi.hoisted(() => ({ windows: [] as any[], handlers: new Map<string, any>(), folder: '', sources: [] as any[], asked: null as any, seen: [] as string[] }));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  class Window extends EventEmitter {
    webContents: any = Object.assign(new EventEmitter(), { mainFrame: {}, send: vi.fn(), setWindowOpenHandler: vi.fn() });
    gone = false; shown = false; opacity = 1; bounds: any; focused = false;
    constructor(readonly options: any) { super(); this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height }; state.windows.push(this); }
    removeMenu() {} setVisibleOnAllWorkspaces() {} loadFile = vi.fn(async () => undefined); setAlwaysOnTop = vi.fn();
    show() { this.shown = true; } showInactive() { this.shown = true; } hide() { this.shown = false; } focus() { this.focused = true; }
    setOpacity(value: number) { this.opacity = value; }
    getBounds() { return this.bounds; } getNormalBounds() { return this.bounds; } setBounds(bounds: any) { this.bounds = bounds; }
    isDestroyed() { return this.gone; } isMaximized() { return false; }
    destroy() { if (this.gone) return; this.gone = true; this.emit('closed'); }
  }
  const display = { id: 1, size: { width: 1920, height: 1080 }, scaleFactor: 1.5, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
  return { app: { isPackaged: true, getPath: () => state.folder }, BrowserWindow: Window,
    ipcMain: { handle: (name: string, act: any) => state.handlers.set(name, act) },
    desktopCapturer: { getSources: async (asked: any) => {
      state.asked = asked;
      state.seen = state.windows.filter(window => !window.gone && window.shown && window.opacity > 0).map(window => window.options.title);
      return state.sources;
    } },
    screen: { getAllDisplays: () => [display], getPrimaryDisplay: () => display, getDisplayNearestPoint: () => display, getDisplayMatching: () => display, getCursorScreenPoint: () => ({ x: 5, y: 5 }), on() {}, removeListener() {} } };
});
import { barBounds, drawBounds, FeedbackWindows, pictureBounds } from '../../src/main/feedback-windows';

const look = { dark: false, ...Object.fromEntries(LOOK.map(name => [name, '#ffffff'])) } as QuestionLook;
const bar: FeedbackBar = { state: 'recording', spokenMs: 0, since: 0, pictures: 0, photoKeys: ['F4'], microphone: '', language: 'de', look };
const screenPicture = { isEmpty: () => false, toPNG: () => Buffer.from('png'), toJPEG: () => Buffer.from('jpg'), getSize: () => ({ width: 2560, height: 1440 }) };
function setup() {
  const calls = { microphone: vi.fn(), piece: vi.fn(), photo: vi.fn(), pause: vi.fn(), resume: vi.fn(), finish: vi.fn(), lost: vi.fn() }, drawn = vi.fn();
  const windows = new FeedbackWindows({ bar: calls, picture: id => Buffer.from(`picture ${id}`), drawn });
  const say = (window: any, name: string, ...args: unknown[]) => state.handlers.get(`feedback-window:${name}`)({ sender: window.webContents, senderFrame: window.webContents.mainFrame }, ...args);
  const ready = () => { const window = state.windows.at(-1); window.emit('ready-to-show'); return window; };
  return { windows, calls, drawn, say, ready };
}

beforeEach(() => { state.windows.length = 0; state.handlers.clear(); state.folder = mkdtempSync(join(tmpdir(), 'feedback-windows-')); state.sources = [{ display_id: '1', thumbnail: screenPicture }]; });
afterEach(() => { vi.useRealTimers(); removeFolder(state.folder); });

describe('the small windows of a feedback round', () => {
  it('lies in the corner, over everything, without taking the keyboard from the game', () => {
    const { windows, ready } = setup();
    windows.open(bar);
    const window = ready();
    expect(window.options).toMatchObject({ x: 1588, y: 964, focusable: false, alwaysOnTop: true, frame: false, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } });
    expect(window.setAlwaysOnTop).toHaveBeenCalledWith(true, 'screen-saver');
    expect(window.shown).toBe(true); expect(window.focused).toBe(false);
  });

  it('is not in the picture itself and comes back afterwards, also when the picture fails', async () => {
    const { windows, ready } = setup();
    windows.open(bar);
    const window = ready();
    await expect(windows.shoot()).resolves.toEqual({ bytes: Buffer.from('png'), type: 'png', width: 2560, height: 1440 });
    expect(state.asked).toEqual({ types: ['screen'], thumbnailSize: { width: 2560, height: 1440 } });
    expect(state.seen).toEqual([]);
    expect(window.shown && window.opacity).toBe(1);
    state.sources = [];
    await expect(windows.shoot()).rejects.toThrow('Von diesem Bildschirm gibt es kein Bild.');
    expect(window.shown && window.opacity).toBe(1);
  });

  it('shows the picture for three seconds and leaves it as it is', () => {
    vi.useFakeTimers();
    const { windows, drawn, ready } = setup();
    windows.open(bar); ready();
    windows.showPicture('p1');
    const small = ready();
    expect(small.options).toMatchObject({ x: 1640, focusable: false });
    vi.advanceTimersByTime(2_990); expect(small.gone).toBe(false);
    vi.advanceTimersByTime(20); expect(small.gone).toBe(true);
    expect(drawn).not.toHaveBeenCalled();
    expect(state.windows).toHaveLength(2);
  });

  it('waits while the pointer rests on the picture', () => {
    vi.useFakeTimers();
    const { windows, say, ready } = setup();
    windows.open(bar); ready(); windows.showPicture('p1');
    const small = ready();
    vi.advanceTimersByTime(2_000); say(small, 'hold', true);
    vi.advanceTimersByTime(60_000); expect(small.gone).toBe(false);
    say(small, 'hold', false); vi.advanceTimersByTime(900); expect(small.gone).toBe(false);
    vi.advanceTimersByTime(200); expect(small.gone).toBe(true);
  });

  it('opens the picture large on a click and keeps the drawing', async () => {
    const { windows, drawn, say, ready } = setup();
    windows.open(bar); ready(); windows.showPicture('p1');
    const small = ready();
    say(small, 'draw');
    const large = ready();
    expect(small.gone).toBe(true); expect(large.focused).toBe(true); expect(windows.drawing()).toBe(true);
    expect(say(large, 'view')).toMatchObject({ kind: 'draw', id: 'p1' });
    expect(String(say(large, 'picture'))).toBe('picture p1');
    say(large, 'drawn', new Uint8Array([1, 2]));
    expect(drawn).toHaveBeenCalledExactlyOnceWith('p1', Buffer.from([1, 2]));
    expect(large.gone).toBe(true); expect(windows.drawing()).toBe(false);
  });

  it('keeps the picture as it was when nothing was drawn', () => {
    const { windows, drawn, say, ready } = setup();
    windows.open(bar); ready(); windows.showPicture('p1'); say(ready(), 'draw');
    const large = ready();
    say(large, 'drawn', null);
    expect(drawn).not.toHaveBeenCalled(); expect(large.gone).toBe(true);
  });

  it('asks for a drawing that is still open, and does not wait forever for it', async () => {
    vi.useFakeTimers();
    const { windows, drawn, say, ready } = setup();
    windows.open(bar); ready();
    await windows.keepDrawing();
    windows.showPicture('p1'); say(ready(), 'draw');
    const large = ready(), kept = vi.fn();
    void windows.keepDrawing().then(kept);
    expect(large.webContents.send).toHaveBeenCalledExactlyOnceWith('feedback-window:changed', expect.objectContaining({ kind: 'draw', id: 'p1', done: true }));
    await vi.advanceTimersByTimeAsync(1_000); expect(kept).not.toHaveBeenCalled();
    say(large, 'drawn', new Uint8Array([1, 2]));
    await vi.advanceTimersByTimeAsync(0);
    expect(drawn).toHaveBeenCalledOnce(); expect(kept).toHaveBeenCalledOnce();
    windows.showPicture('p2'); say(ready(), 'draw'); ready();
    void windows.keepDrawing().then(kept);
    await vi.advanceTimersByTimeAsync(4_000); expect(kept).toHaveBeenCalledTimes(2);
  });

  it('listens only to its own windows, and each one may only do its own part', () => {
    const { windows, calls, drawn, say, ready } = setup();
    windows.open(bar);
    const own = ready(); windows.showPicture('p1');
    const small = ready(), stranger = { webContents: { mainFrame: {} } };
    for (const name of ['view', 'photo', 'finish', 'picture']) expect(() => say(stranger, name)).toThrow('Ungültiger IPC-Absender.');
    expect(() => state.handlers.get('feedback-window:finish')({ sender: own.webContents, senderFrame: {} })).toThrow('Ungültiger IPC-Absender.');
    for (const name of ['photo', 'pause', 'finish']) expect(() => say(small, name)).toThrow('Ungültiger IPC-Absender.');
    expect(() => say(own, 'picture')).toThrow('Ungültiger IPC-Absender.');
    say(small, 'drawn', new Uint8Array([1])); expect(drawn).not.toHaveBeenCalled();
    say(own, 'photo'); say(own, 'finish'); expect(calls.photo).toHaveBeenCalledOnce(); expect(calls.finish).toHaveBeenCalledOnce();
  });

  it('refuses sounds that cannot come from the bar', () => {
    const { windows, calls, say, ready } = setup();
    windows.open(bar);
    const own = ready();
    for (const [from, until, wav] of [[5, 5, new Uint8Array(4)], [-1, 5, new Uint8Array(4)], [0, Number.NaN, new Uint8Array(4)], [0, 5, new Uint8Array()], [0, 5, 'sound']] as const)
      expect(() => say(own, 'piece', from, until, wav)).toThrow('Diese Aufnahme ist ungültig.');
    say(own, 'piece', 0, 5, new Uint8Array(4)); expect(calls.piece).toHaveBeenCalledOnce();
  });

  it('says when the bar is gone, but not when the round closes it', () => {
    const { windows, calls, ready } = setup();
    windows.open(bar); ready(); windows.close();
    expect(calls.lost).not.toHaveBeenCalled(); expect(state.windows[0].gone).toBe(true);
    windows.open(bar); ready().webContents.emit('render-process-gone'); expect(calls.lost).toHaveBeenCalledOnce();
  });
});

describe('where the windows of a round lie', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 }, corner = { x: 1588, y: 964, width: 316, height: 60 };
  const apart = (a: typeof area, b: typeof area) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
  const inside = (box: typeof area) => box.x >= area.x && box.y >= area.y && box.x + box.width <= area.width && box.y + box.height <= area.height;

  it('puts the picture bottom right and above the bar', () => {
    const size = { width: 1920, height: 1080 }, above = pictureBounds(area, size, corner), alone = pictureBounds(area, size, { ...corner, x: 40 });
    expect(alone).toEqual({ x: 1640, y: 841, width: 264, height: 183 });
    expect(above.x).toBe(1640); expect(apart(above, corner)).toBe(true); expect(inside(above)).toBe(true);
    expect(pictureBounds(area, { width: 400, height: 4_000 }, null).height).toBeLessThanOrEqual(area.height / 2 + 34);
  });

  it('keeps the bar on the screen', () => {
    expect(barBounds({ x: -500, y: 5_000 }, area)).toEqual({ x: 0, y: 980, width: 316, height: 60 });
    expect(barBounds({ x: 3_000, y: 20 }, { ...area, x: 1920 })).toEqual({ x: 3_000, y: 20, width: 316, height: 60 });
  });

  it('leaves the bar free while somebody draws', () => {
    for (const at of [corner, { ...corner, x: 16, y: 16 }, { ...corner, x: 800, y: 900 }]) {
      const sheet = drawBounds(area, at);
      expect(apart(sheet, at)).toBe(true); expect(inside(sheet)).toBe(true); expect(sheet.height).toBeGreaterThan(area.height * 0.6);
    }
    expect(drawBounds(area, null)).toEqual({ x: 77, y: 42, width: 1766, height: 956 });
    // In the middle of the screen there is no room beside it.
    expect(drawBounds(area, { ...corner, x: 800, y: 500 })).toEqual(drawBounds(area, null));
  });
});
