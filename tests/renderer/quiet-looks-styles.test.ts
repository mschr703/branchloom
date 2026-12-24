// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, expect, it } from 'vitest';

const parts = /review-marks|task-card|team-wb-notice|team-agent-start/;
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

const look = (selector: string) => getComputedStyle(document.querySelector(selector)!);

it('draws one frame around an open card and the row of its checks', () => {
  const card = (marks: string) => `<div class="remote-team-board board-page"><div class="board-card-wrap"><button class="task-card" aria-pressed="true"></button>${marks}</div></div>`;
  document.body.innerHTML = card('<span class="review-marks"></span>');
  expect(look('.board-card-wrap').outline).toContain('solid');
  expect(look('.task-card').outlineColor).toMatch(/transparent|rgba\(0, 0, 0, 0\)/);
  document.body.innerHTML = card('');
  expect(look('.board-card-wrap').outline).not.toContain('solid');
  expect(look('.task-card').outline).toContain('solid');
});

it('lays a message of the shared whiteboard over the canvas, so that nothing below it moves', () => {
  document.body.innerHTML = '<section class="team-shared-whiteboard"><div class="team-wb-heading"><p class="team-wb-notice is-note">Neue Entwürfe</p></div></section>';
  expect(look('.team-wb-heading').position).toBe('relative');
  expect(look('.team-wb-notice').position).toBe('absolute');
  expect(look('.team-wb-notice').pointerEvents).toBe('none');
});

it('keeps the words of a switch beside it', () => {
  document.body.innerHTML = `<div class="team-people"><div class="team-member-access"><button class="team-agent-start"><span></span>Agenten starten</button></div></div>`;
  expect(look('.team-agent-start').flexWrap).toBe('nowrap');
});
