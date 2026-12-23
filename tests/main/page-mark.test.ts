// @vitest-environment jsdom
import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PagePicker, markCardPage } from '../../src/main/page-mark';

/** The page itself is jsdom, the script is the real one. Clicks arrive the way Electron reports them. */
class Page extends EventEmitter {
  gone = false; zoom = 1;
  isDestroyed() { return this.gone; }
  getZoomFactor() { return this.zoom; }
  executeJavaScriptInIsolatedWorld = vi.fn(async (_world: number, [{ code }]: Array<{ code: string }>) => (0, eval)(code) as unknown);
  mouse(type: string, x: number, y: number, button = 'left') { const event = { preventDefault: vi.fn() }; this.emit('before-mouse-event', event, { type, x, y, button }); return event.preventDefault.mock.calls.length > 0; }
  key(key: string) { const event = { preventDefault: vi.fn() }; this.emit('before-input-event', event, { type: 'keyDown', key }); return event.preventDefault.mock.calls.length > 0; }
}
let page: Page, picker: PagePicker, at: (x: number, y: number) => Element | null;
const pick = () => picker.pick(page as never);
const settle = () => new Promise(done => setTimeout(done, 0));
const outline = () => document.documentElement.querySelectorAll('branchloom-mark').length;
// Missing in jsdom.
vi.stubGlobal('CSS', { escape: (value: string) => value });
Object.defineProperty(HTMLElement.prototype, 'innerText', { configurable: true, get(this: HTMLElement) { return this.textContent; } });
beforeEach(() => {
  document.body.innerHTML = `<main id="shop"><button>Zurück</button><button class="buy">  Jetzt
    kaufen </button><label>Kennwort <input type="password" value="geheim"></label><label>Name <input value="Ada Privat"></label><textarea aria-label="Notiz">privater Text</textarea><label>Nachricht <textarea id="wrapped">privater Text</textarea></label><p>${'lang '.repeat(80)}</p><img alt="Logo"></main>`;
  document.documentElement.querySelectorAll('branchloom-mark').forEach(item => item.remove());
  at = () => document.querySelector('.buy'); document.elementFromPoint = (x, y) => at(x, y);
  page = new Page(); picker = new PagePicker();
});

