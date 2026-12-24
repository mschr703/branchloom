// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeFloatingMenus } from '../../src/renderer/floating-menus';

const menu = (id: string, position: string, inside = '') => `<details id="${id}" open><summary tabindex="0">${id}</summary>
  <div style="position:${position}"><button>${id} choice</button>${inside}</div></details>`;
const get = (id: string) => document.getElementById(id) as HTMLDetailsElement;
const press = (target: Element, key: string) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
};
let stop: () => void;
beforeEach(() => { stop = closeFloatingMenus(document); });
afterEach(() => { stop(); document.body.innerHTML = ''; });

it('closes a floating menu on a click next to it and leaves a fold in the page alone', () => {
  document.body.innerHTML = menu('filter', 'absolute') + menu('fold', 'static') + '<main>Board</main>';
  get('filter').querySelector('button')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect(get('filter').open).toBe(true);
  document.querySelector('main')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect(get('filter').open).toBe(false);
  expect(get('fold').open).toBe(true);
});

it('keeps one menu open at a time, also with the keyboard', () => {
  document.body.innerHTML = menu('filter', 'absolute') + menu('more', 'fixed');
  get('more').querySelector('button')!.focus();
  expect(get('filter').open).toBe(false);
  expect(get('more').open).toBe(true);
});

it('returns to the button on Escape without closing the dialog around the menu', () => {
  document.body.innerHTML = `<section>${menu('filter', 'absolute')}</section>`;
  const closeDialog = vi.fn();
  document.querySelector('section')!.addEventListener('keydown', closeDialog);
  const choice = get('filter').querySelector('button')!;
  choice.focus();
  expect(press(choice, 'Escape').defaultPrevented).toBe(true);
  expect(get('filter').open).toBe(false);
  expect(document.activeElement).toBe(get('filter').querySelector('summary'));
  expect(closeDialog).not.toHaveBeenCalled();
  press(document.activeElement!, 'Escape');
  expect(closeDialog).toHaveBeenCalledOnce();
});

it('lets an open list inside the menu close first', () => {
  document.body.innerHTML = menu('filter', 'absolute', '<input aria-expanded="true">');
  const list = get('filter').querySelector('input')!;
  list.focus();
  expect(press(list, 'Escape').defaultPrevented).toBe(false);
  expect(get('filter').open).toBe(true);
});
