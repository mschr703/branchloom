import { flushSync } from 'react-dom';
import { reducedMotion } from './motion';

const NAME = 'block-glide';
const inView = ({ top, bottom }: DOMRect) => bottom > 0 && top < window.innerHeight;

/** Runs a change of the page. Every `data-glide` that is in view glides to its new place, and new ones come in softly.
 * So it stays clear what made room for what. */
export function glideBlocks(root: ParentNode | null | undefined, change: () => void) {
  if (!root || reducedMotion()) { change(); return; }
  const find = () => root.querySelectorAll<HTMLElement>('[data-glide]');
  // A block that is still on its way starts from where it is seen.
  const before = new Map([...find()].map(block => [block, block.getBoundingClientRect()]));
  flushSync(change);
  for (const block of before.keys()) for (const running of block.getAnimations?.() ?? []) if (running.id === NAME) running.cancel();
  const after = [...find()].map(block => ({ block, from: before.get(block), to: block.getBoundingClientRect() }));
  for (const { block, from, to } of after) {
    if (!block.animate || !inView(to) && !(from && inView(from))) continue;
    if (!from) { block.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { id: NAME, duration: 180, easing: 'ease-out' }); continue; }
    const x = from.left - to.left, y = from.top - to.top;
    if (Math.abs(x) >= 1 || Math.abs(y) >= 1) block.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], { id: NAME, duration: 220, easing: 'cubic-bezier(.2, 0, 0, 1)' });
  }
}
