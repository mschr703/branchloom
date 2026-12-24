// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, expect, it } from 'vitest';

const parts = /(?:^|[,}\s])(?:input|select)\b|shared-box-filter|team-idea-filter/;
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

/** Every field is as wide as its row by default. Beside a search that pushes the search field out of its own frame. */
it.each([
  ['the shared whiteboard', '<div class="shared-ideas"><section class="shared-boxes"><div class="shared-box-filter"><label><input type="search"></label><select></select></div></section></div>'],
  ['the shared ideas', '<div class="shared-ideas"><section class="team-ideas"><div class="team-idea-filter"><input type="search"><label>Quelle <select></select></label></div></section></div>'],
])('leaves room for the search field of %s', (_name, html) => {
  document.body.innerHTML = html;
  const { width, maxWidth } = getComputedStyle(document.querySelector('select')!);
  expect(width === '100%' ? maxWidth : width, 'the choice must not take the whole row').toMatch(/^(?:auto|\d+px)$/);
});
