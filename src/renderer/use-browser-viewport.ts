import { useEffect, useRef, type RefObject } from 'react';
import type { BrowserBounds } from '../shared/types';

const STEPS = [.04, .27, .5, .73, .96];

/** The page is a native view above the app. A dialog, menu or notice over its place would stay invisible behind it. */
function uncovered(element: HTMLElement, rect: DOMRect): boolean {
  return STEPS.every(x => STEPS.every(y => {
    const hit = document.elementFromPoint(rect.x + rect.width * x, rect.y + rect.height * y);
    return !hit || element.contains(hit);
  }));
}

/** The window whose main process places the page. */
export interface PageHost { setBounds(bounds: BrowserBounds): Promise<unknown>; setVisible(visible: boolean): Promise<unknown> }
const app: PageHost = { setBounds: bounds => window.studio.browserSetBounds(bounds), setVisible: visible => window.studio.browserSetVisible(visible) };

/** Keeps the page exactly over its place and hides it while the app shows something above it. */
export function useBrowserViewport(viewport: RefObject<HTMLElement | null>, active: boolean, onError: (reason: unknown) => void, host: PageHost = app): void {
  const report = useRef(onError);
  report.current = onError;
  useEffect(() => {
    const element = viewport.current;
    if (host === app && !window.studio || !active || !element) return;
    let scheduled = 0, place = '', visible: boolean | null = null;
    const check = () => {
      const rect = element.getBoundingClientRect(), bounds = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      const next = JSON.stringify(bounds);
      if (next !== place) { place = next; void host.setBounds(bounds).catch(reason => report.current(reason)); }
      const show = rect.width > 0 && rect.height > 0 && uncovered(element, rect);
      if (show !== visible) { visible = show; void host.setVisible(show).catch(reason => report.current(reason)); }
    };
    const soon = () => { cancelAnimationFrame(scheduled); scheduled = requestAnimationFrame(check); };
    const observer = new ResizeObserver(soon);
    observer.observe(element);
    window.addEventListener('resize', soon);
    window.addEventListener('scroll', soon, true);
    document.addEventListener('focusin', check);
    const timer = setInterval(check, 200);
    check();
    return () => {
      cancelAnimationFrame(scheduled); clearInterval(timer); observer.disconnect();
      window.removeEventListener('resize', soon);
      window.removeEventListener('scroll', soon, true);
      document.removeEventListener('focusin', check);
      void host.setVisible(false).catch(() => undefined);
    };
  }, [active, viewport, host]);
}
