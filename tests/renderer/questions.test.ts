// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installQuestions } from '../../src/renderer/questions';

const plain = vi.fn(), ask = vi.fn();
beforeEach(() => {
  plain.mockReset().mockReturnValue(false); ask.mockReset();
  window.confirm = plain;
  localStorage.setItem('branchloom:language', 'de');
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

it.each([
  ['de', 1, 'Branchloom schließen?', 'Ein Agent läuft noch und wird dabei beendet. Was er schon geändert hat, bleibt erhalten.', 'Beenden und schließen'],
  ['de', 3, 'Branchloom schließen?', '3 Agenten laufen noch und werden dabei beendet. Was sie schon geändert haben, bleibt erhalten.', 'Beenden und schließen'],
  ['zh-CN', 2, '关闭 Branchloom？', '还有 2 个智能体在运行，关闭时会被结束。已经做出的更改会保留。', '结束并关闭'],
])('says in %s how many agents end when the app closes (%i)', (language, agents, title, detail, yes) => {
  localStorage.setItem('branchloom:language', language);
  let close!: (agents: number) => boolean | null;
  Object.assign(window.studio, { onCloseAsked: (callback: typeof close) => { close = callback; } });
  ask.mockReturnValue(false); installQuestions();
  expect(close(agents)).toBe(false);
  expect(ask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title, detail, yes, danger: true, language }));
});
