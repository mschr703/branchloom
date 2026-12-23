import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserWindow } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { teamCardKey, type BrowserOwner, type TeamBrowserOwner } from '../../src/shared/browser-space';

type Guard = (details: { url: string }, callback: (answer: { cancel: boolean }) => void) => void;
interface FakeSession { partition: string; cookieCount: number; cleared: number; guard: Guard | null; permission: ((contents: unknown, name: string, answer: (allowed: boolean) => void) => void) | null; check: (() => boolean) | null; downloads: number }
const mocked = vi.hoisted(() => ({ sessions: new Map<string, FakeSession>(), views: [] as { partition: string; webContents: { entries: string[]; destroyed: boolean; url: string } }[] }));

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  class Contents extends EventEmitter {
    url = ''; destroyed = false; entries: string[] = [];
    navigationHistory = { canGoBack: () => false, canGoForward: () => false };
    getURL() { return this.url; } getTitle() { return ''; } isLoading() { return false; } isDestroyed() { return this.destroyed; }
    close() { this.destroyed = true; } reload() { this.entries.push('reload'); } setWindowOpenHandler() {}
    async loadURL(url: string) { this.entries.push(url); this.url = url; this.emit('did-navigate'); }
    async executeJavaScriptInIsolatedWorld() { return true; }
  }
  return {
    WebContentsView: class { webContents = new Contents(); partition: string;
      constructor(options: { webPreferences: { partition: string } }) { this.partition = options.webPreferences.partition; mocked.views.push(this); } setBounds() {} },
    Menu: {}, ClipboardItem: class {}, clipboard: {}, shell: {},
    session: { fromPartition: (partition: string) => {
      let entry = mocked.sessions.get(partition);
      if (!entry) mocked.sessions.set(partition, entry = { partition, cookieCount: 0, cleared: 0, guard: null, permission: null, check: null, downloads: 0 });
      const own = entry;
      return { cookies: { get: async () => Array(own.cookieCount).fill({}) },
        clearStorageData: async () => { own.cleared++; own.cookieCount = 0; }, clearCache: async () => undefined, clearAuthCache: async () => undefined,
        setPermissionRequestHandler: (handler: FakeSession['permission']) => { own.permission = handler; }, setPermissionCheckHandler: (handler: FakeSession['check']) => { own.check = handler; },
        on: () => { own.downloads++; }, removeListener: () => { own.downloads--; },
        webRequest: { onBeforeRequest: (handler: Guard) => { own.guard = handler; } } };
    } },
  };
});

import { StudioBrowser } from '../../src/main/browser';
import { BrowserSessionPersistence } from '../../src/main/browser-persistence';

const EARLIER = 'persist:jarvis-studio-browser';
const shop: BrowserOwner = { kind: 'project', projectId: 'shop' }, club: BrowserOwner = { kind: 'project', projectId: 'club' };
const team = (memberId: string): BrowserOwner => ({ kind: 'team', workspaceId: 'w1', projectId: 'shop', memberId });
const none: BrowserOwner = { kind: 'none' };
let path: string, window: ReturnType<typeof fakeWindow>, open: StudioBrowser[];
function fakeWindow() {
  const attached: { partition: string }[] = [];
  return Object.assign(new EventEmitter(), { attached, getContentSize: () => [900, 700], isDestroyed: () => false, isVisible: () => true, focused: 0, focus() { this.focused++; },
    contentView: { addChildView: (view: { partition: string }) => { attached.push(view); }, removeChildView: (view: { partition: string }) => { attached.splice(attached.indexOf(view), 1); } } });
}
const ports = { live: new Map<string, { runId: string; port: number }>(), visited: vi.fn(),
  isCurrent: (cardId: string, runId: string) => ports.live.get(cardId)?.runId === runId,
  cardOn: (port: number) => [...ports.live].find(([, run]) => run.port === port)?.[0] ?? null };
const start = () => { const browser = new StudioBrowser(window as unknown as BrowserWindow, () => undefined, () => undefined, new BrowserSessionPersistence(path), ports);
  browser.setBounds({ x: 0, y: 0, width: 600, height: 500 }); browser.setVisible(true); open.push(browser); return browser; };
const partitions = () => new Set(mocked.views.filter(view => !view.webContents.destroyed).map(view => view.partition));
const urls = (browser: StudioBrowser) => browser.state().tabs.map(tab => tab.url);
const oldFile = () => join(path, 'browser-session.json');
const before = (...addresses: string[]) => writeFileSync(oldFile(), JSON.stringify({ version: 1, urls: addresses, activeIndex: 0 }));

