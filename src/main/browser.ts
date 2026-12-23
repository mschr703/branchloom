import { randomUUID } from 'node:crypto';
import { ClipboardItem, clipboard, Menu, shell, WebContentsView, type BrowserWindow } from 'electron';
import type { BrowserBounds, BrowserCaptureResult, BrowserDiagnostic, BrowserState, BrowserTabState } from '../shared/types';
import type { BugCaptureDraft, BugDiagnosticReference, BugReplayAction } from '../shared/bug-replay';
import { comboOf, isCombo, type Combo } from '../shared/shortcuts';
import { clampBrowserBounds, diagnosticSource, isLocalDevUrl, isSafeBrowserUrl, normalizeBrowserAddress } from './browser-policy';
import { BrowserSessionPersistence, MAX_BROWSER_TABS, type SavedBrowserSession } from './browser-persistence';
import { PagePicker, type PickedSpot } from './page-mark';
import { BrowserSessions, EARLIER_PARTITION, type CardPreviewPorts } from './browser-sessions';
import { browserOwnerKey, browserOwnerOf, CARD_PREVIEW_ENDED, type BrowserOwner, type CardPreviewTab, type EarlierBrowser, type EarlierBrowserInput, type ForgetBrowserInput } from '../shared/browser-space';

const NOT_OPEN = 'Öffne zuerst die Vorschau dieser Karte.';
const MAX_CAPTURE_BYTES = 16 * 1024 * 1024;
const BUG_CAPTURE_WORLD = 1017;
const BUG_CAPTURE_START = `(() => {
  const key = '__branchloom_bug_capture';
  globalThis[key]?.stop();
  const clicks = [];
  let ignoredClicks = 0;
  const valid = /^[A-Za-z0-9_.:-]{1,80}$/;
  const onClick = (event) => {
    if (!event.isTrusted) return;
    const element = event.target instanceof Element ? event.target.closest('[data-testid], [id]') : null;
    const testId = element?.getAttribute('data-testid');
    const id = element?.id;
    const unique = (attribute, value) => {
      let found = null;
      for (const candidate of document.querySelectorAll('[' + attribute + ']')) {
        if (candidate.getAttribute(attribute) !== value) continue;
        if (found) return false;
        found = candidate;
      }
      return found === element;
    };
    const target = testId && valid.test(testId) && unique('data-testid', testId) ? { kind: 'test-id', value: testId }
      : id && valid.test(id) && unique('id', id) ? { kind: 'id', value: id } : null;
    if (!target || clicks.length >= 8) { ignoredClicks++; return; }
    clicks.push({ kind: 'click', target, at: Date.now() });
  };
  document.addEventListener('click', onClick, true);
  globalThis[key] = { stop() { document.removeEventListener('click', onClick, true); delete globalThis[key]; return { clicks, ignoredClicks }; } };
  return true;
})()`;
const BUG_CAPTURE_STOP = `(() => globalThis.__branchloom_bug_capture?.stop() ?? null)()`;

function diagnosticReference(item: BrowserDiagnostic): BugDiagnosticReference {
  const category = item.kind === 'load' ? 'LoadError'
    : (/^(?:Uncaught\s+)?(TypeError|ReferenceError|SyntaxError|RangeError)\b/.exec(item.message)?.[1]
      ?? (/\b(?:net::)?ERR_[A-Z_]+\b/.test(item.message) ? 'NetworkError' : 'ConsoleError')) as BugDiagnosticReference['category'];
  return { kind: item.kind, category, line: item.line && item.line > 0 && item.line <= 1_000_000 ? item.line : null,
    capturedAt: item.capturedAt };
}

type TimedAction = BugReplayAction & { at: number };
type ActiveBugCapture = { projectId: string; tabId: string; url: string; width: number; height: number; startedAt: string; actions: TimedAction[]; ignoredResizes: number };

interface Tab { id: string; view: WebContentsView; requestedUrl: string; restoredUrl: string | null; error: string | null; diagnostics: BrowserDiagnostic[]; card: { id: string; title: string } | null; frame: PageFrame | null }
/** A window of its own that shows the page of one card. */
export interface PageFrame { update(state: BrowserTabState): void; focus(): void; /** Gives the page back and goes. */ close(): void }
/** The tabs of one owner. `saved` waits until the person opens them, so other projects load nothing. */
interface Space { key: string; tabs: Tab[]; activeTabId: string | null; saved: SavedBrowserSession | null }

/** A blocked card preview means that it no longer runs. The view has the words for it. */
const failure = (tab: Tab, reason: string): string => tab.card && /ERR_BLOCKED_BY_CLIENT/u.test(reason) ? CARD_PREVIEW_ENDED : reason;

