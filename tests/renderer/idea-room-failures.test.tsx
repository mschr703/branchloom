// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import { ideaRoomPhrases } from '../../src/renderer/components/idea-room-phrases-language';
import { ideasCopy } from '../../src/renderer/components/ideas-language';
import { ideaSplitText } from '../../src/renderer/components/idea-split-language';
import { ideaTransferProblem } from '../../src/renderer/components/idea-transfer-language';
import { ideaToolProblem } from '../../src/renderer/components/idea-tools-problem';
import type { LanguagePreference } from '../../src/renderer/language';
import { shownFailure } from '../../src/renderer/phrase-book';
import type { Idea } from '../../src/shared/ideas';
import type { ProjectSnapshot } from '../../src/shared/types';
import { clearShown, press, show } from './shown-language';

const languages = ['de', 'en', 'fr', 'zh-CN', 'ru'] as const;
const at = '2026-03-10T09:00:00.000Z', projectId = 'garden';
const columns = [{ id: 'beds', projectId, name: 'Beds', position: 0, autoStart: false, agentId: null, model: null, effort: null }];
const cards = [{ id: 'water', projectId, columnId: 'beds', title: 'Water', description: '', priority: 'medium', labels: [], wireframeRequired: false, position: 0, createdAt: at, updatedAt: at, archivedAt: null }];
const snapshot = { project: { id: projectId, name: 'Garden' }, columns, cards, agents: [], sessions: [], workflows: [], notes: [], queue: { state: 'off' } } as unknown as ProjectSnapshot;
const note = (id: string, title: string): Idea => ({ id, projectId, title, body: 'Only at night. Count the cans.', category: 'idea', turns: [], cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null, createdAt: at, updatedAt: at });
const refuse = (reason: string) => async () => { throw new Error(`Error invoking remote method 'studio:call': Error: ${reason}`); };
const placement = (language: LanguagePreference) => ideasCopy[language].position;

const open = (language: LanguagePreference, more: object = {}) => show(language, { ideas: async () => [note('one', 'Sow'), note('two', 'Rake')], teamProjectLink: async () => null,
  conversationAgent: async () => ({ settings: { agentId: null }, workflowId: null, overrideId: null }), ...more },
  <IdeasView snapshot={snapshot} mutate={async action => action()} onOpenCard={() => undefined} onOpenWhiteboard={() => undefined} />);
const said = (host: HTMLElement) => [...host.querySelectorAll('[role="alert"]')].map(item => item.textContent);
/** The same report in the language of the reader, or the test itself is wrong. */
function told(language: LanguagePreference, reason: string) {
  const shown = shownFailure(language, reason);
  if (language !== (/[äöüß]|Notiz/.test(reason) ? 'de' : 'en')) expect(shown).not.toBe(reason);
  return shown;
}
async function choose(host: HTMLElement, selector: string, value: string) {
  const field = host.querySelector<HTMLSelectElement>(selector)!;
  await act(async () => { field.value = value; field.dispatchEvent(new Event('change', { bubbles: true })); });
}

beforeEach(() => { localStorage.clear(); vi.stubGlobal('confirm', () => true); });
afterEach(async () => { await clearShown(); vi.restoreAllMocks(); });

it.each(languages)('says why the notes could not be loaded in %s', async language => {
  const reason = 'Idea not found in this project';
  const host = await open(language, { ideas: refuse(reason) });
  expect(said(host)).toEqual([told(language, reason)]);
});

it.each(languages)('says why a note cannot move in %s', async language => {
  const reason = 'Die Sammlung hat sich geändert. Bitte erneut ordnen.';
  const host = await open(language, { orderIdea: refuse(reason) });
  await choose(host, `select[aria-label="${ideasCopy[language].order}"]`, 'own');
  await press(host, '[data-step="down"]:not(:disabled)');
  expect(host.querySelector('.ideas-note-problem')!.textContent).toBe(told(language, reason));
});

it.each(languages)('says why a note cannot be divided in %s', async language => {
  const reason = 'Die Notiz hat sich geändert. Bitte erneut prüfen.';
  const host = await open(language, { splitIdea: refuse(reason) });
  await press(host, '.ideas-note-open');
  const t = ideaSplitText(language);
  const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('.idea-split button')].find(item => item.textContent?.trim() === name)!;
  await act(async () => button(t('split')).click());
  await act(async () => host.querySelector<HTMLInputElement>('.idea-split-passages input')!.click());
  await act(async () => button(t('save')).click());
  expect(said(host)).toEqual([told(language, reason)]);
});

it.each([['de', 'Die Notiz braucht einen Titel, bevor sie auf das Whiteboard kommt.'], ['en', 'The note needs a title before it can go on the whiteboard.'],
  ['fr', 'La note a besoin d’un titre avant d’aller sur le tableau blanc.'], ['zh-CN', '笔记需要标题才能放到白板上。'], ['ru', 'Чтобы поместить заметку на холст, дайте ей название.']] as const)(
  'asks in %s for the title that the whiteboard needs', async (language, wording) => {
    const host = await open(language, { ideas: async () => [note('one', ' ')], whiteboard: async () => ({ nodes: [], edges: [] }) });
    const button = [...host.querySelectorAll<HTMLButtonElement>('.ideas-note-foot button')].find(item => item.textContent?.trim() === ideasCopy[language].whiteboard)!;
    await act(async () => button.click());
    expect(said(host)).toEqual([wording]);
  });

