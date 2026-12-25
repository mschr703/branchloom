import { join } from 'node:path';
import { app, BrowserWindow, desktopCapturer, ipcMain, screen, type Display, type IpcMainInvokeEvent, type Rectangle } from 'electron';
import { PICTURE_SHOWN_MS, type FeedbackBar, type FeedbackWindowAPI, type FeedbackWindowView } from '../shared/feedback-round';
import type { RoundWindows } from './feedback-recorder';
import type { Shot } from './feedback-rounds';
import { WindowPlace } from './window-place';

const BAR = { width: 316, height: 60 }, PICTURE = { width: 264, caption: 34 }, EDGE = 16, GAP = 10;
/** Large enough for small print in a game, small enough for an agent. */
const LONGEST_SIDE = 2_560, PNG_BYTES = 4 * 1024 * 1024, DRAWN_BYTES = 40 * 1024 * 1024, SOUND_BYTES = 4 * 1024 * 1024;
/** The desktop needs a moment to paint what was behind the windows. */
const REPAINT_MS = 120;
const SAVING_MS = 4_000;

/** Bottom right on the screen, above the bar if that lies there. */
export function pictureBounds(area: Rectangle, picture: { width: number; height: number }, bar: Rectangle | null): Rectangle {
  const width = Math.min(PICTURE.width, area.width - 2 * EDGE);
  const height = Math.round(Math.min(Math.max(width * picture.height / Math.max(1, picture.width), 60), area.height / 2)) + PICTURE.caption;
  const x = area.x + area.width - width - EDGE;
  let y = area.y + area.height - height - EDGE;
  if (bar && bar.x < x + width && bar.x + bar.width > x && bar.y < y + height && bar.y + bar.height > y) y = Math.max(area.y, bar.y - GAP - height);
  return { x, y, width, height };
}

/** The bar never leaves the screen it was moved to. */
export function barBounds(at: { x: number; y: number }, area: Rectangle): Rectangle {
  const within = (value: number, from: number, room: number) => Math.round(Math.min(Math.max(value, from), from + Math.max(room, 0)));
  return { ...BAR, x: within(at.x, area.x, area.width - BAR.width), y: within(at.y, area.y, area.height - BAR.height) };
}

/** Nearly the whole screen. The bar stays free, because the person goes on talking and wants to see that it hears them. */
export function drawBounds({ x, y, width, height }: Rectangle, bar: Rectangle | null): Rectangle {
  const side = Math.round(width * 0.04), edge = Math.round(height * 0.04), here = bar && bar.x < x + width && bar.x + bar.width > x && bar.y < y + height && bar.y + bar.height > y;
  let top = y + edge, end = y + height - edge;
  if (here) {
    const above = bar.y - GAP, below = bar.y + bar.height + GAP;
    if (above - top >= end - below) end = Math.min(end, above); else top = Math.max(top, below);
  }
  // With the bar in the middle there is no good place beside it.
  return end - top < height * 0.6 ? { x: x + side, y: y + edge, width: width - 2 * side, height: height - 2 * edge } : { x: x + side, y: top, width: width - 2 * side, height: end - top };
}

export interface FeedbackWindowParts {
  /** What the bar reports. */
  bar: { microphone(state: Parameters<FeedbackWindowAPI['microphone']>[0]): void; piece(from: number, until: number, wav: Uint8Array): void;
    photo(): void; pause(): void; resume(): void; finish(): void; /** Its page is gone. */ lost(): void };
  picture(id: string): Buffer;
  drawn(id: string, png: Buffer): void;
}

/** The bar, the small picture and the drawing: three small windows over whatever the person is using. */
export class FeedbackWindows implements RoundWindows {
  private bar: BrowserWindow | null = null;
  private small: BrowserWindow | null = null;
  private large: BrowserWindow | null = null;
  private readonly views = new Map<BrowserWindow, FeedbackWindowView>();
  private state: FeedbackBar | null = null;
  /** The screen the last picture shows. */
  private shown: Display | null = null;
  private leaving: NodeJS.Timeout | undefined;
  private left = 0;
  private since = 0;

