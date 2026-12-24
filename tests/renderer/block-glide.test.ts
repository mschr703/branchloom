// @vitest-environment jsdom
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { glideBlocks } from '../../src/renderer/block-glide';
import { setReduceMotion } from '../../src/renderer/motion';

afterEach(() => { setReduceMotion(false); vi.restoreAllMocks(); document.body.replaceChildren(); });

/** Blocks of 100 by 100 in one column. Their place is their number on the page. */
function page(...names: string[]) {
  const root = document.createElement('div'), animate = vi.fn();
  root.innerHTML = names.map(name => `<i data-glide id="${name}"></i>`).join('');
  document.body.append(root);
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value(this: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) { animate(this.id, frames[0], options.duration); } });
  onTestFinished(() => { delete (HTMLElement.prototype as { animate?: unknown }).animate; });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) { return new DOMRect(0, [...root.children].indexOf(this) * 100, 100, 100); });
  const add = (name: string, before: string) => { const block = document.createElement('i'); block.id = name; block.dataset.glide = ''; root.insertBefore(block, root.querySelector('#' + before)); };
  return { root, animate, add, block: (name: string) => root.querySelector('#' + name)! };
}

it('lets the blocks behind a change glide and brings new ones in softly', () => {
  const { root, animate, add } = page('a', 'b', 'c');
  glideBlocks(root, () => add('new', 'b'));
  expect(animate.mock.calls.map(([id, from]) => [id, from.transform ?? 'fade'])).toEqual([['new', 'translateY(6px)'], ['b', 'translate(0px, -100px)'], ['c', 'translate(0px, -100px)']]);
  expect(Math.max(...animate.mock.calls.map(call => call[2]))).toBeLessThanOrEqual(250);
});

it('leaves out what nobody can see, and everything without motion', () => {
  const far = Array.from({ length: 40 }, (_, index) => 'n' + index);
  const { root, animate, add, block } = page(...far);
  // The window of the test is 768 high.
  glideBlocks(root, () => add('new', 'n30'));
  expect(animate).not.toHaveBeenCalled();
  setReduceMotion(true);
  glideBlocks(root, () => block('n0').remove());
  expect(animate).not.toHaveBeenCalled();
  expect(root.children).toHaveLength(40);
});

it('starts from where a block is seen when it is still on its way', () => {
  const { root, animate, add, block } = page('a', 'b');
  const cancel = vi.fn(), other = vi.fn();
  // Halfway through an earlier move the block is seen 40 px above its place.
  let moving = true;
  const place = vi.mocked(HTMLElement.prototype.getBoundingClientRect).getMockImplementation()!;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) { const { x, y } = place.call(this); return new DOMRect(x, this.id === 'b' && moving ? y - 40 : y, 100, 100); });
  Object.assign(block('b'), { getAnimations: () => [{ id: 'block-glide', cancel: () => { moving = false; cancel(); } }, { id: 'something-else', cancel: other }] });
  glideBlocks(root, () => add('new', 'b'));
  expect(cancel).toHaveBeenCalledOnce();
  expect(other).not.toHaveBeenCalled();
  expect(animate.mock.calls.find(([id]) => id === 'b')![1].transform).toBe('translate(0px, -140px)');
});
