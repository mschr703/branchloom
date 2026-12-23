import { describe, expect, it } from 'vitest';
import { changedDescription, onlyPlace } from '../../src/shared/card-change';

const text = 'Der Automat steht am Bahnhof.\r\n\r\nEine Dose kostet 3 Münzen,\r\nnachts 13 Münzen.\n- Er sagt „Danke“.';
const at = (quote: string, from = text) => { const place = onlyPlace(from, quote); return place && from.slice(...place); };

describe('the place of a quote on a card', () => {
  it('is found across line breaks and other quotation marks and keeps the wording of the card', () => {
    expect(at('Eine Dose kostet 3 Münzen, nachts')).toBe('Eine Dose kostet 3 Münzen,\r\nnachts');
    expect(at('Er sagt "Danke".')).toBe('Er sagt „Danke“.');
    expect(at('  Der Automat steht am Bahnhof. ')).toBe('Der Automat steht am Bahnhof.');
    expect(at('b\u200bc', 'a b\u200bc d')).toBe('b\u200bc');
    expect(at('b c', 'a b\u202ec d')).toBeUndefined();
  });

  it.each([['another text', 'Eine Dose kostet 5 Münzen'], ['nothing', ' '], ['a part of a number or word', 'Bahn'], ['two places', 'Münzen']])(
    'is unknown for %s', (_case, quote) => expect(onlyPlace(text, quote)).toBeUndefined());

  it('does not overlook signs that turn the reading direction around', () => {
    expect(onlyPlace('Preis\u200b ist sichtbar', 'Preis ist')).toEqual([0, 10]);
    expect(onlyPlace('Preis\u202e ist sichtbar', 'Preis ist')).toBeUndefined();
  });

  it('does not count a longer number or word as a second place', () => {
    expect(at('3 Münzen')).toBe('3 Münzen');
    expect(at('Dose', 'Dosenhalter und Dose')).toBe('Dose');
  });
});

describe('the changed description', () => {
  it('replaces only the passage', () => {
    expect(changedDescription(text, 'Eine Dose kostet 3 Münzen', ' Eine Dose kostet 5 Münzen ')).toBe(text.replace('kostet 3', 'kostet 5'));
  });

  it('adds a paragraph at the end and starts an empty card without one', () => {
    expect(changedDescription('Steht am Bahnhof.\n\n', undefined, 'Der Preis ist sichtbar.')).toBe('Steht am Bahnhof.\n\nDer Preis ist sichtbar.');
    expect(changedDescription(' ', undefined, 'Der Preis ist sichtbar.')).toBe('Der Preis ist sichtbar.');
  });

  it('removes a passage without leaving a hole', () => {
    expect(changedDescription('Eins.\n\nZwei.\n\nDrei.', 'Zwei.', '')).toBe('Eins.\n\nDrei.');
    expect(changedDescription('Eins. Zwei. Drei.', 'Zwei.', ' ')).toBe('Eins. Drei.');
    expect(changedDescription('Eins. Zwei.', 'Zwei.', '')).toBe('Eins.');
    expect(changedDescription('Zwei. Drei.', 'Zwei.', '')).toBe('Drei.');
  });

  it('says that the passage is gone instead of guessing', () => {
    expect(changedDescription('Ganz neuer Text.', 'Eine Dose kostet 3 Münzen', 'Eine Dose kostet 5 Münzen')).toBeUndefined();
  });

  it('never reads the new text as a pattern', () => {
    expect(changedDescription('Preis: 3.', '3', "$& $1 $'")).toBe("Preis: $& $1 $'.");
  });
});
