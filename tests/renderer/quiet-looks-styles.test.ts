// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, expect, it } from 'vitest';

const parts = /review-marks|task-card|team-wb-notice|team-agent-start|ideas-open/;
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

it('keeps the text of a full card off its footer and off its lower edge', () => {
  const labels = '<span class="task-card-metadata"></span>', footer = '<span class="task-card-footer"></span>';
  for (const end of [footer, '']) {
    for (const text of ['<strong></strong>', '<strong></strong><span class="task-card-description"></span>', '<strong></strong><span class="task-card-assignee-row"></span>',
      `<strong></strong>${labels}`, `<strong></strong>${labels}<span class="task-card-description"></span>`]) {
      document.body.innerHTML = `<div class="board-card-wrap"><button class="task-card"><span class="task-card-kicker"></span>${text}${end}</button></div>`;
      // The labels are drawn below everything else, wherever they stand in the markup.
      const parts = [...document.querySelectorAll('.task-card > :not(.task-card-footer)')], last = document.querySelector('.task-card-metadata') ?? parts.at(-1)!;
      expect(getComputedStyle(last).marginBottom, text + end).toBe('9px');
      if (last !== parts.at(-1)) expect(parseFloat(getComputedStyle(parts.at(-1)!).marginBottom) || 0, text + end).toBe(0);
    }
  }
});

it('lays a message of the shared whiteboard over the canvas, so that nothing below it moves', () => {
  document.body.innerHTML = '<section class="team-shared-whiteboard"><div class="team-wb-heading"><p class="team-wb-notice is-note">Neue Entwürfe</p></div></section>';
  expect(look('.team-wb-heading').position).toBe('relative');
  expect(look('.team-wb-notice').position).toBe('absolute');
  expect(look('.team-wb-notice').pointerEvents).toBe('none');
  // The names of the others stand at the top too. They would cover the end of the message.
  const top = () => parseInt(look('.team-shared-whiteboard').getPropertyValue('--notice-top') || '16', 10);
  expect(top()).toBe(16);
  document.querySelector('.team-shared-whiteboard')!.insertAdjacentHTML('beforeend', '<div class="team-wb-presence"></div>');
  expect(top()).toBeGreaterThan(50);
});

it('keeps the words of a switch beside it', () => {
  document.body.innerHTML = `<div class="team-people"><div class="team-member-access"><button class="team-agent-start"><span></span>Agenten starten</button></div></div>`;
  expect(look('.team-agent-start').flexWrap).toBe('nowrap');
});

it('leaves the bar of a window to the one rule that spares its round corners', () => {
  const read = (folder: string, end: string): string[] => readdirSync(folder).flatMap(name => {
    const path = join(folder, name);
    return statSync(path).isDirectory() ? read(path, end) : name.endsWith(end) ? [readFileSync(path, 'utf8')] : [];
  });
  const windows = new Set(read('src/renderer', '.tsx').flatMap(text => [...text.matchAll(/<dialog\b[\s\S]{0,400}?className="([^"]+)"/g)].map(match => match[1]!)));
  expect(windows.size).toBeGreaterThan(20);
  // Chromium drops every ::-webkit-scrollbar rule of an element that has one of these two properties.
  const own = read('src/renderer', '.css').flatMap(text => [...text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{[^{}]*scrollbar-(?:width|color)/g)].map(match => match[1]!.trim()));
  expect([...windows].flatMap(name => {
    const element = document.body.appendChild(document.createElement('dialog'));
    element.className = name;
    return own.filter(selector => element.matches(selector));
  })).toEqual([]);
});

it('leaves no white square where the two bars of the board meet', () => {
  const rules = readFileSync('src/renderer/signals.css', 'utf8');
  expect(rules).toMatch(/\.board-scroll::-webkit-scrollbar-corner \{ background: transparent; \}/);
});

it('writes the choices of a column as plainly as every other field, only their names are strong', () => {
  document.body.innerHTML = '<section class="phase-rules"><label class="field-label"></label></section>';
  expect(look('label').fontWeight).toBe('600');
  const rules = readFileSync('src/renderer/components/phase-rules.css', 'utf8');
  expect(rules).toContain(':root[data-theme] .phase-rules .field-label select { font-size: 13px; font-weight: 400; }');
});

it('keeps the button of an open note at the end of its row, and a row that is too narrow breaks', () => {
  document.body.innerHTML = '<section class="ideas-open"><div class="ideas-editor-foot"><button></button></div></section>';
  expect([look('.ideas-editor-foot').flexWrap, look('button').marginLeft]).toEqual(['wrap', 'auto']);
});

it('opens the menu of a person without moving the rows below', () => {
  // As a grid the open menu had a gap below its button, and the row grew by it.
  expect(readFileSync('src/renderer/components/team-hub.css', 'utf8')).toMatch(/\.team-member-actions details\[open\] \{[^}]*display: grid; gap: 10px;/);
  expect(readFileSync('src/renderer/components/TeamPeople.css', 'utf8')).toMatch(/\.team-people \.team-member-actions \.team-member-menu\[open\] \{ display: block;/);
});
