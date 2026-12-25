// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Column, TrelloImportPreview } from '../../src/shared/types';
import { TrelloImportPanel } from '../../src/renderer/components/TrelloImportPanel';

const columns: Column[] = [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }];
const card = (sourceId: string, over: object = {}): TrelloImportPreview['cards'][number] => ({ sourceId, title: 'Card ' + sourceId, description: '', labels: [], labelNote: null,
  listId: 'list', listName: 'Ideas', archived: false, eligible: true, reason: null, importedCardId: null, importedIdeaId: null, ...over });
const preview = (cards: TrelloImportPreview['cards']): TrelloImportPreview => ({ fingerprint: 'f', boardName: 'Sample board', total: cards.length, eligible: cards.length, duplicates: 0, cards });
const later = card('b', { archived: true });
let host: HTMLElement, root: ReturnType<typeof createRoot>;
let api: Record<string, ReturnType<typeof vi.fn>>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  api = {
    trelloConnectionStatus: vi.fn().mockResolvedValue({ connected: false, memberName: null }), trelloSignInAvailable: vi.fn().mockResolvedValue(false), trelloBoards: vi.fn().mockResolvedValue([]),
    previewTrelloIdeas: vi.fn().mockResolvedValue(preview([card('a'), later])), previewTrelloImport: vi.fn().mockResolvedValue(preview([card('c')])),
    acceptTrelloIdeas: vi.fn().mockResolvedValue({ created: [{ id: 'idea-a' }], skippedDuplicateIds: [] }),
  };
  vi.stubGlobal('studio', api);
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const close = vi.fn();
const open = () => act(async () => root.render(<TrelloImportPanel projectId="p" columns={columns} onClose={close} mutate={async <T,>(action: () => Promise<T>) => action()} />));
const tabs = () => [...host.querySelectorAll('.trello-source-tabs button')].map(item => [item.textContent, item.getAttribute('aria-pressed')]);
const button = (name: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === name);
const click = (name: string) => act(async () => button(name)!.click());
const choose = (content: string) => act(async () => {
  const field = host.querySelector<HTMLInputElement>('input[type=file]')!, file = new File([content], 'board.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: async () => content });
  Object.defineProperty(field, 'files', { configurable: true, value: [file] });
  field.dispatchEvent(new Event('change', { bubbles: true }));
});
const footer = () => [...host.querySelectorAll('.dialog-actions button')].map(item => item.textContent!.trim());

it('starts with the file where nobody can sign in, and with Trello everywhere else', async () => {
  await open();
  expect(tabs()).toEqual([['JSON-Datei', 'true'], ['Trello verbinden', 'false']]);
  expect(host.querySelector('input[type=file]')).not.toBeNull();
  await click('Trello verbinden');
  // Only the way that works is offered.
  expect(button('Mit Trello anmelden')).toBeUndefined();
  expect(host.querySelector('.trello-advanced')).not.toBeNull();
  expect(host.querySelector('.trello-live-source')!.textContent).toContain('ohne die Anmeldung bei Trello gebaut');
  await act(async () => root.render(null));
  api.trelloSignInAvailable!.mockResolvedValue(true);
  await open();
  expect(tabs()).toEqual([['Trello verbinden', 'true'], ['JSON-Datei', 'false']]);
  const way = host.querySelector('.trello-live-source')!.textContent!;
  expect(way.indexOf('Mit Trello anmelden')).toBeGreaterThan(0);
  expect(way.indexOf('Eigener API-Key (erweitert)')).toBeGreaterThan(way.indexOf('Mit Trello anmelden'));
  expect(way).toContain('Lesefreigabe im Browser öffnen');
  expect(host.querySelector('input[type=password]')).not.toBeNull();
});

it('still offers the file when the state of the sign-in cannot be read', async () => {
  api.trelloConnectionStatus!.mockRejectedValue(new Error('EIO'));
  await open();
  expect(tabs().find(([, pressed]) => pressed === 'true')?.[0]).toBe('JSON-Datei');
  expect(host.querySelector('input[type=file]')).not.toBeNull();
  expect(host.querySelector('[role=alert]')).not.toBeNull();
});

it('shows neither way before it knows which one works', async () => {
  api.trelloSignInAvailable!.mockReturnValue(new Promise(() => {}));
  await open();
  expect(host.querySelector('.trello-live-source')).toBeNull();
});

it('shows the cards as soon as a file is chosen, for the other destination as well', async () => {
  await open();
  await choose('{"cards":[]}');
  expect(api.previewTrelloIdeas).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', json: '{"cards":[]}' });
  expect(host.querySelectorAll('.trello-preview-item')).toHaveLength(2);
  expect(button('Datei prüfen')).toBeUndefined();
  await act(async () => host.querySelectorAll<HTMLButtonElement>('.trello-destination button')[1]!.click());
  expect(api.previewTrelloImport).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', json: '{"cards":[]}' });
  expect(footer()).toEqual(['Abbrechen', '1 Karte importieren']);
});

it('says only what is worth knowing about a new board', async () => {
  await open();
  await choose('{"cards":[]}');
  const count = () => host.querySelector('.trello-preview-head p')!.textContent;
  expect(count()).toBe('2 Karten · 2 importierbar');
  // Choosing a file needs no explanation any more once one is chosen.
  expect(host.textContent).not.toContain('als JSON exportieren');
  api.previewTrelloIdeas!.mockResolvedValue({ ...preview([card('a'), later]), eligible: 1, duplicates: 1 });
  await choose('{"cards":[1]}');
  expect(count()).toBe('2 Karten · 1 importierbar · 1 bereits importiert');
});

it('reads a file again that was exported a second time under the same name', async () => {
  await open();
  const field = host.querySelector<HTMLInputElement>('input[type=file]')!;
  const cleared = vi.fn();
  Object.defineProperty(field, 'value', { configurable: true, get: () => 'C:\\fakepath\\board.json', set: cleared });
  await choose('{"cards":[]}');
  // The browser reports the same file again only after the field was emptied.
  expect(cleared).toHaveBeenCalledWith('');
  expect(host.querySelector('.trello-file-label')!.textContent).toContain('board.json');
});

it('lets a person check the same file again after it failed', async () => {
  await open();
  api.previewTrelloIdeas!.mockRejectedValueOnce(new Error('busy'));
  await choose('{"cards":[]}');
  expect(host.querySelector('[role=alert]')).not.toBeNull();
  await click('Datei prüfen');
  expect(host.querySelectorAll('.trello-preview-item')).toHaveLength(2);
  await choose('  ');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('leer');
  expect(button('Datei prüfen')).toBeUndefined();
});

it('leads to the ideas after the import instead of offering to collect none', async () => {
  await open();
  await choose('{"cards":[]}');
  api.previewTrelloIdeas!.mockResolvedValue(preview([card('a', { importedIdeaId: 'idea-a' }), later]));
  await click('1 Idee sammeln');
  expect(footer()).toEqual(['Schließen', 'Ideenraum ansehen']);
  expect(host.querySelector('.dialog-actions .trello-import-result')?.textContent).toBe('1 Idee im Ideenraum gesammelt.');
  // Whoever picks another card can go on right away.
  await act(async () => [...host.querySelectorAll<HTMLInputElement>('.trello-card-row input:enabled')].at(-1)!.click());
  expect(footer()).toEqual(['Schließen', '1 Idee sammeln']);
  await act(async () => [...host.querySelectorAll<HTMLInputElement>('.trello-card-row input:enabled')].at(-1)!.click());
  await click('Ideenraum ansehen');
  expect(close).toHaveBeenCalledOnce();
});

it('counts nothing while no card is chosen', async () => {
  await open();
  await choose('{"cards":[]}');
  await click('Auswahl leeren');
  expect(footer()).toEqual(['Abbrechen', 'Ideen sammeln']);
  expect(button('Ideen sammeln')!.disabled).toBe(true);
});