it('knows every reason why a note does not reach the whiteboard', () => {
  const reasons = [...readFileSync('src/renderer/idea-whiteboard.ts', 'utf8').matchAll(/new Error\('([^']+)'\)/g)].map(match => match[1]!);
  expect(new Set(reasons).size).toBe(4);
  for (const reason of reasons) for (const language of languages.slice(1)) expect(ideaRoomPhrases.message(language, reason)).not.toBe(reason);
});

it.each([['de', 'Am Anfang der Spalte', 'Am Ende der Spalte', 'Nach „Water“'], ['en', 'At the start of the column', 'At the end of the column', 'After “Water”'],
  ['fr', 'En début de colonne', 'En fin de colonne', 'Après « Water »'], ['zh-CN', '列开头', '列末尾', '在“Water”之后'], ['ru', 'В начале столбца', 'В конце столбца', 'После «Water»']] as const)(
  'names the place of the new card in %s', async (language, first, last, after) => {
    const host = await open(language, { previewIdeaCardConversion: async (input: { afterCardId?: string | null }) => ({ projectId, ideaId: 'one', ideaUpdatedAt: at, requestedColumnId: 'beds', afterCardId: input.afterCardId,
      placementLabel: input.afterCardId === null ? 'Am Anfang der Spalte' : input.afterCardId ? 'Nach „Water“' : 'Am Ende der Spalte', mode: 'create', title: 'Sow', description: '', columnName: 'Beds', cardId: null, archived: false, previewToken: 'seen' }) });
    await press(host, '.ideas-note-open');
    for (const [value, wording] of [['start', first], ['end', last], ['after:water', after]] as const) {
      await choose(host, `select[aria-label="${ideasCopy[language].newPosition}"]`, value);
      await press(host, '.ideas-convert-controls > button');
      expect(host.querySelector('.ideas-conversion-preview')!.textContent!.replace(/[\u00a0\u202f]/g, ' ')).toContain(`${placement(language)}: ${wording}`);
    }
  });

it.each(languages)('explains an English report of the idea tools in %s and keeps an unknown one visible', language => {
  const reason = 'Idea not found in this project';
  const wrapped = new Error(`Error invoking remote method 'studio:call': Error: ${reason}`);
  if (language !== 'en') expect(ideaToolProblem(wrapped, language)).toBe(told(language, reason));
  expect(ideaTransferProblem(wrapped, language, false)).toBe(told(language, reason));
  expect(ideaToolProblem(new Error('disk is on fire'), language)).toContain('disk is on fire');
  expect(ideaTransferProblem(new Error('disk is on fire'), language, false)).toBe('disk is on fire');
});

/** Where a report stands on the page, seen from another part of it. */
const before = (one: Element, other: Element) => !!(one.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING);

it('says above the list that the notes could not be loaded and brings the report into view', async () => {
  const scrolled: unknown[] = [];
  HTMLElement.prototype.scrollIntoView = function (options) { scrolled.push([this.getAttribute('role'), options]); };
  try {
    const host = await open('de', { ideas: refuse('Idea not found in this project') });
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(before(host.querySelector('[role="alert"]')!, host.querySelector('.ideas-shelf')!)).toBe(true);
    expect(scrolled).toEqual([['alert', { block: 'nearest' }]]);
    // Nobody knows whether there are notes, so the page does not call the collection empty.
    expect(host.textContent).not.toContain(ideasCopy.de.empty);
  } finally { Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView'); }
});

it('confirms a new note above the list', async () => {
  const host = await open('de', { saveIdea: async () => note('one', 'Sow') });
  const field = host.querySelector<HTMLTextAreaElement>('.ideas-note-field textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Sow');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { host.querySelector('.ideas-editor')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  const confirmed = [...host.querySelectorAll('[role="status"]')].find(item => item.textContent === ideasCopy.de.savedLocal)!;
  expect(before(confirmed, host.querySelector('.ideas-shelf')!)).toBe(true);
});

it('keeps a report about the new card where the card is made', async () => {
  const host = await open('de', { previewIdeaCardConversion: refuse('Idea card conversion is invalid.') });
  await press(host, '.ideas-note-open');
  await press(host, '.ideas-convert-controls > button');
  expect(said(host)).toEqual([told('de', 'Idea card conversion is invalid.')]);
  expect(before(host.querySelector('.ideas-convert')!, host.querySelector('[role="alert"]')!)).toBe(true);
  await press(host, '.ideas-note:last-child .ideas-note-open');
  expect(said(host)).toEqual([]);
});

it('calls the whiteboard in Russian the way the button does', () => {
  expect(ideasCopy.ru.whiteboard).toBe('На холст');
  expect(ideaRoomPhrases.message('ru', 'Die Notiz braucht einen Titel, bevor sie auf das Whiteboard kommt.')).toContain('на холст');
});

it('says below a note why it did not reach the whiteboard, until the next step', async () => {
  const host = await open('de', { ideas: async () => [note('one', 'Sow'), note('two', ' ')], whiteboard: async () => ({ nodes: [], edges: [] }) });
  const last = [...host.querySelectorAll('.ideas-note-foot')].at(-1)!;
  await act(async () => [...last.querySelectorAll('button')].find(item => item.textContent?.trim() === ideasCopy.de.whiteboard)!.click());
  const [problem, ...others] = host.querySelectorAll('[role="alert"]');
  expect(others).toEqual([]);
  expect(problem!.parentElement).toBe(last.parentElement);
  await press(host, '.ideas-note-open');
  expect(said(host)).toEqual([]);
});
