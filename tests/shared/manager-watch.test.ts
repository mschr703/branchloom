import { describe, expect, it } from 'vitest';
import { cardVerdict, needsAttention, watchOrderHours, type WatchPoint } from '../../src/shared/manager-watch';

describe('an order to look regularly', () => {
  it.each([
    ['Schau alle 3 Stunden, ob alles richtig gelaufen ist', 3],
    ['guck jede paar Stunden drauf, ob es passt', 3],
    ['Prüfe bitte alle zwei Stunden die fertigen Karten.', 2],
    ['Kannst du stündlich nachschauen?', 1],
    ['kontrollier jeden Tag einmal das Board', 24],
    ['Schau alle 5 Stunden nach', 6],
    ['Check alle 20 Minuten, ob was hängt', 1],
    ['Schau alle 40 Stunden nach', 24],
    ['Schau regelmäßig nach, ob etwas kaputt ist', 3],
    ['Check every 4 hours whether everything went well', 4],
    ['Please look at the board every few hours', 3],
    ['Review the finished cards daily', 24],
  ])('%s', (text, hours) => expect(watchOrderHours(text)).toBe(hours));

  it.each([
    'Schau dir die Kasse an', 'Was ist in den letzten 3 Stunden passiert?', 'Wie oft schaust du nach, alle 3 Stunden?', 'Arbeite 4 Stunden',
    'Der Bäcker backt alle 3 Stunden', 'What did you check every day?', 'Baue eine Karte, die alle 3 Stunden ein Backup macht', '', 'a'.repeat(2_000) + ' schau alle 3 Stunden',
  ])('is no order: %s', text => expect(watchOrderHours(text)).toBeNull());
});

describe('what the points of a card add up to', () => {
  const point = (state: WatchPoint['state'], source: WatchPoint['source'] = null): WatchPoint => ({ criterionId: null, text: 'x', state, source, quote: '' });
  it('is only good when every point has evidence besides the report of the agent', () => {
    expect(cardVerdict([point('met', 'test'), point('met', 'files')], false)).toBe('fits');
    expect(cardVerdict([point('met', 'test'), point('met', 'report')], false)).toBe('unproven');
    expect(cardVerdict([point('met', 'test'), point('unproven')], false)).toBe('unproven');
    expect(cardVerdict([point('met', 'test'), point('open')], false)).toBe('gaps');
    expect(cardVerdict([], false)).toBe('unproven');
  });
  it('never calls a card good whose test failed', () => expect(cardVerdict([point('met', 'files')], true)).toBe('gaps'));
});

it('asks for a look only when something is open', () => {
  const card = (state: 'fits' | 'gaps' | 'unproven') => ({ cardId: 'a', title: 'A', state, reason: '', points: [], testFailed: false });
  expect(needsAttention({ cards: [card('fits')], hints: [] })).toBe(0);
  expect(needsAttention({ cards: [card('fits'), card('unproven'), card('gaps')], hints: [] })).toBe(1);
  expect(needsAttention({ cards: [], hints: [{ key: 'k', kind: 'question', cardId: 'a', title: 'A', at: '' }] })).toBe(1);
});
