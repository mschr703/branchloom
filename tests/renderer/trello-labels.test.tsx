// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Column, TrelloImportPreview } from '../../src/shared/types';
import { TrelloImportPanel } from '../../src/renderer/components/TrelloImportPanel';

const columns: Column[] = [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }];
const card = (sourceId: string, title: string, labels: string[], labelIds: string[]): TrelloImportPreview['cards'][number] => ({ sourceId, title, description: '',
  labels, labelIds, labelNote: null, listId: null, listName: null, archived: false, eligible: true, reason: null, importedCardId: null, importedIdeaId: null });
const preview = (): TrelloImportPreview => ({ fingerprint: 'stand-1', boardName: 'Beispielboard', total: 2, eligible: 2, duplicates: 0,
  cards: [card('c1', 'Preis zeigen', ['Bug', 'Ton'], ['l1', 'l3']), card('c2', 'Münze prüfen', ['bug'], ['l2'])],
  labels: [{ id: 'l1', name: 'Bug', color: 'red', match: { name: 'BUG', color: 'orange' } }, { id: 'l3', name: 'Ton', color: 'lilac', match: null },
    { id: 'l2', name: 'bug', color: 'blue', match: { name: 'BUG', color: 'orange' } }] });

let host: HTMLDivElement, root: Root;
const api = { previewTrelloBoard: vi.fn(), acceptTrelloBoard: vi.fn(), previewTrelloBoardIdeas: vi.fn() };
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  api.previewTrelloBoard.mockReset().mockImplementation(async () => preview());
  api.previewTrelloBoardIdeas.mockReset().mockImplementation(async () => preview());
  api.acceptTrelloBoard.mockReset().mockResolvedValue({ created: [{}, {}], skippedDuplicateIds: [] });
  Object.defineProperty(window, 'studio', { configurable: true, value: { ...api,
    trelloConnectionStatus: async () => ({ connected: true, memberName: 'Beispiel' }), trelloSignInAvailable: async () => true, trelloBoards: async () => [{ id: 'board', name: 'Beispielboard' }] } });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); Reflect.deleteProperty(window, 'studio'); });

const click = async (text: string) => {
  const button = [...host.querySelectorAll('button')].find(item => item.textContent?.includes(text));
  expect(button, text).toBeTruthy();
  await act(async () => button!.click());
};
const enter = async (field: HTMLInputElement | HTMLSelectElement, value: string) => act(async () => {
  const kind = field instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(kind.prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});
const section = () => host.querySelector<HTMLElement>('.trello-same-labels');
const choices = () => [...section()!.querySelectorAll('select')];
const open = async (destination: 'cards' | 'ideas' = 'cards') => {
  await act(async () => root.render(<TrelloImportPanel projectId="p" columns={columns} destination={destination} onClose={() => undefined}
    mutate={async <T,>(action: () => Promise<T>) => action()} />));
  await click('Karten anzeigen');
};
const sent = () => api.acceptTrelloBoard.mock.calls.at(-1)![0].labelNames;

describe('Same-named Trello labels', () => {
  it('shows both sides before anything is merged', async () => {
    await open();
    expect(section()!.textContent).toContain('Gleichnamige Labels');
    expect([...section()!.querySelectorAll('li')].map(row => row.querySelector('strong')!.textContent)).toEqual(['Bug', 'bug']);
    expect(section()!.querySelector('[data-label-color="red"]')).toBeTruthy();
    expect(section()!.querySelector('[data-label-color="orange"]')).toBeTruthy();
    expect(section()!.textContent).toContain('1 Karte');
    expect(section()!.textContent).not.toContain('Ton');
    expect(choices().map(field => field.selectedOptions[0]!.textContent)).toEqual(['Mit „BUG“ zusammenführen', 'Mit „BUG“ zusammenführen']);
    await click('Karten importieren');
    expect(sent()).toEqual({ l1: 'BUG', l2: 'BUG' });
  });

  it('takes one over under its own name', async () => {
    await open();
    await enter(choices()[1]!, 'apart');
    const name = section()!.querySelector<HTMLInputElement>('input')!;
    expect(name.value).toBe('bug (Trello)');
    await enter(name, 'Fehler alt');
    await click('Karten importieren');
    expect(sent()).toEqual({ l1: 'BUG', l2: 'Fehler alt' });
  });

  it('only asks about labels of the selected cards', async () => {
    await open();
    await act(async () => host.querySelectorAll<HTMLInputElement>('.trello-card-row input')[1]!.click());
    expect([...section()!.querySelectorAll('li')]).toHaveLength(1);
    await click('Auswahl leeren');
    expect(section()).toBeNull();
  });

  it('asks nothing for the ideas, where labels stay plain text', async () => {
    await open('ideas');
    expect(host.querySelector('.trello-preview')).toBeTruthy();
    expect(section()).toBeNull();
  });

  it('reads the labels again when they changed in the meantime and keeps the selection', async () => {
    await open();
    await act(async () => host.querySelectorAll<HTMLInputElement>('.trello-card-row input')[1]!.click());
    api.acceptTrelloBoard.mockRejectedValueOnce(new Error('PROJECT_LABEL_CHANGED'));
    api.previewTrelloBoard.mockImplementation(async () => ({ ...preview(), labels: preview().labels!.map(label => label.id === 'l3' ? { ...label, match: { name: 'Ton', color: 'green' as const } } : label) }));
    await click('Karte importieren');
    expect(section()!.querySelector('[role=alert]')!.textContent).toContain('Hier steht der neue Stand');
    expect([...section()!.querySelectorAll('strong')].map(item => item.textContent)).toEqual(['Bug', 'Ton']);
    expect(host.textContent).toContain('1 insgesamt ausgewählt');
    await click('Karte importieren');
    expect(sent()).toEqual({ l1: 'BUG', l3: 'Ton' });
  });

  it('says in plain words when the own name is taken', async () => {
    await open();
    api.acceptTrelloBoard.mockRejectedValueOnce(new Error('PROJECT_LABEL_TAKEN'));
    await click('Karten importieren');
    expect(section()!.querySelector('[role=alert]')!.textContent).toBe('Dieses Label gibt es schon.');
    await enter(choices()[1]!, 'apart');
    expect(host.querySelector('[role=alert]')).toBeNull();
  });
});
