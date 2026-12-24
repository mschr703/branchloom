import { expect, it } from 'vitest';
import { questionText } from '../../src/renderer/question-text';

it.each([
  ['„Alte Notiz“ löschen?', { title: '„Alte Notiz“ löschen?', detail: '', yes: 'Löschen', danger: true }],
  // A question mark inside a name ends nothing and names no answer.
  ['Karte „Wirklich löschen?“ öffnen?', { title: 'Karte „Wirklich löschen?“ öffnen?', detail: '', yes: 'Fortfahren', danger: false }],
  ['Der geschützte Entwurf geht verloren. Trotzdem verlassen?', { title: 'Trotzdem verlassen?', detail: 'Der geschützte Entwurf geht verloren.', yes: 'Verlassen', danger: true }],
  ['Diesen Stand bereitstellen? Dein Ordner bleibt. Er wird geprüft.', { title: 'Diesen Stand bereitstellen?', detail: 'Dein Ordner bleibt. Er wird geprüft.', yes: 'Bereitstellen', danger: false }],
  ['Hast du den Diff für 4.a gegen 5.b geprüft? Die Bestätigung gilt nur dafür.', { title: 'Hast du den Diff für 4.a gegen 5.b geprüft?', detail: 'Die Bestätigung gilt nur dafür.', yes: 'Ja', danger: false }],
  ['Kriterium und seine Verweise entfernen?', { title: 'Kriterium und seine Verweise entfernen?', detail: '', yes: 'Entfernen', danger: true }],
  ['Kein Fragezeichen.', { title: 'Kein Fragezeichen.', detail: '', yes: 'Fortfahren', danger: false }],
  ['Verknüpfungen entfernen?\nErste Karte\nZweite Karte', { title: 'Verknüpfungen entfernen?', detail: 'Erste Karte\nZweite Karte', yes: 'Entfernen', danger: true }],
])('reads %s', (message, expected) => {
  expect(questionText(message, 'de')).toEqual({ no: 'Abbrechen', ...expected });
});

it.each([['en', 'Discard unsaved changes?', 'Discard', true], ['en', 'Start the agent? It uses your account.', 'Start', false], ['en', 'Have you checked the diff?', 'Yes', false],
  ['fr', 'Supprimer « Note ? » ?', 'Supprimer', true], ['zh-CN', '要删除此笔记吗？', '删除', true], ['ru', 'Удалить заметку «Старая»?', 'Удалить', true],
  ['ru', 'Вы проверили изменения?', 'Да', false]] as const)('answers in %s: %s', (language, message, yes, danger) => {
  expect(questionText(message, language)).toMatchObject({ yes, danger });
});

it('keeps every word of a text, whatever its quotes and marks look like', () => {
  for (const message of ['Offenes „Zitat löschen? Rest bleibt.', 'Was? Wirklich?! Ja.', '1. Punkt? 2. Punkt', '"a" „b“ «c» ?']) {
    const { title, detail } = questionText(message, 'de');
    const letters = (text: string) => [...text.replace(/\s/g, '')].sort().join('');
    expect(letters(title + detail)).toBe(letters(message));
  }
});
