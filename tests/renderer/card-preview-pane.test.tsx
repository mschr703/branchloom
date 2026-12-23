// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCardPreview } from '../../src/renderer/components/CardPreviewPane';
import type { CardPageState } from '../../src/shared/card-page';
import type { BrowserState } from '../../src/shared/types';

const first = { id: 'card-1', projectId: 'shop', title: 'Kasse prüfen' }, second = { id: 'card-2', projectId: 'shop', title: 'Suche' };
const run = (change: object = {}) => ({ id: 'run-1', cardId: 'card-1', state: 'ready', managed: true, url: 'http://127.0.0.1:4310/', error: null, ...change }) as unknown as NonNullable<CardPageState['run']>;
const page = (change: Partial<CardPageState> = {}): CardPageState => ({ next: { source: 'none', url: null }, run: null, canStart: false, home: null, ...change });
const shown = (url: string, card = first, change: Partial<BrowserState> = {}): BrowserState => {
  const tab = { id: `tab-${card.id}`, url, title: 'Seite', loading: false, canGoBack: true, canGoForward: false, error: change.error ?? null, card: { id: card.id, title: card.title } };
  return { tabs: [tab], activeTabId: tab.id, url, title: 'Seite', loading: false, canGoBack: true, canGoForward: false, error: null, diagnostics: [], space: { key: `project:${card.projectId}`, showsEarlier: false, earlier: null }, ...change };
};
const nothing: BrowserState = { ...shown(''), tabs: [], activeTabId: null, canGoBack: false };
let mount: HTMLDivElement, root: ReturnType<typeof createRoot>, emit: (next: BrowserState) => void, browser: BrowserState, current: CardPageState, closed: () => void;
const api = {
  cardPage: vi.fn(async (_id: string) => current), openCardPage: vi.fn(async (_input: { cardId: string; address: string | null }) => current), setProjectStartPage: vi.fn(async (input: { address: string | null }) => input.address),
  browserState: vi.fn(async () => browser), browserBack: vi.fn(async () => browser), browserForward: vi.fn(async () => browser), browserReload: vi.fn(async () => browser),
  browserSetVisible: vi.fn(async (_visible: boolean) => undefined), browserSetBounds: vi.fn(async () => undefined),
  devEnvironmentProfile: vi.fn(async () => ({ fingerprint: 'print', executable: 'npm', args: ['run', 'dev'] })), startCardDevEnvironment: vi.fn(async (_input: object) => run({ state: 'starting' })),
};
function Card({ card }: { card: typeof first }) {
  const preview = useCardPreview(card);
  return <div>{preview.pane}<aside data-beside={preview.open}>{preview.button}</aside></div>;
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  for (const call of Object.values(api)) call.mockClear();
  browser = nothing; current = page();
  api.openCardPage.mockImplementation(async ({ cardId, address }) => {
    const url = address ?? current.next.url;
    if (url) { browser = shown(url, cardId === first.id ? first : second); emit(browser); }
    return current;
  });
  vi.stubGlobal('studio', { ...api, onBrowserState: (callback: typeof emit) => { emit = callback; return () => closed?.(); } });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, toJSON: () => ({}) }) as DOMRect);
  document.elementFromPoint = () => mount.querySelector('.card-preview-viewport');
  mount = document.body.appendChild(document.createElement('div')); root = createRoot(mount);
});
afterEach(async () => { await act(async () => root.unmount()); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); document.body.replaceChildren(); });
const settle = (time = 20) => act(async () => { await vi.advanceTimersByTimeAsync(time); });
const render = async (card = first) => { await act(async () => { root.render(<Card card={card} />); }); await settle(); };
const push = async (next: BrowserState) => { await act(async () => { browser = next; emit(next); }); await settle(); };
const button = (name: string) => [...mount.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent!.trim()) === name);
const click = async (name: string) => { await act(async () => { button(name)!.click(); }); await settle(); };
const pane = () => mount.querySelector<HTMLElement>('.card-preview-pane'), text = () => pane()?.textContent ?? '', field = () => pane()!.querySelector('input')!;
const type = async (value: string) => {
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value); field().dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => { field().form!.requestSubmit(); }); await settle();
};
const visible = () => api.browserSetVisible.mock.calls.at(-1)?.[0] ?? false;

