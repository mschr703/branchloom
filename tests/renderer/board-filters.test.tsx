// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Card, ProjectSnapshot } from '../../src/shared/types';
import { filterBoardCards } from '../../src/renderer/board-filters';
import { BoardView, boardEmptyMessage, isMoveShortcut, moveDestinations } from '../../src/renderer/components/BoardView';
import { CardPanel } from '../../src/renderer/components/CardPanel';
import { readBoardLayout, readBoardTableSort, saveBoardTableSort } from '../../src/renderer/board-view-preference';
import { filterChoice } from './filter-choice';

const stamp = '2026-01-01T00:00:00.000Z';
const cards: Card[] = [
  { id: 'active', projectId: 'p', columnId: 'todo', title: 'Aktive Suche', description: 'Wichtig', priority: 'urgent', labels: ['Kundenmail', 'Heute'], position: 0, createdAt: stamp, updatedAt: stamp, archivedAt: null },
  { id: 'archived', projectId: 'p', columnId: 'done', title: 'Alte Aufgabe', description: 'Historie behalten', priority: 'low', labels: ['Archiv'], position: 0, createdAt: stamp, updatedAt: stamp, archivedAt: stamp },
];

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

describe('board filters and archive visibility', () => {
  async function filteredBoard(layout: string, openForm = true) {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const projectId = 'column-filter-test';
    const createCard = vi.fn(async (input: { columnId: string }) => ({ id: 'created', columnId: input.columnId }));
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('studio', { createCard });
    onTestFinished(async () => {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
      window.localStorage.removeItem(`branchloom:board-layout:v1:${projectId}`);
      host.remove();
    });
    const snapshot = {
      project: { id: projectId, name: 'Sample', path: 'C:\\sample', createdAt: stamp },
      columns: ['todo', 'review'].map((id, position) => ({ id, projectId, position, name: position ? 'Review' : 'To Do',
        autoStart: false, agentId: null, model: null, effort: null })),
      cards: [{ ...cards[0]!, projectId }], agents: [], sessions: [], workflows: [], notes: [],
    } as ProjectSnapshot;
    const render = (columns = snapshot.columns) => act(async () => {
      root.render(<BoardView snapshot={{ ...snapshot, columns }} mutate={(action) => action()} language="en" />);
    });
    await render();
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.board-layout-switch button')].find(button => button.textContent === layout)!.click(); });
    const filter = filterChoice(host, 'Filter by column');
    await filter.choose('Review');
    if (openForm) await act(async () => { host.querySelector<HTMLButtonElement>('.board-new-task')!.click(); });
    return { host, filter, projectId, createCard, removeReview: () => render(snapshot.columns.slice(0, 1)) };
  }

  it('keeps archive and QA in the board menu and clears the active view in one click', async () => {
    const { host, filter, createCard } = await filteredBoard('Kanban', false);
    const menu = host.querySelector<HTMLDetailsElement>('.board-project-masthead .board-more-tools')!;
    expect(menu.open).toBe(false);
    expect(host.querySelector('.board-project-masthead .board-new-task')?.textContent).toBe('New card');
    expect(host.querySelector('.board-filter-options ~ .board-filter-place > .board-active-filters')?.textContent).toContain('Review');
    await act(async () => menu.querySelector('summary')!.click());
    expect(menu.open).toBe(true);
    expect(menu.querySelector('.qa-coverage')).toBeTruthy();
    const archive = [...menu.querySelectorAll('button')].find(item => item.textContent?.includes('Archive'))!;
    await act(async () => archive.click());
    expect(menu.open).toBe(false);
    expect(host.querySelector('.board-active-filters')?.textContent).toContain('Archive');
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Clear all filters"]')!.click());
    expect(host.querySelector('.board-active-filters')).toBeNull();
    expect(host.querySelector('.board-filter-place')).not.toBeNull();
    expect(filter.value).toBe('');
    expect(host.querySelector('.board-new-task')).toBeTruthy();
    expect(createCard).not.toHaveBeenCalled();
  });

  it.each(['Kanban', 'Table'])('filters the %s view by planning area and forgets an area that is gone', async (layout) => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const projectId = 'area-filter-test';
    const createCard = vi.fn().mockResolvedValue({ id: 'created' });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('studio', { createCard });
    onTestFinished(async () => {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
      window.localStorage.removeItem(`branchloom:board-layout:v1:${projectId}`);
      host.remove();
    });
    const column = { id: 'todo', projectId, position: 0, name: 'To Do', autoStart: false, agentId: null, model: null, effort: null };
    const make = (id: string, planningArea?: string | null) => ({ ...cards[0]!, id, projectId, title: id, labels: ['Shop'], planningArea });
    const snapshot = { project: { id: projectId, name: 'Sample', path: 'C:\\sample', createdAt: stamp }, columns: [column],
      cards: [make('door', 'Entrance'), make('light', ' entrance '), make('till', 'Billing'), make('loose', null)],
      agents: [], sessions: [], workflows: [], notes: [] } as ProjectSnapshot;
    const shown = () => [...host.querySelectorAll('.board-card-wrap[data-card-id], .planner-table-view tr[data-card-id]')]
      .map(item => item.getAttribute('data-card-id')).sort();
    const { choose } = filterChoice(host, 'Filter by area');
    const render = (next = snapshot) => act(async () => root.render(<BoardView snapshot={next} mutate={(action) => action()} language="en" />));
    await render();
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.board-layout-switch button')].find(button => button.textContent === layout)!.click(); });
    await choose('Entrance');
    expect(shown()).toEqual(['door', 'light']);
    expect(host.querySelector('.board-active-filters')?.textContent).toContain('Entrance');
    expect(host.querySelector('.board-filter-options summary')?.textContent).toContain('active');
    await choose('No area');
    expect(shown()).toEqual(['loose']);
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Clear all filters"]')!.click());
    expect(shown()).toEqual(['door', 'light', 'loose', 'till']);
    await choose('Billing');
    await render({ ...snapshot, cards: snapshot.cards.filter(card => card.id !== 'till') });
    expect(shown()).toEqual(['door', 'light', 'loose']);
  });

  const enterTitle = (input: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const send = (form: HTMLFormElement) => act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });

  it.each(['Kanban', 'Table'])('creates a task in the filtered column from the %s toolbar', async (layout) => {
    const { filter, projectId, createCard } = await filteredBoard(layout);
    const form = document.querySelector<HTMLFormElement>('.task-composer form')!;
    const input = form.querySelector('input')!;
    expect(form.querySelector('select')!.value).toBe('review');
    expect(document.activeElement).toBe(input);
    await enterTitle(input, 'Verify sign-in');
    await send(form);
    expect(createCard).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ projectId, columnId: 'review', title: 'Verify sign-in' }));
    expect(filter.value).toBe('Review');
    expect(document.querySelector('.task-composer')).toBeNull();
  });

  it.each(['Kanban', 'Table'])('recovers the %s view when the filtered column disappears without redirecting a draft', async (layout) => {
    const { host, filter, createCard, removeReview } = await filteredBoard(layout);
    expect(host.querySelector('[data-card-id="active"]')).toBeNull();
    const form = document.querySelector<HTMLFormElement>('.task-composer form')!;
    await enterTitle(form.querySelector('input')!, 'Verify sign-in');
    await removeReview();
    expect(filter.value).toBe('');
    expect(host.querySelector('[data-card-id="active"]')).not.toBeNull();
    expect(form.querySelector('input')!.value).toBe('Verify sign-in');
    expect(form.querySelector('select')!.value).toBe('');
    expect(form.querySelector<HTMLButtonElement>('[type=submit]')!.disabled).toBe(true);
    await send(form);
    expect(createCard).not.toHaveBeenCalled();
    await act(async () => { form.querySelector('select')!.value = 'todo'; form.querySelector('select')!.dispatchEvent(new Event('change', { bubbles: true })); });
    await send(form);
    expect(createCard).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ columnId: 'todo', title: 'Verify sign-in' }));
  });

  it('takes a quickly typed title and its column along into the full form', async () => {
    const { host, projectId, createCard } = await filteredBoard('Kanban', false);
    await act(async () => { host.querySelector<HTMLButtonElement>('[data-column-id="review"] .column-add-task')!.click(); });
    await enterTitle(host.querySelector<HTMLInputElement>('.new-card-form input')!, 'Verify sign-in');
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.new-card-form button')].find(button => button.textContent === 'Add details')!.click(); });
    const form = document.querySelector<HTMLFormElement>('.task-composer form')!;
    expect(form.querySelector('input')!.value).toBe('Verify sign-in');
    expect(form.querySelector('select')!.value).toBe('review');
    await act(async () => { document.querySelector<HTMLButtonElement>('.task-composer-head button')!.click(); });
    expect(host.querySelector<HTMLInputElement>('.new-card-form input')!.value).toBe('Verify sign-in');
    await send(host.querySelector<HTMLFormElement>('.new-card-form')!);
    expect(createCard).toHaveBeenCalledExactlyOnceWith({ projectId, columnId: 'review', title: 'Verify sign-in' });
  });

  it.each([['card', '.new-card-form', 'createCard'], ['column', '.new-column-form', 'createColumn']])('adds one %s when its button is pressed twice', async (_kind, form, call) => {
    const { host } = await filteredBoard('Kanban', false);
    // The first attempt is refused. The second one is still being saved when the third press arrives.
    const create = vi.fn().mockResolvedValueOnce(null).mockReturnValue(new Promise(() => undefined));
    Object.assign(window.studio, { [call]: create });
    await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Clear all filters"]')!.click(); });
    await act(async () => { host.querySelector<HTMLButtonElement>('[data-column-id="review"] .column-add-task')!.click(); });
    await enterTitle(host.querySelector<HTMLInputElement>(form + ' input')!, 'Verify sign-in');
    for (let press = 0; press < 3; press++) await send(host.querySelector<HTMLFormElement>(form)!);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('saves the table date through the canonical local card API', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const updateCard = vi.fn().mockResolvedValue({ ...cards[0], plannedDueDate: '2026-03-05' });
    Object.defineProperty(window, 'studio', { configurable: true, value: { updateCard } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const snapshot = {
      project: { id: 'planner-date-test', name: 'Sample', path: 'C:\\sample', createdAt: stamp },
      columns: [{ id: 'todo', projectId: 'planner-date-test', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
      cards: [{ ...cards[0]!, projectId: 'planner-date-test', plannedDueDate: '2026-02-11' }], agents: [], sessions: [], workflows: [], notes: [],
    } as ProjectSnapshot;
    try {
      await act(async () => { root.render(<BoardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} language="en" />); });
      await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.board-layout-switch button')].find((button) => button.textContent === 'Table')!.click(); });
      await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Edit due date for Aktive Suche"]')!.click(); });
      const form = host.querySelector<HTMLFormElement>('.planner-table-edit-row form')!;
      const input = form.querySelector<HTMLInputElement>('input[type="date"]')!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      await act(async () => { setter.call(input, '2026-03-05'); input.dispatchEvent(new Event('input', { bubbles: true })); });
      await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
      expect(updateCard).toHaveBeenCalledWith({ id: 'active', planningArea: null, nextStep: null, plannedDueDate: '2026-03-05' });
      expect(host.querySelector('.planner-table-view')).not.toBeNull();
    } finally {
      await act(async () => { root.unmount(); });
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      if (previousApi) Object.defineProperty(window, 'studio', previousApi);
      else Reflect.deleteProperty(window, 'studio');
      window.localStorage.removeItem('branchloom:board-layout:v1:planner-date-test');
      host.remove();
    }
  });
  it('creates a task from the table without switching layout or starting an agent', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const createCard = vi.fn().mockResolvedValue({ ...cards[0], id: 'new-card', title: 'Review sign-in' });
    const startCardAgent = vi.fn();
    Object.defineProperty(window, 'studio', { configurable: true, value: { createCard, startCardAgent } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const snapshot = {
      project: { id: 'planner-create-test', name: 'Sample', path: 'C:\\sample', createdAt: stamp },
      columns: [{ id: 'todo', projectId: 'planner-create-test', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
      cards: [{ ...cards[0]!, projectId: 'planner-create-test' }], agents: [], sessions: [], workflows: [], notes: [],
    } as ProjectSnapshot;
    try {
      await act(async () => { root.render(<BoardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} language="en" />); });
      await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.board-layout-switch button')].find((button) => button.textContent === 'Table')!.click(); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.board-new-task')!.click(); });
      expect(host.querySelector('.planner-table-view')).not.toBeNull();
      expect(host.querySelector('.board-column')).toBeNull();
      const form = document.querySelector<HTMLFormElement>('.task-composer form')!;
      await enterTitle(form.querySelector('input')!, 'Review sign-in');
      await send(form);
      expect(createCard).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ projectId: 'planner-create-test', columnId: 'todo', title: 'Review sign-in' }));
      expect(startCardAgent).not.toHaveBeenCalled();
      expect(host.querySelector('.planner-table-view')).not.toBeNull();
      expect(document.querySelector('.task-composer')).toBeNull();
    } finally {
      await act(async () => { root.unmount(); });
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      if (previousApi) Object.defineProperty(window, 'studio', previousApi);
      else Reflect.deleteProperty(window, 'studio');
      window.localStorage.removeItem('branchloom:board-layout:v1:planner-create-test');
      host.remove();
    }
  });
  it('switches real cards between Kanban and the saved table view without changing the board', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const snapshot = {
      project: { id: 'planner-test', name: 'Sample', path: 'C:\\sample', createdAt: stamp },
      columns: [{ id: 'todo', projectId: 'planner-test', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
      cards: [{ ...cards[0]!, projectId: 'planner-test' }], agents: [], sessions: [], workflows: [], notes: [],
    } as ProjectSnapshot;
    const key = 'branchloom:board-layout:v1:planner-test';
    try {
      await act(async () => { root.render(<BoardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} />); });
      expect(host.querySelector('.board-column')).not.toBeNull();
      await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.board-layout-switch button')].find((button) => button.textContent === 'Tabelle')!.click(); });
      expect(host.querySelector('.planner-table-view tr[data-card-id="active"]')?.textContent).toContain('Aktive Suche');
      expect(host.querySelector('.board-column')).toBeNull();
      expect(readBoardLayout(window.localStorage, 'planner-test')).toBe('table');
      await act(async () => { root.unmount(); });
      const resumed = createRoot(host);
      try {
        await act(async () => { resumed.render(<BoardView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} />); });
        expect(host.querySelector('.planner-table-view')).not.toBeNull();
      } finally { await act(async () => { resumed.unmount(); }); }
    } finally {
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      window.localStorage.removeItem(key);
      host.remove();
    }
  });
  it('remembers a visual due-date sort per local project without moving cards or starting an agent', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const startCardAgent = vi.fn();
    Object.defineProperty(window, 'studio', { configurable: true, value: { startCardAgent } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const projectId = 'planner-sort-test';
    const snapshot = {
      project: { id: projectId, name: 'Sample', path: 'C:\\sample', createdAt: stamp },
      columns: [{ id: 'todo', projectId, name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
      cards: [
        { ...cards[0]!, projectId, id: 'later', position: 0, plannedDueDate: '2026-03-05' },
        { ...cards[0]!, projectId, id: 'earlier', position: 1, plannedDueDate: '2026-02-11' },
        { ...cards[0]!, projectId, id: 'none', position: 2, plannedDueDate: null },
      ], agents: [], sessions: [], workflows: [], notes: [],
    } as ProjectSnapshot;
    const mutate = vi.fn(async <T,>(action: () => Promise<T>) => action());
    const order = () => [...host.querySelectorAll<HTMLTableRowElement>('.planner-table-view tr[data-card-id]')].map((row) => row.dataset.cardId);
    try {
      await act(async () => { root.render(<BoardView snapshot={snapshot} mutate={mutate} language="en" />); });
      await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.board-layout-switch button')].find((button) => button.textContent === 'Table')!.click(); });
      expect(order()).toEqual(['later', 'earlier', 'none']);
      const select = host.querySelector<HTMLSelectElement>('[aria-label="Sort task table"]')!;
      expect(select.value).toBe('board');
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      await act(async () => { setter.call(select, 'due'); select.dispatchEvent(new Event('change', { bubbles: true })); });
      expect(order()).toEqual(['earlier', 'later', 'none']);
      expect(readBoardTableSort(window.localStorage, projectId)).toBe('due');
      expect(readBoardTableSort(window.localStorage, 'other-project')).toBe('board');
      expect([...host.querySelectorAll('.planner-table-source')].some((item) => item.textContent?.includes('Agent order stays unchanged'))).toBe(true);
      await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.board-layout-switch button')].find((button) => button.textContent === 'Kanban')!.click(); });
      expect([...host.querySelectorAll('.board-column .board-card-wrap')].map((card) => card.getAttribute('data-card-id'))).toEqual(['later', 'earlier', 'none']);
      expect(mutate).not.toHaveBeenCalled();
      expect(startCardAgent).not.toHaveBeenCalled();
      await act(async () => { root.unmount(); });
      const resumed = createRoot(host);
      try {
        await act(async () => { resumed.render(<BoardView snapshot={snapshot} mutate={mutate} language="en" />); });
        await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.board-layout-switch button')].find((button) => button.textContent === 'Table')!.click(); });
        expect(host.querySelector<HTMLSelectElement>('[aria-label="Sort task table"]')?.value).toBe('due');
        expect(order()).toEqual(['earlier', 'later', 'none']);
      } finally { await act(async () => { resumed.unmount(); }); }
    } finally {
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      if (previousApi) Object.defineProperty(window, 'studio', previousApi);
      else Reflect.deleteProperty(window, 'studio');
      window.localStorage.removeItem(`branchloom:board-layout:v1:${projectId}`);
      window.localStorage.removeItem(`branchloom:board-table-sort:v1:${projectId}`);
      host.remove();
    }
  });
  it('falls back to board order for a corrupt or unavailable personal sort preference', () => {
    expect(readBoardTableSort({ getItem: () => 'later' }, 'p')).toBe('board');
    expect(readBoardTableSort({ getItem: () => { throw new Error('Storage unavailable'); } }, 'p')).toBe('board');
    const storage = { value: '', setItem(_key: string, value: string) { this.value = value; }, getItem() { return this.value; } };
    saveBoardTableSort(storage, 'p', 'due');
    expect(readBoardTableSort(storage, 'p')).toBe('due');
  });
  it('closes the card move form on cancel and returns focus to the card', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const onNavigate = vi.fn();
    Object.defineProperty(window, 'studio', { configurable: true, value: { cardRunGate: vi.fn().mockResolvedValue({ cardId: 'active', projectId: 'p', dependencies: [] }) } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const snapshot = {
      project: { id: 'p', name: 'Sample', path: 'C:\\sample', createdAt: stamp },
      columns: [
        { id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null },
        { id: 'done', projectId: 'p', name: 'Done', position: 1, autoStart: false, agentId: null, model: null, effort: null },
      ], cards: [cards[0]!], agents: [], sessions: [], workflows: [], notes: [],
    } as ProjectSnapshot;
    try {
      await act(async () => { root.render(createElement(BoardView, { snapshot, mutate: async <T,>(action: () => Promise<T>) => action(), decisionCount: 2, onNavigate })); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.column-header-add')!.click(); });
      expect(host.querySelector<HTMLInputElement>('.new-card-form input')?.getAttribute('aria-label')).toBe('Neue Karte');
      await act(async () => { host.querySelector<HTMLButtonElement>('.new-card-form button[aria-label="Abbrechen"]')!.click(); });
      // The menu on the left already counts open decisions. Without a run they get no row of their own.
      expect(host.querySelector('.board-live-strip')).toBeNull();
      const run = { id: 'run', cardId: 'active', projectId: 'p', agentId: 'a', state: 'running', output: '', startedAt: stamp, endedAt: null, exitCode: null };
      await act(async () => { root.render(createElement(BoardView, { snapshot: { ...snapshot, sessions: [run] } as ProjectSnapshot, mutate: async <T,>(action: () => Promise<T>) => action(), decisionCount: 2, onNavigate })); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.board-decision-link')!.click(); });
      expect(onNavigate).toHaveBeenCalledWith('decisions');
      expect(host.querySelector('.board-decision-link')?.getAttribute('aria-label')).toBe('2 Entscheidungen offen');
      await act(async () => { root.render(createElement(BoardView, { snapshot, mutate: async <T,>(action: () => Promise<T>) => action(), decisionCount: 2, onNavigate })); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.card-quick-trigger')!.click(); });
      await act(async () => { [...document.querySelectorAll<HTMLButtonElement>('.card-quick-actions button')].find((button) => button.textContent?.includes('Verschieben'))!.click(); });
      expect(document.querySelector('.card-move-form')).not.toBeNull();
      await act(async () => { document.querySelector<HTMLButtonElement>('.card-move-actions .secondary-button')!.click(); });
      expect(document.querySelector('.card-move-form')).toBeNull();
      expect(host.querySelector('.card-quick-trigger')?.getAttribute('aria-expanded')).toBe('false');
      const moveTeamCard = vi.fn().mockResolvedValue({ cardId: 'active', columnId: 'done', revision: 5, agentLaunch: null });
      Object.assign(window.studio, { moveTeamCard, hostedTeamMemberActivity: vi.fn().mockResolvedValue({ ownerMemberId: 'owner', runs: [], recent: [] }) });
      await act(async () => { root.render(createElement(BoardView, { snapshot: { ...snapshot,
        team: { workspaceId: 'workspace', revisions: { active: 4 } } }, mutate: async <T,>(action: () => Promise<T>) => action(), onNavigate })); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.card-quick-trigger')!.click(); });
      await act(async () => { [...document.querySelectorAll<HTMLButtonElement>('.card-quick-actions button')].find((button) => button.textContent?.includes('Verschieben'))!.click(); });
      await act(async () => { document.querySelector<HTMLButtonElement>('.card-move-actions .primary-button')!.click(); });
      expect(moveTeamCard).toHaveBeenCalledWith({ workspaceId: 'workspace', expectedMemberId: 'owner', projectId: 'p', cardId: 'active',
        columnId: 'done', expectedRevision: 4, expectedAutoStart: false, mutationId: expect.any(String) });
      // A column that wants an approval gets it from the dialog, for the run that the board shows.
      moveTeamCard.mockClear();
      await act(async () => { root.render(createElement(BoardView, { snapshot: { ...snapshot, team: { workspaceId: 'workspace', revisions: { active: 4 } }, phaseRuns: { active: 'run-1' },
        phaseRules: { todo: { start: 'none', access: 'profile', next: 'approval', nextColumnId: null } } }, mutate: async <T,>(action: () => Promise<T>) => action(), onNavigate })); });
      await act(async () => { host.querySelector<HTMLButtonElement>('.card-quick-trigger')!.click(); });
      await act(async () => { [...document.querySelectorAll<HTMLButtonElement>('.card-quick-actions button')].find((button) => button.textContent?.includes('Verschieben'))!.click(); });
      await act(async () => { document.querySelector<HTMLButtonElement>('.card-move-actions .primary-button')!.click(); });
      expect(moveTeamCard).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ columnId: 'done', approval: { runId: 'run-1' } }));
    } finally {
      await act(async () => { root.unmount(); });
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      if (previousApi) Object.defineProperty(window, 'studio', previousApi);
      else Reflect.deleteProperty(window, 'studio');
      host.remove();
    }
  });
  it('offers keyboard moves only for active cards and ignores modified shortcuts', () => {
    const columns = [
      { id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null },
      { id: 'done', projectId: 'p', name: 'Done', position: 1, autoStart: true, agentId: 'agent', model: null, effort: null },
    ];
    expect(moveDestinations(columns, cards[0]!).map((column) => column.id)).toEqual(['done']);
    expect(moveDestinations(columns, cards[1]!)).toEqual([]);
    expect(moveDestinations(columns.slice(0, 1), cards[0]!)).toEqual([]);
    expect(isMoveShortcut({ key: 'm', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false })).toBe(true);
    expect(isMoveShortcut({ key: 'M', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false })).toBe(true);
    expect(isMoveShortcut({ key: 'm', altKey: false, ctrlKey: true, metaKey: false, shiftKey: false })).toBe(false);
    expect(isMoveShortcut({ key: 'Enter', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false })).toBe(false);
  });

  it('filters by text, column and archive state without removing stored cards', () => {
    expect(filterBoardCards(cards, { query: '', columnId: '', visibility: 'active' }).map((card) => card.id)).toEqual(['active']);
    expect(filterBoardCards(cards, { query: 'historie', columnId: '', visibility: 'all' }).map((card) => card.id)).toEqual(['archived']);
    expect(filterBoardCards(cards, { query: '', columnId: 'done', visibility: 'archived' }).map((card) => card.id)).toEqual(['archived']);
    expect(filterBoardCards(cards, { query: '', columnId: 'todo', visibility: 'archived' })).toEqual([]);
    expect(cards).toHaveLength(2);
  });

  it('combines exact priority and label filters and searches label text', () => {
    expect(filterBoardCards(cards, { query: '', columnId: '', visibility: 'all', priority: 'urgent', label: 'kundenmail' }).map((card) => card.id)).toEqual(['active']);
    expect(filterBoardCards(cards, { query: '', columnId: '', visibility: 'all', priority: 'low', label: 'Kundenmail' })).toEqual([]);
    expect(filterBoardCards(cards, { query: 'heute', columnId: '', visibility: 'active' }).map((card) => card.id)).toEqual(['active']);
  });

  it('renders only active cards on the normal board and exposes archive filter', () => {
    const snapshot: ProjectSnapshot = {
      project: { id: 'p', name: 'Synthetic', path: 'C:\\test', createdAt: stamp },
      columns: [
        { id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null },
        { id: 'done', projectId: 'p', name: 'Done', position: 1, autoStart: true, agentId: 'agent', model: null, effort: null },
      ],
      cards, agents: [{ id: 'agent', name: 'Atlas', kind: 'custom', command: 'node', args: [], model: null, enabled: true }], sessions: [], workflows: [], notes: [],
      queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
    };
    const html = renderToStaticMarkup(createElement(BoardView, { snapshot, mutate: async <T,>(action: () => Promise<T>) => action() }));
    expect(html).toContain('Aktive Suche');
    expect(html).toContain('board-project-masthead');
    expect(html).toContain('1 Karte · 2 Spalten');
    expect(html).toContain('aria-label="Ohne Spaltenagent"');
    expect(html).toContain('aria-label="Agent startet automatisch"');
    expect(html).not.toContain('board-live-strip');
    expect(html).not.toContain('Alte Aufgabe');
    expect(html).toContain('Archiv (1)');
    expect(html).toContain('Karten suchen');
    expect(html).toContain('Priorität filtern');
    expect(html).toContain('Label filtern');
    expect(html).toContain('Dringend');
    expect(html).toContain('#active');
    expect(html).toContain('Kundenmail');
    // A card without agent and run has nothing to say about either.
    expect(html).not.toContain('Kein Agent zugewiesen');
    expect(html).not.toContain('task-card-footer');
    expect(html).toContain('Spalte filtern');
    expect(html).toContain('role="search"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('aria-keyshortcuts="M"');
    expect(html).toContain('Karte „Aktive Suche“ in „To Do“ öffnen');
    expect(html).toContain('Schnellaktionen für „Aktive Suche“');
    expect(html).toContain('aria-expanded="false"');
    const activePanel = renderToStaticMarkup(createElement(CardPanel, { card: cards[0]!, snapshot, mutate: async <T,>(action: () => Promise<T>) => action(), onClose: () => undefined }));
    expect(activePanel).toContain('placeholder="Suchen oder neu eingeben"');
    expect(activePanel).toContain('aria-label="Label Kundenmail entfernen"');
    expect(activePanel).toContain('aria-label="Label Heute entfernen"');
    expect(activePanel).toContain('<option value="urgent" selected=""');
    const archived = renderToStaticMarkup(createElement(CardPanel, { card: cards[1]!, snapshot, mutate: async <T,>(action: () => Promise<T>) => action(), onClose: () => undefined }));
    expect(archived).toContain('Wiederherstellen');
    expect(archived).toContain('ARCHIVIERT');
    expect(archived).toContain('disabled=""');
  });

  it('shows the configured column agent and the actual running agent without an empty run footer', () => {
    const snapshot: ProjectSnapshot = {
      project: { id: 'p', name: 'Synthetic', path: 'C:\\test', createdAt: stamp },
      columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: true, agentId: 'codex', model: null, effort: null }],
      cards: [cards[0]!],
      agents: [
        { id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true },
        { id: 'gemini', name: 'Gemini', kind: 'gemini', role: 'testing', command: 'gemini', args: [], model: null, enabled: true },
      ],
      sessions: [], workflows: [], notes: [],
      queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
    };
    const ready = renderToStaticMarkup(createElement(BoardView, { snapshot, mutate: async <T,>(action: () => Promise<T>) => action() }));
    const board = (html: string) => new DOMParser().parseFromString(html, 'text/html');
    expect(board(ready).querySelector('.task-card-agent-state')?.textContent).toBe('Codex · Start beim Verschieben');
    expect(ready).not.toContain('Noch kein Lauf');

    snapshot.sessions = [{ id: 'run', projectId: 'p', cardId: 'active', agentId: 'gemini', state: 'running', startedAt: stamp, endedAt: null, exitCode: null, output: '', codexThreadId: null, worktreePath: null }];
    const running = renderToStaticMarkup(createElement(BoardView, { snapshot, mutate: async <T,>(action: () => Promise<T>) => action() }));
    const live = board(running);
    expect(live.querySelector('.task-card-agent-state')?.textContent).toBe('Gemini arbeitet');
    expect(live.querySelector('.task-card')?.getAttribute('aria-describedby')?.split(' ')).toContain('board-card-agent-active');
    expect(live.querySelector('.board-live-strip')?.textContent).toContain('1 Agent aktiv');
    expect(live.querySelector('.board-live-strip button')?.textContent).toBe('Gemini → Aktive Suche');
    expect(live.querySelectorAll('.task-card-agent-state .agent-identity[data-kind="gemini"][data-role="testing"], .board-live-strip .agent-identity[data-kind="gemini"][data-role="testing"]')).toHaveLength(2);
    expect(live.body.textContent).not.toContain('Codex arbeitet');

    snapshot.sessions = [{ ...snapshot.sessions[0]!, state: 'failed', endedAt: stamp, exitCode: 1 }];
    const failed = renderToStaticMarkup(createElement(BoardView, { snapshot, mutate: async <T,>(action: () => Promise<T>) => action() }));
    const failedState = board(failed).querySelector('.task-card-agent-state');
    expect(failedState?.textContent).toBe('Gemini · Lauf fehlgeschlagen');
    expect(failedState?.querySelector('.agent-identity')?.getAttribute('data-kind')).toBe('gemini');
    expect(failed).toContain('data-run-state="failed"');
    expect(failedState?.textContent).not.toContain('Gemini arbeitet');

    snapshot.sessions = [{ ...snapshot.sessions[0]!, state: 'stopped', exitCode: null }];
    const stopped = renderToStaticMarkup(createElement(BoardView, { snapshot, mutate: async <T,>(action: () => Promise<T>) => action() }));
    expect(board(stopped).querySelector('.task-card-agent-state')?.textContent).toBe('Gemini · Lauf gestoppt');
  });

  it('keeps session controls in the card drawer instead of claiming a universal resume action', () => {
    const snapshot: ProjectSnapshot = {
      project: { id: 'p', name: 'Synthetic', path: 'C:\\test', createdAt: stamp },
      columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
      cards: [cards[0]!],
      agents: [{ id: 'agent', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
      sessions: [{ id: 'run', projectId: 'p', cardId: 'active', agentId: 'agent', state: 'exited', startedAt: stamp, endedAt: stamp, exitCode: 0, output: '', codexThreadId: 'thread', worktreePath: 'C:\\synthetic-worktree' }],
      workflows: [], notes: [],
      queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
    };
    const board = renderToStaticMarkup(createElement(BoardView, { snapshot, mutate: async <T,>(action: () => Promise<T>) => action() }));
    expect(board).toContain('Schnellaktionen für „Aktive Suche“');
    expect(board).not.toContain('Resume Session');
    const panel = renderToStaticMarkup(createElement(CardPanel, { card: cards[0]!, snapshot, mutate: async <T,>(action: () => Promise<T>) => action(), onClose: () => undefined, onOpenCard: () => undefined, focusSession: true }));
    expect(panel).toContain('Dieses Gespräch fortsetzen');
    expect(panel).toContain('tabindex="-1"');
  });

  it('marks a card of the manager and says that it waits for its start', () => {
    const board = (held: boolean) => renderToStaticMarkup(createElement(BoardView, { mutate: async <T,>(action: () => Promise<T>) => action(), snapshot: {
      project: { id: 'p', name: 'Sample', path: 'C:\\test', createdAt: stamp }, columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
      cards: [cards[0]!], agents: [], sessions: [], workflows: [], notes: [], managerCards: { active: { because: null, at: stamp, held } } } as unknown as ProjectSnapshot }));
    expect(board(true)).toContain('Vom Manager');
    expect(board(true)).toContain('wartet auf deinen Start');
    expect(board(false)).toContain('Vom Manager');
    expect(board(false)).not.toContain('wartet auf deinen Start');
  });

  it('keeps QA reachable in the toolbar and hides empty bulk controls', () => {
    const snapshot: ProjectSnapshot = {
      project: { id: 'p', name: 'Empty', path: 'C:\\test', createdAt: stamp },
      columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
      cards: [], agents: [], sessions: [], workflows: [], notes: [],
    };
    const html = renderToStaticMarkup(createElement(BoardView, { snapshot, mutate: async <T,>(action: () => Promise<T>) => action() }));
    expect(html).toMatch(/class="board-project-masthead"[\s\S]*class="board-more-tools-content"[\s\S]*class="qa-coverage"/);
    expect(html).toContain('UI-Prüfung');
    expect(html).not.toContain('Sichtbare aktive Karten auswählen');
    expect(html).not.toContain('class="board-bulk-actions"');
    expect(html).toContain('Erstelle unten deine erste Aufgabe. Verschiebe sie später zwischen den Spalten.');
    expect(html).not.toContain('Karten hierher ziehen');
  });

  it('guides only the first empty column and distinguishes filtered empty results', () => {
    expect(boardEmptyMessage(0, false, false)).toContain('erste Aufgabe');
    expect(boardEmptyMessage(1, false, false)).toBeNull();
    expect(boardEmptyMessage(0, true, false)).toBeNull();
    expect(boardEmptyMessage(0, false, true)).toBe('Keine passenden Karten');
  });
});
