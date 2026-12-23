// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { dictationField, fieldLabel, insertDictation } from '../../src/renderer/dictation-field';

const show = (html: string) => { document.body.innerHTML = html; return document.body.querySelector<HTMLElement>('[data-it]')!; };
afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks(); Reflect.deleteProperty(document, 'execCommand'); });

it.each([
  '<textarea data-it></textarea>',
  '<input data-it>',
  '<input data-it type="text" aria-label="Kartentitel">',
  '<label>Karten suchen<input data-it type="search"></label>',
  '<label>Notiz zum Codeordner<textarea data-it></textarea></label>',
])('writes into %s', html => { const field = show(html); expect(dictationField(field)).toBe(field); });

it.each([
  '<input data-it type="password">',
  '<label>Einladungscode<input data-it type="text" autocomplete="off"></label>',
  '<label>Invitation code<input data-it type="text"></label>',
  '<label>Код приглашения<input data-it type="text"></label>',
  '<label>邀请码<input data-it type="text"></label>',
  '<label>Code d’invitation<input data-it type="text"></label>',
  '<input data-it name="totp" autocomplete="one-time-code">',
  '<input data-it autocomplete="current-password">',
  '<label>API-Schlüssel<input data-it></label>',
  '<label>Mot de passe<input data-it></label>',
  '<input data-it placeholder="Token">',
  '<label for="x">Wiederherstellungscode</label><input id="x" data-it>',
  '<label>Geheimnis<textarea data-it></textarea></label>',
  '<form><input data-it><input type="password"></form>',
  '<div data-no-dictation><textarea data-it></textarea></div>',
])('keeps out of %s', html => expect(dictationField(show(html))).toBe('secret'));

it.each([
  '<button data-it>Senden</button>',
  '<select data-it></select>',
  '<input data-it type="number">',
  '<input data-it type="checkbox">',
  '<textarea data-it readonly></textarea>',
  '<textarea data-it disabled></textarea>',
  '<div class="xterm"><textarea data-it class="xterm-helper-textarea"></textarea></div>',
])('has nothing to write in %s', html => expect(dictationField(show(html))).toBeNull());

it('names a field the way the person reads it', () => {
  expect(fieldLabel(show('<label>Beschreibung <textarea data-it></textarea></label>') as HTMLTextAreaElement)).toBe('Beschreibung');
  expect(fieldLabel(show('<textarea data-it aria-label="Nachricht" placeholder="Schreib etwas"></textarea>') as HTMLTextAreaElement)).toBe('Nachricht');
  expect(fieldLabel(show('<h2 id="a">Neue Idee</h2><textarea data-it aria-labelledby="a"></textarea>') as HTMLTextAreaElement)).toBe('Neue Idee');
  expect(fieldLabel(show('<textarea data-it placeholder="Schreib etwas"></textarea>') as HTMLTextAreaElement)).toBe('Schreib etwas');
  expect(fieldLabel(show('<textarea data-it></textarea>') as HTMLTextAreaElement)).toBe('');
});

function field(value: string, start: number, end = start, attributes = '') {
  const element = show(`<textarea data-it ${attributes}></textarea>`) as HTMLTextAreaElement;
  element.value = value; element.focus(); element.setSelectionRange(start, end);
  return element;
}

it('puts the words where the caret is, with the spaces a person would type', () => {
  let element = field('Bitte prüfen.', 5);
  expect(insertDictation(element, 'heute noch')).toBe(true);
  expect(element.value).toBe('Bitte heute noch prüfen.');
  expect(element.selectionStart).toBe('Bitte heute noch'.length);
  element = field('', 0); insertDictation(element, 'Hallo'); expect(element.value).toBe('Hallo');
  element = field('Erste Zeile\n', 12); insertDictation(element, 'Zweite'); expect(element.value).toBe('Erste Zeile\nZweite');
  element = field('(', 1); insertDictation(element, 'siehe oben'); expect(element.value).toBe('(siehe oben');
  element = field('Fertig', 6); insertDictation(element, '.'); expect(element.value).toBe('Fertig.');
});

it('adds no spaces between Chinese characters', () => {
  const element = field('请检查看板', 3);
  insertDictation(element, '今天的');
  expect(element.value).toBe('请检查今天的看板');
  insertDictation(element, 'Code Review');
  expect(element.value).toBe('请检查今天的Code Review看板');
  const end = field('Karte', 5);
  insertDictation(end, '已经完成了。'); insertDictation(end, '好的');
  expect(end.value).toBe('Karte已经完成了。好的');
});

it('never replaces selected text', () => {
  const element = field('Das bleibt stehen', 0, 17);
  insertDictation(element, 'und das kommt dazu');
  expect(element.value).toBe('Das bleibt stehen und das kommt dazu');
});

it('never brings a line break that could send a message', () => {
  const element = field('', 0);
  insertDictation(element, 'eins\r\nzwei\nenter\u0000');
  expect(element.value).toBe('eins zwei enter');
});

it('reports the change so the form keeps it', () => {
  const element = field('', 0); const heard = vi.fn();
  document.body.addEventListener('input', heard);
  insertDictation(element, 'Hallo');
  expect(heard).toHaveBeenCalledTimes(1);
});

it('uses the editor of the browser when there is one, so one step back removes it again', () => {
  const element = field('Bitte', 5);
  const command = vi.fn(() => { element.value = 'Bitte heute'; return true; });
  Object.defineProperty(document, 'execCommand', { configurable: true, value: command });
  expect(insertDictation(element, 'heute')).toBe(true);
  expect(command).toHaveBeenCalledWith('insertText', false, ' heute');
  expect(element.value).toBe('Bitte heute');
});

it('leaves the field alone when the words do not fit', () => {
  const element = field('12345', 5, 5, 'maxlength="8"');
  expect(insertDictation(element, 'zu lang')).toBe(false);
  expect(element.value).toBe('12345');
});