export class StudioBrowser {
  private readonly spaces = new Map<string, Space>();
  private space: Space;
  /** Whose browser is open. `space` differs only while the person looks at the earlier tabs. */
  private owner = 'none';
  private assignedTo: string | null;
  private earlierLogins = false;
  private ownLogins = false;
  private readonly sessions: BrowserSessions;
  private attachedTabId: string | null = null;
  private visible = false;
  private bounds: BrowserBounds | null = null;
  private persistTimer: NodeJS.Timeout | null = null;
  private disposed = false;
  private activeBugCapture: ActiveBugCapture | null = null;
  private bugCaptureStarting = false;
  private completedBugCapture: BugCaptureDraft | null = null;
  private searchShortcuts: Combo[] = ['Mod+K'];

  private readonly picker = new PagePicker();
  constructor(private readonly window: BrowserWindow, private readonly emit: (state: BrowserState) => void, private readonly onSearchShortcut: () => void = () => undefined, private readonly persistence: BrowserSessionPersistence | null = null, private readonly ports: CardPreviewPorts | null = null) {
    this.sessions = new BrowserSessions(ports);
    const saved = this.persistence?.load();
    this.assignedTo = saved?.assignedTo ?? null;
    for (const [key, session] of saved?.spaces ?? []) this.spaces.set(key, { key, tabs: [], activeTabId: null, saved: session });
    this.space = this.openSpace('none');
    this.window.on('resize', () => this.layout());
  }

  private get tabs(): Tab[] { return this.space.tabs; }
  private get activeTabId(): string | null { return this.space.activeTabId; }
  private set activeTabId(id: string | null) { this.space.activeTabId = id; }

  /** Shows the tabs of this owner and nobody else's. The page of the previous owner leaves at once. */
  async use(owner: BrowserOwner): Promise<BrowserState> {
    const key = browserOwnerKey(owner);
    if (key !== this.owner || this.space.saved) { this.owner = key; this.ownLogins = false; this.show(this.openSpace(key)); }
    await this.readLogins();
    return this.state();
  }

  /** The person decides about tabs and logins that belong to no project. Nothing here happens by itself. */
  async earlier(input: EarlierBrowserInput): Promise<BrowserState> {
    const { action } = input;
    if (action === 'leave') { this.show(this.openSpace(this.owner)); return this.state(); }
    if (action === 'release') {
      if (this.owner === 'none' || this.assignedTo !== this.owner) throw new Error('Diesem Projekt sind keine früheren Tabs zugeordnet.');
      this.hand(this.owner, 'none', null);
    } else {
      if (this.assignedTo) throw new Error('Die früheren Tabs und Anmeldungen gehören bereits zu einem Projekt.');
      if (action === 'show') { this.show(this.openSpace('none')); return this.state(); }
      if (action === 'assign') {
        await this.readLogins();
        if (this.owner === 'none') throw new Error('Wähle zuerst ein Projekt.');
        if (!this.assignable()) throw new Error('Dieses Projekt hat schon eigene Tabs oder Anmeldungen. Beides lässt sich nicht zusammenlegen.');
        this.hand('none', this.owner, this.owner);
      } else if (action === 'clear') {
        if (input.confirmed !== true) throw new Error('Das Löschen der früheren Tabs und Anmeldungen ist nicht bestätigt.');
        const none = this.openSpace('none');
        this.show(this.openSpace(this.owner));
        this.closeAll(none);
        await this.sessions.clear(EARLIER_PARTITION);
        this.flushPersist();
        this.persistence?.forgetEarlier();
      } else throw new Error('Diese Auswahl gibt es nicht.');
    }
    this.flushPersist();
    await this.readLogins();
    return this.state();
  }

  /** Waits for the person to click a spot on the visible page of this card. Null if they did something else instead. */
  async mark(cardId: string, whole: boolean): Promise<{ spot: PickedSpot; url: string } | null> {
    const tab = this.cardTab(cardId);
    if (!tab || !tab.frame && (!this.visible || tab.id !== this.activeTabId) || tab.error || !tab.view.webContents.getURL()) throw new Error(NOT_OPEN);
    this.cancelBugCapture();
    if (!whole) tab.frame?.focus();
    const { webContents } = tab.view, spot = await (whole ? this.picker.whole(webContents) : this.picker.pick(webContents));
    // The note is written next to the card.
    if (spot && !whole && tab.frame) this.window.focus();
    return spot && { spot, url: webContents.getURL() };
  }

  cancelMark(): void { this.picker.clear(); }

  /** Hands the page of a card to a window of its own. It keeps its session, its history and what was typed into it. */
  float(cardId: string, open: (view: WebContentsView) => PageFrame): BrowserState {
    const tab = this.cardTab(cardId);
    if (!tab?.view.webContents.getURL()) throw new Error(NOT_OPEN);
    if (tab.frame) { tab.frame.focus(); return this.state(); }
    this.cancelBugCapture();
    if (this.attachedTabId === tab.id) this.detach(tab);
    tab.frame = open(tab.view);
    this.publish();
    return this.state();
  }

