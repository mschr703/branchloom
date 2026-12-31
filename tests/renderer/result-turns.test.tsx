// @vitest-environment jsdom
import { act, StrictMode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BatchResults } from '../../src/renderer/components/BatchResults';
import { turnText } from '../../src/renderer/components/result-turn-language';
import type { LanguagePreference } from '../../src/renderer/language';
import { forgetTurns } from '../../src/renderer/result-turns';
import type { ResultBatchCard, ResultBatchPreview, ResultTurn, ResultTurnReceipt } from '../../src/shared/result-batch';
import { clearShown, pieces, press, show } from './shown-language';

const cards: ResultBatchCard[] = ['a', 'b', 'c'].map(id => ({ cardId: id, title: `Card ${id}`, sourceHead: id.repeat(40) }));
const plan: ResultBatchPreview = { projectId: 'p', cards, cardIds: ['a', 'b', 'c'], targetBranch: 'main', targetHead: 'd'.repeat(40), resultHead: 'e'.repeat(40),
  previewToken: 'issued', diff: '+all', script: null };
/** What the project stands on after a card. */
const after = (cardId: string) => (cardId.charCodeAt(0) - 96).toString().repeat(40);

afterEach(async () => { await clearShown(); forgetTurns('p'); });

async function panel(more: object = {}, language: LanguagePreference = 'de') {
  /** Every card waits until the test lets it arrive. */
  const waiting: { input: ResultTurn; arrive: () => void; fail: (reason: string) => void }[] = [];
  const api = {
    resultBatchCandidates: vi.fn(async () => cards), resultBatchHistory: vi.fn(async () => []), lastResultTrial: vi.fn(async () => null),
    previewResultBatch: vi.fn(async () => plan),
    adoptResultInTurn: vi.fn((input: ResultTurn) => new Promise<ResultTurnReceipt>((resolve, reject) => {
      waiting.push({ input, arrive: () => resolve({ projectId: 'p', cardId: input.cardId, integratedHead: after(input.cardId) }), fail: reason => reject(new Error(reason)) });
    })),
    ...more,
  };
  const integrated = vi.fn(), opened = vi.fn();
  const view = () => <StrictMode><BatchResults projectId="p" language={language} version={0} onIntegrated={integrated} changesFor={id => () => opened(id)} /></StrictMode>;
  const host = await show(language, api, view());
  const button = (text: string) => [...host.querySelectorAll('button')].find(item => item.textContent!.startsWith(text));
  const click = async (text: string) => { const found = button(text); expect(found, text).toBeTruthy(); await act(async () => { found!.click(); }); };
  return { host, api, waiting, integrated, opened, button, click, view, next: (say: 'arrive' | 'fail', reason = '') => act(async () => { waiting.at(-1)![say](reason); }) };
}
async function confirmed(...given: Parameters<typeof panel>) {
  const shown = await panel(...given);
  await press(shown.host, '.result-action-title');
  await shown.click('Alle auswählen');
  await shown.click('Änderungen ansehen · 3');
  return shown;
}

it('chooses all cards at once and brings them in one after another with a single answer', async () => {
  const { host, api, waiting, integrated, button, click, next } = await confirmed();
  expect(host.textContent).toContain('Dieses Projekt hat keinen automatischen Test.');
  expect(host.textContent).toContain('Ob die Karten zusammen laufen, ist nicht geprüft.');
  expect(button('Nur testen')).toBeUndefined();
  expect(api.adoptResultInTurn).not.toHaveBeenCalled();
  await click('Ohne Test übernehmen · 3');
  expect(host.textContent).toContain('Karte 1 von 3 kommt ins Projekt: Card a');
  await next('arrive');
  expect(host.textContent).toContain('Karte 2 von 3 kommt ins Projekt: Card b');
  expect(integrated).not.toHaveBeenCalled();
  await next('arrive'); await next('arrive');
  // Each card goes on top of exactly what the one before left.
  expect(waiting.map(({ input }) => [input.cardId, input.sourceHead, input.targetHead])).toEqual([
    ['a', 'a'.repeat(40), plan.targetHead], ['b', 'b'.repeat(40), after('a')], ['c', 'c'.repeat(40), after('b')]]);
  expect(waiting.every(({ input }) => input.confirm && input.withoutTest)).toBe(true);
  expect(host.textContent).toContain('Alle 3 Karten sind jetzt im Projekt.');
  expect(integrated).toHaveBeenCalledOnce();
  api.resultBatchCandidates.mockResolvedValueOnce([]);
  await click('Weitere Karten wählen');
  expect(api.resultBatchCandidates.mock.calls.length).toBeGreaterThan(1);
  expect(host.textContent).not.toContain('Alle 3 Karten');
});

