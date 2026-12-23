// @vitest-environment jsdom
import { act, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { BoardCardLabels } from '../../src/renderer/components/BoardCardLabels';
import { BoardView } from '../../src/renderer/components/BoardView';
import { CardLabelAssignment } from '../../src/renderer/components/CardLabelAssignment';
import { CardLabelField } from '../../src/renderer/components/CardLabelField';
import { ProjectLabelManager } from '../../src/renderer/components/ProjectLabelManager';
import { ProjectLabelsContext } from '../../src/renderer/components/LabelMark';
import { PROJECT_LABEL_REFUSED, type ProjectLabel } from '../../src/shared/project-labels';
import type { ProjectSnapshot } from '../../src/shared/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
beforeEach(() => localStorage.clear());

const label = (id: string, name: string, extra: Partial<ProjectLabel> = {}): ProjectLabel => ({ id, name, color: 'default', revision: 1, cards: 0, stored: 0, ...extra });
const catalog = [label('bug', 'Bug', { color: 'red', cards: 12, stored: 3 }), label('design', 'Design', { color: 'blue', cards: 1 }), label('shop', 'Shop')];

async function mount(node: ReactNode) {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const render = (next: ReactNode) => act(async () => root.render(next));
  await render(node);
  const button = (name: string) => [...document.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name)!;
  const input = (name: string) => [...document.querySelectorAll('input')].find(item => item.getAttribute('aria-label') === name || item.closest('label')?.textContent?.startsWith(name))!;
  return { host, render, button, input,
    click: async (name: string) => { expect(button(name), name).toBeTruthy(); await act(async () => button(name).click()); },
    type: (field: HTMLInputElement, value: string) => act(async () => {
      field.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }),
    key: (field: HTMLElement, key: string) => act(async () => { field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); }),
    options: () => [...document.querySelectorAll<HTMLElement>('[role=option]')],
    text: () => document.body.textContent! };
}

async function field(start: string[] = [], create = vi.fn(async (_name: string, _color: string) => true)) {
  const changes: string[][] = [];
  function Form() {
    const [labels, set] = useState(start);
    return <><CardLabelField labels={labels} catalog={catalog} language="de" onCreate={create} onChange={next => { changes.push(next); set(next); }} /><button>Next</button></>;
  }
  const ui = await mount(<Form />);
  return { ...ui, changes, create, search: ui.input('Labels'), labels: () => changes.at(-1) ?? start };
}

it('finds project labels while typing and picks several without closing the list', async () => {
  const ui = await field(['Shop']);
  expect(ui.options()).toEqual([]);
  await act(async () => ui.search.focus());
  expect(ui.options().map(item => [item.textContent, item.getAttribute('aria-selected')])).toEqual([['Bug', 'false'], ['Design', 'false'], ['Shop', 'true']]);
  await act(async () => ui.options()[0]!.click());
  await act(async () => ui.options()[1]!.click());
  await act(async () => ui.options()[2]!.click());
  expect(ui.labels()).toEqual(['Bug', 'Design']);
  await ui.type(ui.search, 'DES');
  expect(ui.options().map(item => item.textContent)).toEqual(['Design']);
  expect(ui.options()[0]!.querySelector('[data-label-color=blue]')).toBeTruthy();
  await ui.click('Label Bug entfernen');
  expect(ui.labels()).toEqual(['Design']);
});

it('works with the keyboard alone and Escape only leaves the list', async () => {
  const ui = await field(), escape = vi.fn();
  ui.host.addEventListener('keydown', event => { if (event.key === 'Escape') escape(); });
  await act(async () => ui.search.focus());
  await ui.key(ui.search, 'ArrowDown');
  await ui.key(ui.search, 'ArrowDown');
  expect(document.getElementById(ui.search.getAttribute('aria-activedescendant')!)!.textContent).toBe('Design');
  await ui.key(ui.search, 'Enter');
  expect(ui.labels()).toEqual(['Design']);
  await ui.type(ui.search, 'sh');
  await ui.key(ui.search, 'Enter');
  expect(ui.labels()).toEqual(['Design', 'Shop']);
  expect(ui.search.value).toBe('');
  await ui.key(ui.search, 'Escape');
  expect(ui.options()).toEqual([]);
  expect(ui.search.getAttribute('aria-expanded')).toBe('false');
});

it('creates a missing label with the chosen color and puts it on the card', async () => {
  const ui = await field();
  await ui.type(ui.search, ' Launch ');
  expect(ui.text()).toContain('Neues Label „Launch“');
  await ui.click('Grün');
  expect(ui.button('Grün').getAttribute('aria-pressed')).toBe('true');
  await ui.click('Anlegen');
  expect(ui.create).toHaveBeenCalledExactlyOnceWith('Launch', 'green');
  expect(ui.labels()).toEqual(['Launch']);
  expect(ui.search.value).toBe('');
});

