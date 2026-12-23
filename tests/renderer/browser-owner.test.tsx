// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BrowserView } from '../../src/renderer/components/BrowserView';
import { CARD_PREVIEW_ENDED, browserOwnerKey, type BrowserOwner, type BrowserSpaceState } from '../../src/shared/browser-space';
import type { BrowserState } from '../../src/shared/types';

const shop: BrowserOwner = { kind: 'project', projectId: 'shop' }, club: BrowserOwner = { kind: 'project', projectId: 'club' };
const earlier = { tabs: 2, logins: true, assigned: false, assignable: true };
const tab = (id: string, change: object = {}) => ({ id, url: `https://${id}.example/`, title: id, loading: false, canGoBack: false, canGoForward: false, error: null, ...change });
const state = (owner: BrowserOwner, space: Partial<BrowserSpaceState> = {}, change: Partial<BrowserState> = {}): BrowserState => ({ tabs: [], activeTabId: null, url: '', title: '', loading: false, canGoBack: false, canGoForward: false,
  error: null, diagnostics: [], space: { key: browserOwnerKey(owner), showsEarlier: false, earlier: null, ...space }, ...change });
let mount: HTMLDivElement, root: ReturnType<typeof createRoot>, emit: (next: BrowserState) => void, current: BrowserState;
const api = { browserUse: vi.fn(), browserEarlier: vi.fn(), browserForget: vi.fn(), browserSetVisible: vi.fn(async (_visible: boolean) => undefined), browserSetBounds: vi.fn(async () => undefined), browserNavigate: vi.fn(), cardPageWindow: vi.fn() };
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  for (const call of Object.values(api)) call.mockClear();
  api.browserUse.mockImplementation(async (owner: BrowserOwner) => current = state(owner));
  api.browserEarlier.mockImplementation(async () => current);
  api.browserForget.mockImplementation(async ({ owner }: { owner: BrowserOwner }) => current = state(owner));
  vi.stubGlobal('studio', { ...api, browserState: async () => current, onBrowserState: (callback: typeof emit) => { emit = callback; return () => undefined; }, discardBugCapture: async () => undefined });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, width: 400, height: 300 } as DOMRect);
  document.elementFromPoint = () => null;
  mount = document.body.appendChild(document.createElement('div')); root = createRoot(mount);
});
afterEach(async () => { await act(async () => root.unmount()); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren(); });
const render = (owner: BrowserOwner | null) => act(async () => { root.render(<BrowserView active owner={owner} />); });
const push = (next: BrowserState) => act(async () => { current = next; emit(next); });
const button = (name: string) => [...mount.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name);
const click = (name: string) => act(async () => { button(name)!.click(); });
const text = () => mount.textContent ?? '';

it('opens the browser of this project and never shows the tabs of another one', async () => {
  await render(shop);
  expect(api.browserUse).toHaveBeenCalledWith(shop);
  await push(state(shop, {}, { tabs: [tab('mail')], activeTabId: 'mail', url: 'https://mail.example/' }));
  expect(text()).toContain('mail');
  let finish = (_: BrowserState) => {};
  api.browserUse.mockImplementationOnce(() => new Promise<BrowserState>(resolve => { finish = resolve; }));
  await render(club);
  expect(text()).not.toContain('mail');
  expect(mount.querySelector<HTMLInputElement>('#browser-url')!.value).toBe('');
  expect(button('Neuer Tab')!.disabled).toBe(true);
  expect(api.browserSetVisible).toHaveBeenLastCalledWith(false);
  await push(state(shop, {}, { tabs: [tab('late')] }));
  expect(text()).not.toContain('late');
  await act(async () => finish(state(club)));
  expect(button('Neuer Tab')!.disabled).toBe(false);
  expect(api.browserSetVisible).toHaveBeenLastCalledWith(true);
});

it('waits while the team identity is not known yet', async () => {
  await render(null);
  expect(api.browserUse).not.toHaveBeenCalled();
  expect(button('Neuer Tab')!.disabled).toBe(true);
  expect(api.browserSetVisible).not.toHaveBeenCalledWith(true);
});

it('says in one sentence that earlier tabs belong to no known project and lets the person decide', async () => {
  api.browserUse.mockImplementation(async (owner: BrowserOwner) => current = state(owner, { earlier }));
  await render(shop);
  const box = mount.querySelector<HTMLDetailsElement>('.browser-earlier')!;
  expect(box.open).toBe(true);
  expect(box.textContent).toContain('Frühere Tabs ohne Projekt · 2');
  expect(box.textContent).toContain('Zu welchem Projekt sie gehören, ist nicht gespeichert.');
  await click('Ansehen'); expect(api.browserEarlier).toHaveBeenLastCalledWith({ action: 'show' });
  await click('Diesem Projekt zuordnen'); expect(api.browserEarlier).toHaveBeenLastCalledWith({ action: 'assign' });
});

it('deletes earlier tabs and logins only after a second, clear click', async () => {
  api.browserUse.mockImplementation(async (owner: BrowserOwner) => current = state(owner, { earlier }));
  await render(shop);
  await click('Löschen');
  expect(api.browserEarlier).not.toHaveBeenCalled();
  expect(text()).toContain('Diese Tabs und ihre Anmeldungen endgültig löschen?');
  await click('Abbrechen');
  expect(button('Endgültig löschen')).toBeUndefined();
  await click('Löschen'); await click('Endgültig löschen');
  expect(api.browserEarlier).toHaveBeenCalledWith({ action: 'clear', confirmed: true });
});

