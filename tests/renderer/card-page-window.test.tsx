// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCardPreview } from '../../src/renderer/components/CardPreviewPane';
import { PageWindow } from '../../src/renderer/PageWindow';
import { LANGUAGE_STORAGE_KEY } from '../../src/renderer/language';
import { shownFailure } from '../../src/renderer/phrase-book';
import { THEME_STORAGE_KEY } from '../../src/renderer/theme';
import { CARD_PREVIEW_ENDED } from '../../src/shared/browser-space';
import type { BrowserState, BrowserTabState } from '../../src/shared/types';

const card = { id: 'card-1', projectId: 'shop', title: 'Kasse prüfen' };
const tab = (change: Partial<BrowserTabState> = {}): BrowserTabState => ({ id: 'tab-1', url: 'http://127.0.0.1:4310/kasse', title: 'Kasse', loading: false, canGoBack: true, canGoForward: false, error: null, card: { id: card.id, title: card.title }, ...change });
const inApp = (): BrowserState => ({ tabs: [tab()], activeTabId: 'tab-1', url: tab().url, title: 'Kasse', loading: false, canGoBack: true, canGoForward: false, error: null, diagnostics: [], space: { key: 'project:shop', showsEarlier: false, earlier: null } });
const nothing = (): BrowserState => ({ ...inApp(), tabs: [], activeTabId: null, url: '' });
const away = (change: Partial<BrowserTabState> = {}): BrowserState => ({ ...nothing(), space: { key: 'project:other', showsEarlier: false, earlier: null }, windows: [tab({ window: true, ...change })] });
let mount: HTMLDivElement, root: ReturnType<typeof createRoot>, browser: BrowserState, emit: (next: BrowserState) => void, drawer: string;
const mark = { cardId: card.id, url: 'http://127.0.0.1:4310/kasse', element: null, width: 800, height: 600, version: null };
const studio = {
  cardPage: vi.fn(async () => ({ next: { source: 'card', url: tab().url }, run: null, canStart: false, home: null })), openCardPage: vi.fn(async (_input: { address: string | null }) => { browser = inApp(); emit(browser); return studio.cardPage(); }),
  browserState: vi.fn(async () => browser), browserSetVisible: vi.fn(async (_visible: boolean) => undefined), browserSetBounds: vi.fn(async () => undefined),
  cardPageWindow: vi.fn(async ({ action }: { action: string }) => { if (action !== 'focus') { browser = action === 'open' ? away() : inApp(); emit(browser); } return browser; }),
  markCardPage: vi.fn(async () => mark), cancelPageMark: vi.fn(async () => undefined),
};
let tell: (next: BrowserTabState) => void, own: BrowserTabState;
const api = { state: vi.fn(async () => own), onState: (callback: typeof tell) => { tell = callback; return () => undefined; }, open: vi.fn(async (_address: string | null) => undefined),
  back: vi.fn(async () => undefined), forward: vi.fn(async () => undefined), reload: vi.fn(async () => undefined), setBounds: vi.fn(async () => undefined), setVisible: vi.fn(async (_visible: boolean) => undefined) };
function Card() {
  const preview = useCardPreview(card, { target: () => ({ running: null, next: null, draft: () => undefined }), onFull: () => undefined });
  return <div>{preview.pane}<aside className="card-drawer" style={{ visibility: drawer as 'visible' }}>{preview.button}</aside></div>;
}
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  for (const call of [...Object.values(studio), ...Object.values(api)]) if ('mockClear' in call) call.mockClear();
  browser = nothing(); own = tab({ window: true }); drawer = 'visible'; localStorage.clear();
  vi.stubGlobal('studio', { ...studio, onBrowserState: (callback: typeof emit) => { emit = callback; return () => undefined; } });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, toJSON: () => ({}) }) as DOMRect);
  document.elementFromPoint = () => mount.querySelector('.card-preview-viewport');
  mount = document.body.appendChild(document.createElement('div')); root = createRoot(mount);
});
const stored = (key: string, value: string) => act(async () => { localStorage.setItem(key, value); window.dispatchEvent(new StorageEvent('storage', { key })); });
afterEach(async () => { await act(async () => root.unmount()); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); document.body.replaceChildren(); delete document.documentElement.dataset.theme; });
const settle = (time = 20) => act(async () => { await vi.advanceTimersByTimeAsync(time); });
const show = async (content: React.ReactNode) => { await act(async () => { root.render(content); }); await settle(); };
const button = (name: string) => [...mount.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent!.trim()) === name);
const click = async (name: string) => { await act(async () => { button(name)!.click(); }); await settle(); };
const text = () => mount.querySelector('.card-preview-pane')?.textContent ?? '';
const push = async (next: BrowserState) => { await act(async () => { browser = next; emit(next); }); await settle(); };
const submit = async (value: string) => {
  const field = mount.querySelector('input')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => { field.form!.requestSubmit(); }); await settle();
};

it('moves the page to its own window and back, and says where it is', async () => {
  await show(<Card />); await click('Vorschau');
  await click('In eigenem Fenster öffnen');
  expect(studio.cardPageWindow.mock.calls).toEqual([[{ cardId: 'card-1', action: 'open' }]]);
  expect(text()).toContain('Diese Seite ist in einem eigenen Fenster offen.'); expect(studio.browserSetVisible.mock.calls.at(-1)).toEqual([false]);
  // Its window has the controls. Two sets of them would only confuse.
  for (const name of ['Zurück', 'Vorwärts', 'Neu laden', 'Öffnen', 'Vergrößern', 'In eigenem Fenster öffnen', 'In der Webvorschau öffnen']) expect(button(name), name).toBeUndefined();
  await click('Fenster zeigen'); expect(studio.cardPageWindow).toHaveBeenLastCalledWith({ cardId: 'card-1', action: 'focus' });
  await click('Hier zeigen'); expect(studio.cardPageWindow).toHaveBeenLastCalledWith({ cardId: 'card-1', action: 'dock' });
  expect(text()).not.toContain('eigenen Fenster'); expect(button('Neu laden')).toBeDefined(); expect(studio.browserSetVisible.mock.calls.at(-1)).toEqual([true]);
  expect(studio.openCardPage).toHaveBeenCalledOnce();
});

