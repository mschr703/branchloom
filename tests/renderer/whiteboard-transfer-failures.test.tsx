// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, it } from 'vitest';
import { WhiteboardBatchPreview } from '../../src/renderer/components/WhiteboardBatchPreview';
import { WhiteboardBoardMap } from '../../src/renderer/components/WhiteboardBoardMap';
import type { LanguagePreference } from '../../src/renderer/language';
import { shownFailure } from '../../src/renderer/phrase-book';
import type { ProjectSnapshot } from '../../src/shared/types';
import { clearShown, press, show } from './shown-language';

afterEach(clearShown);

const languages = ['de', 'en', 'fr', 'zh-CN', 'ru'] as const satisfies readonly LanguagePreference[];
const messages = { de: 'Kein freier Platz für weitere Board-Karten.', en: 'Whiteboard item changed since review. Reload and try again.' };
/** This is how a refusal of the main process arrives in the window. */
const refuse = (message: string) => async () => { throw new Error(`Error invoking remote method 'studio:call': Error: ${message}`); };
const snapshot = { project: { id: 'garden' }, columns: [{ id: 'todo', name: 'Offen', position: 0, projectId: 'garden' }],
  cards: [{ id: 'beds', title: 'Beete', projectId: 'garden', columnId: 'todo', position: 0, archivedAt: null }] } as unknown as ProjectSnapshot;

it.each(languages)('says in %s why the board cards were not added', async language => {
  for (const [own, message] of Object.entries(messages)) {
    expect(shownFailure(language, message) === message).toBe(language === own);
    const host = await show(language, { syncWhiteboardCards: refuse(message) },
      <WhiteboardBoardMap snapshot={snapshot} board={{ nodes: [], edges: [] }} disabled={false} onBusyChange={() => {}} onReload={async () => {}} />);
    await press(host, '[data-wb-board-map="preview"]');
    await press(host, '[data-wb-board-map="sync"]');
    expect(host.querySelector('[role="alert"]')!.textContent!.split(' · ')).toEqual([expect.stringMatching(/\S/), shownFailure(language, message)]);
    await clearShown();
  }
});

it.each(languages)('says in %s why one of several tasks was not taken over', async language => {
  // jsdom has no modal dialogs.
  if (!('showModal' in HTMLDialogElement.prototype)) Object.assign(HTMLDialogElement.prototype, { showModal(this: HTMLDialogElement) { this.open = true; }, close(this: HTMLDialogElement) { this.open = false; } });
  for (const [own, message] of Object.entries(messages)) {
    expect(shownFailure(language, message) === message).toBe(language === own);
    await show(language, {}, <WhiteboardBatchPreview rows={[{ id: 'beds', title: 'Beete', kind: 'task', version: 1 }]} columns={[{ id: 'todo', name: 'Offen' }]}
      mode="local" disabled={false} onClose={() => {}} prepare={refuse(message)} commit={async () => {}} onSettled={async () => {}} />);
    const dialog = document.querySelector('dialog')!;
    const target = dialog.querySelector('select')!;
    await act(async () => { target.value = 'todo'; target.dispatchEvent(new Event('change', { bubbles: true })); });
    await press(dialog, '[data-wb-batch="choose"]');
    await press(dialog, '[data-wb-batch="prepare"]');
    expect(dialog.querySelector('[role="alert"]')!.textContent).toBe(`Beete · ${shownFailure(language, message)}`);
    await clearShown();
  }
});