it('keeps the typed name when the label could not be created and offers none for a known name', async () => {
  const ui = await field([], vi.fn(async () => false));
  await ui.type(ui.search, 'bug');
  expect(ui.button('Anlegen')).toBeUndefined();
  await ui.type(ui.search, 'Launch');
  await ui.click('Anlegen');
  expect(ui.changes).toEqual([]);
  expect(ui.search.value).toBe('Launch');
});

it('does not lose a typed name on the way to the save button and explains an invalid one', async () => {
  const ui = await field();
  await ui.type(ui.search, 'bug');
  await act(async () => ui.button('Next').focus());
  expect(ui.labels()).toEqual(['Bug']);
  await ui.type(ui.search, 'Launch');
  await act(async () => ui.button('Next').focus());
  expect(ui.labels()).toEqual(['Bug']);
  expect(ui.text()).toContain('Neues Label „Launch“');
  await ui.type(ui.search, 'a,b');
  await ui.key(ui.search, 'Enter');
  expect(document.querySelector('[role=alert]')!.textContent).toContain('ohne Komma');
  expect(ui.labels()).toEqual(['Bug']);
});

it('shows the color next to the name wherever cards are listed', () => {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<ProjectLabelsContext.Provider value={catalog}><BoardCardLabels labels={['bug', 'Shop', 'Unlisted']} /></ProjectLabelsContext.Provider>);
  const chips = [...host.querySelectorAll('.card-label')];
  expect(chips.map(item => item.textContent)).toEqual(['bug', 'Shop', 'Unlisted']);
  expect(chips.map(item => item.querySelector('[data-label-color]')?.getAttribute('data-label-color') ?? null)).toEqual(['red', null, null]);
});

async function manager(extra: Partial<Parameters<typeof ProjectLabelManager>[0]> = {}) {
  const save = vi.fn(async (_input: object) => undefined), remove = vi.fn(async (_label: ProjectLabel) => undefined), onClose = vi.fn();
  const props = { labels: catalog, project: 'Vending', language: 'de' as const, save, remove, onClose, ...extra };
  const ui = await mount(<ProjectLabelManager {...props} />);
  return { ...ui, save, remove, onClose, again: (next: Partial<typeof props>) => ui.render(<ProjectLabelManager {...props} {...next} />) };
}

it('renames and recolors a label and says how many cards show it', async () => {
  const ui = await manager();
  expect([...document.querySelectorAll('.label-manager li')].map(item => item.querySelector('small')!.textContent)).toEqual(['12 Karten', '1 Karte', '0 Karten']);
  await ui.click('Bug bearbeiten');
  expect(document.activeElement).toBe(ui.input('Name'));
  await ui.type(ui.input('Name'), 'Fehler');
  expect(ui.text()).toContain('Betroffen: 12 Karten');
  await ui.click('Lila');
  await ui.click('Speichern');
  expect(ui.save).toHaveBeenCalledExactlyOnceWith({ id: 'bug', name: 'Fehler', color: 'lilac', revision: 1 });
  expect(ui.button('Bug bearbeiten')).toBeTruthy();
});

it('names the affected cards before a label is deleted and asks again when the number changed', async () => {
  const ui = await manager({ remove: vi.fn(async () => { throw Error(PROJECT_LABEL_REFUSED.changed); }) });
  await ui.click('Bug löschen');
  expect(ui.text()).toContain('Betroffen: 12 Karten, davon 3 im Archiv oder Papierkorb');
  expect(ui.text()).toContain('Die Karten selbst bleiben');
  await ui.click('Abbrechen');
  await ui.click('Bug löschen');
  await ui.click('Label löschen');
  expect(document.querySelector('[role=alert]')!.textContent).toContain('inzwischen geändert');
  await ui.again({ labels: [{ ...catalog[0]!, cards: 13 }] });
  expect(ui.text()).toContain('Betroffen: 13 Karten');
});

it('creates a label in the list and explains a name that is already used', async () => {
  const save = vi.fn(async (_input: object) => { throw Error(PROJECT_LABEL_REFUSED.taken); });
  const ui = await manager({ save });
  await ui.type(ui.input('Neues Label'), 'bug');
  await ui.click('Anlegen');
  expect(save).toHaveBeenCalledWith({ id: null, name: 'bug', color: 'default', revision: null });
  expect(document.querySelector('[role=alert]')!.textContent).toBe('Dieses Label gibt es schon.');
  expect(ui.input('Neues Label').value).toBe('bug');
});

it('shows only the list to someone who may not change labels', async () => {
  const ui = await manager({ rights: 'none' });
  expect(ui.text()).toContain('Bug');
  expect(ui.button('Bug bearbeiten')).toBeUndefined();
  expect(ui.input('Neues Label')).toBeUndefined();
});

