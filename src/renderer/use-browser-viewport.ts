import { useEffect, useRef, type RefObject } from 'react';

const STEPS = [.04, .27, .5, .73, .96];

/** The page is a native view above the app. A dialog, menu or notice over its place would stay invisible behind it. */
function uncovered(element: HTMLElement, rect: DOMRect): boolean {
  return STEPS.every(x => STEPS.every(y => {
    const hit = document.elementFromPoint(rect.x + rect.width * x, rect.y + rect.height * y);
    return !hit || element.contains(hit);
  }));
}

/** Keeps the page exactly over its place and hides it while the app shows something above it. */
export function useBrowserViewport(viewport: RefObject<HTMLElement | null>, active: boolean, onError: (reason: unknown) => void): void {
  const report = useRef(onError);
  report.current = onError;
  useEffect(() => {
    const element = viewport.current;
    if (!window.studio || !active || !element) return;
    let scheduled = 0, place = '', visible: boolean | null = null;
    const check = () => {
      const rect = element.getBoundingClientRect(), bounds = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      const next = JSON.stringify(bounds);
      if (next !== place) { place = next; void window.studio.browserSetBounds(bounds).catch(reason => report.current(reason)); }
      const show = rect.width > 0 && rect.height > 0 && uncovered(element, rect);
      if (show !== visible) { visible = show; void window.studio.browserSetVisible(show).catch(reason => report.current(reason)); }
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
      void window.studio.browserSetVisible(false).catch(() => undefined);
    };
  }, [active, viewport]);
}
