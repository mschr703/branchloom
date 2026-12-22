// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Card, Column, Session } from '../../src/shared/types';
import { groupPlannerCards, latestCardSession } from '../../src/renderer/planner-table-model';
import { PlannerTableView, plannedDateDraft } from '../../src/renderer/components/PlannerTableView';

const stamp = '2026-01-01T10:00:00.000Z';
const columns: Column[] = [
  { id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null },
  { id: 'review', projectId: 'p', name: 'Review', position: 1, autoStart: false, agentId: null, model: null, effort: null },
];
const cards: Card[] = [
  { id: 'first', projectId: 'p', columnId: 'todo', title: 'Plan invitation', description: 'Agree on membership flow', priority: 'high', labels: ['Team'], wireframeRequired: false, position: 0, createdAt: stamp, updatedAt: stamp, archivedAt: null, assigneeMemberId: 'member', plannedDueDate: '2026-02-11' },
  { id: 'second', projectId: 'p', columnId: 'review', title: 'Review access', description: '', priority: 'medium', labels: ['Team', 'Security'], wireframeRequired: false, position: 1, createdAt: stamp, updatedAt: stamp, archivedAt: null, assigneeMemberId: null },
  { id: 'third', projectId: 'p', columnId: 'todo', title: 'Check task view', description: '', priority: 'none', labels: [], wireframeRequired: false, position: 2, createdAt: stamp, updatedAt: stamp, archivedAt: null, assigneeMemberId: null },
];
const sessions: Session[] = [{ id: 'running', projectId: 'p', cardId: 'first', agentId: 'agent', state: 'running', startedAt: stamp, endedAt: null, exitCode: null, output: '' }];

it('groups the same saved cards by label area or actual workflow column', () => {
  expect(groupPlannerCards(cards, columns, 'area').map((group) => [group.label, group.cards.map((card) => card.id)])).toEqual([
    ['Team', ['first', 'second']], ['', ['third']],
  ]);
  expect(groupPlannerCards(cards, columns, 'stage').map((group) => [group.label, group.cards.map((card) => card.id)])).toEqual([
    ['To Do', ['first', 'third']], ['Review', ['second']],
  ]);
  expect(cards).toHaveLength(3);
});

it('sorts dated tasks only within their planning group and puts missing or invalid dates last', () => {
  const sample = [
    { ...cards[0]!, id: 'later', planningArea: 'Access', plannedDueDate: '2026-03-05', position: 0 },
    { ...cards[0]!, id: 'missing', planningArea: 'Access', plannedDueDate: null, position: 1 },
    { ...cards[0]!, id: 'earlier', planningArea: 'Access', plannedDueDate: '2026-02-11', position: 2 },
    { ...cards[0]!, id: 'invalid', planningArea: 'Access', plannedDueDate: '2026-02-30', position: 3 },
    { ...cards[1]!, id: 'other', planningArea: 'Review', plannedDueDate: '2026-01-01', position: 0 },
  ];
  expect(groupPlannerCards(sample, columns, 'area', 'board').map((group) => group.cards.map((card) => card.id))).toEqual([
    ['later', 'missing', 'earlier', 'invalid'], ['other'],
  ]);
  expect(groupPlannerCards(sample, columns, 'area', 'due').map((group) => group.cards.map((card) => card.id))).toEqual([
    ['earlier', 'later', 'missing', 'invalid'], ['other'],
  ]);
  expect(groupPlannerCards(sample, columns, 'stage', 'due').map((group) => group.cards.map((card) => card.id))).toEqual([
    ['earlier', 'later', 'missing', 'invalid'], ['other'],
  ]);
  expect(sample.map((card) => card.id)).toEqual(['later', 'missing', 'earlier', 'invalid', 'other']);
});

it('keeps an active card run visible even if another run ended later', () => {
  expect(latestCardSession([
    sessions[0]!,
    { ...sessions[0]!, id: 'later-finished', state: 'exited', startedAt: '2026-01-01T10:30:00.000Z' },
  ], 'first')?.id).toBe('running');
});

it('shows only saved responsibility, date and observed session state', () => {
  const html = renderToStaticMarkup(<PlannerTableView cards={cards} columns={columns} sessions={sessions} projectMembers={[{ id: 'member', displayName: 'Alex Lee', role: 'member', roleRevision: 1, projectAccess: 'edit', canEditDraft: true, canManageTask: true, canStartAgent: true }]} groupBy="area" language="de" onOpenCard={() => undefined} />);
  expect(html).toContain('Alex Lee');
  expect(html).toContain('11. Feb. 2026');
  expect(html).toContain('Agent arbeitet');
  expect(html).toContain('Nicht festgelegt');
  expect(html).toContain('Ältere Karten behalten ihre bisherige Label-Gruppierung');
  expect(html).not.toContain('70%');
});