beforeEach(() => { path = mkdtempSync(join(tmpdir(), 'browser-spaces-')); window = fakeWindow(); open = []; mocked.sessions.clear(); mocked.views.length = 0; ports.live.clear(); });
afterEach(() => { for (const browser of open) browser.dispose(); rmSync(path, { recursive: true, force: true }); });

describe('tabs and logins stay with their project', () => {
  it('opens every project in a session of its own and shows only its tabs', async () => {
    const browser = start();
    await browser.use(shop); await browser.navigate('http://127.0.0.1:5173/shop');
    await browser.use(club); await browser.navigate('http://127.0.0.1:5173/club');
    expect(urls(browser)).toEqual(['http://127.0.0.1:5173/club']);
    expect(partitions().size).toBe(2);
    expect(partitions().has(EARLIER)).toBe(false);
    expect([...partitions()].every(name => name.startsWith('persist:'))).toBe(true);
    await browser.use(shop);
    expect(urls(browser)).toEqual(['http://127.0.0.1:5173/shop']);
    expect(window.attached.map(view => view.partition)).toEqual([mocked.views[0]!.partition]);
  });

  it('takes the page of the other project off the window at once', async () => {
    const browser = start();
    await browser.use(shop); await browser.navigate('https://shop.example/');
    expect(window.attached).toHaveLength(1);
    void browser.use(club);
    expect(window.attached).toHaveLength(0);
    expect(browser.state()).toMatchObject({ url: '', tabs: [] });
  });

  it('keeps two people of the same team project on one device apart', async () => {
    const browser = start();
    await browser.use(team('ada')); await browser.navigate('https://example.test/');
    await browser.use(team('ben'));
    expect(urls(browser)).toEqual([]);
    await browser.navigate('https://example.test/');
    expect(partitions().size).toBe(2);
  });

  it('denies permissions and downloads in every session', async () => {
    const browser = start();
    await browser.use(shop); await browser.navigate('https://example.test/');
    const own = mocked.sessions.get([...partitions()][0]!)!, answer = vi.fn();
    own.permission!(null, 'media', answer);
    expect(answer).toHaveBeenCalledWith(false);
    expect(own.check!()).toBe(false);
    expect(own.downloads).toBe(1);
    browser.dispose();
    expect(own.downloads).toBe(0);
  });

  it('brings the tabs of each project back after a restart and loads none of them unasked', async () => {
    let browser = start();
    await browser.use(shop); await browser.navigate('https://shop.example/a');
    await browser.use(club); await browser.navigate('https://club.example/b');
    const [shopSession, clubSession] = mocked.views.map(view => view.partition);
    browser.dispose(); mocked.views.length = 0; browser = start();
    expect(mocked.views).toHaveLength(0);
    await browser.use(club);
    expect(urls(browser)).toEqual(['https://club.example/b']);
    expect(mocked.views.map(view => view.partition)).toEqual([clubSession]);
    await browser.use(shop);
    expect(urls(browser)).toEqual(['https://shop.example/a']);
    expect(mocked.views[1]!.partition).toBe(shopSession);
  });

  it.each([[{ kind: 'project', projectId: '' }], [{ kind: 'project', projectId: 'a'.repeat(201) }], [{ kind: 'team', workspaceId: 'w1', projectId: 'p', memberId: '' }], [{ kind: 'else' }], [null]])('refuses an owner that is not clear: %j', async owner => {
    await expect(start().use(owner as BrowserOwner)).rejects.toThrow();
  });
});

