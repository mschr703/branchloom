// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import type { Idea } from '../../src/shared/ideas';
import type { ProjectSnapshot } from '../../src/shared/types';

const snapshot = {
  project: { id: 'p', name: 'Synthetic project', path: 'C:\\synthetic', createdAt: '' },
  columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [], agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} as unknown as ProjectSnapshot;
const idea = (id: string, extra: Partial<Idea> = {}): Idea => ({ id, projectId: 'p', title: 'Note ' + id, body: 'Text ' + id, category: 'backlog', turns: [],
  cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...extra });
const mixed = idea('mixed', { title: 'Automat', trelloList: 'Wirtschaft',
  body: 'Der Automat nimmt nur Münzen. Zeige den Preis vor dem Kauf an.\n\nEine Limo kostet zwei.\n\nTrello-Liste: Wirtschaft\nTrello-Labels: Idee' });
const divided = [idea('task', { title: 'Zeige den Preis vor dem Kauf an', split: { role: 'task', sourceId: 'mixed' } }),
  idea('rule', { title: 'Automat', split: { role: 'rule', sourceId: 'mixed' } }),
  { ...mixed, mergedIntoIdeaId: 'task', split: { role: 'source' as const, taskId: 'task', ruleId: 'rule', undo: true } }];

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); Reflect.deleteProperty(window, 'studio'); document.body.replaceChildren(); });

async function show(api: Record<string, unknown>) {
  Object.defineProperty(window, 'studio', { configurable: true, value: api });
  await act(async () => { root.render(<IdeasView snapshot={snapshot} mutate={async action => action()} onOpenCard={vi.fn()} />); });
}
const open = (title: string) => act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.ideas-note-open')].find(item => item.textContent?.startsWith(title))!.click(); });
const button = (name: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === name);
const press = (name: string) => act(async () => { button(name)!.click(); });
const field = (name: string) => [...host.querySelectorAll('label')].find(item => item.textContent?.startsWith(name))!.querySelector('input')!;
const type = (input: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const passages = () => [...host.querySelectorAll<HTMLInputElement>('.idea-split-passages input')];

it('divides a note by ticking what has to be done and shows both parts before saving', async () => {
  const splitIdea = vi.fn().mockResolvedValue({ taskId: 'task', ruleId: 'rule' });
  const ideas = vi.fn().mockResolvedValueOnce([mixed]).mockResolvedValue(divided);
  await show({ ideas, splitIdea });
  await open('Automat');
  await press('Aufteilen');
  // The source lines of the import are no passage of the note.
  expect([...host.querySelectorAll('.idea-split-passages label')].map(item => item.textContent)).toEqual(
    ['Der Automat nimmt nur Münzen.', 'Zeige den Preis vor dem Kauf an.', 'Eine Limo kostet zwei.']);
  expect(button('Zwei Notizen anlegen')!.disabled).toBe(true);
  await act(async () => passages()[1]!.click());
  expect(field('Titel der Aufgabe').value).toBe('Zeige den Preis vor dem Kauf an');
  expect(field('Titel der Regel').value).toBe('Automat');
  expect([...host.querySelectorAll('.idea-split-part p')].map(item => item.textContent)).toEqual(
    ['Der Automat nimmt nur Münzen.\n\nEine Limo kostet zwei.', 'Zeige den Preis vor dem Kauf an.']);
  await type(field('Titel der Regel'), 'Nur Münzen');
  await press('Zwei Notizen anlegen');
  expect(splitIdea.mock.calls).toEqual([[{ projectId: 'p', ideaId: 'mixed', expectedUpdatedAt: mixed.updatedAt, confirmed: true,
    task: { title: 'Zeige den Preis vor dem Kauf an', body: 'Zeige den Preis vor dem Kauf an.' },
    rule: { title: 'Nur Münzen', body: 'Der Automat nimmt nur Münzen.\n\nEine Limo kostet zwei.' } }]]);
  // The original stays open on screen and leads to both parts.
  expect(host.querySelector('.idea-split')!.textContent).toContain('Zeige den Preis vor dem Kauf an');
  await press('Automat');
  expect(host.querySelector('.idea-split')!.textContent).toContain('Ursprüngliche Notiz');
});

it('needs something on both sides and never saves on cancel or with unsaved changes', async () => {
  const splitIdea = vi.fn();
  await show({ ideas: vi.fn().mockResolvedValue([mixed, idea('short')]), splitIdea });
  await open('Note short');
  expect(button('Aufteilen')).toBeUndefined();
  await open('Automat');
  await press('Aufteilen');
  for (const box of passages()) await act(async () => box.click());
  expect(button('Zwei Notizen anlegen')!.disabled).toBe(true);
  await act(async () => passages()[0]!.click());
  expect(button('Zwei Notizen anlegen')!.disabled).toBe(false);
  await type(field('Titel der Aufgabe'), '  ');
  expect(button('Zwei Notizen anlegen')!.disabled).toBe(true);
  await press('Abbrechen');
  expect(passages()).toEqual([]);
  await type(host.querySelector<HTMLTextAreaElement>('.ideas-editor textarea')!, 'Changed. Text.');
  expect(button('Aufteilen')!.disabled).toBe(true);
  expect(splitIdea).not.toHaveBeenCalled();
});

it('keeps the chosen passages when saving fails', async () => {
  const splitIdea = vi.fn().mockRejectedValue(new Error('Die Notiz hat sich geändert. Bitte erneut prüfen.'));
  await show({ ideas: vi.fn().mockResolvedValue([mixed]), splitIdea });
  await open('Automat');
  await press('Aufteilen');
  await act(async () => passages()[1]!.click());
  await press('Zwei Notizen anlegen');
  expect(host.querySelector('.idea-split [role=alert]')?.textContent).toContain('Die Notiz hat sich geändert');
  expect(passages().map(item => item.checked)).toEqual([false, true, false]);
});

it('undoes a fresh split and offers no undo once a part was used', async () => {
  const undoIdeaSplit = vi.fn().mockResolvedValue(undefined);
  await show({ ideas: vi.fn().mockResolvedValueOnce(divided).mockResolvedValue([mixed]), undoIdeaSplit });
  await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.ideas-stage-filter button')].find(item => item.textContent?.startsWith('Verbunden'))!.click(); });
  await open('Automat');
  await press('Teilung zurücknehmen');
  expect(undoIdeaSplit.mock.calls).toEqual([[{ projectId: 'p', ideaId: 'mixed' }]]);
  expect(button('Aufteilen')).toBeDefined();
  await act(async () => root.unmount());
  root = createRoot(host);
  await show({ ideas: vi.fn().mockResolvedValue(divided.map(item => item.split?.role === 'source' ? { ...item, split: { ...item.split, undo: false } } : item)) });
  await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.ideas-stage-filter button')].find(item => item.textContent?.startsWith('Verbunden'))!.click(); });
  await open('Automat');
  expect(button('Teilung zurücknehmen')).toBeUndefined();
});
