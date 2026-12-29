// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TaskNode } from '../../src/shared/idea-task-plan';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { IdeaTaskGraph } from '../../src/renderer/components/IdeaTaskGraph';

// Synthetic renderer input, independent of how many tasks a planner can return in one stage.
function tasks(count: 30 | 60): TaskNode[] {
  const task = (key: string, title: string, after: string[] = []): TaskNode => ({
    key, title, result: title + ' sichtbar', test: 'Ansicht prüfen', after,
    later: key === 'way3', priority: 'medium', role: 'design',
  });
  const branches = count - 3;
  return [task('start', 'Eingang öffnen'),
    ...Array.from({ length: branches }, (_, i) =>
      task('way' + (i + 1), i === 1 ? 'Äußere Brücke prüfen' : 'Weg ' + (i + 1), ['start'])),
    task('join', 'Übergänge verbinden', ['way1', 'way' + branches]),
    task('finish', 'Rundgang prüfen', ['join'])];
}

function Example({ count, disabled }: { count: 30 | 60; disabled: boolean }) {
  const [nodes, change] = useState(() => tasks(count));
  const [focus, select] = useState('join');
  const [region, show] = useState<'list' | 'edit'>('list');
  return <fieldset className="itp-main" data-region={region} disabled={disabled}>
    <IdeaTaskGraph nodes={nodes} focus={focus} change={change} disabled={disabled}
      select={key => { select(key); show('edit'); }} showList={() => show('list')} />
  </fieldset>;
}

let host: HTMLDivElement, root: ReturnType<typeof createRoot>, narrow: boolean;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // Exercise the same region switch as the dialog. Geometry and native tab traversal need Electron.
  narrow = false;
  vi.stubGlobal('matchMedia', (media: string) => ({ media, matches: narrow && media === '(max-width: 880px)' }));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const show = (count: 30 | 60, language: LanguagePreference = 'de', disabled = false) => act(async () => {
  root.render(<UiLanguageContext.Provider value={language}>
    <Example count={count} disabled={disabled} />
  </UiLanguageContext.Provider>);
});
const map = () => host.querySelector<SVGSVGElement>('.itp-map[role="group"]')!;
const point = (n: number) => [...map().querySelectorAll<SVGGElement>('g[role="button"]')]
  .find(el => el.getAttribute('aria-label')?.startsWith(n + '. '))!;
const checkbox = (key: string) => host.querySelector<HTMLInputElement>('.itp-node input[data-task="' + key + '"]')!;
const row = (key: string) => checkbox(key).closest<HTMLElement>('.itp-node')!;
const field = (key: string) => host.querySelector<HTMLInputElement>('.itp-prerequisites input[data-task="' + key + '"]')!;
const search = () => host.querySelector<HTMLInputElement>('.itp-prerequisites input[type=search]')!;
const title = () => host.querySelector<HTMLTextAreaElement>('.itp-title')!;
const focus = (target: HTMLElement | SVGElement) => act(async () => { target.focus(); });
const click = (target: HTMLElement) => act(async () => { target.focus(); target.click(); });
const type = (input: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
  input.focus();
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
async function press(key: string) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  await act(async () => { document.activeElement!.dispatchEvent(event); });
  expect(event.defaultPrevented).toBe(true);
}

it('previews links by keyboard, retains one tab stop and opens only on explicit activation', async () => {
  await show(60);
  expect(map().querySelectorAll('g[role=button]')).toHaveLength(60);
  const selected = point(59);
  const help = document.getElementById(map().getAttribute('aria-describedby')!);
  expect(help?.textContent).toContain('Eingabe');
  expect(selected.getAttribute('aria-pressed')).toBe('true');
  expect(map().querySelectorAll('path[data-linked]')).toHaveLength(3);
  expect(row('way1').dataset.link).toBe('before');
  expect(row('way57').dataset.link).toBe('before');
  expect(row('finish').dataset.link).toBe('next');
  expect(row('way2').dataset.link).toBeUndefined();

  await focus(selected);
  await press('ArrowRight');
  expect(document.activeElement).toBe(point(60));
  await press('ArrowLeft');
  expect(document.activeElement).toBe(selected);
  await press('ArrowLeft');
  expect(document.activeElement).toBe(point(2));
  await press('ArrowDown');
  expect(document.activeElement).toBe(point(3));
  expect(map().querySelectorAll('g[tabindex="0"]')).toHaveLength(1);
  expect(point(3).getAttribute('tabindex')).toBe('0');
  expect(host.querySelector('.itp-map-caption')?.textContent).toContain('Äußere Brücke');
  expect(title().value).toBe('Übergänge verbinden');
  expect(selected.getAttribute('aria-pressed')).toBe('true');
  await press('Enter');
  expect(title().value).toBe('Äußere Brücke prüfen');
  expect(point(3).getAttribute('aria-pressed')).toBe('true');
  expect(row('start').dataset.link).toBe('before');
  expect(row('finish').dataset.link).toBeUndefined();
  expect(map().querySelectorAll('path[data-linked]')).toHaveLength(1);
  await press('End');
  expect(document.activeElement).toBe(point(60));
  await press('Home');
  expect(document.activeElement).toBe(point(1));
  expect(title().value).toBe('Äußere Brücke prüfen');
});