describe('marking a spot for a card', () => {
  const page = () => mocked.views.at(-1)!.webContents as unknown as EventEmitter & { executeJavaScriptInIsolatedWorld: unknown; getZoomFactor: unknown };
  const answers = (value: unknown) => Object.assign(page(), { getZoomFactor: () => 1, executeJavaScriptInIsolatedWorld: vi.fn(async (_world: number, [{ code }]: Array<{ code: string }>) => code.includes('innerWidth') ? value : undefined) });
  const click = () => page().emit('before-mouse-event', { preventDefault: () => undefined }, { type: 'mouseUp', button: 'left', x: 1, y: 1 });
  const spot = { element: { kind: 'button', name: 'Kaufen', selector: 'button' }, width: 800, height: 600 };
  const shown = async () => { const browser = start(); await browser.openCard(shop, { cardId: 'a', runId: null, title: 'Suche', url: 'https://shop.example/' }); browser.setBounds({ x: 0, y: 0, width: 800, height: 600 }); browser.setVisible(true); answers(spot); return browser; };

  it('only works on the visible page of this card', async () => {
    const browser = await shown();
    await expect(browser.mark('b', false)).rejects.toThrow('Öffne zuerst');
    const marked = browser.mark('a', false); click();
    expect(await marked).toEqual({ spot, url: 'https://shop.example/' });
    expect(await browser.mark('a', true)).toEqual({ spot, url: 'https://shop.example/' });
    browser.setVisible(false); await expect(browser.mark('a', false)).rejects.toThrow('Öffne zuerst');
    browser.setVisible(true); await browser.navigate('https://shop.example/2'); await browser.newTab();
    await expect(browser.mark('a', false)).rejects.toThrow('Öffne zuerst');
  });

  it.each([['hiding the page', (browser: StudioBrowser) => browser.setVisible(false)], ['another project', (browser: StudioBrowser) => browser.use(club)], ['another tab', (browser: StudioBrowser) => browser.newTab()], ['closing the tab', (browser: StudioBrowser) => browser.closeTab(browser.state().activeTabId!)], ['the person', (browser: StudioBrowser) => browser.cancelMark()], ['the end of the app', (browser: StudioBrowser) => browser.dispose()]])('is cancelled by %s', async (_name, end) => {
    const browser = await shown(), marked = browser.mark('a', false);
    void end(browser);
    expect(await marked).toBeNull();
  });
});