  /** The page returns to its project. It comes to the front there, unless the app shows another project by now. */
  dock(cardId: string): BrowserState {
    const tab = this.cardTab(cardId);
    if (!tab?.frame) return this.state();
    this.cancelBugCapture();
    this.closeFrame(tab);
    if (this.tabs.includes(tab)) this.activeTabId = tab.id;
    this.layout();
    this.publish();
    return this.state();
  }

  focusCard(cardId: string): BrowserState { this.cardTab(cardId)?.frame?.focus(); return this.state(); }

  private closeFrame(tab: Tab): void { const { frame } = tab; tab.frame = null; frame?.close(); }

  private cardTab(cardId: string): Tab | undefined { return this.everyTab().find(tab => tab.card?.id === cardId); }

  private everyTab(): Tab[] { return [...this.spaces.values()].flatMap(space => space.tabs); }

  /** Removes the tabs, logins and stored data of one project for good, those of its card previews included. */
  async forget({ owner, confirmed }: ForgetBrowserInput): Promise<BrowserState> {
    if (confirmed !== true) throw new Error('Das Löschen der Browserdaten ist nicht bestätigt.');
    const key = browserOwnerKey(owner);
    if (key === 'none') throw new Error('Wähle zuerst ein Projekt.');
    const space = this.openSpace(key);
    this.cancelBugCapture();
    this.closeAll(space);
    this.flushPersist();
    await this.sessions.clear(this.sessions.partition(key, this.assignedTo));
    await this.sessions.clearCards(key);
    if (this.assignedTo === key) { this.assignedTo = null; this.persistence?.forgetEarlier(); }
    if (this.space === space) this.layout();
    this.flushPersist();
    await this.readLogins();
    return this.state();
  }

  /** Closes the card pages of everyone who lost their access, in the app and in windows of their own. Their sessions end too. */
  async endCards(ended: (owner: BrowserOwner) => boolean): Promise<void> {
    for (const space of [...this.spaces.values()]) {
      const owner = browserOwnerOf(space.key);
      if (!owner || !ended(owner)) continue;
      const cards = space.tabs.filter(tab => tab.card);
      if (cards.length) this.cancelBugCapture();
      for (const tab of cards) this.remove(space, tab);
      if (cards.length) { this.layout(); this.publish(); }
      await this.sessions.clearCards(space.key);
    }
  }

  /** Opens a page for a card in the project it belongs to, with a session for this card alone. */
  async openCard(owner: BrowserOwner, preview: CardPreviewTab): Promise<BrowserState> {
    const url = normalizeBrowserAddress(preview.url);
    if (preview.runId && !isLocalDevUrl(url)) throw new Error('Eine Kartenvorschau läuft nur auf diesem Gerät.');
    this.cancelBugCapture();
    const key = browserOwnerKey(owner), floating = this.openSpace(key).tabs.find(item => item.card?.id === preview.cardId && item.frame);
    // A page in its own window moves on there. The app keeps showing what it shows.
    if (!floating) {
      if (key !== this.owner) { this.owner = key; this.ownLogins = false; }
      this.show(this.openSpace(key));
    }
    const partition = this.sessions.card(key, preview.cardId, preview.runId ? { runId: preview.runId, port: Number(new URL(url).port) } : null);
    const tab = floating ?? this.tabs.find(item => item.card?.id === preview.cardId) ?? this.newCardTab(partition);
    tab.card = { id: preview.cardId, title: preview.title };
    if (!floating) { this.activeTabId = tab.id; void this.readLogins(); }
    const shown = tab.view.webContents.getURL();
    if (!preview.keep || tab.error || !shown || new URL(shown).origin !== new URL(url).origin) return this.load(tab, url);
    this.layout();
    this.publish();
    return this.state();
  }

  private newCardTab(partition: string): Tab { this.requireRoom(); return this.createTab(null, partition); }

  private requireRoom(): void { if (this.tabs.length >= MAX_BROWSER_TABS) throw new Error(`Höchstens ${MAX_BROWSER_TABS} Browser-Tabs sind möglich.`); }

  private openSpace(key: string): Space {
    let space = this.spaces.get(key);
    if (!space) this.spaces.set(key, space = { key, tabs: [], activeTabId: null, saved: null });
    return space;
  }

  private show(space: Space): void {
    this.cancelBugCapture();
    const attached = this.everyTab().find(tab => tab.id === this.attachedTabId);
    if (attached && space !== this.space) this.detach(attached);
    this.space = space;
    this.restore();
    this.layout();
    this.publish();
  }