it('keeps checked links and search focus distinct across accents and language changes', async () => {
  await show(30);
  const query = '  A\u0308UẞERE BRU\u0308CKE  ';
  await type(search(), query);
  expect(host.querySelectorAll('.itp-options input')).toHaveLength(1);
  expect(field('way1').checked).toBe(true);
  expect(field('way27').checked).toBe(true);
  expect(field('way2').checked).toBe(false);
  await click(field('way2'));
  expect(field('way2').checked).toBe(true);
  expect(document.activeElement).toBe(field('way2'));
  expect(row('way2').dataset.link).toBe('before');
  expect(host.querySelectorAll('.itp-options input')).toHaveLength(0);
  for (const [language, heading, find, empty] of [
    ['de', 'Abhängigkeiten', 'Voraussetzung suchen', 'Keine weiteren Treffer'],
    ['en', 'Dependencies', 'Find a prerequisite', 'No other matches'],
    ['fr', 'Dépendances', 'Rechercher un prérequis', 'Aucun autre résultat'],
    ['zh-CN', '依赖关系', '查找前置任务', '没有其他匹配项'],
    ['ru', 'Зависимости', 'Найти предшествующую задачу', 'Других совпадений нет'],
  ] as const) {
    await show(30, language);
    expect(map().getAttribute('aria-label')).toBe(heading);
    expect(search().labels?.[0]?.textContent).toContain(find);
    expect(search().value).toBe(query);
    expect(host.querySelector('.itp-prerequisites [role=status]')?.textContent).toBe(empty);
    expect(field('way2').checked).toBe(true);
  }
  await click(field('way2'));
  expect(field('way2').checked).toBe(false);
  expect(document.activeElement).toBe(field('way2'));
  expect(row('way2').dataset.link).toBeUndefined();
  expect(field('way1').checked).toBe(true);
});

it('announces exactly the deferred branch and undoes only selection after a title edit', async () => {
  await show(60);
  expect(checkbox('way3').checked).toBe(false);
  await click(checkbox('way1'));
  const undo = host.querySelector<HTMLButtonElement>('.itp-list .itp-undo button')!;
  expect(document.activeElement).toBe(undo);
  expect(undo.textContent).toContain('Rückgängig');
  expect(host.querySelector('.itp-list .itp-undo [role=status]')?.textContent).toBe('Zurückgestellt · 3');
  for (const key of ['way1', 'join', 'finish']) expect(checkbox(key).checked).toBe(false);
  expect(checkbox('way57').checked).toBe(true);
  await type(title(), 'Übergänge am Fluss verbinden');
  await click(undo);
  expect(document.activeElement).toBe(checkbox('way1'));
  expect(title().value).toBe('Übergänge am Fluss verbinden');
  expect(row('join').textContent).toContain('Übergänge am Fluss verbinden');
  for (const key of ['way1', 'join', 'finish']) expect(checkbox(key).checked).toBe(true);
  expect(checkbox('way3').checked).toBe(false);
  expect(host.querySelector('.itp-undo')).toBeNull();

  await click(checkbox('way1'));
  await click(checkbox('join'));
  expect(host.querySelector('.itp-undo')).toBeNull();
  expect(host.querySelector('.itp-missing')?.textContent).toContain('Weg 1');
});

it('opens the compact editor with Space, follows a checked prerequisite and returns to that exact row', async () => {
  narrow = true;
  await show(30);
  const region = () => host.querySelector<HTMLElement>('.itp-main')!.dataset.region;
  const heading = () => host.querySelector('.itp-editor .itp-row > strong');
  expect(region()).toBe('list');
  await focus(point(29));
  await press(' ');
  expect(region()).toBe('edit');
  expect(document.activeElement).toBe(heading());
  const jump = field('way27').closest('.itp-prior')!.querySelector('button')!;
  await click(jump);
  expect(title().value).toBe('Weg 27');
  expect(document.activeElement).toBe(heading());
  const back = host.querySelector<HTMLButtonElement>('.itp-show-row')!;
  expect(back.textContent).toContain('In der Liste zeigen');
  await click(back);
  expect(region()).toBe('list');
  expect(document.activeElement).toBe(row('way27').querySelector('button'));
  expect(row('way27').querySelector('button')?.getAttribute('aria-pressed')).toBe('true');
  await click(row('finish').querySelector('button')!);
  expect(region()).toBe('edit');
  expect(title().value).toBe('Rundgang prüfen');
  expect(document.activeElement).toBe(heading());
});

it('keeps a longer direct link distinct from the intermediate tasks and preserves the pointer targets', async () => {
  await show(30);
  expect(map().querySelector('[data-bypass]')).toBeNull();
  await click(field('start'));
  expect(map().querySelectorAll('path[data-bypass][data-linked]')).toHaveLength(1);
  expect(map().querySelectorAll('path[data-linked]')).toHaveLength(4);
  expect(row('start').dataset.link).toBe('before');
  const target = point(1).querySelector('rect')!;
  expect(Number(target.getAttribute('width'))).toBeGreaterThanOrEqual(44);
  expect(Number(target.getAttribute('height'))).toBeGreaterThanOrEqual(44);
});

it('does not open a different task through the SVG while the surrounding fieldset is locked', async () => {
  await show(30, 'de', true);
  expect(map().getAttribute('aria-disabled')).toBe('true');
  expect(map().querySelector('g[tabindex]')).toBeNull();
  expect(map().closest('[inert]')).not.toBeNull();
  const next = point(30);
  await act(async () => {
    next.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    next.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  expect(point(29).getAttribute('aria-pressed')).toBe('true');
  expect(title().value).toBe('Übergänge verbinden');
  expect(host.querySelector<HTMLElement>('.itp-main')?.dataset.region).toBe('list');
  await show(30);
  expect(map().closest('[inert]')).toBeNull();
  expect(map().querySelectorAll('g[tabindex="0"]')).toHaveLength(1);
  expect(point(29).getAttribute('tabindex')).toBe('0');
});