describe('a window of its own for the page of a card', () => {
  const frame = () => { const own = { view: null as { partition: string } | null, states: [] as string[], focused: 0, closed: 0,
    make: (view: unknown) => { own.view = view as { partition: string }; return own; }, update: (state: { url: string }) => { own.states.push(state.url); }, focus: () => { own.focused++; }, close: () => { own.closed++; } }; return own; };
  const card = (url: string, cardId = 'a') => ({ cardId, runId: null, title: 'Suche', url });
  const shown = async () => { const browser = start(); await browser.openCard(shop, card('https://shop.example/')); return browser; };
  const loads = (index: number) => mocked.views[index]!.webContents.entries;

  it('takes the page as it is and gives it back without loading it again', async () => {
    const browser = await shown(), own = frame();
    const state = browser.float('a', own.make as never);
    expect(own.view).toBe(mocked.views[0]); expect(window.attached).toHaveLength(0);
    expect(state.windows).toEqual([expect.objectContaining({ url: 'https://shop.example/', card: { id: 'a', title: 'Suche' }, window: true })]);
    expect(state.tabs).toEqual([expect.objectContaining({ window: true })]);
    // The app may be resized or show its preview again. The page stays where it is.
    browser.setVisible(false); browser.setVisible(true); browser.selectTab(state.tabs[0]!.id); window.emit('resize'); expect(window.attached).toHaveLength(0);
    const back = browser.dock('a');
    expect(back.windows).toBeUndefined(); expect(back.tabs[0]).not.toHaveProperty('window');
    expect(window.attached).toHaveLength(1); expect(own.closed).toBe(1);
    expect(mocked.views).toHaveLength(1); expect(loads(0)).toEqual(['https://shop.example/']);
  });

  it('only exists once for a card, and only for a page that is open', async () => {
    const browser = await shown(), own = frame(), second = frame();
    expect(() => browser.float('b', own.make as never)).toThrow('Öffne zuerst'); expect(own.view).toBeNull();
    browser.float('a', own.make as never); browser.float('a', second.make as never);
    expect(second.view).toBeNull(); expect(own.focused).toBe(1);
    browser.focusCard('a'); expect(own.focused).toBe(2);
  });

  it('stays with its card while the app shows another project, and never appears in it', async () => {
    const browser = await shown(), own = frame();
    browser.float('a', own.make as never);
    const other = await browser.use(club); await browser.navigate('https://club.example/');
    expect(other.tabs).toEqual([]); expect(other.windows).toEqual([expect.objectContaining({ card: { id: 'a', title: 'Suche' } })]);
    expect(own.closed).toBe(0);
    const state = browser.dock('a');
    expect(state.space.key).toBe('project:club'); expect(state.url).toBe('https://club.example/'); expect(window.attached.map(view => view.partition)).toEqual([mocked.views[1]!.partition]);
  });

  it('moves on in its window and leaves the page in the app alone', async () => {
    const browser = await shown(), own = frame();
    browser.float('a', own.make as never);
    await browser.use(club); await browser.navigate('https://club.example/');
    const state = await browser.openCard(shop, card('https://shop.example/kasse'));
    expect(loads(0)).toEqual(['https://shop.example/', 'https://shop.example/kasse']); expect(own.states.at(-1)).toBe('https://shop.example/kasse');
    expect(state.space.key).toBe('project:club'); expect(state.url).toBe('https://club.example/');
    browser.reload('a'); expect(loads(0).at(-1)).toBe('reload'); expect(loads(1)).toEqual(['https://club.example/']);
    browser.reload(); expect(loads(1).at(-1)).toBe('reload');
    expect(() => browser.reload('b')).toThrow('Öffne zuerst');
  });

  it('comes back to the front of its project when it closes', async () => {
    const browser = await shown(), own = frame();
    browser.float('a', own.make as never);
    await browser.newTab(); await browser.navigate('https://shop.example/anders');
    expect(browser.dock('a').url).toBe('https://shop.example/');
  });

  it('closes with its tab, with the data of its project and with the app', async () => {
    const browser = await shown(), first = frame();
    browser.float('a', first.make as never); browser.closeTab(browser.state().tabs[0]!.id);
    expect(first.closed).toBe(1); expect(browser.state().windows).toBeUndefined(); expect(mocked.views[0]!.webContents.destroyed).toBe(true);
    const second = frame(); await browser.openCard(shop, card('https://shop.example/')); browser.float('a', second.make as never);
    await browser.forget({ owner: shop, confirmed: true }); expect(second.closed).toBe(1);
    const third = frame(); await browser.openCard(shop, card('https://shop.example/')); browser.float('a', third.make as never);
    browser.dispose(); expect(third.closed).toBe(1);
  });

  it('can be marked while the app shows something else, and a closed window ends the mark', async () => {
    const browser = await shown(), own = frame(), page = mocked.views[0]!.webContents as unknown as EventEmitter;
    Object.assign(page, { getZoomFactor: () => 1, executeJavaScriptInIsolatedWorld: async (_world: number, [{ code }]: Array<{ code: string }>) => code.includes('innerWidth') ? { element: null, width: 1, height: 2 } : undefined });
    browser.float('a', own.make as never); browser.setVisible(false); await browser.use(club);
    expect(await browser.mark('a', true)).toEqual({ spot: { element: null, width: 1, height: 2 }, url: 'https://shop.example/' });
    const marked = browser.mark('a', false); expect(own.focused).toBe(1); expect(window.focused).toBe(0);
    page.emit('before-mouse-event', { preventDefault: () => undefined }, { type: 'mouseUp', button: 'left', x: 1, y: 1 });
    // The note is written in the app.
    expect(await marked).toMatchObject({ url: 'https://shop.example/' }); expect(window.focused).toBe(1);
    const second = browser.mark('a', false); browser.dock('a'); expect(await second).toBeNull(); expect(window.focused).toBe(1);
  });

  it('leaves the shortcuts of the app to the page in its window', async () => {
    const search = vi.fn(), browser = new StudioBrowser(window as unknown as BrowserWindow, () => undefined, search, new BrowserSessionPersistence(path), ports); open.push(browser);
    browser.setBounds({ x: 0, y: 0, width: 600, height: 500 }); browser.setVisible(true);
    await browser.openCard(shop, card('https://shop.example/'));
    const press = () => (mocked.views[0]!.webContents as unknown as EventEmitter).emit('before-input-event', { preventDefault: () => undefined }, { type: 'keyDown', control: true, key: 'k' });
    press(); expect(search).toHaveBeenCalledTimes(1);
    const menu = () => (mocked.views[0]!.webContents as unknown as EventEmitter).emit('context-menu', {}, { linkURL: 'https://shop.example/2' });
    expect(menu).toThrow('buildFromTemplate');
    browser.float('a', frame().make as never); press(); expect(search).toHaveBeenCalledTimes(1); expect(menu).not.toThrow();
  });
});

