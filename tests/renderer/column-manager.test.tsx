// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { ColumnManager, type ManagedColumn } from '../../src/renderer/components/ColumnManager';
import { BoardView } from '../../src/renderer/components/BoardView';
import type { ColumnPlanEntry } from '../../src/shared/column-plan';
import type { ProjectSnapshot } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
beforeEach(() => localStorage.clear());

const columns: ManagedColumn[] = [
  { id: 'todo', name: 'To Do', cards: 4, tint: 'default' },
  { id: 'doing', name: 'Doing', cards: 1, tint: 'blue', purpose: 'One person, one card.', symbol: 'code' },
  { id: 'done', name: 'Done', cards: 0, tint: 'default' },
];
type Props = Parameters<typeof ColumnManager>[0];

async function open(extra: Partial<Props> = {}) {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const save = vi.fn<(columns: ColumnPlanEntry[]) => Promise<void>>(async () => undefined);
  const onClose = vi.fn();
  let props: Props = { columns, revision: 'r1', source: 'Vending', queue: 'off', language: 'de', save, onClose, ...extra };
  const render = async (next: Partial<Props> = {}) => { props = { ...props, ...next }; await act(async () => root.render(<ColumnManager {...props} />)); };
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); });
  await render();
  const button = (name: string) => [...document.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name)!;
  const click = async (name: string) => { expect(button(name), name).toBeTruthy(); await act(async () => button(name).click()); };
  const type = async (label: string, value: string) => act(async () => {
    const field = [...document.querySelectorAll('label')].find(item => item.textContent!.startsWith(label))!
      .querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea')!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const key = async (name: string, value: string) => act(async () => {
    button(name).focus();
    button(name).dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }));
  });
  const names = () => [...document.querySelectorAll('.column-manager-row bdi')].map(item => item.textContent);
  return { host, render, save, onClose, button, click, type, key, names, text: () => document.body.textContent! };
}

it('compares every change before one save and leaves the board alone until then', async () => {
  const ui = await open({ focusId: 'doing' });
  expect(document.activeElement).toBe(document.querySelector('.column-manager input'));
  expect(ui.button('Änderungen prüfen').disabled).toBe(true);
  await ui.type('Name', 'Building');
  await ui.type('Zweck', 'One card\nper person.');
  await ui.click('Prüfung');
  await ui.key('Building verschieben', 'ArrowUp');
  expect(ui.names()).toEqual(['Building', 'To Do', 'Done']);
  expect(document.activeElement).toBe(ui.button('Building verschieben'));
  await ui.click('Änderungen prüfen');
  const rows = [...document.querySelectorAll('.column-manager-review tbody tr')].map(row => [...row.children].map(cell => cell.textContent));
  expect(rows).toEqual([['Position', '2', '1'], ['Name', 'Doing', 'Building'], ['Zweck', 'One person, one card.', 'One card per person.'],
    ['Symbol', 'Umsetzung', 'Prüfung']]);
  expect(ui.text()).toContain('Es startet kein Agent.');
  expect(ui.save).not.toHaveBeenCalled();
  await ui.click('Übernehmen');
  expect(ui.save).toHaveBeenCalledExactlyOnceWith([
    { id: 'doing', name: 'Building', purpose: 'One card per person.', symbol: 'review', tint: 'blue' },
    { id: 'todo', name: 'To Do', purpose: '', symbol: 'default', tint: 'default' },
    { id: 'done', name: 'Done', purpose: '', symbol: 'default', tint: 'default' },
  ]);
  expect(ui.onClose).toHaveBeenCalledOnce();
});

it('asks before it drops changes and changes nothing when they are discarded', async () => {
  const ui = await open();
  await ui.click('Abbrechen');
  expect(ui.onClose).toHaveBeenCalledOnce();
  await ui.click('Spalte hinzufügen');
  await ui.type('Name', 'Waiting');
  await ui.click('Abbrechen');
  expect(ui.onClose).toHaveBeenCalledOnce();
  await ui.click('Weiter bearbeiten');
  expect(ui.names()).toEqual(['To Do', 'Doing', 'Done', 'Waiting']);
  await act(async () => { document.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })); });
  await ui.click('Verwerfen');
  expect(ui.onClose).toHaveBeenCalledTimes(2);
  expect(ui.save).not.toHaveBeenCalled();
});

