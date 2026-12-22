// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ProjectChatContext } from '../../src/renderer/components/ProjectChatContext';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';

it.each(LANGUAGE_OPTIONS)('distinguishes supplied excerpts from citations and filters locally in $label', async language => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const items = Array.from({ length: 22 }, (_, i) => ({ kind: 'task' as const, sourceId: 'task-' + i, title: 'Card ' + i,
    snippet: 'Detail ' + i, column: 'Review', archived: i === 20 ? true as const : undefined,
    updatedAt: '2026-03-01T10:00:00Z', gitRef: null, path: null, cardId: 'task-' + i, sessionId: null }));
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<ProjectChatContext language={language.value} supplied={{ items, messages: 3 }}
    cited={[items[0]!]} kinds={{ task: 'T', commit: 'C', conversation: 'M', code: 'F' }} />));
  const box = host.querySelector('details')!;
  expect(box.open).toBe(false);
  expect(host.textContent).not.toContain('Detail');
  await act(async () => { box.open = true; box.dispatchEvent(new Event('toggle')); });
  expect(host.querySelectorAll('li')).toHaveLength(12);
  expect(host.querySelector('small')?.textContent).toMatch(/22.*1.*3/);
  const input = host.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'task-20');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(host.querySelectorAll('li')).toHaveLength(1);
  expect(host.querySelector('li')?.textContent).toContain('Detail 20');
  expect(host.querySelector('li span')?.textContent).toContain('Review');
  await act(async () => root.render(<ProjectChatContext language={language.value} supplied={{ items: [], messages: 3 }}
    cited={[]} kinds={{ task: 'T', commit: 'C', conversation: 'M', code: 'F' }} />));
  expect(host.querySelector('details')).toBeNull();
  expect(host.querySelector('small')?.textContent).toMatch(/3.*0/);
});
