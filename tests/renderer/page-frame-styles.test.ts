// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, expect, it } from 'vitest';

/** Every stylesheet with one of these parts, because the order of two layers depends on rules in different files. */
const parts = /topbar-search-slot|(?:modal|drawer)-backdrop|project-chat-layer|view-area|sr-only/;
function sheets(folder: string): string[] {
  return readdirSync(folder).flatMap(name => {
    const path = join(folder, name);
    return statSync(path).isDirectory() ? sheets(path) : name.endsWith('.css') ? [readFileSync(path, 'utf8')].filter(text => parts.test(text)) : [];
  });
}

beforeAll(() => {
  const style = document.createElement('style');
  style.textContent = sheets('src/renderer').join('\n');
  document.head.append(style);
  document.documentElement.dataset.theme = 'light';
});
afterEach(() => { document.body.replaceChildren(); });

const layer = (selector: string) => Number(getComputedStyle(document.querySelector(selector)!).zIndex);

it('covers the project search and the chat beside the page with every window', () => {
  document.body.innerHTML = `
    <header class="topbar"><div class="topbar-actions"><div class="topbar-search-slot"></div></div></header>
    <div class="project-stage"><div class="view-area"><div class="standard-page"><div class="modal-backdrop"><form class="dialog"></form></div><div class="drawer-backdrop"></div></div></div>
      <aside class="project-chat-layer dock"></aside></div>`;
  expect(layer('.topbar-search-slot')).toBeGreaterThan(0);
  for (const cover of ['.modal-backdrop', '.drawer-backdrop'])
    for (const covered of ['.topbar-search-slot', '.project-chat-layer']) expect(layer(cover), cover + ' over ' + covered).toBeGreaterThan(layer(covered));
});

it('keeps texts for screen readers within the page area, so the window gets no second scroll bar', () => {
  document.body.innerHTML = '<div class="view-area"><div class="standard-page"><span class="sr-only">Open the run</span></div></div>';
  expect(getComputedStyle(document.querySelector('.sr-only')!).position).toBe('absolute');
  expect(getComputedStyle(document.querySelector('.view-area')!).position).toBe('relative');
});
