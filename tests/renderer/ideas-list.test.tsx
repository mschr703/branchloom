// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import type { Idea } from '../../src/shared/ideas';
import type { ProjectSnapshot } from '../../src/shared/types';
import { filterChoice } from './filter-choice';

const card = { id: 'card-one', projectId: 'p', columnId: 'todo', title: 'Existing task', position: 0, archivedAt: null, createdAt: '', updatedAt: '' };
const snapshot = {
  project: { id: 'p', name: 'Synthetic project', path: 'C:\\synthetic', createdAt: '' },
  columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [card], agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} as unknown as ProjectSnapshot;
const idea = (id: string, extra: Partial<Idea> = {}): Idea => ({ id, projectId: 'p', title: 'Note ' + id, body: 'Text ' + id, category: 'backlog', turns: [],
  cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...extra });

let host: HTMLDivElement, root: Root;
const onOpenCard = vi.fn();
beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host); onOpenCard.mockReset();
});
afterEach(async () => { await act(async () => root.unmount()); Reflect.deleteProperty(window, 'studio'); document.body.replaceChildren(); });

async function show(ideas: Idea[], api: Record<string, unknown> = {}) {
  Object.defineProperty(window, 'studio', { configurable: true, value: { ideas: vi.fn().mockResolvedValue(ideas), ...api } });
  await act(async () => { root.render(<IdeasView snapshot={snapshot} mutate={async action => action()} onOpenCard={onOpenCard} />); });
}
const titles = () => [...host.querySelectorAll('.ideas-note-open strong')].map(item => item.textContent);
const stage = (name: string) => act(async () => {
  [...host.querySelectorAll<HTMLButtonElement>('.ideas-stage-filter button')].find(item => item.textContent?.startsWith(name))!.click();
});

it('filters the collection by Trello list and keeps the selection', async () => {
  await show([idea('a', { trelloList: 'Welt' }), idea('b', { trelloList: 'Bedienung' }), idea('c'), idea('d', { trelloList: 'Welt', cardId: 'card-one' }),
    idea('e', { trelloList: 'Welt', body: 'Lange Erklärung\n\nTrello-Liste: Welt\nTrello-Labels: Idee' })]);
  // Every number belongs to the open notes that are shown right now.
  const source = filterChoice(host, 'Herkunft');
  expect(source.names).toEqual(['Eigene Notizen (1)', 'Bedienung (1)', 'Welt (2)']);
  await act(async () => { host.querySelector<HTMLInputElement>('.ideas-note-select input[aria-label*="Note a"]')!.click(); });
  await source.choose('Bedienung (1)');
  expect(titles()).toEqual(['Note b']);
  await source.choose('Eigene Notizen (1)');
  expect(titles()).toEqual(['Note c']);
  await source.choose('Welt (2)');
  expect(titles()).toEqual(['Note a', 'Note e']);
  expect(host.querySelector<HTMLInputElement>('.ideas-note-select input')!.checked).toBe(true);
  // The heading names the list, so no block and no excerpt says it again.
  const last = [...host.querySelectorAll('.ideas-note')].at(-1)!;
  expect(host.querySelector('.idea-group-name')!.textContent).toBe('Welt 2');
  expect(last.textContent).not.toContain('Welt');
  expect(last.textContent).toContain('Lange Erklärung');
  await stage('Verarbeitet');
  expect(titles()).toEqual(['Note d']);
});

it('offers no source filter without an import', async () => {
  await show([idea('a'), idea('b')]);
  expect(filterChoice(host, 'Herkunft').names).toEqual([]);
});

it('says what is filtered and clears it together with the search', async () => {
  await show([idea('a', { trelloList: 'Welt' }), idea('b', { trelloList: 'Welt', category: 'idea' }), idea('c')]);
  const active = () => [...host.querySelectorAll('.active-filter')].map(item => item.textContent);
  expect(host.querySelector('.board-active-filters')).toBeNull();
  await filterChoice(host, 'Herkunft').choose('Welt (2)');
  await filterChoice(host, 'Bereich').choose('Idee');
  expect([active(), titles()]).toEqual([['Herkunft: Welt', 'Bereich: Idee'], ['Note b']]);
  expect(host.querySelector('.board-active-filters [role=status]')?.textContent).toBe('1 Treffer');
  await act(async () => { host.querySelector<HTMLButtonElement>('.active-filter')!.click(); });
  expect(active()).toEqual(['Bereich: Idee']);
  expect(document.activeElement).toBe(host.querySelector('.board-filter-options > summary'));
  const search = host.querySelector<HTMLInputElement>('.ideas-search-label input')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'nothing like it'); search.dispatchEvent(new Event('input', { bubbles: true })); });
  expect(titles()).toEqual([]);
  await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Alle Filter zurücksetzen"]')!.click(); });
  expect([active(), search.value, titles()]).toEqual([[], '', ['Note c', 'Note a', 'Note b']]);
});

it('leads from a used note straight to its existing card', async () => {
  await show([idea('a', { cardId: 'card-one' }), idea('b', { cardId: 'removed-card' })]);
  await stage('Verarbeitet');
  const open = [...host.querySelectorAll<HTMLButtonElement>('.ideas-note-foot button')].filter(item => item.textContent?.includes('Karte öffnen'));
  expect(open).toHaveLength(1);
  expect(open[0]!.getAttribute('aria-label')).toContain('Note a');
  await act(async () => { open[0]!.click(); });
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('card-one');
});

it('keeps the writing field small until it is used, so the collection comes first', async () => {
  await show([idea('a')]);
  const form = () => host.querySelector<HTMLFormElement>('.ideas-editor')!;
  const field = host.querySelector<HTMLTextAreaElement>('.ideas-note-field textarea')!;
  expect(form().classList).toContain('compact');
  await act(async () => { field.focus(); });
  expect(form().classList).not.toContain('compact');
  // Leaving the field must not move the list below the pointer.
  await act(async () => { field.blur(); });
  expect(form().classList).not.toContain('compact');
  await act(async () => { field.focus(); field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(form().classList).toContain('compact');
  await act(async () => { host.querySelector<HTMLButtonElement>('.ideas-note-open')!.click(); });
  expect(form().classList).not.toContain('compact');
});

it('shows the whole editor in an empty idea space', async () => {
  await show([]);
  expect(host.querySelector('.ideas-editor')!.classList).not.toContain('compact');
});