it('lets a member create labels without offering to change the others', async () => {
  const ui = await manager({ rights: 'create', place: 'team' });
  expect(ui.text()).toContain('Umbenennen und löschen können Owner und Projekt-Admins');
  expect(ui.button('Bug bearbeiten')).toBeUndefined();
  await ui.type(ui.input('Neues Label'), 'Ton');
  await ui.click('Anlegen');
  expect(ui.save).toHaveBeenCalledWith({ id: null, name: 'Ton', color: 'default', revision: null });
});

it('shares a label only after the host ticked it and says what the team then sees', async () => {
  const ui = await manager({ place: 'host', labels: catalog.map((label, index) => ({ ...label, shared: index === 1 })) });
  expect([...document.querySelectorAll('.label-manager li')].map(row => row.textContent!.includes('Im Team sichtbar'))).toEqual([false, true, false]);
  await ui.click('Bug bearbeiten');
  expect(ui.text()).toContain('Alle sehen dann den Namen, die Farbe und die Karten mit diesem Label');
  expect(ui.button('Speichern').disabled).toBe(true);
  await act(async () => ui.input('Für alle im Teamprojekt sichtbar').click());
  await ui.click('Speichern');
  expect(ui.save).toHaveBeenCalledWith({ id: catalog[0]!.id, name: 'Bug', color: catalog[0]!.color, shared: true, revision: catalog[0]!.revision });
});

it('says in the team view that nothing has been shared yet', async () => {
  expect((await manager({ place: 'team', labels: [] })).text()).toContain('noch kein Label freigegeben');
});

it('shows which selected cards have a label and applies only what was changed', async () => {
  const apply = vi.fn(async (_add: string[], _remove: string[]) => undefined);
  const ui = await mount(<CardLabelAssignment cards={[['Bug', 'Design'], ['bug']]} catalog={catalog} language="de" apply={apply} onClose={() => undefined} />);
  const box = (name: string) => ui.input(name);
  expect([box('Bug').checked, box('Design').checked, box('Design').indeterminate, box('Shop').checked]).toEqual([true, false, true, false]);
  expect(ui.text()).toContain('1 von 2');
  expect(ui.button('Auf 2 Karten anwenden').disabled).toBe(true);
  await act(async () => box('Bug').click());
  await act(async () => box('Shop').click());
  await ui.click('Auf 2 Karten anwenden');
  expect(apply).toHaveBeenCalledExactlyOnceWith(['shop'], ['bug']);
});

it('keeps the choice and explains it when one card has no room for another label', async () => {
  const ui = await mount(<CardLabelAssignment cards={[[], []]} catalog={catalog} language="de" onClose={() => undefined}
    apply={async () => { throw Error(PROJECT_LABEL_REFUSED.full); }} />);
  await act(async () => ui.input('Shop').click());
  await ui.click('Auf 2 Karten anwenden');
  expect(document.querySelector('[role=alert]')!.textContent).toContain('schon 12 Labels');
  expect(ui.input('Shop').checked).toBe(true);
});

const stamp = '2026-01-01T00:00:00.000Z';
const board = { project: { id: 'p', name: 'Synthetic', path: '/work', createdAt: stamp }, projectLabels: catalog,
  columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: ['one', 'two'].map((id, position) => ({ id, projectId: 'p', columnId: 'todo', title: id, description: '', priority: 'none', labels: ['Bug'], position,
    createdAt: stamp, updatedAt: stamp, archivedAt: null })), agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null } } as unknown as ProjectSnapshot;

it('opens the label list from the board menu and assigns labels to a selection', async () => {
  const bulkUpdateCards = vi.fn(async () => board.cards), saveProjectLabel = vi.fn(async () => catalog[0]);
  vi.stubGlobal('studio', { bulkUpdateCards, saveProjectLabel, hostedTeamMemberActivity: async () => null });
  const reload = vi.fn();
  const ui = await mount(<BoardView snapshot={board} language="de" mutate={async action => { const result = await action(); reload(); return result; }} />);
  expect(document.querySelectorAll('.task-card [data-label-color=red]')).toHaveLength(2);
  await ui.click('Alle Labels');
  await ui.click('Shop bearbeiten');
  await ui.type(ui.input('Name'), 'Laden');
  await ui.click('Speichern');
  expect(saveProjectLabel).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', id: 'shop', name: 'Laden', color: 'default', revision: 1 });
  expect(reload).toHaveBeenCalledOnce();
  await ui.click('Schließen');
  await ui.click('Karten auswählen');
  await act(async () => document.querySelector<HTMLInputElement>('.board-bulk-all input')!.click());
  await ui.click('Labels …');
  await act(async () => ui.input('Design').click());
  await ui.click('Auf 2 Karten anwenden');
  expect(bulkUpdateCards).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', cardIds: ['one', 'two'], action: 'labels', add: ['design'], remove: [] });
  expect(document.querySelector('dialog')).toBeNull();
  expect(ui.text()).toContain('Labels geändert: 2 Karten');
});
