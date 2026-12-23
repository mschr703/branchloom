import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { phraseBook } from '../../src/renderer/phrase-book';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';

const phrases = {
  '{0} {0|Karte|Karten} in „{1}“': ['{0} {0|card|cards} in “{1}”', '{0} {0|carte|cartes} dans « {1} »', '「{1}」中有 {0} 张卡片', '{0} {0|карточка|карточки|карточек} в «{1}»'],
  'Basis {0} am {1}': ['On {1}, base {0}', 'Base {0} le {1}', '{1}，基础 {0}', 'База {0} от {1}'],
  '{0} gewählt': ['{0} selected', '{0} choisis', '已选择 {0}', 'Выбрано: {0}'],
} as const;
const book = phraseBook(phrases, {
  'Freigabe fehlt.': ['Approval missing.', 'Validation manquante.', '缺少批准。', 'Нет одобрения.'],
  '{0} {0|Karte|Karten} fehlen „{1}“': ['{0} {0|card|cards} lack “{1}”', '« {1} » manque à {0} {0|carte|cartes}', '{0} 张卡片缺少“{1}”', 'У {0} {0|карточки|карточек|карточек} нет «{1}»'],
});

it('keeps the German wording and counts in every language', () => {
  const text = (language: LanguagePreference, count: number) => book.text(language, '{0} {0|Karte|Karten} in „{1}“', count, 'To do');
  expect(text('de', 1)).toBe('1 Karte in „To do“');
  expect(text('de', 3)).toBe('3 Karten in „To do“');
  expect(text('en', 1)).toBe('1 card in “To do”');
  expect(text('fr', 0)).toBe('0 carte dans «\u00a0To do\u00a0»');
  expect(text('zh-CN', 5)).toBe('「To do」中有 5 张卡片');
  expect([1, 2, 5, 11, 21].map(count => text('ru', count).split(' ')[1])).toEqual(['карточка', 'карточки', 'карточек', 'карточек', 'карточка']);
});

it('inserts names as they are, even when they look like a placeholder', () => {
  expect(book.text('en', '{0} {0|Karte|Karten} in „{1}“', 2, '{0} $& Karte')).toBe('2 cards in “{0} $& Karte”');
});

it('places elements where the language needs them', () => {
  function View() {
    const t = book.useText();
    return <p>{t.rich('Basis {0} am {1}', <code>a1</code>, t.date('2026-03-04T10:00:00Z', { dateStyle: 'short', timeZone: 'UTC' }))}</p>;
  }
  const view = (value: LanguagePreference) => renderToStaticMarkup(<UiLanguageContext.Provider value={value}><View /></UiLanguageContext.Provider>);
  expect(view('de')).toBe('<p>Basis <code>a1</code> am 04.03.26</p>');
  expect(view('en')).toBe('<p>On 3/4/26, base <code>a1</code></p>');
});

it('recognises messages of the app and leaves everything else alone', () => {
  expect(book.message('en', 'Freigabe fehlt.')).toBe('Approval missing.');
  expect(book.message('fr', '5 Karten fehlen „Freigabe fehlt.“')).toBe('«\u00a0Freigabe fehlt.\u00a0» manque à 5 cartes');
  expect(book.message('ru', '1 Karte fehlen „x“ · Freigabe fehlt. · main')).toBe('У 1 карточки нет «x» · Нет одобрения. · main');
  expect(book.message('de', 'Freigabe fehlt.')).toBe('Freigabe fehlt.');
  expect(book.message('en', 'Meine Freigabe fehlt.')).toBe('Meine Freigabe fehlt.');
  expect(book.message('en', 'Mein Agent hat Blau gewählt')).toBe('Mein Agent hat Blau gewählt');
  expect(book.message('en', "Error invoking remote method 'x:y': Error: Freigabe fehlt.")).toBe('Approval missing.');
  expect(book.message('de', new Error("Error invoking remote method 'x:y': TypeError: kaputt"))).toBe('TypeError: kaputt');
});

it('keeps French marks and their word on one line', () => {
  const book = phraseBook({ 'Lauf „{0}“ öffnen?': ['Open run “{0}”?', 'Ouvrir l’exécution « {0} » ?', '打开运行“{0}”？', 'Открыть запуск «{0}»?'] });
  expect(book.text('fr', 'Lauf „{0}“ öffnen?', 'a : b')).toBe('Ouvrir l’exécution «\u00a0a : b\u00a0»\u00a0?');
  expect(book.text('en', 'Lauf „{0}“ öffnen?', 'a')).toBe('Open run “a”?');
});