describe('coming back to the page of a card', () => {
  const card = (cardId: string, url: string, keep?: true) => ({ cardId, runId: null, title: cardId, url, ...(keep && { keep }) });

  it('shows it as it was left, unless its server moved or the page failed', async () => {
    const browser = start(), first = () => mocked.views[0]!.webContents;
    await browser.openCard(shop, card('a', 'http://127.0.0.1:5173/')); await browser.openCard(shop, card('b', 'http://127.0.0.1:5174/'));
    first().url = 'http://127.0.0.1:5173/liste?filter=offen';
    expect((await browser.openCard(shop, card('a', 'http://127.0.0.1:5173/liste', true))).url).toBe('http://127.0.0.1:5173/liste?filter=offen');
    expect(first().entries).toHaveLength(1);
    await browser.openCard(shop, card('a', 'http://127.0.0.1:5175/liste', true)); expect(first().entries.at(-1)).toBe('http://127.0.0.1:5175/liste');
    (first() as unknown as EventEmitter).emit('did-fail-load', {}, -102, 'ERR_CONNECTION_REFUSED', 'http://127.0.0.1:5175/liste', true);
    await browser.openCard(shop, card('a', 'http://127.0.0.1:5175/liste', true)); expect(first().entries).toHaveLength(3);
    await browser.openCard(shop, card('a', 'http://127.0.0.1:5175/liste')); expect(first().entries).toHaveLength(4);
  });
});

describe('removing the browser data of one project', () => {
  const cleared = () => [...mocked.sessions.values()].filter(own => own.cleared).map(own => own.partition);

  it('closes its tabs and clears its logins and the sessions of its cards, and leaves everything else alone', async () => {
    let browser = start();
    await browser.use(club); await browser.navigate('https://club.example/');
    await browser.openCard(club, { cardId: 'c', runId: null, title: 'Verein', url: 'https://club.example/karte' });
    await browser.use(shop); await browser.navigate('https://shop.example/');
    await browser.openCard(shop, { cardId: 'a', runId: null, title: 'Suche', url: 'https://shop.example/karte' });
    const [, , own, card] = mocked.views.map(view => view.partition) as [string, string, string, string];
    await browser.closeTab(browser.state().activeTabId!);
    expect((await browser.forget({ owner: shop, confirmed: true })).tabs).toEqual([]);
    expect(cleared().sort()).toEqual([own, card].sort());
    // The card starts over. Nothing of the removed session comes back.
    await browser.openCard(shop, { cardId: 'a', runId: null, title: 'Suche', url: 'https://shop.example/karte' });
    expect(mocked.views.at(-1)!.partition).not.toBe(card);
    browser.dispose(); browser = start();
    await browser.use(shop); expect(urls(browser)).toEqual([]);
    await browser.use(club); expect(urls(browser)).toEqual(['https://club.example/']);
  });

  it('takes the earlier tabs along that this project had taken over', async () => {
    before('https://mail.example/');
    const browser = start();
    await browser.use(shop); await browser.earlier({ action: 'assign' });
    const state = await browser.forget({ owner: shop, confirmed: true });
    expect(cleared()).toContain(EARLIER); expect(existsSync(oldFile())).toBe(false);
    expect(state.tabs).toEqual([]); expect(state.space.earlier).toBeNull();
    await browser.navigate('https://shop.example/'); expect(mocked.views.at(-1)!.partition).not.toBe(EARLIER);
  });

  it('works for a project that is not open, without touching the page in front', async () => {
    const browser = start();
    await browser.use(club); await browser.navigate('https://club.example/');
    await browser.use(shop); await browser.navigate('https://shop.example/');
    await browser.forget({ owner: club, confirmed: true });
    expect(urls(browser)).toEqual(['https://shop.example/']); expect(window.attached).toHaveLength(1);
    await browser.use(club); expect(urls(browser)).toEqual([]);
  });

  it('needs the confirmation and a project', async () => {
    const browser = start();
    await browser.use(shop); await browser.navigate('https://shop.example/');
    await expect(browser.forget({ owner: shop } as never)).rejects.toThrow('nicht bestätigt');
    await expect(browser.forget({ owner: { kind: 'none' }, confirmed: true })).rejects.toThrow('Projekt');
    expect(cleared()).toEqual([]); expect(urls(browser)).toEqual(['https://shop.example/']);
  });
});

