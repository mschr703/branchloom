/** Some <details> open as a menu over the page, others push the page down. Only the first kind closes by itself. */
const floats = (menu: HTMLDetailsElement) => [...menu.children].some((part) => part.tagName !== 'SUMMARY'
  && ['absolute', 'fixed'].includes(getComputedStyle(part).position));

/** Escape, a click next to it and moving the focus on close every open menu of this kind. */
export function closeFloatingMenus(page: Document): () => void {
  const open = () => [...page.querySelectorAll<HTMLDetailsElement>('details[open]')].filter(floats);
  const outside = (event: Event) => {
    for (const menu of open()) if (event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.isComposing) return;
    const focused = page.activeElement;
    // A list that is open inside the menu closes first.
    if (focused?.getAttribute('aria-expanded') === 'true' && focused.tagName !== 'SUMMARY') return;
    const menu = open().filter((item) => !focused || focused === page.body || item.contains(focused)).at(-1);
    if (!menu) return;
    menu.open = false;
    menu.querySelector<HTMLElement>(':scope > summary')?.focus();
    // A card or a dialog around the menu stays open.
    event.preventDefault(); event.stopPropagation();
  };
  page.addEventListener('pointerdown', outside, true);
  page.addEventListener('focusin', outside, true);
  page.addEventListener('keydown', escape, true);
  return () => {
    page.removeEventListener('pointerdown', outside, true);
    page.removeEventListener('focusin', outside, true);
    page.removeEventListener('keydown', escape, true);
  };
}
