import type { WebContents } from 'electron';
import type { CardDevEnvironment } from '../shared/dev-environment';
import type { MarkedElement, PageMark, PageMarkInput } from '../shared/page-mark';
import { pageAddress } from './card-page';
import { ELEMENT_NAMES, ELEMENT_PATH } from './page-element';

const WORLD = 1023;
export interface PickedSpot { element: MarkedElement | null; width: number; height: number }

/** Outlines what lies under the pointer. The page can neither click it nor reach this script. */
const START = `(() => {
  globalThis.__branchloomMark?.stop();
  const frame = document.createElement('branchloom-mark');
  Object.assign(frame.style, { position: 'fixed', zIndex: '2147483647', pointerEvents: 'none', display: 'none', boxSizing: 'border-box', border: '2px solid #2f6fed', borderRadius: '4px', background: '#2f6fed22' });
  document.documentElement.append(frame);
  let target = null;
  const draw = () => { const box = target?.isConnected ? target.getBoundingClientRect() : null;
    Object.assign(frame.style, box ? { display: 'block', left: box.x - 3 + 'px', top: box.y - 3 + 'px', width: box.width + 6 + 'px', height: box.height + 6 + 'px' } : { display: 'none' }); };
  const follow = (event) => { target = document.elementFromPoint(event.clientX, event.clientY); draw(); };
  addEventListener('mousemove', follow, true); addEventListener('scroll', draw, true); addEventListener('resize', draw);
  globalThis.__branchloomMark = {
    keep: (element) => { removeEventListener('mousemove', follow, true); target = element; draw(); },
    stop: () => { removeEventListener('mousemove', follow, true); removeEventListener('scroll', draw, true); removeEventListener('resize', draw); frame.remove(); delete globalThis.__branchloomMark; },
  };
})()`;
const STOP = 'globalThis.__branchloomMark?.stop()';
const take = (x: number, y: number): string => `(() => {${ELEMENT_NAMES}${ELEMENT_PATH}
  const element = document.elementFromPoint(${x}, ${y});
  if (!element) return null;
  globalThis.__branchloomMark?.keep(element);
  return { element: { kind: short(kind(element), 40), name: name(element), selector: pathOf(element).slice(0, 400) }, width: innerWidth, height: innerHeight };
})()`;
const SIZE = '({ element: null, width: innerWidth, height: innerHeight })';

/** One spot at a time. While it waits, clicks go to the mark and never to the page. */
export class PagePicker {
  private contents: WebContents | null = null;
  private end: ((spot: PickedSpot | null) => void) | null = null;

  async pick(contents: WebContents): Promise<PickedSpot | null> {
    this.clear();
    this.contents = contents;
    let busy = false;
    const spot = new Promise<PickedSpot | null>((done, fail) => {
      const mouse = (event: Electron.Event, { type, button, x, y }: Electron.MouseInputEvent) => {
        if (type !== 'mouseDown' && type !== 'mouseUp' && type !== 'contextMenu') return;
        event.preventDefault();
        if (type !== 'mouseUp' || button !== 'left' || busy) return;
        busy = true;
        const zoom = contents.getZoomFactor();
        this.ask<PickedSpot | null>(contents, take(Math.floor(x / zoom), Math.floor(y / zoom))).then(found => { busy = false; if (found) finish(found); }, reason => { fail(reason as Error); finish(null); });
      };
      const key = (event: Electron.Event, input: Electron.Input) => { if (input.type === 'keyDown' && input.key === 'Escape') { event.preventDefault(); this.clear(); } };
      const moved = (details: { isMainFrame?: boolean; isSameDocument?: boolean }) => { if (details.isMainFrame) finish(null); };
      const gone = () => finish(null);
      const finish = (found: PickedSpot | null) => {
        contents.off('before-mouse-event', mouse); contents.off('before-input-event', key); contents.off('did-start-navigation', moved); contents.off('destroyed', gone);
        if (this.end === finish) this.end = null;
        done(found);
      };
      this.end = finish;
      contents.on('before-mouse-event', mouse); contents.on('before-input-event', key); contents.on('did-start-navigation', moved); contents.on('destroyed', gone);
      this.ask(contents, START).catch(() => { fail(new Error('Diese Seite lässt sich nicht markieren. Lade sie neu und versuche es noch einmal.')); finish(null); });
    });
    return spot;
  }

  async whole(contents: WebContents): Promise<PickedSpot> {
    this.clear();
    return this.ask<PickedSpot>(contents, SIZE);
  }

  /** Ends the waiting and takes the outline off the page. */
  clear(): void {
    const { contents } = this;
    this.contents = null;
    this.end?.(null);
    if (contents && !contents.isDestroyed()) void this.ask(contents, STOP).catch(() => undefined);
  }

  private ask<T>(contents: WebContents, code: string): Promise<T> { return contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]) as Promise<T>; }
}

export interface PageMarkParts {
  /** Throws for a card that does not exist. */
  card(cardId: string): unknown;
  worktree(cardId: string): string | null;
  run(cardId: string): CardDevEnvironment | null;
  point(cardId: string): Promise<{ head: string | null; dirty: boolean | null }>;
  browser: { mark(cardId: string, whole: boolean): Promise<{ spot: PickedSpot; url: string } | null> };
}

/** The version is read right after the click. It is claimed only for a page of this card's own running preview. */
export async function markCardPage(parts: PageMarkParts, { cardId, whole }: PageMarkInput): Promise<PageMark | null> {
  parts.card(cardId);
  const marked = await parts.browser.mark(cardId, whole === true);
  if (!marked) return null;
  const run = parts.run(cardId), own = run?.managed && run.state === 'ready' && new URL(run.url).origin === new URL(marked.url).origin && parts.worktree(cardId) === run.worktreePath ? run : null;
  const point = own && await parts.point(cardId);
  return { cardId, url: pageAddress(marked.url), ...marked.spot, version: own && point?.head ? { branch: own.branch, head: point.head, dirty: point.dirty } : null };
}
