// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { boardLabels } from '../../src/renderer/board-language';
import { BoardView } from '../../src/renderer/components/BoardView';
import { ProjectSettingsView } from '../../src/renderer/components/ProjectSettingsView';
import { QuickPrompts } from '../../src/renderer/components/QuickPrompts';
import { queueSwitchText } from '../../src/renderer/components/queue-switch-language';
import { quickPromptText } from '../../src/renderer/components/quick-prompt-language';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import type { ProjectSnapshot } from '../../src/shared/types';

const project = { id: 'p', name: 'Atlas', path: '/atlas', createdAt: '' };
const snapshot: ProjectSnapshot = {
  project, columns: [], cards: [], agents: [], workflows: [], sessions: [], notes: [],
  queue: { projectId: project.id, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
  runPause: { projectId: project.id, state: 'active', requestedAt: null, running: [] },
};
const sheet = (name: string) => readFileSync(`src/renderer/${name}.css`, 'utf8');

beforeAll(() => {
  const style = document.createElement('style');
  // Isolate the shared row from the font shorthand on the standalone buttons, which jsdom reports as "inherit".
  style.textContent = ['components/board-tools', 'components/app-language-settings', 'components/settings-layout'].map(sheet).join('\n');
  document.head.append(style);
  document.documentElement.dataset.theme = 'light';
});
afterEach(() => { document.body.replaceChildren(); });

it.each(LANGUAGE_OPTIONS)('keeps three named actions on the same board row in $value', ({ value: language }) => {
  const prompts = <QuickPrompts language={language} scope={{ projectId: project.id }} project={project.name} runs={[]}
    labelled onManager={vi.fn()} onRun={vi.fn()} />;
  document.body.innerHTML = renderToStaticMarkup(<BoardView snapshot={snapshot} mutate={vi.fn()} language={language} prompts={prompts} />);
  const tools = document.querySelector('.board-header-tools')!;
  const buttons = [...tools.querySelectorAll('.queue-switch, .project-pause-button')];
  expect(buttons.map(b => b.querySelector('span')?.textContent)).toEqual([
    queueSwitchText.speak(language)('Automatik'), boardLabels(language)('pause'), quickPromptText(language)('open'),
  ]);
  expect(getComputedStyle(tools).flexWrap).toBe('wrap');
  for (const button of buttons) {
    const text = getComputedStyle(button);
    const icon = getComputedStyle(button.querySelector('svg')!);
    expect([text.alignItems, text.fontSize, text.lineHeight, text.gap, text.minHeight]).toEqual(['center', '13px', '18px', '7px', '34px']);
    expect([icon.width, icon.height]).toEqual(['16px', '16px']);
  }
});

it.each(LANGUAGE_OPTIONS)('offers the same complete settings labels at both widths in $value', ({ value: language }) => {
  document.body.innerHTML = renderToStaticMarkup(<ProjectSettingsView project={project} language={language} initialSection="board" />);
  const tabs = [...document.querySelectorAll('.app-settings-navigation [role=tab]')];
  const jump = document.querySelector<HTMLSelectElement>('.app-settings-jump')!;
  expect([...jump.options].map(option => option.textContent)).toEqual(tabs.map(tab => tab.textContent));
  expect(tabs.filter(tab => tab.getAttribute('aria-selected') === 'true').map(tab => tab.id)).toEqual(['settings-tab-' + jump.value]);
  expect(getComputedStyle(tabs[0]!).overflowWrap).toBe('anywhere');
});

it('keeps the draggable area wider than its visible thumb on both axes and leaves contrast modes to the system', () => {
  const css = sheet('scrollbars');
  expect(css).toContain('(pointer: fine) and (forced-colors: none) and (prefers-contrast: no-preference)');
  expect(css).toMatch(/::-webkit-scrollbar \{ width: 12px; height: 12px;/);
  expect(css).toMatch(/::-webkit-scrollbar-thumb \{[^}]*border: 3px solid transparent;[^}]*padding-box;/);
  expect(css).toContain('::-webkit-scrollbar-thumb:hover');
  expect(css).toContain('::-webkit-scrollbar-thumb:active');
});