it('explains why assigning is not possible for a project with its own tabs', async () => {
  api.browserUse.mockImplementation(async (owner: BrowserOwner) => current = state(owner, { earlier: { ...earlier, assignable: false } }, { tabs: [tab('own')], activeTabId: 'own', url: 'https://own.example/' }));
  await render(shop);
  expect(mount.querySelector<HTMLDetailsElement>('.browser-earlier')!.open).toBe(false);
  expect(button('Diesem Projekt zuordnen')).toBeUndefined();
  expect(text()).toContain('Dieses Projekt hat schon eigene Tabs oder Anmeldungen.');
});

it('marks the earlier tabs while they are shown and leads back', async () => {
  await render(shop);
  await push(state(shop, { earlier, showsEarlier: true }, { tabs: [tab('old')], activeTabId: 'old', url: 'https://old.example/' }));
  expect(text()).toContain('Du siehst frühere Tabs ohne Projekt.');
  await click('Zurück zum Projekt');
  expect(api.browserEarlier).toHaveBeenLastCalledWith({ action: 'leave' });
});

it('can take an assignment back', async () => {
  await render(shop);
  await push(state(shop, { earlier: { ...earlier, assigned: true, assignable: false } }, { tabs: [tab('old')], activeTabId: 'old', url: 'https://old.example/' }));
  expect(text()).toContain('Nur dieses Projekt nutzt die früheren Tabs und Anmeldungen.');
  await click('Zuordnung aufheben');
  expect(api.browserEarlier).toHaveBeenLastCalledWith({ action: 'release' });
});

it('names the card of a preview, its separate session and a preview that has ended', async () => {
  await render(shop);
  const open = { tabs: [tab('a', { card: { id: 'a', title: 'Suche' }, title: 'Shop' })], activeTabId: 'a', url: 'http://127.0.0.1:41001/' };
  await push(state(shop, {}, open));
  expect(mount.querySelector('.browser-tab-select')!.textContent).toContain('Suche');
  expect(text()).toContain('Vorschau der Karte „Suche“ mit eigener Sitzung. Anmeldungen darin enden mit Branchloom.');
  await push(state(shop, {}, { ...open, error: CARD_PREVIEW_ENDED }));
  expect(mount.querySelector('[role=alert]')!.textContent).toBe('Unter dieser Adresse läuft die Vorschau dieser Karte nicht. Öffne sie an der Karte neu.');
});

it('removes the browser data of the open project only after a clear question', async () => {
  current = state(shop, {}, { tabs: [tab('cart')], activeTabId: 'cart', url: 'https://cart.example/' });
  api.browserUse.mockImplementationOnce(async () => current);
  await render(shop);
  await click('Browserdaten dieses Projekts löschen');
  expect(api.browserForget).not.toHaveBeenCalled();
  expect(text()).toContain('Karten und Dateien bleiben'); expect(document.activeElement).toBe(button('Abbrechen'));
  // The page must not hide the question.
  await click('Abbrechen');
  expect(button('Endgültig löschen')).toBeUndefined(); expect(document.activeElement).toBe(button('Browserdaten dieses Projekts löschen'));
  await click('Browserdaten dieses Projekts löschen'); await click('Endgültig löschen');
  expect(api.browserForget.mock.calls).toEqual([[{ owner: shop, confirmed: true }]]);
  expect(text()).toContain('Die Browserdaten dieses Projekts sind gelöscht.'); expect(text()).not.toContain('cart');
});

it('offers no removal without a project or while the earlier tabs are shown, and drops the question with the project', async () => {
  await render({ kind: 'none' }); expect(button('Browserdaten dieses Projekts löschen')).toBeUndefined();
  await render(shop); await click('Browserdaten dieses Projekts löschen'); await render(club);
  expect(button('Endgültig löschen')).toBeUndefined();
  await push(state(club, { showsEarlier: true, earlier })); expect(button('Browserdaten dieses Projekts löschen')).toBeUndefined();
});

it('says when the page of a tab is in its own window and leaves the place empty', async () => {
  await render(shop);
  const card = { id: 'card-1', title: 'Suche' }, there = tab('suche', { card, window: true }), url = there.url;
  const away = state(shop, {}, { tabs: [there, tab('mail')], activeTabId: 'suche', url, windows: [there] });
  await push(away);
  expect(text()).toContain('Diese Seite ist in einem eigenen Fenster offen.'); expect(api.browserSetVisible).toHaveBeenLastCalledWith(false);
  for (const name of ['Screenshot in Zwischenablage kopieren', 'Im Standardbrowser öffnen']) expect(button(name)!.disabled, name).toBe(true);
  api.cardPageWindow.mockResolvedValueOnce(away); await click('Fenster zeigen'); expect(api.cardPageWindow).toHaveBeenLastCalledWith({ cardId: 'card-1', action: 'focus' });
  api.cardPageWindow.mockResolvedValueOnce(state(shop, {}, { tabs: [tab('suche', { card })], activeTabId: 'suche', url })); await click('Hier zeigen');
  expect(api.cardPageWindow).toHaveBeenLastCalledWith({ cardId: 'card-1', action: 'dock' });
  expect(text()).not.toContain('eigenen Fenster'); expect(api.browserSetVisible).toHaveBeenLastCalledWith(true);
});

it('explains a page that does not answer in plain words', async () => {
  await render(shop);
  await push(state(shop, {}, { tabs: [tab('a', { url: 'http://localhost:3000/' })], activeTabId: 'a', url: 'http://localhost:3000/', error: 'ERR_CONNECTION_REFUSED (-102) loading http://localhost:3000/' }));
  expect(mount.querySelector('[role="alert"]')!.textContent).toBe('Unter http://localhost:3000/ antwortet gerade nichts. Prüfe, ob der Server läuft.');
});