  private restore(): void {
    const { saved } = this.space;
    if (!saved) return;
    this.space.saved = null;
    for (const url of saved.urls) this.createTab(url);
    this.activeTabId = this.tabs[saved.activeIndex]?.id ?? null;
  }

  /** Moves the addresses together with the one session they were opened in. Logins are never copied. */
  private hand(from: string, to: string, assignedTo: string | null): void {
    const source = this.openSpace(from), target = this.openSpace(to);
    const moved = this.saved(source), kept = this.saved(target);
    if (moved.urls.length + kept.urls.length > MAX_BROWSER_TABS) throw new Error(`Höchstens ${MAX_BROWSER_TABS} Browser-Tabs sind möglich. Schließe zuerst einige.`);
    for (const space of [source, target]) this.closeAll(space);
    this.assignedTo = assignedTo;
    const urls = [...kept.urls, ...moved.urls];
    target.saved = urls.length ? { urls, activeIndex: moved.urls.length ? kept.urls.length + moved.activeIndex : kept.activeIndex } : null;
    this.show(this.openSpace(this.owner));
  }

  private closeAll(space: Space): void {
    for (const tab of space.tabs) {
      if (tab.id === this.attachedTabId) this.detach(tab);
      this.closeFrame(tab);
      if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    }
    space.tabs = []; space.activeTabId = null; space.saved = null;
  }

  private saved(space: Space): SavedBrowserSession {
    if (space.saved) return space.saved;
    // The preview of a card ends with the app, and its port belongs to somebody else later.
    const tabs = space.tabs.filter(tab => !tab.card);
    const urls = tabs.map(tab => { const { url } = this.tabState(tab); return url && isSafeBrowserUrl(url) ? url : null; });
    return { urls, activeIndex: urls.length ? Math.max(0, tabs.findIndex(tab => tab.id === space.activeTabId)) : -1 };
  }

  private assignable(): boolean {
    return this.owner !== 'none' && !this.assignedTo && !this.ownLogins && this.saved(this.openSpace(this.owner)).urls.length === 0;
  }

  private earlierState(): EarlierBrowser | null {
    if (this.owner === 'none' || this.assignedTo && this.assignedTo !== this.owner) return null;
    if (this.assignedTo) return { tabs: this.saved(this.openSpace(this.owner)).urls.length, logins: this.earlierLogins, assigned: true, assignable: false };
    const tabs = this.saved(this.openSpace('none')).urls.length;
    return tabs || this.earlierLogins || this.persistence?.hasEarlier ? { tabs, logins: this.earlierLogins, assigned: false, assignable: this.assignable() } : null;
  }

  private async readLogins(): Promise<void> {
    const owner = this.owner;
    const [earlier, own] = await Promise.all([this.sessions.hasLogins(EARLIER_PARTITION), this.sessions.hasLogins(this.sessions.partition(owner, this.assignedTo))]);
    if (this.disposed || owner !== this.owner) return;
    this.earlierLogins = earlier; this.ownLogins = own;
    this.publish();
  }

  /** The page keeps every other key. A key it needs for typing never leaves it. */
  setSearchShortcuts(combos: unknown): void {
    this.searchShortcuts = (Array.isArray(combos) ? combos : []).filter(isCombo).filter(combo => /^(?:Mod|Alt)\+|^(?:Shift\+)?F\d/.test(combo)).slice(0, 2);
  }

  state(): BrowserState {
    const tabs = this.tabs.map((tab) => this.tabState(tab));
    const active = tabs.find((tab) => tab.id === this.activeTabId), windows = this.everyTab().filter(tab => tab.frame).map(tab => this.tabState(tab));
    return {
      tabs,
      activeTabId: active?.id ?? null,
      url: active?.url ?? '',
      title: active?.title ?? '',
      loading: active?.loading ?? false,
      canGoBack: active?.canGoBack ?? false,
      canGoForward: active?.canGoForward ?? false,
      error: active?.error ?? null,
      diagnostics: this.tabs.find((tab) => tab.id === this.activeTabId)?.diagnostics.slice().reverse() ?? [],
      space: { key: this.owner, showsEarlier: this.space.key !== this.owner, earlier: this.earlierState() },
      ...(windows.length && { windows }),
    };
  }

  newTab(): BrowserState {
    this.cancelBugCapture();
    this.restore();
    this.requireRoom();
    const tab = this.createTab();
    this.activeTabId = tab.id;
    this.layout();
    this.schedulePersist();
    this.publish();
    return this.state();
  }

  selectTab(id: string): BrowserState {
    this.cancelBugCapture();
    if (!this.tabs.some((tab) => tab.id === id)) throw new Error('Browser-Tab nicht gefunden.');
    this.activeTabId = id;
    this.layout();
    this.schedulePersist();
    this.publish();
    return this.state();
  }

