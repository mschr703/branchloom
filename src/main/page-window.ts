import { join } from 'node:path';
import { app, BrowserWindow, ipcMain, screen, type IpcMainInvokeEvent, type WebContentsView } from 'electron';
import type { OpenCardPageInput } from '../shared/card-page';
import type { CardPageWindowInput, PageWindowAPI } from '../shared/page-window';
import type { BrowserBounds, BrowserState, BrowserTabState } from '../shared/types';
import type { PageFrame, StudioBrowser } from './browser';
import { clampBrowserBounds } from './browser-policy';
import { WindowPlace } from './window-place';

const STEP = 28;

/** One window around the page of one card. The page itself stays with the browser, this only shows it. */
class PageWindow implements PageFrame {
  readonly window: BrowserWindow;
  private bounds: BrowserBounds | null = null;
  private visible = false;
  private attached = false;
  private closing = false;

  constructor(private readonly view: WebContentsView, before: PageWindow | undefined, private readonly parts: { closed(): void; reload(): void }) {
    const place = new WindowPlace(app.getPath('userData'), 'card-page', screen), last = before?.window.getNormalBounds();
    this.window = new BrowserWindow({
      ...(last ? { ...last, x: last.x + STEP, y: last.y + STEP } : place.options({ width: 1100, height: 780 })), minWidth: 420, minHeight: 320, show: false, title: 'Branchloom',
      icon: join(__dirname, '..', '..', 'assets', 'branchloom.ico'), backgroundColor: '#f6f7f5',
      webPreferences: { preload: join(__dirname, 'page-window-preload.js'), nodeIntegration: false, contextIsolation: true, sandbox: true },
    });
    // Its shortcuts would reload this frame around the page instead of the page.
    this.window.removeMenu();
    const { webContents } = this.window;
    webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    webContents.on('will-navigate', event => event.preventDefault());
    for (const contents of [webContents, view.webContents]) contents.on('before-input-event', this.keys);
    this.window.once('ready-to-show', () => { place.follow(this.window); this.window.show(); });
    this.window.on('resize', () => this.layout());
    this.window.on('close', () => { if (this.closing) return; this.closing = true; parts.closed(); });
    if (!app.isPackaged && process.env.JARVIS_STUDIO_DEV_SERVER === '1') void this.window.loadURL('http://127.0.0.1:5181');
    else void this.window.loadFile(join(__dirname, '../../dist/renderer/index.html'));
  }

  private readonly keys = (event: Electron.Event, { type, key, control, meta }: Electron.Input): void => {
    if (type !== 'keyDown' || key !== 'F5' && !((control || meta) && key.toLowerCase() === 'r')) return;
    event.preventDefault();
    this.parts.reload();
  };

  place(change: { bounds?: BrowserBounds | null; visible?: boolean }): void {
    if (change.bounds !== undefined) this.bounds = clampBrowserBounds(change.bounds, this.window.getContentSize());
    if (change.visible !== undefined) this.visible = change.visible;
    this.layout();
  }

  private layout(): void {
    const bounds = this.visible && !this.closing ? clampBrowserBounds(this.bounds, this.window.getContentSize()) : null;
    if (bounds) this.view.setBounds(bounds);
    if (Boolean(bounds) === this.attached) return;
    this.attached = !this.attached;
    if (bounds) this.window.contentView.addChildView(this.view);
    else this.window.contentView.removeChildView(this.view);
  }

  update(state: BrowserTabState): void { if (!this.window.isDestroyed()) this.window.webContents.send('page-window:changed', state); }

  focus(): void {
    if (this.window.isMinimized()) this.window.restore();
    this.window.show();
    this.window.focus();
  }

  close(): void {
    const again = this.closing;
    this.closing = true;
    if (!this.view.webContents.isDestroyed()) this.view.webContents.off('before-input-event', this.keys);
    if (this.window.isDestroyed()) return;
    this.layout();
    if (!again) this.window.close();
  }
}

/** The windows that show the page of a card next to the app. Each one can act on its own page only. */
export class PageWindows {
  private readonly windows = new Map<string, PageWindow>();

  constructor(private readonly parts: { browser(): StudioBrowser | null; pages: { open(input: OpenCardPageInput): Promise<unknown> } }) {
    const bind = <K extends Exclude<keyof PageWindowAPI, 'onState'>>(name: K, act: (cardId: string, window: PageWindow, ...args: Parameters<PageWindowAPI[K]>) => unknown): void => {
      ipcMain.handle(`page-window:${name}`, (event, ...args) => { const [cardId, window] = this.sender(event); return act(cardId, window, ...args as Parameters<PageWindowAPI[K]>); });
    };
    bind('state', cardId => this.browser().state().windows?.find(tab => tab.card?.id === cardId));
    bind('open', async (cardId, _window, address) => { await parts.pages.open({ cardId, address }); });
    bind('back', cardId => { this.browser().back(cardId); });
    bind('forward', cardId => { this.browser().forward(cardId); });
    bind('reload', cardId => { this.browser().reload(cardId); });
    bind('setBounds', (_cardId, window, bounds) => window.place({ bounds }));
    bind('setVisible', (_cardId, window, visible) => window.place({ visible: visible === true }));
  }

  run({ cardId, action }: CardPageWindowInput): BrowserState {
    const browser = this.browser();
    if (action === 'focus') return browser.focusCard(cardId);
    if (action === 'dock') return browser.dock(cardId);
    if (action !== 'open') throw new Error('Diese Auswahl gibt es nicht.');
    return browser.float(cardId, view => {
      const window = new PageWindow(view, [...this.windows.values()].at(-1), { reload: () => { browser.reload(cardId); }, closed: () => { browser.dock(cardId); } });
      this.windows.set(cardId, window);
      window.window.on('closed', () => { if (this.windows.get(cardId) === window) this.windows.delete(cardId); });
      return window;
    });
  }

  private browser(): StudioBrowser {
    const browser = this.parts.browser();
    if (!browser) throw new Error('Die Webvorschau ist nicht verfügbar.');
    return browser;
  }

  private sender({ sender, senderFrame }: IpcMainInvokeEvent): [string, PageWindow] {
    const own = [...this.windows].find(([, { window }]) => !window.isDestroyed() && window.webContents === sender && sender.mainFrame === senderFrame);
    if (!own) throw new Error('Ungültiger IPC-Absender.');
    return own;
  }
}