it('stops at the card that needs a person and leads there', async () => {
  const { host, waiting, integrated, opened, click, next } = await confirmed();
  await click('Ohne Test übernehmen · 3');
  await next('arrive');
  await next('fail', 'Diese Karte und das Projekt ändern dieselben Stellen. Entscheide bei der Karte, was gilt.');
  expect(waiting).toHaveLength(2);
  expect(host.textContent).toContain('Übernommen: 1 von 3 Karten. Die übrigen liegen weiter bereit.');
  expect(host.querySelector('[role=alert]')!.textContent).toBe('Hier ging es nicht weiter: Diese Karte und das Projekt ändern dieselben Stellen. Entscheide bei der Karte, was gilt.');
  expect(integrated).toHaveBeenCalledOnce();
  await click('Änderungen öffnen · Card b');
  expect(opened).toHaveBeenCalledWith('b');
});

it('goes on while the page is closed, and stops after the current card when asked', async () => {
  const first = await confirmed();
  await first.click('Ohne Test übernehmen · 3');
  await clearShown();
  Object.defineProperty(window, 'studio', { configurable: true, value: first.api });
  await first.next('arrive');
  const { host, click, integrated } = await panel({ adoptResultInTurn: first.api.adoptResultInTurn });
  // Where it is on its way, the place is open right away.
  expect(host.textContent).toContain('Karte 2 von 3 kommt ins Projekt: Card b');
  await click('Nach dieser Karte anhalten');
  expect(host.textContent).toContain('Danach wird angehalten.');
  await first.next('arrive');
  expect(first.waiting).toHaveLength(2);
  expect(host.textContent).toContain('Übernommen: 2 von 3 Karten.');
  expect(integrated).toHaveBeenCalledOnce();
});

it('keeps the choice when the comparison fails, because fewer cards can be all it takes', async () => {
  const { host, button } = await confirmed({ previewResultBatch: vi.fn(async () => { throw new Error('Zusammen sind diese Änderungen zu groß für eine Ansicht. Wähle weniger Karten.'); }) });
  expect(host.querySelector('[role=alert]')!.textContent).toBe('Zusammen sind diese Änderungen zu groß für eine Ansicht. Wähle weniger Karten.');
  expect([...host.querySelectorAll<HTMLInputElement>('.batch-target input')].map(input => input.checked)).toEqual([true, true, true]);
  await act(async () => { host.querySelector<HTMLInputElement>('.batch-target input')!.click(); });
  expect(button('Änderungen ansehen · 2')!.disabled).toBe(false);
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('says all of it in %s', async language => {
  const { host, click, next } = await panel({}, language), words = turnText(language);
  await press(host, '.result-action-title');
  await click(words('all'));
  await press(host, '.batch-selection > .secondary-button');
  const german = () => pieces(host).filter(piece => /[äöüßÄÖÜ„]|\b(Karten?|Projekt|Prüfe|nicht|und|der|die|das|wird|nach)\b/.test(piece));
  expect(german()).toEqual([]);
  await press(host, '.project-result-actions .primary-button');
  expect(host.textContent).toContain(words('now', 1, 3, 'Card a'));
  await next('fail', 'Ab hier hat das Projekt einen Test. Prüfe diese Karte einzeln.');
  expect(german()).toEqual([]);
});