describe('marking a spot on a page', () => {
  it('takes the clicked element and keeps the click away from the page', async () => {
    const picked = pick(); await settle();
    expect(page.mouse('mouseMove', 5, 5)).toBe(false);
    expect(page.mouse('mouseDown', 40, 60)).toBe(true); expect(page.mouse('mouseUp', 40, 60)).toBe(true);
    expect(await picked).toEqual({ element: { kind: 'button', name: 'Jetzt kaufen', selector: 'main#shop > button:nth-of-type(2)' }, width: innerWidth, height: innerHeight });
    expect(document.querySelector('main#shop > button:nth-of-type(2)')!.className).toBe('buy');
    // The spot stays outlined until the note is done, and clicks reach the page again.
    expect(outline()).toBe(1); expect(page.mouse('mouseDown', 1, 1)).toBe(false); expect(page.listenerCount('before-mouse-event')).toBe(0);
    picker.clear(); await settle(); expect(outline()).toBe(0);
  });

  it('names a field by its label and never reads what was typed into it', async () => {
    for (const [selector, name] of [['input[type=password]', 'Kennwort'], ['input:not([type])', 'Name'], ['textarea', 'Notiz'], ['#wrapped', 'Nachricht'], ['img', 'Logo']] as const) {
      at = () => document.querySelector(selector);
      const picked = pick(); await settle(); page.mouse('mouseUp', 1, 1);
      const spot = await picked;
      expect(spot!.element!.name).toBe(name); expect(JSON.stringify(spot)).not.toMatch(/geheim|Privat|privater/u);
    }
    at = () => document.querySelector('p');
    const picked = pick(); await settle(); page.mouse('mouseUp', 1, 1);
    expect((await picked)!.element!.name.length).toBe(80);
  });

  it('counts in page pixels when the page is zoomed', async () => {
    page.zoom = 2; const asked = vi.fn(() => document.querySelector('.buy')); at = asked as never;
    const picked = pick(); await settle(); asked.mockClear(); page.mouse('mouseUp', 40, 60); await picked;
    expect(asked).toHaveBeenCalledWith(20, 30);
  });

  it('keeps waiting for a left click on an element', async () => {
    let done = false; const picked = pick().then(spot => { done = true; return spot; }); await settle();
    expect(page.mouse('mouseUp', 1, 1, 'right')).toBe(true); expect(page.mouse('contextMenu', 1, 1, 'right')).toBe(true);
    at = () => null; page.mouse('mouseUp', 1, 1); await settle(); expect(done).toBe(false);
    at = () => document.querySelector('img'); page.mouse('mouseUp', 1, 1); expect((await picked)!.element!.name).toBe('Logo');
  });

  it.each([['Escape', () => page.key('Escape')], ['another page', () => page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })], ['the end of the page', () => page.emit('destroyed')], ['the app', () => picker.clear()], ['a new mark', () => { void pick(); }]])('ends without a mark by %s', async (_name, end) => {
    const picked = pick(); await settle(); end();
    expect(await picked).toBeNull();
    picker.clear(); await settle(); expect(outline()).toBe(0); expect(page.listenerCount('before-mouse-event')).toBe(0); expect(page.mouse('mouseDown', 1, 1)).toBe(false);
  });

  it('stays when only a frame inside the page moves on, and lets other keys through', async () => {
    const picked = pick(); await settle();
    page.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false }); expect(page.key('a')).toBe(false);
    page.mouse('mouseUp', 1, 1); expect(await picked).not.toBeNull();
  });

  it('reports a spot that cannot be read', async () => {
    const picked = pick(); await settle(); at = () => { throw new Error('broken page'); };
    page.mouse('mouseUp', 1, 1); await expect(picked).rejects.toThrow('broken page'); expect(page.listenerCount('before-mouse-event')).toBe(0);
  });

  it('reports a page that does not let itself be marked', async () => {
    page.executeJavaScriptInIsolatedWorld.mockRejectedValueOnce(new Error('Script failed'));
    await expect(pick()).rejects.toThrow('nicht markieren'); expect(page.listenerCount('before-mouse-event')).toBe(0);
  });
});

describe('what goes along with a mark', () => {
  const spot = { element: { kind: 'button', name: 'Kaufen', selector: 'button' }, width: 800, height: 600 };
  const run = { id: 'run-1', state: 'ready', managed: true, url: 'http://127.0.0.1:41001/', branch: 'card/kasse', worktreePath: '/work/kasse' };
  const card = { id: 'a', projectId: 'p' };
  const parts = (change: object = {}) => ({ card: () => card, worktree: () => '/work/kasse', run: () => run, point: vi.fn(async () => ({ head: 'a'.repeat(40), dirty: true })), browser: { mark: vi.fn(async () => ({ spot, url: 'http://127.0.0.1:41001/kasse?token=geheim#x=1' })) }, ...change }) as never;

  it('is the page without query, the window and the exact version of the preview', async () => {
    expect(await markCardPage(parts(), { cardId: 'a', whole: false })).toEqual({ cardId: 'a', url: 'http://127.0.0.1:41001/kasse', element: spot.element, width: 800, height: 600, version: { branch: 'card/kasse', head: 'a'.repeat(40), dirty: true } });
  });

  it.each([['another address', { browser: { mark: async () => ({ spot, url: 'https://example.com/' }) } }], ['a stopped preview', { run: () => ({ ...run, state: 'stopped' }) }], ['no preview', { run: () => null }], ['another folder by now', { worktree: () => '/work/else' }], ['a version that cannot be read', { point: async () => ({ head: null, dirty: null }) }]])('claims no version for %s', async (_name, change) => {
    expect((await markCardPage(parts(change), { cardId: 'a', whole: true }))!.version).toBeNull();
  });

  it('is nothing after a cancelled mark', async () => {
    const point = vi.fn();
    expect(await markCardPage(parts({ point, browser: { mark: async () => null } }), { cardId: 'a', whole: false })).toBeNull();
    expect(point).not.toHaveBeenCalled();
  });
});
