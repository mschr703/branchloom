import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { coreFailures } from '../../src/renderer/core-failures';
import { phraseBook } from '../../src/renderer/phrase-book';

const book = phraseBook({ Karte: ['Card', 'Carte', '卡片', 'Карточка'] } as const);
const languages = ['de', 'en', 'fr', 'zh-CN', 'ru'] as const;
const values = (text: string) => [...text.matchAll(/\{(\d)\}/g)].map(match => match[1]).sort().join();

it('says an English failure in every language and leaves the English one alone', () => {
  const said = languages.map(language => book.message(language, new Error("Error invoking remote method 'studio:prepareIntegration': Error: Card is not in the integration queue.")));
  expect(said).toEqual(['Die Karte steht nicht in der Integrationsliste.', 'Card is not in the integration queue.', 'La carte n’est pas dans la liste d’intégration.', '该卡片不在集成列表中。', 'Карточки нет в списке интеграции.']);
});

it('keeps names inside a failure and everything it does not know', () => {
  expect(book.message('de', 'The source commit has no npm script named test:e2e.')).toBe('Der Commit der Karte enthält kein npm-Skript namens test:e2e.');
  expect(book.message('ru', 'Integration worktree: fatal: bad object HEAD')).toBe('Рабочее дерево интеграции: fatal: bad object HEAD');
  for (const language of languages) expect(book.message(language, 'fatal: bad object HEAD')).toBe('fatal: bad object HEAD');
  expect(book.message('de', 'toString')).toBe('toString');
});

it('translates the known parts of a joined message', () => {
  expect(book.message('de', 'The card is archived. · fatal: bad object HEAD')).toBe('Die Karte ist archiviert. · fatal: bad object HEAD');
});

it('has the same values in every language and no wording left behind', () => {
  const broken = Object.entries(coreFailures).flatMap(([english, [de, fr, zh, ru]]) => [
    ...[de, fr, zh, ru].filter(text => values(text) !== values(english) || !text.trim() || text !== text.trim() || text === english),
    ...[fr, zh, ru].filter(text => /[äöüßÄÖÜ„]/.test(text)),
    ...[zh].filter(text => !/\p{Script=Han}/u.test(text)), ...[ru].filter(text => !/\p{Script=Cyrillic}/u.test(text)),
  ]);
  expect(broken).toEqual([]);
});

it('only knows failures the main process still reports', () => {
  const source = ['src/main', 'src/shared'].flatMap(folder => readdirSync(resolve(folder)).filter(name => name.endsWith('.ts'))
    .map(name => readFileSync(resolve(folder, name), 'utf8'))).join('\n');
  const gone = Object.keys(coreFailures).filter(english => !english.split(/\{\d\}/).every(piece => source.includes(piece)));
  expect(gone).toEqual([]);
});