  constructor(private readonly parts: FeedbackWindowParts) {
    const bind = <K extends Exclude<keyof FeedbackWindowAPI, 'onView'>>(name: K, act: (window: BrowserWindow, ...args: Parameters<FeedbackWindowAPI[K]>) => unknown): void => {
      ipcMain.handle(`feedback-window:${name}`, (event, ...args) => act(this.sender(event), ...args as Parameters<FeedbackWindowAPI[K]>));
    };
    const fromBar = (window: BrowserWindow) => { if (window !== this.bar) throw new Error('Ungültiger IPC-Absender.'); };
    const pictureOf = (window: BrowserWindow) => {
      const view = this.views.get(window);
      if (!view || view.kind === 'bar') throw new Error('Ungültiger IPC-Absender.');
      return view.id;
    };
    bind('view', window => this.views.get(window));
    bind('microphone', (window, state) => { fromBar(window); parts.bar.microphone(state); });
    bind('piece', (window, from, until, wav) => {
      fromBar(window);
      if (![from, until].every(value => Number.isFinite(value) && value >= 0) || until <= from || !(wav instanceof Uint8Array) || !wav.byteLength || wav.byteLength > SOUND_BYTES)
        throw new Error('Diese Aufnahme ist ungültig.');
      parts.bar.piece(from, until, wav);
    });
    for (const name of ['photo', 'pause', 'resume', 'finish'] as const) bind(name, window => { fromBar(window); parts.bar[name](); });
    bind('move', (window, x, y) => {
      fromBar(window);
      if (![x, y].every(Number.isFinite)) return;
      window.setBounds(barBounds({ x, y }, screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea));
    });
    bind('picture', window => parts.picture(pictureOf(window)));
    bind('hold', (window, on) => { if (window === this.small) this.hold(on === true); });
    bind('draw', window => { const id = pictureOf(window); if (window === this.small) this.draw(id); });
    bind('drawn', (window, png) => {
      const id = pictureOf(window);
      if (window !== this.large) return;
      if (png !== null) {
        if (!(png instanceof Uint8Array) || png.byteLength > DRAWN_BYTES) throw new Error('Dieses Bild ist zu groß.');
        parts.drawn(id, Buffer.from(png));
      }
      this.shut('large');
    });
  }

  open(bar: FeedbackBar): void {
    this.close();
    this.state = bar;
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const place = new WindowPlace(app.getPath('userData'), 'feedback-bar', screen);
    const usual = { x: workArea.x + workArea.width - BAR.width - EDGE, y: workArea.y + workArea.height - BAR.height - EDGE };
    const asked = place.options(BAR);
    const window = this.bar = this.create({ kind: 'bar', bar }, asked.x === undefined ? { ...BAR, ...usual }
      : barBounds({ x: asked.x, y: asked.y! }, screen.getDisplayMatching({ ...BAR, x: asked.x, y: asked.y! }).workArea), { focusable: false });
    const { parts } = this;
    window.webContents.on('render-process-gone', () => parts.bar.lost());
    window.on('closed', () => { if (this.bar === window) { this.bar = null; parts.bar.lost(); } });
    window.once('ready-to-show', () => { place.follow(window); window.showInactive(); });
  }

  update(bar: FeedbackBar): void {
    this.state = bar;
    if (this.bar) this.tell(this.bar, { kind: 'bar', bar });
  }

