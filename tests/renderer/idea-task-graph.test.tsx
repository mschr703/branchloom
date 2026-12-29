// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TASK_RESULT_LIMIT, TASK_TEST_LIMIT, type TaskNode } from '../../src/shared/idea-task-plan';
import { STARTER_TITLE } from '../../src/shared/starter-pack';
import { IdeaTaskGraph } from '../../src/renderer/components/IdeaTaskGraph';
import { UiLanguageContext } from '../../src/renderer/ui-language';

// A synthetic graph for the renderer only. No proposal, per-stage validation or transfer.
const node = (key: string, title: string, after: string[] = []): TaskNode => ({
  key, title, result: title + ' sichtbar', test: 'Sichtbarkeit prüfen', after,
  role: 'code', priority: 'high', later: false,
});
const branch = (key: string, title: string) => Array.from({ length: 12 }, (_, i) =>
  node(key + (i + 1), title + ' ' + (i + 1), [i ? key + i : 'start']));
const last: TaskNode = {
  ...node('end', 'Fahrt und Fensteransicht prüfen '.padEnd(STARTER_TITLE, 'W'), ['ride12', 'view12']),
  result: 'Die Strecke bewegt sich hinter dem Fenster. '.repeat(24).slice(0, TASK_RESULT_LIMIT),
  test: 'Losfahren und am nächsten Halt den Blick aus dem Fenster prüfen. '.repeat(12).slice(0, TASK_TEST_LIMIT),
};
function Example() {
  const [tasks, change] = useState(() => [
    node('start', 'Einsteigen'), ...branch('ride', 'Strecke'), ...branch('view', 'Fenster'), last,
  ]);
  const [focus, select] = useState('start');
  return <UiLanguageContext.Provider value="de">
    <IdeaTaskGraph nodes={tasks} focus={focus} select={select} change={change} />
  </UiLanguageContext.Provider>;
}

let root: ReturnType<typeof createRoot>, host: HTMLDivElement;
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root.render(<Example />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const row = (title: string) => [...host.querySelectorAll<HTMLElement>('.itp-node')].find(item =>
  item.querySelector('strong')?.textContent?.endsWith('. ' + title))!;
const checkbox = (title: string) => row(title).querySelector('input')!;
const toggle = (title: string) => act(async () => checkbox(title).click());

it('connects both branches to one long task and exposes the same full task in the list and the map', async () => {
  expect(host.querySelectorAll('.itp-node')).toHaveLength(26);
  expect(host.querySelectorAll('.itp-map g')).toHaveLength(26);
  expect(host.querySelectorAll('.itp-map path')).toHaveLength(26);
  const target = row(last.title).querySelector('button')!;
  target.focus();
  expect(document.activeElement).toBe(target);
  await act(async () => target.click());
  expect(target.getAttribute('aria-pressed')).toBe('true');
  expect(host.querySelector('.itp-map [data-current] title')?.textContent).toBe('26. ' + last.title);
  expect(host.querySelectorAll('.itp-map path[data-linked]')).toHaveLength(2);
  const fields = [...host.querySelectorAll<HTMLTextAreaElement>('.itp-editor textarea')];
  expect(fields.map(item => item.value)).toEqual([last.title, last.result, last.test]);
  for (const title of ['Strecke 12', 'Fenster 12']) expect(row(title).dataset.link).toBe('before');
  const predecessor = [...host.querySelectorAll('.itp-map g')].find(item =>
    item.querySelector('title')?.textContent?.endsWith('. Fenster 12'))!;
  await act(async () => { predecessor.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  expect(row('Fenster 12').dataset.link).toBe('current');
  expect(row(last.title).dataset.link).toBe('next');
  expect(host.querySelector('.itp-editor button.text-button')?.textContent).toContain(last.title);
});

it('defers exactly one branch and the shared result, and flags the missing link on a partial return', async () => {
  await toggle('Strecke 1');
  expect(host.querySelectorAll('.itp-node[data-later]')).toHaveLength(13);
  expect(checkbox('Fenster 12').checked).toBe(true);
  expect(checkbox(last.title).checked).toBe(false);
  await toggle(last.title);
  const missing = host.querySelectorAll<HTMLButtonElement>('.itp-missing button');
  expect(missing).toHaveLength(1);
  expect(missing[0]!.textContent).toContain('Strecke 12');
  await act(async () => missing[0]!.click());
  expect(host.querySelector('.itp-missing button')?.textContent).toContain('Strecke 11');
  expect(checkbox('Strecke 1').checked).toBe(false);
  expect(checkbox('Fenster 12').checked).toBe(true);
  expect(checkbox(last.title).checked).toBe(true);
});