describe('the pages of shared cards', () => {
  const ada = team('ada') as TeamBrowserOwner, key = teamCardKey(ada, 'a'), shared = (url: string, cardId = key) => ({ cardId, runId: null, title: 'Suche', url });
  const cleared = () => [...mocked.sessions.values()].filter(own => own.cleared).map(own => own.partition);

  it('have a session of their own, also next to a local card with the same ID', async () => {
    const browser = start();
    await browser.openCard(shop, { cardId: 'a', runId: null, title: 'Lokal', url: 'http://127.0.0.1:5173/' }); await browser.openCard(ada, shared('http://127.0.0.1:5173/'));
    expect(partitions().size).toBe(2); expect([...partitions()].every(name => !name.startsWith('persist:'))).toBe(true);
    expect(browser.state().space.key).toBe('team:w1:shop:ada'); expect(browser.state().tabs.map(tab => tab.card?.id)).toEqual([key]);
    expect((await browser.use(shop)).tabs.map(tab => tab.card?.id)).toEqual(['a']);
  });

  it('close with the access to their project, in the app and in their windows, and leave the rest alone', async () => {
    const browser = start(), closed: string[] = [], frame = (name: string) => () => ({ update: () => undefined, focus: () => undefined, close: () => { closed.push(name); } });
    await browser.openCard(shop, { cardId: 'a', runId: null, title: 'Lokal', url: 'https://shop.example/' }); browser.float('a', frame('local') as never);
    await browser.use(ada); await browser.navigate('https://team.example/');
    await browser.openCard(ada, shared('https://team.example/b', teamCardKey(ada, 'b'))); browser.float(teamCardKey(ada, 'b'), frame('shared') as never);
    await browser.openCard(ada, shared('https://team.example/a')); expect(window.attached).toHaveLength(1);
    const cards = mocked.views.slice(2).map(view => view.partition), marked = browser.mark(key, false).catch(() => null);
    await browser.endCards(owner => owner.kind === 'team' && owner.memberId === 'ada');
    expect(await marked).toBeNull(); expect(closed).toEqual(['shared']); expect(cleared().sort()).toEqual([...cards].sort());
    expect(mocked.views.map(view => view.webContents.destroyed)).toEqual([false, false, true, true]);
    expect(urls(browser)).toEqual(['https://team.example/']); expect(browser.state().url).toBe('https://team.example/'); expect(browser.state().windows).toHaveLength(1);
    expect(() => browser.float(key, frame('late') as never)).toThrow('Öffne zuerst');
    // With access again, the card starts over without the old login.
    await browser.openCard(ada, shared('https://team.example/a')); expect(cards).not.toContain(mocked.views.at(-1)!.partition);
  });

  it('do not load a project only to find that it has none', async () => {
    let browser = start(); await browser.use(ada); await browser.navigate('https://team.example/'); browser.dispose(); mocked.views.length = 0; browser = start();
    await browser.endCards(() => true); expect(mocked.views).toHaveLength(0); await browser.use(ada); expect(urls(browser)).toEqual(['https://team.example/']);
  });
});