it('leads to the name that cannot be saved', async () => {
  const ui = await open();
  await ui.click('Spalte hinzufügen');
  await ui.type('Name', ' done ');
  await ui.click('To Do, 4 Karten');
  await ui.click('Änderungen prüfen');
  expect(document.querySelector('.column-manager-review')).toBeNull();
  const field = document.querySelector<HTMLInputElement>('.column-manager input')!;
  expect(field.getAttribute('aria-invalid')).toBe('true');
  expect(document.getElementById(field.getAttribute('aria-describedby')!)!.textContent).toBe('Diesen Namen gibt es schon. Wähle einen anderen.');
  expect(document.activeElement).toBe(field);
});

it('keeps own changes when somebody else saves first and shows the new comparison', async () => {
  const save = vi.fn().mockRejectedValue(Error("Error invoking remote method 'applyTeamColumnPlan': Error: Team data changed. Reload before retrying."));
  const ui = await open({ save, team: true, focusId: 'todo' });
  await ui.type('Zweck', 'Next tasks');
  await ui.click('Änderungen prüfen');
  await ui.render({ revision: 'r2', columns: [columns[2]!, { ...columns[0]!, name: 'Inbox' }, columns[1]!] });
  expect(document.querySelector('[role=alert]')!.textContent).toContain('Jemand hat die Spalten inzwischen geändert.');
  expect([...document.querySelectorAll('.column-manager-review tbody tr')].map(row => row.textContent)).toEqual(['ZweckLeerNext tasks']);
  await ui.click('Für das Team übernehmen');
  expect(save.mock.calls[0]![0]).toMatchObject([{ id: 'done' }, { id: 'todo', name: 'Inbox', purpose: 'Next tasks' }, { id: 'doing' }]);
  expect(ui.onClose).not.toHaveBeenCalled();
  expect(document.querySelector('[role=alert]')!.textContent).toContain('Deine Änderungen sind noch da.');
});

it('follows a newer board silently while nothing was changed here', async () => {
  const ui = await open();
  await ui.render({ revision: 'r2', columns: [...columns].reverse() });
  expect(ui.names()).toEqual(['Done', 'Doing', 'To Do']);
  expect(document.querySelector('[role=alert]')).toBeNull();
  expect(ui.button('Änderungen prüfen').disabled).toBe(true);
});

it('locks order and new columns while the queue runs', async () => {
  const ui = await open({ queue: 'running' });
  expect(ui.button('Doing verschieben').disabled).toBe(true);
  expect(ui.button('Spalte hinzufügen').disabled).toBe(true);
  expect(ui.text()).toContain('Die Warteschlange läuft.');
});

it('explains a queue that started before the save instead of asking to compare again', async () => {
  const ui = await open();
  await ui.key('Doing verschieben', 'ArrowUp');
  await ui.click('Änderungen prüfen');
  await ui.render({ queue: 'running' });
  expect(document.querySelector('.column-manager-review')!.textContent).toContain('Die Warteschlange läuft.');
  expect(ui.button('Übernehmen').disabled).toBe(true);
});

it('names a pending required review as the reason', async () => {
  const ui = await open({ team: true, language: 'en', focusId: 'doing', save: vi.fn().mockRejectedValue(Error('Eine Pflichtprüfung ist noch offen. Öffne die Prüfer der Karte und bestätige den aktuellen Stand.')) });
  await ui.type('Name', 'Finished');
  await ui.click('Review changes');
  await ui.click('Apply for the team');
  expect(document.querySelector('[role=alert]')!.textContent).toBe('Not saved: Cards in this column still wait for a required review. Finish it before the column gets this name.');
});

it('copies a setup into another project as an unsaved draft', async () => {
  const first = await open();
  expect(first.button('Aufbau aus „Vending“ einfügen')).toBeUndefined();
  await first.click('Aufbau kopieren');
  expect(first.text()).toContain('Aufbau kopiert.');
  await first.render({ source: 'Bakery', revision: 'x', columns: [{ id: 'z', name: 'doing', cards: 2 }] });
  await first.click('Aufbau aus „Vending“ einfügen');
  expect(first.names()).toEqual(['To Do', 'doing', 'Done']);
  expect(first.text()).toContain('noch nicht gespeichert');
  expect(first.save).not.toHaveBeenCalled();
});

it('shows purposes without any control to people who may only read', async () => {
  const ui = await open({ locked: 'readOnly', focusId: 'doing' });
  expect(ui.text()).toContain('One person, one card.');
  expect(ui.text()).toContain('Owner und Projekt-Admins können die Spalten ändern.');
  expect(document.querySelectorAll('.column-manager input, .column-manager textarea, .column-grip')).toHaveLength(0);
  expect(ui.button('Änderungen prüfen')).toBeUndefined();
  expect(ui.button('Aufbau kopieren')).toBeTruthy();
});

