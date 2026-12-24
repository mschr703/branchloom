import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ windows: [] as any[], listener: null as any, load: null as any, height: 160, native: null as any }));
vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  class Window extends Emitter {
    webContents = Object.assign(new Emitter(), { setWindowOpenHandler: vi.fn(), focus: vi.fn(), executeJavaScript: vi.fn(async () => state.height) });
    gone = false; bounds: any; shown = false;
    constructor(readonly options: any) { super(); state.windows.push(this); }
    removeMenu() {} focus() {}
    show() { this.shown = true; }
    setBounds(bounds: any) { this.bounds = bounds; }
    isDestroyed() { return this.gone; }
    destroy() { if (this.gone) return; this.gone = true; this.emit('closed'); }
    loadFile = vi.fn((...args: any[]) => state.load(...args));
  }
  return { app: { isPackaged: true }, BrowserWindow: Window, ipcMain: { on: (_name: string, listener: any) => { state.listener = listener; } },
    dialog: { showMessageBox: (...args: any[]) => state.native(...args) },
    screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1000 } }) } };
});
import { answerQuestions, questionBounds } from '../../src/main/question-window';
import { LOOK } from '../../src/shared/question';

const look = { dark: false, ...Object.fromEntries(LOOK.map(name => [name, '#ffffff'])) };
const question = { title: 'Karte löschen?', detail: 'Für immer.', yes: 'Löschen', no: 'Abbrechen', danger: true, language: 'de', look };
const frame = {}, sender = Object.assign(new EventEmitter(), { mainFrame: frame, isDestroyed: () => false });
const parent: any = { isDestroyed: () => false, webContents: sender, getBounds: () => ({ x: 100, y: 100, width: 1200, height: 800 }) };
/** What the waiting page gets. Undefined: it still waits. */
function ask(input: unknown = question, from: object = { sender, senderFrame: frame }) {
  const event: any = { ...from, returnValue: undefined };
  state.listener(event, input);
  return event;
}
const settled = () => new Promise(resolve => setTimeout(resolve, 5));
const press = (hash: string) => state.windows.at(-1).webContents.emit('did-navigate-in-page', {}, `file:///app/question.html?x=1${hash}`);

beforeEach(() => { state.windows.length = 0; state.load = async () => undefined; state.native = vi.fn(async () => ({ response: 1 })); answerQuestions(() => parent); });

it.each([['#yes', true], ['#no', false]])('returns the button %s as %s and closes', async (hash, answer) => {
  const event = ask(); await settled();
  expect(event.returnValue).toBeUndefined();
  const [window] = state.windows;
  expect(window.options).toMatchObject({ parent, modal: true, frame: false, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } });
  expect(window.shown).toBe(true);
  expect(window.bounds).toEqual({ x: 480, y: 420, width: 440, height: 160 });
  press(hash); await settled();
  expect(event.returnValue).toBe(answer);
  expect(window.gone).toBe(true);
  expect(state.native).not.toHaveBeenCalled();
});

it('measures the text at its full width, because the page around it has no bar of its own', () => {
  // The window is still too low when it is measured. A bar would take its width from the text, the text would wrap, and an empty strip would stay below it.
  const page = readFileSync('src/renderer/question.css', 'utf8').match(/^html, body \{([^}]*)\}/m);
  expect(page?.[1]).toMatch(/(?:^|;)\s*overflow: hidden;/);
});

it('takes a closed or crashed window as no', async () => {
  for (const end of [(window: any) => window.destroy(), (window: any) => window.webContents.emit('render-process-gone')]) {
    const event = ask(); await settled();
    end(state.windows.at(-1)); await settled();
    expect(event.returnValue).toBe(false);
  }
});

it('lets the system ask when its own page does not load, with the safe answer first', async () => {
  state.load = async () => { throw new Error('missing'); };
  state.native = vi.fn(async () => ({ response: 0 }));
  const event = ask(); await settled();
  expect(event.returnValue).toBe(true);
  expect(state.native).toHaveBeenCalledExactlyOnceWith(parent, expect.objectContaining({ message: 'Karte löschen?', detail: 'Für immer.', buttons: ['Löschen', 'Abbrechen'], defaultId: 1, cancelId: 1 }));
});

it('answers other senders with no and unreadable questions with nothing', async () => {
  expect(ask(question, { sender: {}, senderFrame: frame }).returnValue).toBe(false);
  expect(ask(question, { sender, senderFrame: {} }).returnValue).toBe(false);
  for (const input of [null, { ...question, yes: '' }, { ...question, look: { ...look, text: 'red;}' } }, { ...question, title: '', detail: '' }]) {
    const event = ask(input); await settled();
    expect(event.returnValue).toBeNull();
  }
  expect(state.windows).toHaveLength(0);
  // The next proper question still gets through.
  const event = ask(); await settled(); press('#yes'); await settled();
  expect(event.returnValue).toBe(true);
});

it('stays on the screen and scrolls instead of growing past it', () => {
  const area = { x: 0, y: 0, width: 1366, height: 728 };
  expect(questionBounds({ x: -200, y: 600, width: 400, height: 300 }, area, 200)).toEqual({ x: 0, y: 528, width: 440, height: 200 });
  expect(questionBounds({ x: 0, y: 0, width: 1366, height: 728 }, area, 4_000).height).toBe(582);
});