it('keeps a date-only planned deadline visible east of UTC+12', () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = 'Pacific/Auckland';
    const html = renderToStaticMarkup(<PlannerTableView cards={cards} columns={columns} sessions={sessions}
      projectMembers={null} groupBy="area" language="en" onOpenCard={() => undefined} />);
    expect(html).toContain('11 Feb 2026');
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

it('uses the dedicated area and manual next step while retaining actual run status', () => {
  const planned = { ...cards[0]!, planningArea: 'Access', nextStep: 'Agree on roles', labels: ['Team'] };
  const ungrouped = { ...cards[1]!, planningArea: null, nextStep: null };
  expect(groupPlannerCards([planned, ungrouped], columns, 'area').map((group) => group.label)).toEqual(['Access', '']);
  const html = renderToStaticMarkup(<PlannerTableView cards={[planned]} columns={columns} sessions={sessions}
    projectMembers={null} groupBy="area" language="de" onOpenCard={() => undefined} />);
  expect(html).toContain('Agree on roles');
  expect(html).toContain('Manuell gespeicherter Plan');
  expect(html).toContain('Agent arbeitet');
  const failed = renderToStaticMarkup(<PlannerTableView cards={[planned]} columns={columns}
    sessions={[{ ...sessions[0]!, state: 'failed', endedAt: stamp, exitCode: 1 }]}
    projectMembers={null} groupBy="area" language="de" onOpenCard={() => undefined} />);
  expect(failed).toContain('Agree on roles');
  expect(failed).toContain('Lauf fehlgeschlagen');
});

it('shows compact local labels under the title and keeps the existing run description accessible', () => {
  const task = { ...cards[0]!, labels: ['UI', 'Search', 'Docs', 'QA', 'API'], planningArea: 'Onboarding' };
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<PlannerTableView cards={[task, cards[2]!]} columns={columns} sessions={sessions}
    reportedRuns={new Map([[task.id, 'Saved run']])} projectMembers={null} groupBy="area" language="de" onOpenCard={() => undefined} />);
  const row = host.querySelector('[data-card-id="first"]')!;
  expect(row.getAttribute('data-area')).toBe('Onboarding');
  const button = row.querySelector('.planner-table-task > button')!;
  expect(button.getAttribute('aria-describedby')).toBe('planner-labels-first team-run-first');
  const labels = button.querySelectorAll('strong + #planner-labels-first .card-label');
  expect(Array.from(labels, label => label.textContent)).toEqual(['UI', 'Search', 'Docs', '+2']);
  expect(labels[3]?.getAttribute('aria-label')).toBe('QA, API');
  expect(button.querySelector('#team-run-first')?.textContent).toBe('Saved run');
  const empty = host.querySelector('[data-card-id="third"] .planner-table-task > button')!;
  expect(empty.querySelector('.task-card-metadata')).toBeNull();
  expect(empty.hasAttribute('aria-describedby')).toBe(false);
});