it('shows agent and rules in a tab of their own, only for saved columns, and says that they count at once', async () => {
  const details = vi.fn((id: string) => <p>Rules {id}</p>);
  const ui = await open({ details, removal: id => <button type="button">Remove {id}</button> });
  const panel = () => document.querySelector<HTMLElement>('.column-manager-flow')!.parentElement!;
  expect([panel().hidden, ui.button('Remove todo') !== undefined]).toEqual([true, true]);
  await ui.click('Agent und Ablauf');
  expect([panel().hidden, panel().textContent]).toEqual([false, 'Rules todo']);
  expect(document.querySelector('.column-manager-foot')!.textContent).toBe('Gilt sofortFertig');
  // Another column keeps the tab, so the agents of all columns can be set one after the other.
  await act(async () => document.querySelectorAll<HTMLButtonElement>('.column-manager-pick')[1]!.click());
  expect([panel().hidden, panel().textContent]).toEqual([false, 'Rules doing']);
  await ui.click('Spalte hinzufügen');
  expect(document.querySelector('.column-manager-flow')).toBeNull();
  expect(document.activeElement).toBe(document.querySelector('.column-manager input'));
  expect(ui.button('Remove doing')).toBeUndefined();
});

it('opens at the column of the pencil, saves the board once and keeps the refusal readable', async () => {
  const stamp = '2026-01-01T00:00:00Z';
  const snapshot: ProjectSnapshot = { columnOrderRevision: 'a'.repeat(64),
    project: { id: 'p', name: 'Vending', path: '/synthetic', createdAt: stamp }, cards: [], agents: [], sessions: [], workflows: [], notes: [],
    columns: ['To Do', 'Doing'].map((name, position) => ({ id: 'c' + position, projectId: 'p', name, position, agentId: null, model: null, effort: null, autoStart: false })),
    queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
    runPause: { state: 'active' } as ProjectSnapshot['runPause'] };
  const applyColumnPlan = vi.fn().mockRejectedValueOnce(Error("Error invoking remote method 'applyColumnPlan': Error: COLUMN_PLAN_NAME"))
    .mockResolvedValue({ columnOrderRevision: 'b'.repeat(64) });
  Object.defineProperty(window, 'studio', { configurable: true, value: { applyColumnPlan, phasePreview: () => new Promise(() => undefined) } });
  const refresh = vi.fn();
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); Reflect.deleteProperty(window, 'studio'); });
  await act(async () => root.render(<BoardView snapshot={snapshot} mutate={async action => { const result = await action(); refresh(); return result; }} />));
  const click = async (selector: string) => act(async () => document.querySelector<HTMLButtonElement>(selector)!.click());
  await click('[data-column-id="c1"] .column-settings-trigger');
  expect(document.querySelector<HTMLInputElement>('.column-manager input')!.value).toBe('Doing');
  expect(document.querySelector('.column-manager-flow')!.textContent).toContain('Wenn eine Karte hier ankommt');
  await click('.column-manager [data-tint="sand"][aria-pressed]');
  await click('.column-manager-foot .primary-button');
  await click('.column-manager-foot .primary-button');
  expect(applyColumnPlan).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', workspaceId: null, expectedOrder: 'a'.repeat(64), columns: [
    { id: 'c0', name: 'To Do', purpose: '', symbol: 'default', tint: 'default' }, { id: 'c1', name: 'Doing', purpose: '', symbol: 'default', tint: 'sand' }] });
  expect(document.querySelector('.column-manager [role=alert]')!.textContent).toBe('Nicht gespeichert: Diesen Namen gibt es schon. Wähle einen anderen.');
  await click('.column-manager-foot .primary-button');
  expect(document.querySelector('.column-manager')).toBeNull();
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(document.activeElement).toBe(document.querySelector('[data-column-id="c1"] .column-settings-trigger'));
});

it.each([['de', 'Der Manager liest ihn beim Einsortieren.'], ['en', 'The manager reads it when sorting cards.'], ['fr', 'Le gestionnaire la lit pour classer les cartes.'],
  ['zh-CN', '管理器整理卡片时会阅读它。'], ['ru', 'Менеджер читает его, когда распределяет карточки.']] as const)('says at the purpose who reads it (%s)', async (language, sentence) => {
  await open({ focusId: 'doing', language });
  const field = document.querySelector<HTMLTextAreaElement>('.column-manager-detail textarea')!;
  expect(document.getElementById(field.getAttribute('aria-describedby')!)!.textContent).toContain(sentence);
});