it('opens nothing by itself and shows the page of the card next to it on request', async () => {
  current = page({ next: { source: 'preview', url: 'http://127.0.0.1:4310/' }, run: run() });
  await render();
  expect(pane()).toBeNull();
  expect(api.cardPage).not.toHaveBeenCalled(); expect(api.openCardPage).not.toHaveBeenCalled(); expect(visible()).toBe(false);
  await click('Vorschau');
  expect(api.openCardPage.mock.calls).toEqual([[{ cardId: 'card-1', address: null }]]);
  expect(pane()!.getAttribute('aria-label')).toBe('Vorschau der Karte „Kasse prüfen“');
  expect(mount.querySelector('aside')!.dataset.beside).toBe('true');
  expect(button('Vorschau')!.getAttribute('aria-pressed')).toBe('true');
  expect(field().value).toBe('http://127.0.0.1:4310/'); expect(visible()).toBe(true);
  expect(text()).toContain('Laufende Vorschau dieser Karte');
  // A narrow window hides the card behind the page, so the keyboard moves along.
  expect(document.activeElement).toBe(pane());
  await click('Zurück'); expect(api.browserBack).toHaveBeenCalledOnce();
  await click('Neu laden'); expect(api.browserReload).toHaveBeenCalledOnce();
  expect(button('Vorwärts')!.disabled).toBe(true);
  await click('Vorschau schließen');
  expect(pane()).toBeNull(); expect(visible()).toBe(false); expect(document.activeElement).toBe(button('Vorschau'));
});

it('keeps the open page when the preview is shown again, unless it has ended', async () => {
  browser = shown('http://127.0.0.1:4310/warenkorb');
  current = page({ next: { source: 'card', url: 'http://127.0.0.1:4310/warenkorb' }, run: run() });
  await render(); await click('Vorschau');
  expect(api.openCardPage).not.toHaveBeenCalled(); expect(visible()).toBe(true);
  await click('Vorschau');
  browser = shown('http://127.0.0.1:4310/warenkorb', first, { error: 'card-preview-ended' });
  await click('Vorschau');
  expect(api.openCardPage).toHaveBeenCalledOnce();
});

it('never shows the page of another card or project', async () => {
  browser = shown('http://127.0.0.1:4999/', second);
  await render(); await click('Vorschau');
  expect(visible()).toBe(false); expect(field().value).toBe(''); expect(text()).not.toContain('4999');
  await push({ ...shown('http://127.0.0.1:4310/'), space: { key: 'project:club', showsEarlier: false, earlier: null } });
  expect(visible()).toBe(false); expect(field().value).toBe('');
  await push(shown('http://127.0.0.1:4310/'));
  expect(visible()).toBe(true);
});

it('asks for an address when there is none, and says why a wrong one is refused', async () => {
  await render(); await click('Vorschau');
  expect(text()).toContain('Was soll neben der Karte stehen?'); expect(text()).toContain('keine Weboberfläche'); expect(text()).not.toContain('starten');
  expect(document.activeElement).toBe(field()); expect(visible()).toBe(false);
  expect(button('In der Webvorschau öffnen')).toBeUndefined();
  await type('localhost:5173');
  expect(api.openCardPage).toHaveBeenLastCalledWith({ cardId: 'card-1', address: 'localhost:5173' });
  expect(visible()).toBe(true); expect(text()).not.toContain('Was soll neben');
  api.openCardPage.mockRejectedValueOnce(new Error("Error invoking remote method 'openCardPage': Error: Diese Adresse gehört zur Vorschau einer anderen Karte."));
  await type('localhost:4999');
  expect(pane()!.querySelector('[role=alert]')!.textContent).toBe('Diese Adresse gehört zur Vorschau einer anderen Karte.');
});

it('starts the preview of the card after showing its command, and opens it once it answers', async () => {
  current = page({ canStart: true });
  await render(); await click('Vorschau');
  expect(pane()!.querySelector('code')!.textContent).toBe('npm run dev'); expect(api.startCardDevEnvironment).not.toHaveBeenCalled();
  button('Vorschau dieser Karte starten')!.focus();
  await click('Vorschau dieser Karte starten');
  expect(api.startCardDevEnvironment.mock.calls).toEqual([[{ cardId: 'card-1', expectedProfileFingerprint: 'print' }]]);
  expect(text()).toContain('Die Vorschau startet');
  expect(document.activeElement).toBe(pane());
  current = page({ canStart: true, run: run({ state: 'starting' }) }); await settle(1300);
  expect(api.openCardPage).not.toHaveBeenCalled();
  current = page({ canStart: true, run: run(), next: { source: 'card', url: 'https://example.com/' } }); await settle(1300);
  expect(api.openCardPage.mock.calls).toEqual([[{ cardId: 'card-1', address: 'http://127.0.0.1:4310/' }]]);
  expect(visible()).toBe(true); expect(text()).not.toContain('Die Vorschau startet');
});

