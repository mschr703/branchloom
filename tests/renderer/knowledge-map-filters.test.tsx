// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { KnowledgeMapFilters } from '../../src/renderer/components/KnowledgeMapFilters';
import { emptyKnowledgeFilter, type KnowledgeFilter } from '../../src/renderer/knowledge-filter';
import type { KnowledgeTopicGroup } from '../../src/renderer/knowledge-topic-groups';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const area: KnowledgeTopicGroup = { id: 'area:orchard', kind: 'area', title: 'Orchard {0}', cardIds: new Set(['a', 'b']) };
const label: KnowledgeTopicGroup = { id: 'label:rain', kind: 'label', title: 'Rain gauge', cardIds: new Set(['a', 'c', 'd']) };
const click = (element: HTMLElement) => act(async () => { element.click(); });
const escape = (element: HTMLElement) => act(async () => {
  element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
});
type View = { filter: KnowledgeFilter; topicId: string; topics: KnowledgeTopicGroup[]; overview: boolean };

async function fixture(initial: Partial<View> = {}, language: LanguagePreference = 'de') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.unstubAllGlobals();
  });
  const view: View = { filter: emptyKnowledgeFilter, topicId: '', topics: [label, area], overview: false, ...initial };
  const onChange = vi.fn((filter: KnowledgeFilter) => render({ filter }));
  const onTopic = vi.fn((topicId: string) => render({ topicId }));
  const onReset = vi.fn();
  function render(next: Partial<View>) {
    Object.assign(view, next);
    root.render(<UiLanguageContext.Provider value={language}>
      <KnowledgeMapFilters {...view} onChange={onChange} onTopic={onTopic} onReset={onReset} />
    </UiLanguageContext.Provider>);
  }
  const update = (patch: Partial<View>) => act(async () => render(patch));
  await update({});
  const field = (name: keyof KnowledgeFilter) => host.querySelector<HTMLInputElement | HTMLSelectElement>('[name="' + name + '"]')!;
  const edit = (name: keyof KnowledgeFilter, value: string) => act(async () => {
    const element = field(name);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
  const radio = (value: string) => Array.from(host.querySelectorAll<HTMLInputElement>('input[type=radio]'))
    .find(option => option.value === value)!;
  const filters = host.querySelector<HTMLButtonElement>('.knowledge-filter-toggle')!;
  const topics = host.querySelector<HTMLButtonElement>('.knowledge-topic-toggle')!;
  const reset = host.querySelector<HTMLButtonElement>('.knowledge-filter-reset')!;
  return { host, view, update, field, edit, radio, filters, topics, reset, onChange, onTopic, onReset };
}

it('keeps inclusive local dates, announces reversed dates and leaves reset reachable after Escape', async () => {
  const { host, filters, reset, field, edit, onChange, onReset } = await fixture();
  expect(filters.getAttribute('aria-expanded')).toBe('false');
  await click(filters);
  expect(field('from').getAttribute('type')).toBe('date');
  expect(host.textContent).toContain('beide Tage eingeschlossen');
  await edit('from', '2026-03-29');
  await edit('to', '2026-03-28');
  const warning = host.querySelector('[role=alert]')!;
  expect(warning.textContent).toContain('Enddatum');
  expect(field('to').getAttribute('aria-describedby')).toBe(warning.id);
  expect(field('from').getAttribute('aria-invalid')).toBe('true');
  await edit('to', '2026-03-29');
  expect(onChange).toHaveBeenLastCalledWith({ ...emptyKnowledgeFilter, from: '2026-03-29', to: '2026-03-29' });
  expect(host.querySelector('[role=alert]')).toBeNull();
  field('to').focus();
  await escape(field('to'));
  expect(document.activeElement).toBe(filters);
  expect(filters.dataset.active).toBe('true');
  expect(host.querySelector('.knowledge-filter-summary')!.textContent).toContain('29.03.26');
  expect(reset.closest('[hidden]')).toBeNull();
  await click(reset);
  expect(onReset).toHaveBeenCalledTimes(1);
});

it('filters completed runs and notes, clearing the run status when switching to tasks only', async () => {
  const { host, filters, field, edit, view } = await fixture();
  await click(filters);
  expect(Array.from(field('kind').querySelectorAll('option'), item => item.value)).toEqual(['all', 'tasks', 'runs', 'notes']);
  expect(Array.from(field('state').querySelectorAll('option'), item => item.value)).toEqual(['all', 'exited', 'failed', 'stopped']);
  await edit('from', '2026-01-01');
  await edit('kind', 'runs');
  await edit('state', 'failed');
  await edit('kind', 'notes');
  expect(view.filter.state).toBe('failed');
  expect(host.textContent).toContain('Zugehörige Aufgaben bleiben');
  await edit('kind', 'tasks');
  expect(view.filter).toEqual({ ...emptyKnowledgeFilter, kind: 'tasks', from: '2026-01-01' });
  expect(field('state').disabled).toBe(true);
  await edit('kind', 'runs');
  expect(field('state').disabled).toBe(false);
  expect(field('state').value).toBe('all');
});

it('opens project topics on zoom out, preserves native radio navigation and returns focus on zoom in', async () => {
  const { host, radio, topics, update, onTopic } = await fixture();
  expect(topics.getAttribute('aria-expanded')).toBe('false');
  await update({ overview: true });
  expect(topics.getAttribute('aria-expanded')).toBe('true');
  expect(Array.from(host.querySelectorAll('h4'), item => item.textContent)).toEqual(['Planungsbereiche', 'Labels']);
  expect(radio('').checked).toBe(true);
  expect(radio(label.id).name).toBe(radio(area.id).name);
  expect(radio(label.id).closest('label')!.textContent).toContain('3 Aufgaben');
  await click(radio(area.id));
  expect(onTopic).toHaveBeenCalledExactlyOnceWith(area.id);
  radio(area.id).focus();
  await update({ overview: false });
  expect(document.activeElement).toBe(topics);
  expect(host.querySelector('.knowledge-filter-summary')!.textContent).toContain(area.title);
  await click(topics);
  expect(radio(area.id).checked).toBe(true);
  await click(radio(''));
  expect(onTopic).toHaveBeenLastCalledWith('');
  radio('').focus();
  await escape(radio(''));
  expect(document.activeElement).toBe(topics);
  expect(topics.getAttribute('aria-expanded')).toBe('false');
});

it.each([true, false])('hides a revoked title without silently selecting all topics (other groups remain %s)', async others => {
  const { host, radio, topics, update, onTopic } = await fixture({ topicId: label.id, overview: true });
  radio(label.id).focus();
  await update({ topics: others ? [area] : [] });
  expect(document.activeElement).toBe(topics);
  expect(host.innerHTML).not.toContain(label.title);
  expect(host.textContent).toContain('Thema nicht mehr verfügbar');
  expect(host.querySelector('input[type=radio]:checked')).toBeNull();
  expect(onTopic).not.toHaveBeenCalled();
  await click(host.querySelector<HTMLButtonElement>('.knowledge-topic-clear')!);
  expect(onTopic).toHaveBeenCalledExactlyOnceWith('');
  expect(host.textContent).not.toContain('Thema nicht mehr verfügbar');
  if (others) expect(radio('').checked).toBe(true);
});

it('keeps every topic reachable, drops a collapsed stale summary and respects focus outside the list', async () => {
  const groups = Array.from({ length: 128 }, (_, i) => ({ ...area, id: 'area:' + i, title: 'Sector ' + i }));
  const { host, topics, radio, update, reset, onTopic } = await fixture({ topics: groups });
  await click(topics);
  expect(host.querySelectorAll('input[type=radio]')).toHaveLength(129);
  await click(radio('area:127'));
  expect(onTopic).toHaveBeenCalledExactlyOnceWith('area:127');
  await click(topics);
  expect(host.textContent).toContain('Sector 127');
  reset.focus();
  await update({ topics: [] });
  expect(document.activeElement).toBe(reset);
  expect(host.textContent).not.toContain('Sector 127');
});

it.each([
  ['de', 'Ansicht zurücksetzen', 'Quellentyp', 'Laufstatus', 'Themen', '2 Aufgaben'],
  ['en', 'Reset view', 'Source type', 'Run status', 'Topics', '2 tasks'],
  ['fr', 'Réinitialiser la vue', 'Type de source', 'État de l’exécution', 'Thèmes', '2 tâches'],
  ['zh-CN', '重置视图', '来源类型', '运行状态', '主题', '2 个任务'],
  ['ru', 'Сбросить вид', 'Тип источника', 'Статус запуска', 'Темы', '2 задачи'],
] as const)('translates controls and counts in %s without rewriting a topic title', async (language, action, kind, state, title, count) => {
  const { host, reset, topics, filters } = await fixture({ overview: true }, language);
  await click(filters);
  expect(reset.textContent).toBe(action);
  expect(topics.textContent).toBe(title);
  for (const text of [kind, state, area.title, count]) expect(host.textContent).toContain(text);
});
