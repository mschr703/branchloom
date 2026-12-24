/** How long a freshly opened view may still load parts above the target. */
const SETTLES_MS = 2_500;

/** Scrolls to a place and stays there while the content above it is still loading. Any move of the person ends it. */
export function bringIntoView(target: HTMLElement): () => void {
  const show = () => target.scrollIntoView?.({ block: 'start' });
  show();
  const content = target.closest('aside') ?? target.parentElement;
  if (!content || typeof ResizeObserver === 'undefined') return () => undefined;
  const observer = new ResizeObserver(show);
  const end = () => {
    observer.disconnect(); clearTimeout(timer);
    for (const name of ['wheel', 'pointerdown', 'keydown'] as const) window.removeEventListener(name, end, true);
  };
  const timer = setTimeout(end, SETTLES_MS);
  for (const child of content.children) observer.observe(child);
  observer.observe(target.parentElement ?? target);
  for (const name of ['wheel', 'pointerdown', 'keydown'] as const) window.addEventListener(name, end, true);
  return end;
}