it('says that a start failed and stops asking', async () => {
  current = page({ canStart: true });
  await render(); await click('Vorschau'); await click('Vorschau dieser Karte starten');
  current = page({ canStart: true, run: run({ state: 'failed', managed: false }) }); await settle(1300);
  expect(pane()!.querySelector('[role=alert]')!.textContent).toContain('Die Vorschau ist nicht gestartet.');
  const asked = api.cardPage.mock.calls.length; await settle(5000);
  expect(api.cardPage.mock.calls.length).toBe(asked); expect(api.openCardPage).not.toHaveBeenCalled();
  expect(button('Vorschau dieser Karte starten')!.disabled).toBe(false);
});

it('waits for a slow start instead of judging the run before it', async () => {
  current = page({ canStart: true, run: run({ id: 'run-0', state: 'failed', managed: false }) });
  let started = (_value: ReturnType<typeof run>) => undefined as void;
  api.startCardDevEnvironment.mockImplementationOnce(() => new Promise(resolve => { started = resolve; }));
  await render(); await click('Vorschau'); await click('Vorschau dieser Karte starten'); await settle(4000);
  expect(text()).toContain('Die Vorschau startet'); expect(pane()!.querySelector('[role=alert]')).toBeNull();
  current = page({ canStart: true, run: run() });
  await act(async () => { started(run({ state: 'starting' })); }); await settle(1300);
  expect(api.openCardPage).toHaveBeenCalledOnce();
  // A refused start ends the waiting at once.
  await click('Vorschau'); browser = nothing; current = page({ canStart: true }); api.startCardDevEnvironment.mockRejectedValueOnce(new Error('Git-Worktree fehlt.'));
  await click('Vorschau'); await click('Vorschau dieser Karte starten');
  expect(pane()!.querySelector('[role=alert]')!.textContent).toBe('Git-Worktree fehlt.'); expect(text()).not.toContain('Die Vorschau startet');
});

it('explains a page that does not answer in the place of the page', async () => {
  current = page({ next: { source: 'project', url: 'http://localhost:3000/' }, home: 'http://localhost:3000/' });
  await render(); await click('Vorschau');
  await push(shown('http://localhost:3000/', first, { error: 'ERR_CONNECTION_REFUSED' }));
  expect(visible()).toBe(false);
  expect(text()).toContain('Unter http://localhost:3000/ antwortet gerade nichts.'); expect(text()).not.toContain('ERR_');
  await click('Erneut versuchen'); expect(api.openCardPage).toHaveBeenLastCalledWith({ cardId: 'card-1', address: 'http://localhost:3000/' });
  await push(shown('http://localhost:3000/', first, { error: 'ERR_CERT_AUTHORITY_INVALID' }));
  expect(text()).toContain('Die Seite ließ sich nicht öffnen (ERR_CERT_AUTHORITY_INVALID).');
  await push(shown('http://127.0.0.1:4310/', first, { error: 'card-preview-ended' }));
  expect(text()).toContain('Unter dieser Adresse läuft die Vorschau dieser Karte nicht.');
});

it('remembers a start page for the project, but never the changing port of a card', async () => {
  current = page({ next: { source: 'card', url: 'https://example.com/shop' } });
  await render(); await click('Vorschau'); await click('Diese Seite als Startseite merken');
  expect(api.setProjectStartPage.mock.calls).toEqual([[{ projectId: 'shop', address: 'https://example.com/shop' }]]);
  expect(button('Diese Seite als Startseite merken')).toBeUndefined();
  await click('Startseite entfernen');
  expect(api.setProjectStartPage).toHaveBeenLastCalledWith({ projectId: 'shop', address: null });
  current = page({ next: { source: 'preview', url: 'http://127.0.0.1:4310/' }, run: run() });
  await click('Vorschau'); await push(nothing); await click('Vorschau');
  expect(button('Diese Seite als Startseite merken')).toBeUndefined();
});

it('closes with the card it belongs to and ignores answers that come too late', async () => {
  let answer = (_value: CardPageState) => undefined as void;
  api.cardPage.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  await render(); await click('Vorschau'); expect(pane()).not.toBeNull();
  await render(second);
  expect(pane()).toBeNull(); expect(visible()).toBe(false);
  await act(async () => { answer(page({ next: { source: 'preview', url: 'http://127.0.0.1:4310/' }, run: run() })); }); await settle();
  expect(api.openCardPage).not.toHaveBeenCalled(); expect(pane()).toBeNull();
});

it('enlarges, and Escape leads back step by step without closing the card', async () => {
  const outside = vi.fn();
  document.body.addEventListener('keydown', outside, { once: true });
  browser = shown('https://example.com/'); await render(); await click('Vorschau');
  await click('Vergrößern');
  expect(pane()!.classList.contains('enlarged')).toBe(true);
  const escape = () => act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  await escape(); expect(pane()!.classList.contains('enlarged')).toBe(false);
  await escape(); expect(pane()).toBeNull();
  expect(outside).not.toHaveBeenCalled(); expect(document.activeElement).toBe(button('Vorschau'));
});