  closeTab(id: string): BrowserState {
    this.cancelBugCapture();
    const tab = this.tabs.find((item) => item.id === id);
    if (!tab) throw new Error('Browser-Tab nicht gefunden.');
    this.remove(this.space, tab);
    this.layout();
    this.schedulePersist();
    this.publish();
    return this.state();
  }

  private remove(space: Space, tab: Tab): void {
    const index = space.tabs.indexOf(tab);
    if (this.attachedTabId === tab.id) this.detach(tab);
    this.closeFrame(tab);
    space.tabs.splice(index, 1);
    if (space.activeTabId === tab.id) space.activeTabId = space.tabs[Math.min(index, space.tabs.length - 1)]?.id ?? null;
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
  }

  async navigate(address: string): Promise<BrowserState> {
    this.cancelBugCapture();
    const url = normalizeBrowserAddress(address);
    this.restore();
    if (!this.activeTab()) this.requireRoom();
    const tab = this.activeTab() ?? this.createTab();
    this.activeTabId = tab.id;
    return this.load(tab, url);
  }

  private async load(tab: Tab, url: string): Promise<BrowserState> {
    tab.requestedUrl = url;
    tab.restoredUrl = null;
    tab.error = null;
    tab.diagnostics = [];
    this.layout();
    this.schedulePersist();
    this.publish();
    try {
      await tab.view.webContents.loadURL(url);
    } catch (reason) {
      tab.error = failure(tab, reason instanceof Error ? reason.message : String(reason));
      this.publish();
    }
    return this.state();
  }

  /** Without a card the commands go to the page in front. */
  private addressed(cardId: string | undefined): Tab | undefined {
    if (cardId === undefined) return this.activeTab();
    const tab = this.cardTab(cardId);
    if (!tab) throw new Error(NOT_OPEN);
    return tab;
  }

  back(cardId?: string): BrowserState {
    this.cancelBugCapture();
    const history = this.addressed(cardId)?.view.webContents.navigationHistory;
    if (history?.canGoBack()) history.goBack();
    return this.state();
  }

  forward(cardId?: string): BrowserState {
    this.cancelBugCapture();
    const history = this.addressed(cardId)?.view.webContents.navigationHistory;
    if (history?.canGoForward()) history.goForward();
    return this.state();
  }

  reload(cardId?: string): BrowserState {
    this.cancelBugCapture();
    const tab = this.addressed(cardId);
    if (tab) { tab.diagnostics = []; tab.error = null; tab.view.webContents.reload(); this.publish(); }
    return this.state();
  }

