// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it } from 'vitest';
import { installFieldHints } from '../../src/renderer/field-hints';
import { persistLanguage } from '../../src/renderer/language';

let remove: () => void;
beforeEach(() => { localStorage.clear(); remove = installFieldHints(); });
afterEach(() => { remove(); document.body.replaceChildren(); });

function form(inner: string) {
  document.body.innerHTML = `<form>${inner}<button>Speichern</button></form>`;
  const element = document.querySelector('form')!, field = element.elements[0] as HTMLInputElement;
  let sent = 0;
  element.addEventListener('submit', event => { event.preventDefault(); sent++; });
  const send = () => { document.querySelector('button')!.click(); return sent; };
  const type = (value: string) => { field.value = value; field.dispatchEvent(new Event('input', { bubbles: true })); };
  return { field, send, type };
}

it.each([
  ['<input required>', 'Fülle dieses Feld aus.'],
  ['<textarea required></textarea>', 'Fülle dieses Feld aus.'],
  ['<select required><option value="">Bitte wählen</option></select>', 'Wähle etwas aus.'],
  ['<input type="checkbox" required>', 'Setze hier ein Häkchen.'],
  ['<input type="file" required>', 'Wähle eine Datei aus.'],
  ['<input type="url" value="beispiel">', 'Gib eine vollständige Adresse ein, zum Beispiel https://example.com.'],
  ['<input type="number" min="1" value="0">', 'Der kleinste Wert ist 1.'],
  ['<input type="number" max="8" value="9">', 'Der größte Wert ist 8.'],
  ['<input type="number" min="0" value="1.5">', 'Gib eine ganze Zahl ein.'],
  ['<input type="date" min="2026-12-24" value="2026-12-01">', 'Das früheste Datum ist 24.12.2026.'],
  ['<input pattern="[a-z]+" title="Nur kleine Buchstaben" value="A1">', 'Nur kleine Buchstaben'],
])('says in the language of the app what is missing in %s', (html, hint) => {
  const { field, send } = form(html);
  expect(send()).toBe(0);
  expect(field.validationMessage).toBe(hint);
});

it('follows the chosen language and what is typed, then lets the form through', () => {
  const { field, send, type } = form('<input type="email" required>');
  persistLanguage('en');
  send();
  expect(field.validationMessage).toBe('Fill in this field.');
  type('max');
  expect(field.validationMessage).toBe('Enter a valid email address.');
  type('max@example.invalid');
  expect(field.validationMessage).toBe('');
  expect(send()).toBe(1);
});

it('does not hold back a form whose field the app has filled itself', () => {
  const { field, send } = form('<input required>');
  send();
  field.value = 'Aus einer Vorlage';
  expect(send()).toBe(1);
});

it('leaves a field alone that has its own words', () => {
  const { field, send, type } = form('<input>');
  field.setCustomValidity('Speichere zuerst den Wechsel.');
  expect(send()).toBe(0);
  type('x');
  expect(field.validationMessage).toBe('Speichere zuerst den Wechsel.');
});