it('finds the open window again and opens nothing twice', async () => {
  browser = away();
  await show(<Card />); await click('Vorschau');
  expect(text()).toContain('Diese Seite ist in einem eigenen Fenster offen.'); expect(studio.openCardPage).not.toHaveBeenCalled();
  await click('Vorschau schließen'); expect(studio.cardPageWindow).not.toHaveBeenCalled();
});

it('takes the page back when its window is closed while the card is open', async () => {
  browser = away();
  await show(<Card />); await click('Vorschau');
  await push(nothing());
  expect(studio.openCardPage.mock.calls).toEqual([[{ cardId: 'card-1', address: null }]]); expect(button('Neu laden')).toBeDefined();
});

it('marks a spot in the window from the card', async () => {
  browser = away();
  await show(<Card />); await click('Vorschau'); await click('Stelle markieren');
  expect(studio.markCardPage).toHaveBeenCalledWith({ cardId: 'card-1', whole: false }); expect(mount.querySelector('textarea')).not.toBeNull();
});

it('uncovers the card once the page has left, if it lay over it', async () => {
  drawer = 'hidden';
  await show(<Card />); await click('Vorschau'); await click('In eigenem Fenster öffnen');
  expect(mount.querySelector('.card-preview-pane')).toBeNull();
});

it('reports a window that could not open', async () => {
  studio.cardPageWindow.mockRejectedValueOnce(new Error('Kein Fenster möglich.'));
  await show(<Card />); await click('Vorschau'); await click('In eigenem Fenster öffnen');
  expect(mount.querySelector('[role="alert"]')!.textContent).toBe('Kein Fenster möglich.'); expect(button('Neu laden')).toBeDefined();
});

it('controls its one page inside the window', async () => {
  await show(<PageWindow api={api} />);
  expect(document.title).toBe('Kasse prüfen · Vorschau'); expect(mount.querySelector('input')!.value).toBe(own.url); expect(api.setVisible.mock.calls.at(-1)).toEqual([true]);
  expect(api.setBounds).toHaveBeenLastCalledWith({ x: 0, y: 0, width: 400, height: 300 }); expect(studio.browserSetBounds).not.toHaveBeenCalled(); expect(studio.browserSetVisible).not.toHaveBeenCalled();
  await click('Zurück'); await click('Neu laden'); expect(api.back).toHaveBeenCalledOnce(); expect(api.reload).toHaveBeenCalledOnce(); expect(button('Vorwärts')!.disabled).toBe(true);
  await submit('localhost:4310/konto'); expect(api.open).toHaveBeenLastCalledWith('localhost:4310/konto');
  api.open.mockRejectedValueOnce(new Error("Error invoking remote method 'page-window:open': Error: Diese Adresse gehört zur Vorschau einer anderen Karte."));
  await submit('localhost:4311'); expect(mount.querySelector('[role="alert"]')!.textContent).toBe('Diese Adresse gehört zur Vorschau einer anderen Karte.');
  await act(async () => tell(tab({ window: true, url: 'http://127.0.0.1:4310/konto', canGoForward: true }))); await settle();
  expect(mount.querySelector('input')!.value).toBe('http://127.0.0.1:4310/konto'); expect(button('Vorwärts')!.disabled).toBe(false);
});

it('explains a failed page in the window in plain words and tries again', async () => {
  own = tab({ window: true, error: 'ERR_CONNECTION_REFUSED (-102) loading …' });
  await show(<PageWindow api={api} />);
  expect(text()).toContain('Unter http://127.0.0.1:4310/kasse antwortet gerade nichts.'); expect(api.setVisible).not.toHaveBeenCalledWith(true);
  await click('Erneut versuchen'); expect(api.open).toHaveBeenLastCalledWith(own.url);
  await act(async () => tell(tab({ window: true, error: CARD_PREVIEW_ENDED }))); await settle();
  await click('Erneut versuchen'); expect(api.open).toHaveBeenLastCalledWith(null);
});

it('says in the language of the app why the window refused an address', async () => {
  localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en');
  api.open.mockRejectedValueOnce(new Error("Error invoking remote method 'page-window:open': Error: Bitte eine gültige Webadresse eingeben."));
  await show(<PageWindow api={api} />); await submit('localhost:');
  expect(mount.querySelector('[role="alert"]')!.textContent).toBe(shownFailure('en', 'Bitte eine gültige Webadresse eingeben.'));
  expect(mount.textContent).not.toContain('Webadresse');
});

it('follows the language and the appearance of the app', async () => {
  localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en');
  await show(<PageWindow api={api} />); await stored(THEME_STORAGE_KEY, 'ink');
  expect(button('Reload')).toBeDefined(); expect(document.documentElement.lang).toBe('en');
  expect(document.documentElement.dataset).toMatchObject({ theme: 'dark', palette: 'ink' });
  await stored(LANGUAGE_STORAGE_KEY, 'fr'); await stored(THEME_STORAGE_KEY, 'light');
  expect(button('Recharger')).toBeDefined(); expect(document.documentElement.dataset.theme).toBe('light');
});
