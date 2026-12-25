// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, expect, it } from 'vitest';

beforeAll(() => {
  const style = document.createElement('style');
  style.textContent = readFileSync('src/renderer/components/project-knowledge-index.css', 'utf8');
  document.head.append(style);
});
afterEach(() => { document.body.replaceChildren(); });

/** The frame cuts off what is taller than itself. Without a limited row the list grows past it and has nothing left to scroll. */
it('keeps every source within reach and the chosen one in view', () => {
  document.body.innerHTML = '<div class="knowledge-index-body"><div class="knowledge-index-results"></div><aside class="knowledge-index-detail"></aside></div>';
  const styleOf = (part: string) => getComputedStyle(document.querySelector(part)!);
  expect(styleOf('.knowledge-index-body').overflow).toBe('hidden');
  expect(styleOf('.knowledge-index-body').getPropertyValue('grid-template-rows')).toBe('minmax(0, 1fr)');
  expect(styleOf('.knowledge-index-results').overflowY).toBe('auto');
  expect(styleOf('.knowledge-index-detail').overflowY).toBe('auto');
});
