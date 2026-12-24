// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installQuestions } from '../../src/renderer/questions';

const plain = vi.fn(), ask = vi.fn();
beforeEach(() => {
  plain.mockReset().mockReturnValue(false); ask.mockReset();
  window.confirm = plain;
  localStorage.setItem('branchloom.language', 'de');
  Object.assign(window, { studio: { askQuestion: ask } });
});
afterEach(() => { Reflect.deleteProperty(window, 'studio'); });

it.each([true, false])('hands the question to the app and returns %s', answer => {
  ask.mockReturnValue(answer); installQuestions();
  expect(window.confirm('Karte löschen? Das geht nicht zurück.')).toBe(answer);
  expect(ask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Karte löschen?', detail: 'Das geht nicht zurück.', yes: 'Löschen', no: 'Abbrechen', danger: true, language: 'de' }));
  expect(plain).not.toHaveBeenCalled();
});

it('lets the system ask when the app could not, and in a page without the app', () => {
  ask.mockReturnValue(null); plain.mockReturnValue(true); installQuestions();
  expect(window.confirm('Karte löschen?')).toBe(true);
  expect(plain).toHaveBeenCalledExactlyOnceWith('Karte löschen?');
  Reflect.deleteProperty(window, 'studio');
  plain.mockReturnValue(false);
  expect(window.confirm('Karte löschen?')).toBe(false);
});