describe('what was open before projects were kept apart', () => {
  it('stays complete, is offered in every project and moves nowhere by itself', async () => {
    before('https://mail.example/', 'https://docs.example/');
    mocked.sessions.set(EARLIER, { partition: EARLIER, cookieCount: 3, cleared: 0, guard: null, permission: null, check: null, downloads: 0 });
    const browser = start();
    expect(await browser.use(shop)).toMatchObject({ tabs: [], space: { key: 'project:shop', earlier: { tabs: 2, logins: true, assigned: false, assignable: true }, showsEarlier: false } });
    expect((await browser.use(club)).space.earlier).toMatchObject({ tabs: 2, logins: true });
    expect(mocked.sessions.get(EARLIER)!.cleared).toBe(0);
    expect(existsSync(oldFile())).toBe(true);
  });

  it('can be looked at from a project without mixing it with the tabs of the project', async () => {
    before('https://mail.example/');
    const browser = start();
    await browser.use(shop); await browser.navigate('https://shop.example/');
    const seen = await browser.earlier({ action: 'show' });
    expect(seen).toMatchObject({ space: { key: 'project:shop', showsEarlier: true } });
    expect(seen.tabs.map(tab => tab.url)).toEqual(['https://mail.example/']);
    expect(window.attached.map(view => view.partition)).toEqual([EARLIER]);
    expect((await browser.earlier({ action: 'leave' })).tabs.map(tab => tab.url)).toEqual(['https://shop.example/']);
  });

  it('belongs to one project alone once the person decides, and can be taken back', async () => {
    before('https://mail.example/', 'https://docs.example/');
    let browser = start();
    await browser.use(shop);
    expect(await browser.earlier({ action: 'assign' })).toMatchObject({ space: { showsEarlier: false, earlier: { assigned: true } } });
    expect(urls(browser)).toEqual(['https://mail.example/', 'https://docs.example/']);
    expect(partitions()).toEqual(new Set([EARLIER]));
    expect((await browser.use(club)).space.earlier).toBeNull();
    await browser.navigate('https://club.example/');
    await browser.use(none); await browser.navigate('https://none.example/');
    expect(mocked.views.filter(view => view.partition === EARLIER).flatMap(view => view.webContents.entries)).not.toContain('https://none.example/');

    browser.dispose(); browser = start();
    await browser.use(shop);
    expect(urls(browser)).toEqual(['https://mail.example/', 'https://docs.example/']);
    expect(partitions()).toContain(EARLIER);
    await browser.earlier({ action: 'release' });
    expect(urls(browser)).toEqual([]);
    expect(browser.state().space.earlier).toMatchObject({ tabs: 3, assigned: false });
  });

  it('is not offered as the session of a project that already has its own', async () => {
    before('https://mail.example/');
    const browser = start();
    await browser.use(shop); await browser.navigate('https://shop.example/');
    expect(browser.state().space.earlier).toMatchObject({ assignable: false });
    await expect(browser.earlier({ action: 'assign' })).rejects.toThrow('eigene');
    browser.closeTab(browser.state().activeTabId!);
    mocked.sessions.get(mocked.views.at(-1)!.partition)!.cookieCount = 1;
    await expect(browser.earlier({ action: 'assign' })).rejects.toThrow('eigene');
    expect(urls(browser)).toEqual([]);
  });

  it('is deleted only after a clear yes, and then completely', async () => {
    before('https://mail.example/');
    const browser = start();
    await browser.use(shop);
    await expect(browser.earlier({ action: 'clear' })).rejects.toThrow('bestätig');
    expect(existsSync(oldFile())).toBe(true);
    expect((await browser.earlier({ action: 'clear', confirmed: true })).space.earlier).toBeNull();
    expect(mocked.sessions.get(EARLIER)!.cleared).toBe(1);
    expect(existsSync(oldFile())).toBe(false);
    expect(readFileSync(join(path, 'browser-spaces.json'), 'utf8')).not.toContain('mail.example');
  });

  it('never deletes what a project owns by now', async () => {
    before('https://mail.example/');
    const browser = start();
    await browser.use(shop); await browser.earlier({ action: 'assign' });
    await browser.use(club);
    await expect(browser.earlier({ action: 'clear', confirmed: true })).rejects.toThrow();
    await expect(browser.earlier({ action: 'release' })).rejects.toThrow();
    expect(mocked.sessions.get(EARLIER)!.cleared).toBe(0);
  });

  it('keeps earlier tabs that nobody has opened yet when a new one is added', async () => {
    before('https://mail.example/');
    let browser = start();
    await browser.navigate('https://new.example/'); browser.newTab(); browser.dispose();
    browser = start(); await browser.use(none);
    expect(urls(browser)).toEqual(['https://new.example/', '']);
    browser.dispose(); before('https://mail.example/'); rmSync(join(path, 'browser-spaces.json'));
    browser = start(); browser.newTab(); browser.dispose();
    browser = start(); await browser.use(none);
    expect(urls(browser)).toEqual(['https://mail.example/', '']);
  });

  it('says nothing on a device where nothing was open before', async () => {
    expect((await start().use(shop)).space.earlier).toBeNull();
  });

  it('starts empty and keeps the earlier file when the new one is damaged', async () => {
    before('https://mail.example/');
    let browser = start();
    await browser.use(shop); await browser.navigate('https://shop.example/'); browser.dispose();
    writeFileSync(join(path, 'browser-spaces.json'), '{broken');
    browser = start();
    expect((await browser.use(shop)).space.earlier).toMatchObject({ tabs: 1 });
    expect(urls(browser)).toEqual([]);
  });
});

