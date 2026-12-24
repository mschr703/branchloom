// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import { compareIdeas, type Idea, type IdeaOrderInput } from '../../src/shared/ideas';
import type { ProjectSnapshot } from '../../src/shared/types';
import { filterChoice } from './filter-choice';

const snapshot = {
  project: { id: 'p', name: 'Synthetic project', path: 'C:\\synthetic', createdAt: '' },
  columns: [], cards: [], agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} as unknown as ProjectSnapshot;
const idea = (id: string, day: number, extra: Partial<Idea> = {}): Idea => ({ id, projectId: 'p', title: 'Note ' + id, body: '', category: 'backlog', turns: [],
  cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null, createdAt: '', updatedAt: `2026-01-${String(day).padStart(2, '0')}T00:00:00Z`, ...extra });

let host: HTMLDivElement, root: Root, saved: Idea[];
/** The same rule as in the core, on artificial notes. */
const orderIdea = vi.fn(async ({ ideaId, targetId, after }: IdeaOrderInput) => {
  const ids = [...saved].sort(compareIdeas('own')).map(item => item.id).filter(id => id !== ideaId);
  ids.splice(ids.indexOf(targetId) + (after ? 1 : 0), 0, ideaId);
  saved = saved.map(item => ({ ...item, position: ids.indexOf(item.id) }));
});
beforeEach(() => {
  localStorage.clear();
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host); orderIdea.mockClear();
});
afterEach(async () => { await act(async () => root.unmount()); Reflect.deleteProperty(window, 'studio'); document.body.replaceChildren(); });

async function show(ideas: Idea[]) {
  saved = ideas;
  Object.defineProperty(window, 'studio', { configurable: true, value: { ideas: async () => saved, orderIdea } });
  await act(async () => { root.render(<IdeasView snapshot={snapshot} mutate={async action => action()} onOpenCard={vi.fn()} />); });
}
const titles = () => [...host.querySelectorAll('.ideas-note-open strong')].map(item => item.textContent);
const select = (name: string) => host.querySelector<HTMLSelectElement>(`select[aria-label="${name}"]`);
const choose = (name: string, label: string) => act(async () => {
  const field = select(name)!;
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(field, [...field.options].find(item => item.textContent!.startsWith(label))!.value);
  field.dispatchEvent(new Event('change', { bubbles: true }));
});
const mover = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const key = (name: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); });

it('arranges notes with buttons and keys and keeps the focus on the moved note', async () => {
  await show([idea('a', 4), idea('b', 3), idea('c', 2), idea('d', 1)]);
  expect(host.querySelector('[aria-label^="Nach oben"]')).toBeNull();
  await choose('Reihenfolge', 'Eigene');
  expect(titles()).toEqual(['Note a', 'Note b', 'Note c', 'Note d']);
  expect(mover('Nach oben: Note a').disabled).toBe(true);
  await act(async () => { mover('Nach unten: Note a').focus(); mover('Nach unten: Note a').click(); });
  expect(orderIdea.mock.lastCall?.[0]).toEqual({ projectId: 'p', ideaId: 'a', targetId: 'b', after: true });
  expect(titles()).toEqual(['Note b', 'Note a', 'Note c', 'Note d']);
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Nach unten: Note a');
  expect(host.querySelector('.ideas-shelf [aria-live]')?.textContent).toBe('Note a: Platz 2 von 4');
  await key('End');
  expect(titles()).toEqual(['Note b', 'Note c', 'Note d', 'Note a']);
  // The lowest note cannot go further down. The focus moves to the button that still works.
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Nach oben: Note a');
  await key('Home');
  expect(titles()).toEqual(['Note a', 'Note b', 'Note c', 'Note d']);
  await choose('Reihenfolge', 'Zuletzt');
  expect(titles()).toEqual(['Note a', 'Note b', 'Note c', 'Note d']);
});