  async captureActive(): Promise<BrowserCaptureResult> {
    const tab = this.activeTab();
    if (!tab || !this.visible || this.attachedTabId !== tab.id || this.window.isDestroyed() || !this.window.isVisible()) throw new Error('Nur ein sichtbarer Browser-Tab kann aufgenommen werden.');
    const url = tab.view.webContents.getURL();
    if (!isSafeBrowserUrl(url)) throw new Error('Der Browser-Tab enthält noch keine geladene Webseite.');
    const image = await tab.view.webContents.capturePage();
    if (this.disposed || !this.visible || this.attachedTabId !== tab.id || this.activeTabId !== tab.id || this.window.isDestroyed() || !this.window.isVisible() || tab.view.webContents.getURL() !== url) throw new Error('Der Browser-Tab hat sich während der Aufnahme geändert.');
    if (image.isEmpty()) throw new Error('Die Webseite lieferte kein Screenshot-Bild.');
    const size = image.getSize();
    const png = image.toPNG();
    if (png.byteLength === 0 || png.byteLength > MAX_CAPTURE_BYTES) throw new Error('Der Screenshot ist leer oder zu groß.');
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })]);
    return { width: size.width, height: size.height };
  }

  async openActiveExternally(): Promise<void> {
    const tab = this.activeTab();
    if (!tab || !this.visible || this.attachedTabId !== tab.id || this.window.isDestroyed() || !this.window.isVisible()) throw new Error('Nur ein sichtbarer Browser-Tab kann extern geöffnet werden.');
    // The renderer supplies no URL. Validate the currently loaded page again
    // immediately before invoking the operating system's URL handler.
    const current = tab.view.webContents.getURL();
    if (!isSafeBrowserUrl(current)) throw new Error('Der Browser-Tab enthält noch keine gültige Webseite.');
    await shell.openExternal(normalizeBrowserAddress(current));
  }

  setVisible(visible: boolean): BrowserState {
    if (!visible) this.cancelBugCapture();
    this.visible = visible;
    this.layout();
    return this.state();
  }

  setBounds(bounds: BrowserBounds | null): BrowserState {
    this.bounds = clampBrowserBounds(bounds, this.window.getContentSize());
    this.layout();
    return this.state();
  }

  markBugResize(): void {
    const capture = this.activeBugCapture;
    const bounds = clampBrowserBounds(this.bounds, this.window.getContentSize());
    if (!capture || !bounds || !this.visible || this.activeTabId !== capture.tabId || bounds.width < 320 || bounds.height < 240 || bounds.width > 1920 || bounds.height > 1200) {
      throw new Error('Passe die sichtbare lokale Vorschau während der Aufnahme auf 320–1920 × 240–1200 px an.');
    }
    if (capture.actions.length >= 8) throw new Error('Die Aufnahme enthält bereits zu viele Größenwechsel.');
    capture.actions.push({ kind: 'resize', width: bounds.width, height: bounds.height, at: Date.now() });
  }

  /** Capture trusted clicks on stable IDs in an isolated world of the visible local preview. */
  async startBugCapture(projectId: string): Promise<void> {
    this.requireProject(projectId);
    const tab = this.activeTab();
    if (!tab || !this.visible || this.attachedTabId !== tab.id || this.activeBugCapture || this.bugCaptureStarting) throw new Error('Öffne zuerst eine sichtbare lokale Vorschau und beende eine laufende Aufnahme.');
    const url = tab.view.webContents.getURL();
    const bounds = clampBrowserBounds(this.bounds, this.window.getContentSize());
    if (!isLocalDevUrl(url) || !bounds || bounds.width < 320 || bounds.height < 240 || bounds.width > 1920 || bounds.height > 1200) throw new Error('Die Aufnahme braucht eine lokale Vorschau mit 320–1920 × 240–1200 px.');
    const parsed = new URL(url);
    if (parsed.search || parsed.hash) throw new Error('Entferne Query und Fragment vor der Aufnahme, damit keine Zugangsdaten gespeichert werden.');
    this.bugCaptureStarting = true;
    try {
      await tab.view.webContents.executeJavaScriptInIsolatedWorld(BUG_CAPTURE_WORLD, [{ code: BUG_CAPTURE_START }]);
      if (this.disposed || this.activeTabId !== tab.id || !this.visible || tab.view.webContents.getURL() !== url) {
        if (!tab.view.webContents.isDestroyed()) await tab.view.webContents.executeJavaScriptInIsolatedWorld(BUG_CAPTURE_WORLD, [{ code: BUG_CAPTURE_STOP }]).catch(() => undefined);
        throw new Error('Der Browser-Tab hat sich beim Aufnahmestart geändert.');
      }
      this.completedBugCapture = null;
      this.activeBugCapture = { projectId, tabId: tab.id, url: diagnosticSource(url)!, width: bounds.width, height: bounds.height, startedAt: new Date().toISOString(), actions: [], ignoredResizes: 0 };
    } finally {
      this.bugCaptureStarting = false;
    }
  }

  async stopBugCapture(): Promise<BugCaptureDraft> {
    const capture = this.activeBugCapture;
    const tab = this.activeTab();
    this.activeBugCapture = null;
    if (!capture || !tab || tab.id !== capture.tabId || !this.visible || tab.view.webContents.getURL() !== capture.url) {
      const original = this.tabs.find((item) => item.id === capture?.tabId);
      if (original && !original.view.webContents.isDestroyed()) await original.view.webContents.executeJavaScriptInIsolatedWorld(BUG_CAPTURE_WORLD, [{ code: BUG_CAPTURE_STOP }]).catch(() => undefined);
      throw new Error('Die Aufnahme wurde durch Tab- oder Seitenwechsel unterbrochen. Starte sie erneut.');
    }
    const raw = await tab.view.webContents.executeJavaScriptInIsolatedWorld(BUG_CAPTURE_WORLD, [{ code: BUG_CAPTURE_STOP }]) as { clicks?: unknown; ignoredClicks?: unknown } | null;
    if (!raw || !Array.isArray(raw.clicks)) throw new Error('Die Aufnahmeseite wurde neu geladen; starte die Aufnahme erneut.');
    const clicks: TimedAction[] = raw.clicks.map((item: unknown) => {
      const click = item as { kind?: unknown; target?: { kind?: unknown; value?: unknown }; at?: unknown };
      if (click.kind !== 'click' || !click.target || (click.target.kind !== 'test-id' && click.target.kind !== 'id')
        || typeof click.target.value !== 'string' || !/^[A-Za-z0-9_.:-]{1,80}$/.test(click.target.value)
        || !Number.isSafeInteger(click.at)) throw new Error('Die Aufnahme enthält einen ungültigen Klick.');
      return { kind: 'click', target: { kind: click.target.kind, value: click.target.value }, at: click.at as number };
    });
    if (!Number.isSafeInteger(raw.ignoredClicks) || (raw.ignoredClicks as number) < 0) throw new Error('Die Aufnahme enthält ungültige Zähler.');
    const actions = [...clicks, ...capture.actions].sort((a, b) => a.at - b.at).map(({ at: _at, ...action }) => action);
    if (!actions.length || actions.length > 5 || (raw.ignoredClicks as number) + capture.ignoredResizes > 0) throw new Error('Die Aufnahme enthält keine oder zu viele eindeutig identifizierbare Schritte. Nutze höchstens fünf Klicks/Größenwechsel mit stabilen Element-IDs.');
    const draft: BugCaptureDraft = { token: randomUUID(), projectId: capture.projectId, url: capture.url, width: capture.width, height: capture.height,
      actions, diagnostics: tab.diagnostics.filter((item) => item.pageUrl === capture.url && item.capturedAt >= capture.startedAt)
        .slice(-5).map(diagnosticReference), ignoredClicks: 0, startedAt: capture.startedAt };
    this.completedBugCapture = draft;
    return structuredClone(draft);
  }

  /** A page of one project never becomes evidence in another. */
  requireProject(projectId: string): void {
    if (this.owner !== 'none' && this.owner !== browserOwnerKey({ kind: 'project', projectId })) throw new Error('Diese Seite gehört zu einem anderen Projekt.');
  }

  bugCaptureForToken(token: string): BugCaptureDraft {
    if (!this.completedBugCapture || this.completedBugCapture.token !== token) throw new Error('Diese Aufnahme ist nicht mehr verfügbar.');
    return structuredClone(this.completedBugCapture);
  }

  clearBugCapture(token: string): void {
    if (this.completedBugCapture?.token === token) this.completedBugCapture = null;
  }

  discardBugCapture(): void {
    this.cancelBugCapture();
    this.completedBugCapture = null;
  }

  /** Every step that leaves the page also ends a mark on it. */
  private cancelBugCapture(): void {
    this.picker.clear();
    if (!this.activeBugCapture) return;
    const tab = this.tabs.find((item) => item.id === this.activeBugCapture?.tabId);
    this.activeBugCapture = null;
    if (tab && !tab.view.webContents.isDestroyed()) void tab.view.webContents.executeJavaScriptInIsolatedWorld(BUG_CAPTURE_WORLD, [{ code: BUG_CAPTURE_STOP }]).catch(() => undefined);
  }

  diagnostic(id: string): BrowserDiagnostic {
    const match = this.activeTab()?.diagnostics.find((entry) => entry.id === id);
    if (!match) throw new Error('Der Browserfehler ist nicht mehr verfügbar. Seite neu laden und erneut prüfen.');
    return { ...match };
  }

  dispose(): void {
    if (this.disposed) return;
    this.cancelBugCapture();
    this.completedBugCapture = null;
    this.disposed = true;
    this.flushPersist();
    for (const space of this.spaces.values()) this.closeAll(space);
    this.sessions.dispose();
  }

  private activeTab(): Tab | undefined { return this.tabs.find((tab) => tab.id === this.activeTabId); }

  private tabState(tab: Tab): BrowserTabState {
    const contents = tab.view.webContents;
    const currentUrl = contents.getURL();
    return {
      id: tab.id,
      url: isSafeBrowserUrl(currentUrl) ? currentUrl : tab.requestedUrl,
      title: contents.getTitle() || '',
      loading: contents.isLoading(),
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward(),
      error: tab.error,
      ...(tab.card && { card: tab.card }),
      ...(tab.frame && { window: true as const }),
    };
  }

  private createTab(restoredUrl: string | null = null, partition = this.sessions.partition(this.space.key, this.assignedTo)): Tab {
    this.sessions.session(partition);
    const space = this.space;
    const view = new WebContentsView({
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        webviewTag: false,
        partition,
      },
    });
    const tab: Tab = { id: randomUUID(), view, requestedUrl: restoredUrl ?? '', restoredUrl, error: null, diagnostics: [], card: null, frame: null };
    const contents = view.webContents;
    contents.on('before-input-event', (event, input) => {
      if (tab.frame || tab.id !== this.activeTabId || input.type !== 'keyDown' || input.isComposing) return;
      const combo = comboOf({ key: input.key, code: input.code, ctrlKey: input.control, metaKey: input.meta, altKey: input.alt, shiftKey: input.shift });
      if (combo && this.searchShortcuts.includes(combo)) {
        event.preventDefault();
        this.onSearchShortcut();
      }
    });
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('context-menu', (_event, params) => {
      const link = params.linkURL;
      if (tab.frame || !this.visible || tab.id !== this.activeTabId || !isSafeBrowserUrl(link)) return;
      Menu.buildFromTemplate([{
        label: 'Link in neuem Tab öffnen',
        enabled: this.tabs.length < MAX_BROWSER_TABS,
        click: () => { void this.openLinkInNewTab(link); },
      }]).popup({ window: this.window });
    });
    contents.on('will-navigate', (event) => { if (!isSafeBrowserUrl(event.url)) event.preventDefault(); });
    contents.on('will-redirect', (event) => { if (!isSafeBrowserUrl(event.url)) event.preventDefault(); });
    contents.on('did-navigate', () => { if (this.activeBugCapture?.tabId === tab.id) this.cancelBugCapture(); tab.error = null; tab.diagnostics = []; this.visited(tab); this.schedulePersist(); this.publish(); });
    contents.on('did-navigate-in-page', () => { if (this.activeBugCapture?.tabId === tab.id) this.cancelBugCapture(); this.visited(tab); this.schedulePersist(); this.publish(); });
    contents.on('page-title-updated', () => this.publish());
    contents.on('did-start-loading', () => this.publish());
    contents.on('did-stop-loading', () => this.publish());
    contents.on('console-message', (event) => {
      if (event.level !== 'error') return;
      this.addDiagnostic(tab, 'console', event.message, event.sourceId, event.lineNumber);
    });
    contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (isMainFrame && code !== -3) { tab.error = failure(tab, description); this.addDiagnostic(tab, 'load', `${description} (${code})`, url, null, url); this.publish(); }
    });
    space.tabs.push(tab);
    return tab;
  }

  private visited(tab: Tab): void { if (tab.card) this.ports?.visited(tab.card.id, tab.view.webContents.getURL()); }

  private addDiagnostic(tab: Tab, kind: BrowserDiagnostic['kind'], rawMessage: string, sourceUrl: string, line: number | null, failedUrl?: string): void {
    const pageUrl = failedUrl ?? (tab.view.webContents.getURL() || tab.requestedUrl);
    if (!isLocalDevUrl(pageUrl)) return;
    const message = rawMessage.trim().slice(0, 2_000);
    if (!message) return;
    const source = diagnosticSource(sourceUrl);
    const sourceLine = Number.isSafeInteger(line) && line !== null && line > 0 ? line : null;
    if (tab.diagnostics.some((entry) => entry.kind === kind && entry.message === message && entry.pageUrl === diagnosticSource(pageUrl) && entry.sourceUrl === source && entry.line === sourceLine)) return;
    tab.diagnostics.push({ id: randomUUID(), kind, message, pageUrl: diagnosticSource(pageUrl)!, sourceUrl: source, line: sourceLine, capturedAt: new Date().toISOString() });
    if (tab.diagnostics.length > 20) tab.diagnostics.shift();
    this.publish();
  }

  private detach(tab: Tab): void {
    if (!this.window.isDestroyed()) this.window.contentView.removeChildView(tab.view);
    if (this.attachedTabId === tab.id) this.attachedTabId = null;
  }

  private async openLinkInNewTab(address: string): Promise<void> {
    // Validate again at click time; a menu can stay open while tabs or pages change.
    const url = normalizeBrowserAddress(address);
    if (this.tabs.length >= MAX_BROWSER_TABS || this.disposed) return;
    this.newTab();
    await this.navigate(url);
  }

  private layout(): void {
    if (this.window.isDestroyed()) return;
    const active = this.activeTab();
    const bounds = clampBrowserBounds(this.bounds, this.window.getContentSize());
    const attached = this.tabs.find((tab) => tab.id === this.attachedTabId);
    if (attached && (!this.visible || !bounds || attached.id !== active?.id)) this.detach(attached);
    if (this.visible && bounds && active && !active.frame) {
      active.view.setBounds(bounds);
      if (this.attachedTabId !== active.id) {
        this.window.contentView.addChildView(active.view);
        this.attachedTabId = active.id;
      }
      if (active.restoredUrl) {
        const url = active.restoredUrl;
        active.restoredUrl = null;
        void active.view.webContents.loadURL(url).catch((reason: unknown) => {
          active.error = failure(active, reason instanceof Error ? reason.message : String(reason));
          this.publish();
        });
      }
    }
  }

  private schedulePersist(): void {
    if (!this.persistence || this.disposed) return;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => this.flushPersist(), 250);
    this.persistTimer.unref();
  }

  private flushPersist(): void {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
    if (!this.persistence) return;
    const spaces = new Map([...this.spaces].map(([key, space]) => [key, this.saved(space)] as const).filter(([, session]) => session.urls.length));
    try { this.persistence.save({ assignedTo: this.assignedTo, spaces }); }
    catch { console.error('[Branchloom] Browser-Sitzung konnte nicht gespeichert werden.'); }
  }

  private publish(): void {
    for (const tab of this.everyTab()) tab.frame?.update(this.tabState(tab));
    this.emit(this.state());
  }
}