describe('the preview of a card', () => {
  const run = (cardId: string, runId: string, port: number) => { ports.live.set(cardId, { runId, port }); return { cardId, runId, title: `Karte ${cardId}`, url: `http://127.0.0.1:${port}/` }; };
  const asks = (partition: string, url: string) => { const answer = vi.fn(); mocked.sessions.get(partition)!.guard!({ url }, answer); return !(answer.mock.calls[0]![0] as { cancel: boolean }).cancel; };

  it('has a session of its own that is gone after closing the app', async () => {
    let browser = start();
    await browser.use(shop); await browser.navigate('https://shop.example/');
    await browser.openCard(shop, run('a', 'run-a', 41001)); await browser.openCard(shop, run('b', 'run-b', 41002));
    expect(browser.state().tabs.map(tab => tab.card?.id ?? null)).toEqual([null, 'a', 'b']);
    expect(partitions().size).toBe(3);
    expect([...partitions()].filter(name => !name.startsWith('persist:'))).toHaveLength(2);
    browser.dispose(); browser = start(); await browser.use(shop);
    expect(urls(browser)).toEqual(['https://shop.example/']);
  });

  it('comes to the front in its own project and uses its tab again after a new start on another port', async () => {
    const browser = start();
    await browser.use(club);
    await browser.openCard(shop, run('a', 'run-1', 41001));
    expect(browser.state()).toMatchObject({ space: { key: 'project:shop' }, url: 'http://127.0.0.1:41001/' });
    await browser.openCard(shop, run('a', 'run-2', 41005));
    expect(urls(browser)).toEqual(['http://127.0.0.1:41005/']);
    expect(partitions().size).toBe(1);
  });

  it('never reaches the preview of another card, nor a stranger on its old port', async () => {
    const browser = start();
    await browser.openCard(shop, run('a', 'run-a', 41001)); await browser.openCard(shop, run('b', 'run-b', 41002));
    const a = mocked.views[0]!.partition;
    expect(asks(a, 'http://127.0.0.1:41001/app.js')).toBe(true);
    expect(asks(a, 'http://127.0.0.1:41002/')).toBe(false);
    expect(asks(a, 'ws://localhost:41002/live')).toBe(false);
    expect(asks(a, 'http://127.0.0.1:3000/api')).toBe(true);
    expect(asks(a, 'https://cdn.example/font.woff2')).toBe(true);
    ports.live.delete('a');
    expect(asks(a, 'http://127.0.0.1:41001/')).toBe(false);
    ports.live.set('a', { runId: 'run-later', port: 41001 });
    expect(asks(a, 'http://127.0.0.1:41001/')).toBe(false);
  });

  it('also shows another address in the session of the card, and tells what the card really showed', async () => {
    const browser = start(); ports.visited.mockClear();
    await browser.openCard(shop, { cardId: 'a', runId: null, title: 'Suche', url: 'https://club.example/seite' });
    expect(browser.state().tabs.map(tab => [tab.url, tab.card?.id])).toEqual([['https://club.example/seite', 'a']]);
    const [own] = [...partitions()]; expect(own).toMatch(/^branchloom-card-preview-/u);
    expect(ports.visited.mock.calls).toEqual([['a', 'https://club.example/seite']]);
    ports.live.set('a', { runId: 'run-1', port: 41001 });
    await browser.openCard(shop, { cardId: 'a', runId: 'run-1', title: 'Suche', url: 'http://127.0.0.1:41001/' });
    expect([...partitions()]).toEqual([own]);
    await browser.newTab(); await browser.navigate('https://shop.example/');
    expect(ports.visited).toHaveBeenCalledTimes(2);
    // Another address in between neither locks the card out of its running preview nor keeps the port open after it.
    await browser.openCard(shop, { cardId: 'a', runId: null, title: 'Suche', url: 'https://club.example/seite' });
    expect(asks(own!, 'http://127.0.0.1:41001/')).toBe(true);
    ports.live.delete('a'); expect(asks(own!, 'http://127.0.0.1:41001/')).toBe(false);
    await expect(browser.openCard(shop, { cardId: 'a', runId: 'run-1', title: 'Suche', url: 'https://club.example/' })).rejects.toThrow('läuft nur auf diesem Gerät');
  });

  it('says that the preview has ended instead of a network code', async () => {
    const browser = start();
    await browser.openCard(shop, run('a', 'run-a', 41001));
    ports.live.delete('a');
    (mocked.views[0]!.webContents as unknown as EventEmitter).emit('did-fail-load', {}, -20, 'ERR_BLOCKED_BY_CLIENT', 'http://127.0.0.1:41001/', true);
    expect(browser.state().error).toBe('card-preview-ended');
    await browser.use(club); await browser.navigate('https://club.example/');
    (mocked.views[1]!.webContents as unknown as EventEmitter).emit('did-fail-load', {}, -20, 'ERR_BLOCKED_BY_CLIENT', 'https://club.example/', true);
    expect(browser.state().error).toBe('ERR_BLOCKED_BY_CLIENT');
  });

  it('records a bug only for the project the page belongs to', async () => {
    const browser = start();
    await browser.openCard(shop, run('a', 'run-a', 41001));
    await expect(browser.startBugCapture('club')).rejects.toThrow('anderen Projekt');
    await expect(browser.startBugCapture('shop')).resolves.toBeUndefined();
  });
});
