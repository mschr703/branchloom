import { expect, it } from 'vitest';
import { aboutWork, worksOf } from '../../src/renderer/creation-works';
import { creationPhrases } from '../../src/renderer/creations-language';
import type { CreationOrder, CreationRound, Suggestion } from '../../src/shared/creations';

const NOON = Date.parse('2026-12-31T12:00:00Z'), at = (minutes: number) => new Date(NOON + minutes * 60_000).toISOString();
const icon = (id: string): Suggestion => ({ id, name: id, svg: '<svg/>' }), model = (id: string): Suggestion => ({ id, name: id, model: 'x' });
const round = (id: string, icons: Suggestion[], more: Partial<CreationRound> = {}): CreationRound => ({ id, wish: `Wunsch ${more.of ?? id}`, icons, ...more });
const order = (id: string, more: Partial<CreationOrder> = {}): CreationOrder => ({ id, kind: 'icon', wish: `Wunsch ${more.of ?? id}`, since: at(0), ...more });
const text = (view: Parameters<typeof worksOf>[0], minutes = 0, language: 'de' | 'en' | 'fr' | 'zh-CN' | 'ru' = 'de') => aboutWork(worksOf(view)[0]!, NOON + minutes * 60_000, creationPhrases.speak(language)).words.join(' · ').replace(/\s/g, ' ');

it('puts everything that became of one wish together, the latest work first', () => {
  const works = worksOf({
    rounds: [round('a', [icon('a1')]), round('b', [model('b1')]), round('c', [icon('c1')], { of: 'a', change: 'dickerer Rand' })],
    failed: [{ ...order('d', { of: 'a', change: 'mit Loch', since: at(3) }), failure: 'Nichts' }],
    asking: [order('e', { of: 'b', kind: 'model', change: 'höheres Dach', since: at(2) }), order('f', { since: at(1) })],
  });
  expect(works.map(({ id, kind, wish, steps }) => [id, kind, wish, steps.map(step => step.id)])).toEqual([
    ['a', 'icon', 'Wunsch a', ['a', 'c', 'd']], ['b', 'model', 'Wunsch b', ['b', 'e']], ['f', 'icon', 'Wunsch f', ['f']],
  ]);
});

it('leaves everything where it is when an agent is done, whoever is faster', () => {
  const [coin, star] = [order('a', { since: at(0) }), order('b', { since: at(1) })], ids = (view: Parameters<typeof worksOf>[0]) => worksOf(view).map(({ id }) => id);
  const done = ({ id, since }: CreationOrder) => round(id, [icon(`${id}1`)], { since, at: at(5) });
  expect([ids({ rounds: [], asking: [coin, star] }), ids({ rounds: [done(coin)], asking: [star] }), ids({ rounds: [done(star)], asking: [coin] }), ids({ rounds: [done(star), done(coin)] })]).toEqual([['b', 'a'], ['b', 'a'], ['b', 'a'], ['b', 'a']]);
  // Without anything to look at there is nothing to show.
  expect(ids({ rounds: [round('x', [])] })).toEqual([]);
});

it('keeps what agents built on cards below what somebody asked for, also when somebody goes on with it', () => {
  const works = worksOf({
    rounds: [round('a', [icon('a1')]), round('b', [model('b1')], { cardId: 'c1' }), round('c', [model('c1')], { cardId: 'c2', since: at(1), at: at(1) }), round('d', [model('d1')], { of: 'b', change: 'höher', since: at(2) })],
    asking: [order('e', { since: at(-5) })],
  });
  expect(works.map(({ id, cardId, steps }) => [id, cardId, steps.length])).toEqual([['e', undefined, 1], ['a', undefined, 1], ['b', 'c1', 2], ['c', 'c2', 1]]);
});

it('says when something began and, only from what was measured, what to expect', () => {
  const running = (usual?: CreationOrder['usual']) => ({ rounds: [], asking: [order('a', usual && { usual })] });
  expect([text(running()), text(running(), 2), text(running(), 61)]).toEqual(['Gerade angefangen', 'Angefangen vor 2 Min.', 'Angefangen vor 1 Std.']);
  expect(text(running({ seconds: 240, runs: 1 }), 1)).toBe('Angefangen vor 1 Min. · zuletzt 4 Min.');
  const often = running({ seconds: 240, runs: 3 });
  expect([1, 3, 3.5, 6, 6.5].map(minutes => text(often, minutes))).toEqual(['Angefangen vor 1 Min. · meist etwa 4 Min.', 'Angefangen vor 3 Min. · meist etwa 4 Min.',
    'Angefangen vor 3 Min. · müsste gleich fertig sein', 'Angefangen vor 6 Min. · müsste gleich fertig sein', 'Angefangen vor 6 Min. · dauert länger als sonst']);
  expect(text(running({ seconds: 43, runs: 5 }))).toBe('Gerade angefangen · meist etwa 40 Sek.');
});

it('says when it was done, and when nothing came of the last try', () => {
  const first = round('a', [icon('a1')], { since: at(-9), at: at(-8) });
  expect([text({ rounds: [first] }), text({ rounds: [first] }, -8), text({ rounds: [first] }, 60 * 24)]).toEqual(['Fertig vor 8 Min.', 'Gerade fertig geworden', 'Fertig gestern']);
  // Older ones never noted it.
  expect(text({ rounds: [round('a', [icon('a1')])] })).toBe('Fertig');
  expect(text({ rounds: [first], failed: [{ ...order('b', { of: 'a' }), failure: 'Nichts' }] })).toBe('Hat nicht geklappt');
  // What is on its way counts more than what went wrong before.
  expect(text({ rounds: [first], failed: [{ ...order('b', { of: 'a' }), failure: 'Nichts' }], asking: [order('c', { of: 'a', since: at(-1) })] })).toBe('Angefangen vor 1 Min.');
});

it('says it in every language of the app', () => {
  const view = { rounds: [], asking: [order('a', { usual: { seconds: 240, runs: 3 } })] }, done = { rounds: [round('a', [icon('a1')], { at: at(0) })] };
  expect((['en', 'fr', 'zh-CN', 'ru'] as const).map(language => [text(view, 2, language), text(view, 4, language), text(done, 3, language)])).toEqual([
    ['Started 2 min. ago · usually about 4 min', 'Started 4 min. ago · should be done any moment', 'Done 3 min. ago'],
    ['Commencé il y a 2 min · en général environ 4 min', 'Commencé il y a 4 min · bientôt prêt', 'Prêt il y a 3 min'],
    ['2分钟前开始 · 通常约4分钟', '4分钟前开始 · 应该马上完成', '3分钟前完成'],
    ['Начато 2 мин. назад · обычно около 4 мин', 'Начато 4 мин. назад · должно скоро быть готово', 'Готово 3 мин. назад'],
  ]);
});