it('opens the selected real card from the table', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenCard = vi.fn();
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<PlannerTableView cards={cards} columns={columns} sessions={sessions} projectMembers={null} groupBy="stage" language="de" onOpenCard={onOpenCard} />); });
    const button = host.querySelector<HTMLButtonElement>('.planner-table-task button')!;
    button.focus();
    expect(document.activeElement).toBe(button);
    await act(async () => { button.click(); });
    expect(onOpenCard).toHaveBeenCalledWith('first');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('edits saved planning fields directly in a table row without opening or starting a card', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenCard = vi.fn();
  const onSavePlanning = vi.fn(async () => true);
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<PlannerTableView cards={[{ ...cards[0]!, planningArea: 'Team', nextStep: 'Check roles' }]} columns={columns} sessions={sessions} projectMembers={null} groupBy="area" language="de" onOpenCard={onOpenCard} onSavePlanning={onSavePlanning} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.planner-table-edit-trigger')!.click(); });
    const form = host.querySelector<HTMLFormElement>('.planner-table-edit-row form')!;
    const inputs = form.querySelectorAll<HTMLInputElement>('input');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(inputs[0], 'Access'); inputs[0]!.dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(inputs[1], '  Agree on access  '); inputs[1]!.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(onSavePlanning).toHaveBeenCalledWith('first', 'Access', 'Agree on access', '2026-02-11');
    expect(onOpenCard).not.toHaveBeenCalled();
    expect(host.querySelector('.planner-table-edit-row')).toBeNull();
    expect(host.querySelector('[role="status"]')?.textContent).toContain('gespeichert');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('edits the saved due date inline and keeps the card in the table', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenCard = vi.fn();
  const onSavePlanning = vi.fn(async () => true);
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<PlannerTableView cards={[cards[0]!]} columns={columns} sessions={sessions} projectMembers={null} groupBy="stage" language="en" onOpenCard={onOpenCard} onSavePlanning={onSavePlanning} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Edit due date for Plan invitation"]')!.click(); });
    const form = host.querySelector<HTMLFormElement>('.planner-table-edit-row form')!;
    const input = form.querySelector<HTMLInputElement>('input[type="date"]')!;
    expect(document.activeElement).toBe(input);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(input, '2026-03-05'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(onSavePlanning).toHaveBeenCalledWith('first', null, null, '2026-03-05');
    expect(onOpenCard).not.toHaveBeenCalled();
    expect(host.querySelector('.planner-table-edit-row')).toBeNull();
    expect(host.querySelector('.planner-table-task')).not.toBeNull();
  } finally {
    await act(async () => { root.unmount(); });
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('cancels a date edit without saving and rejects invalid calendar days', async () => {
  expect(plannedDateDraft('2026-03-05')).toBe('2026-03-05');
  expect(plannedDateDraft('')).toBeNull();
  expect(() => plannedDateDraft('2026-02-30')).toThrow('Invalid calendar date');
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onSavePlanning = vi.fn(async () => true);
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<PlannerTableView cards={[cards[0]!]} columns={columns} sessions={sessions} projectMembers={null} groupBy="stage" language="en" onOpenCard={() => undefined} onSavePlanning={onSavePlanning} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Edit due date for Plan invitation"]')!.click(); });
    const form = host.querySelector<HTMLFormElement>('.planner-table-edit-row form')!;
    const input = form.querySelector<HTMLInputElement>('input[type="date"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(input, '2026-03-05'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { form.querySelector<HTMLButtonElement>('.text-button')!.click(); });
    expect(onSavePlanning).not.toHaveBeenCalled();
    expect(host.querySelector('.planner-table-edit-row')).toBeNull();
    expect(host.querySelector('.planner-table-date')?.getAttribute('dateTime')).toBe('2026-02-11');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('keeps unsaved input on a failed update and cancels it with Escape', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onSavePlanning = vi.fn(async () => false);
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<PlannerTableView cards={[cards[0]!]} columns={columns} sessions={sessions} projectMembers={null} groupBy="area" language="de" onOpenCard={() => undefined} onSavePlanning={onSavePlanning} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.planner-table-edit-trigger')!.click(); });
    const form = host.querySelector<HTMLFormElement>('.planner-table-edit-row form')!;
    const input = form.querySelectorAll<HTMLInputElement>('input')[1]!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(input, 'Send review'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('nicht gespeichert');
    expect(input.value).toBe('Send review');
    await act(async () => { form.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    expect(host.querySelector('.planner-table-edit-row')).toBeNull();
  } finally {
    await act(async () => { root.unmount(); });
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('changes priority from the table without opening a card or starting work', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenCard = vi.fn();
  const onSavePriority = vi.fn(async () => true);
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<PlannerTableView cards={[cards[0]!]} columns={columns} sessions={sessions}
      projectMembers={null} groupBy="stage" language="en" onOpenCard={onOpenCard} onSavePriority={onSavePriority} />); });
    const select = host.querySelector<HTMLSelectElement>('[aria-label="Priority for Plan invitation"]')!;
    expect(select.value).toBe('high');
    await act(async () => { select.focus(); });
    expect(document.activeElement).toBe(select);
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(select, 'urgent'); select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(onSavePriority).toHaveBeenCalledExactlyOnceWith('first', 'urgent');
    expect(onOpenCard).not.toHaveBeenCalled();
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Priority saved');
    await act(async () => { root.render(<PlannerTableView cards={[{ ...cards[0]!, priority: 'urgent' }]} columns={columns}
      sessions={sessions} projectMembers={null} groupBy="stage" language="en" onOpenCard={onOpenCard} onSavePriority={onSavePriority} />); });
    expect(host.querySelector<HTMLSelectElement>('[aria-label="Priority for Plan invitation"]')?.value).toBe('urgent');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('restores the previous priority on save failure and keeps archived rows read-only', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onSavePriority = vi.fn(async () => false);
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root.render(<PlannerTableView cards={[cards[0]!, { ...cards[1]!, archivedAt: stamp }]}
      columns={columns} sessions={sessions} projectMembers={null} groupBy="stage" language="de"
      onOpenCard={() => undefined} onSavePriority={onSavePriority} />); });
    const select = host.querySelector<HTMLSelectElement>('[aria-label="Priorität für „Plan invitation“"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(select, 'low'); select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(onSavePriority).toHaveBeenCalledExactlyOnceWith('first', 'low');
    expect(select.value).toBe('high');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('nicht gespeichert');
    expect(host.querySelector('tr[data-card-id="second"] select')).toBeNull();
  } finally {
    await act(async () => { root.unmount(); });
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});
