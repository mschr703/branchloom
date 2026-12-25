// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('keeps bold words of an answer in their line and only the name of the agent above it', () => {
  const style = document.createElement('style');
  style.textContent = readFileSync('src/renderer/components/work-chat.css', 'utf8');
  document.head.append(style);
  document.body.innerHTML = '<div class="work-in"><strong>Agent</strong><p><span class="model-answer-text">- <strong>Open:</strong> nothing</span></p></div>';
  const [name, bold] = [...document.querySelectorAll('strong')].map(item => getComputedStyle(item));
  expect([name.display, bold.display]).toEqual(['block', 'inline']);
  expect(bold.fontSize).toBe(getComputedStyle(document.querySelector('p')!).fontSize);
});