  /** Nothing is taken without a press of the person, and none of these windows is in the picture. */
  async shoot(): Promise<Shot> {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const { width, height } = display.size, scale = Math.min(display.scaleFactor, LONGEST_SIDE / Math.max(width, height));
    this.shut('small');
    const back = this.vanish();
    try {
      await new Promise(resolve => setTimeout(resolve, REPAINT_MS));
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.round(width * scale), height: Math.round(height * scale) } });
      const image = (sources.find(source => source.display_id === String(display.id)) ?? (sources.length === 1 ? sources[0] : undefined))?.thumbnail;
      if (!image || image.isEmpty()) throw new Error('Von diesem Bildschirm gibt es kein Bild.');
      this.shown = display;
      const png = image.toPNG(), size = image.getSize();
      return png.byteLength <= PNG_BYTES ? { bytes: png, type: 'png', ...size } : { bytes: image.toJPEG(90), type: 'jpg', ...size };
    } finally { back(); }
  }

  /** Windows and macOS make a window clear without closing it, so the microphone in it goes on. */
  private vanish(): () => void {
    const window = this.bar;
    if (!window || window.isDestroyed()) return () => undefined;
    if (process.platform === 'linux') { window.hide(); return () => { if (!window.isDestroyed()) window.showInactive(); }; }
    window.setOpacity(0);
    return () => { if (!window.isDestroyed()) window.setOpacity(1); };
  }

  showPicture(id: string): void {
    if (!this.state) return;
    const { language, look } = this.state, display = this.shown ?? screen.getPrimaryDisplay();
    this.shut('small');
    const window = this.small = this.create({ kind: 'picture', id, shownMs: PICTURE_SHOWN_MS, language, look }, pictureBounds(display.workArea, display.size, this.barAt()), { focusable: false });
    window.once('ready-to-show', () => { window.showInactive(); this.left = PICTURE_SHOWN_MS; this.hold(false); });
  }

  /** The time stands still while the pointer rests on the picture. */
  private hold(on: boolean): void {
    clearTimeout(this.leaving);
    if (on) this.left = Math.max(this.left - (Date.now() - this.since), 600);
    else { this.since = Date.now(); this.leaving = setTimeout(() => this.shut('small'), this.left); }
  }

  private barAt(): Rectangle | null { return this.bar && !this.bar.isDestroyed() ? this.bar.getBounds() : null; }

  drawing(): boolean { return this.large !== null; }

  private draw(id: string): void {
    if (!this.state || this.large) return;
    const { language, look } = this.state;
    this.shut('small');
    const window = this.large = this.create({ kind: 'draw', id, language, look }, drawBounds((this.shown ?? screen.getPrimaryDisplay()).workArea, this.barAt()), { focusable: true, backgroundColor: look.surface, transparent: false });
    window.on('closed', () => { if (this.large === window) this.large = null; });
    window.once('ready-to-show', () => { window.show(); window.focus(); });
  }

  /** A drawing that does not answer does not keep the round open. */
  keepDrawing(): Promise<void> {
    const window = this.large, view = window && this.views.get(window);
    if (!window || view?.kind !== 'draw') return Promise.resolve();
    return new Promise(resolve => {
      const late = setTimeout(resolve, SAVING_MS);
      window.once('closed', () => { clearTimeout(late); resolve(); });
      this.tell(window, { ...view, done: true });
    });
  }

  close(): void {
    this.state = null;
    for (const name of ['small', 'large', 'bar'] as const) this.shut(name);
  }

  private shut(name: 'bar' | 'small' | 'large'): void {
    if (name === 'small') clearTimeout(this.leaving);
    const window = this[name];
    this[name] = null;
    if (window && !window.isDestroyed()) window.destroy();
  }

  private create(view: FeedbackWindowView, bounds: Rectangle, options: { focusable: boolean; backgroundColor?: string; transparent?: boolean }): BrowserWindow {
    const window = new BrowserWindow({ ...bounds, show: false, frame: false, transparent: true, hasShadow: view.kind === 'draw', resizable: false, minimizable: false, maximizable: false,
      fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, title: 'Branchloom', ...options,
      webPreferences: { preload: join(__dirname, 'feedback-window-preload.js'), nodeIntegration: false, contextIsolation: true, sandbox: true,
        // It listens while the person looks at something else.
        backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } });
    // Above a game in a borderless window as well.
    window.setAlwaysOnTop(true, 'screen-saver');
    if (process.platform !== 'win32') window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    window.removeMenu();
    this.views.set(window, view);
    window.on('closed', () => this.views.delete(window));
    const { webContents } = window;
    webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    webContents.on('will-navigate', event => event.preventDefault());
    if (!app.isPackaged && process.env.JARVIS_STUDIO_DEV_SERVER === '1') void window.loadURL('http://127.0.0.1:5181/feedback.html');
    else void window.loadFile(join(__dirname, '../../dist/renderer/feedback.html'));
    return window;
  }

  private tell(window: BrowserWindow, view: FeedbackWindowView): void {
    if (window.isDestroyed()) return;
    this.views.set(window, view);
    window.webContents.send('feedback-window:changed', view);
  }

  private sender({ sender, senderFrame }: IpcMainInvokeEvent): BrowserWindow {
    const own = [...this.views.keys()].find(window => !window.isDestroyed() && window.webContents === sender && sender.mainFrame === senderFrame);
    if (!own) throw new Error('Ungültiger IPC-Absender.');
    return own;
  }
}
