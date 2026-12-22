import { expect, it } from 'vitest';
import { ideaPassages, joinPassages, passageTitle } from '../../src/shared/idea-split';

it('separates sentences and list items without losing or changing a character', () => {
  const text = 'Der Automat nimmt nur Münzen. Zeige den Preis vor dem Kauf an.\n\nRegeln:\n- eine Münze pro Limo\n- z. B. zwei für Nr. 5\n\nGeht das? Ja! „Später“ kommt mehr.';
  const passages = ideaPassages(text);
  expect(passages.map(item => item.text)).toEqual(['Der Automat nimmt nur Münzen.', 'Zeige den Preis vor dem Kauf an.', 'Regeln:', '- eine Münze pro Limo',
    '- z. B. zwei für Nr. 5', 'Geht das?', 'Ja!', '„Später“ kommt mehr.']);
  expect(joinPassages(passages, () => true)).toBe(text);
  expect(ideaPassages(' \n\n ')).toEqual([]);
  const long = Array.from({ length: 900 }, (_, index) => 'Satz ' + index + '.').join(' ');
  expect(joinPassages(ideaPassages(long), () => true)).toBe(long);
});

it('keeps paragraphs apart when something in between goes to the other side', () => {
  const passages = ideaPassages('Eins. Zwei. Drei.\n\nVier.\n- fünf\n- sechs');
  expect(joinPassages(passages, index => index !== 1)).toBe('Eins. Drei.\n\nVier.\n- fünf\n- sechs');
  expect(joinPassages(passages, index => index === 0 || index === 3)).toBe('Eins.\n\nVier.');
  expect(joinPassages(passages, index => index > 3)).toBe('- fünf\n- sechs');
  expect(joinPassages(passages, () => false)).toBe('');
});

it('suggests a short title from the first passage', () => {
  expect(passageTitle('- Der Automat nimmt nur Münzen.')).toBe('Der Automat nimmt nur Münzen');
  expect(passageTitle('# Regeln:')).toBe('Regeln');
  expect(passageTitle('Wort '.repeat(80)).length).toBeLessThanOrEqual(100);
  expect(passageTitle('')).toBe('');
});
