// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import type { Column, TrelloImportPreview } from '../../src/shared/types';
import { TrelloImportPanel } from '../../src/renderer/components/TrelloImportPanel';

const columns: Column[] = [{ id: 'todo', projectId: 'project', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }];
const cards: TrelloImportPreview['cards'] = Array.from({ length: 85 }, (_, index) => ({
  sourceId: `source-${index + 1}`, title: `Task ${index + 1}`, description: index === 84 ? 'Unique source detail' : '',
  labels: [], labelNote: null, listId: 'list', listName: 'Ideas', archived: false,
  eligible: true, reason: null, importedCardId: null, importedIdeaId: null,
}));
const preview: TrelloImportPreview = { fingerprint: 'fixture', boardName: 'Sample board', total: cards.length, eligible: cards.length, duplicates: 0, cards };

describe('Trello preview pagination', () => {
  it('lets users inspect every page and preserves an explicit selection across pages and filters', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    const accept = vi.fn().mockResolvedValue({ created: [], skippedDuplicateIds: [] });
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      trelloConnectionStatus: vi.fn().mockResolvedValue({ connected: true, memberName: 'Sample user' }),
      trelloSignInAvailable: vi.fn().mockResolvedValue(true),
      trelloBoards: vi.fn().mockResolvedValue([{ id: 'board', name: 'Sample board' }]),
      previewTrelloBoardIdeas: vi.fn().mockResolvedValue(preview),
      acceptTrelloBoardIdeas: accept,
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const click = async (label: string) => {
      const button = [...host.querySelectorAll('button')].find((item) => item.textContent?.includes(label));
      expect(button, `Missing button: ${label}`).toBeTruthy();
      await act(async () => { button!.click(); });
    };
    try {
      await act(async () => { root.render(<TrelloImportPanel projectId="project" columns={columns} mutate={async <T,>(action: () => Promise<T>) => action()} onClose={() => undefined} />); });
      await click('Karten anzeigen');
      expect(host.querySelectorAll('.trello-preview-item')).toHaveLength(40);
      expect(host.textContent).toContain('1–40 von 85 Karten');
      await click('Auswahl leeren');
      expect(host.textContent).toContain('0 insgesamt ausgewählt');
      const list = host.querySelector<HTMLElement>('.trello-card-list')!;
      const shown: number[] = [];
      const toTop = vi.fn(() => { shown.push(host.querySelectorAll('.trello-preview-item').length); }); list.scrollIntoView = toTop;
      await click('Weiter');
      // The dialog is the only thing that scrolls. The next page starts at its first card.
      expect(toTop).toHaveBeenCalledExactlyOnceWith({ block: 'start' });
      expect(host.textContent).toContain('41–80 von 85 Karten');
      await click('Weiter');
      expect(host.textContent).toContain('81–85 von 85 Karten');
      expect(host.querySelectorAll('.trello-preview-item')).toHaveLength(5);
      // It only moves there once the new cards stand in the list, five on the last page.
      expect(shown).toEqual([40, 5]);
      await click('Seite auswählen');
      expect(host.textContent).toContain('5 insgesamt ausgewählt · 5 auf dieser Seite');
      await click('Zurück');
      expect(host.textContent).toContain('5 insgesamt ausgewählt · 0 auf dieser Seite');
      const filter = host.querySelector<HTMLInputElement>('#trello-filter')!;
      await act(async () => { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; setter.call(filter, 'Unique source detail'); filter.dispatchEvent(new Event('input', { bubbles: true })); });
      expect(host.querySelectorAll('.trello-preview-item')).toHaveLength(1);
      // Typing keeps the field in sight.
      expect(toTop).toHaveBeenCalledTimes(3);
      expect(host.textContent).toContain('Task 85');
      expect(host.textContent).toContain('5 insgesamt ausgewählt · 1 auf dieser Seite');
      expect(host.textContent).toContain('Außerhalb des Filters ausgewählt · 4');
      await act(async () => { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; setter.call(filter, ''); filter.dispatchEvent(new Event('input', { bubbles: true })); });
      expect(host.textContent).toContain('1–40 von 85 Karten');
      await click('Seite auswählen');
      expect(host.textContent).toContain('45 insgesamt ausgewählt');
      await click('Ideen sammeln');
      expect(accept).toHaveBeenCalledOnce();
      const sourceIds = accept.mock.calls[0]![0].sourceIds as string[];
      expect(sourceIds).toHaveLength(45);
      expect(new Set(sourceIds).size).toBe(45);
      expect(sourceIds).toContain('source-1');
      expect(sourceIds).toContain('source-85');
      expect(sourceIds).not.toContain('source-41');
    } finally {
      await act(async () => { root.unmount(); });
      if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });
});