it('drops a note next to another one and opens an arranged collection in its own order', async () => {
  await show([idea('a', 4, { position: 2 }), idea('b', 3, { position: 0 }), idea('c', 2, { position: 1 })]);
  expect(titles()).toEqual(['Note b', 'Note c', 'Note a']);
  const rows = [...host.querySelectorAll<HTMLElement>('.ideas-note')], data = new Map<string, string>();
  const transfer = { setData: (type: string, value: string) => data.set(type, value), getData: (type: string) => data.get(type) ?? '', get types() { return [...data.keys()]; }, effectAllowed: '', dropEffect: '' };
  const send = (type: string, row: HTMLElement, clientY = 0) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
    Object.defineProperty(event, 'dataTransfer', { value: transfer });
    row.dispatchEvent(event);
  };
  const drag = (type: string, row: HTMLElement, clientY = 0) => act(async () => send(type, row, clientY));
  await drag('dragstart', rows[2]!);
  await drag('dragover', rows[0]!, -1);
  expect(rows[0]!.dataset.drop).toBe('before');
  // The browser reports leaving and hovering in one go while the pointer crosses the parts of a row.
  await act(async () => { send('dragleave', rows[0]!); send('dragover', rows[0]!, -1); });
  expect(rows[0]!.dataset.drop).toBe('before');
  await drag('drop', rows[0]!, -1);
  expect(orderIdea.mock.calls).toEqual([[{ projectId: 'p', ideaId: 'a', targetId: 'b', after: false }]]);
  expect(titles()).toEqual(['Note a', 'Note b', 'Note c']);
  // The same drag still puts the note into the conversation.
  expect(transfer.effectAllowed).toBe('copyMove');
});

it('moves past the neighbour that the current filter shows', async () => {
  await show([idea('a', 5, { trelloList: 'Welt' }), idea('b', 4), idea('c', 3, { trelloList: 'Welt' }), idea('d', 2)]);
  await choose('Reihenfolge', 'Eigene');
  await filterChoice(host, 'Herkunft').choose('Welt (2)');
  await act(async () => { mover('Nach oben: Note c').click(); });
  expect(orderIdea.mock.lastCall?.[0]).toMatchObject({ ideaId: 'c', targetId: 'a', after: false });
  // The same button takes the filter back.
  await filterChoice(host, 'Herkunft').choose('Welt (2)');
  expect(titles()).toEqual(['Note c', 'Note a', 'Note b', 'Note d']);
});

it('keeps the list and names the reason when a move cannot be saved', async () => {
  await show([idea('a', 2), idea('b', 1)]);
  orderIdea.mockRejectedValueOnce(new Error("Error invoking remote method 'orderIdea': Error: Die Sammlung hat sich geändert. Bitte erneut ordnen."));
  await choose('Reihenfolge', 'Eigene');
  await act(async () => { mover('Nach unten: Note a').click(); });
  expect(titles()).toEqual(['Note a', 'Note b']);
  // The reason stands at the note itself, because the foot of a long page is out of sight.
  expect(host.querySelector('.ideas-note [role=alert]')?.textContent).toBe('Die Sammlung hat sich geändert. Bitte erneut ordnen.');
});

it('shows what is known about a note and filters by type, topic and open decision', async () => {
  await show([idea('a', 6, { labels: 'Bug, Später', review: { kind: 'task', area: 'Wirtschaft', priority: 'high' } }), idea('b', 5, { review: { kind: 'concept', area: 'Welt' } }),
    idea('c', 4, { review: { kind: 'mixed' } }), idea('d', 3, { review: { kind: 'unclear' } }), idea('e', 2), idea('f', 1, { cardId: 'x', review: { kind: 'task', area: 'Wirtschaft' } })]);
  expect(host.querySelector('.ideas-note-known')?.textContent).toBe('Aufgabe · Wirtschaft · Hoch · Bug, Später');
  expect(host.querySelectorAll('.ideas-note-known')).toHaveLength(4);
  const known = filterChoice(host, 'Einordnung');
  expect(known.names).toEqual(['Entscheidung offen (2)', 'Aufgabe (1)', 'Konzept (1)', 'Noch nicht eingeordnet (1)', 'Welt (1)', 'Wirtschaft (1)']);
  await known.choose('Entscheidung offen (2)');
  expect(titles()).toEqual(['Note c', 'Note d']);
  await known.choose('Wirtschaft (1)');
  expect(titles()).toEqual(['Note a']);
  // Opening a note keeps the filter and the list as they are.
  await act(async () => { host.querySelector<HTMLButtonElement>('.ideas-note-open')!.click(); });
  expect([known.value, titles()]).toEqual(['Wirtschaft (1)', ['Note a']]);
  await known.choose('Noch nicht eingeordnet (1)');
  expect(titles()).toEqual(['Note e']);
});

it('stays simple while nothing is known and nothing can be arranged', async () => {
  await show([idea('a', 1)]);
  expect(filterChoice(host, 'Einordnung').names).toEqual([]);
  expect(select('Reihenfolge')).toBeNull();
  expect(host.querySelector('.ideas-note-known')).toBeNull();
});
