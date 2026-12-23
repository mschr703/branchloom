import { expect, it } from 'vitest';
import type { Phrases } from '../../src/renderer/phrase-book';
import { prDraftLines } from '../../src/shared/pr-draft-language';

type Shelf = Record<string, { book?: Phrases } | Phrases | undefined>;
const shelves = import.meta.glob<Shelf>('../../src/renderer/**/*-language.ts', { eager: true });
const isPhrases = (value: unknown): value is Phrases => !!value && typeof value === 'object'
  && Object.values(value).length > 0 && Object.values(value).every(entry => Array.isArray(entry) && entry.length === 4 && entry.every(text => typeof text === 'string'));
const books = Object.entries(shelves).flatMap(([file, shelf]) => Object.values(shelf)
  .map(value => value && 'book' in value ? value.book : value).filter(isPhrases).map(book => [file.split('/').at(-1)!, book] as const)).concat([['pr-draft-language.ts', prDraftLines]]);

/** `{0|card|cards}` may differ between languages, the values themselves may not. */
const values = (text: string) => [...new Set([...text.matchAll(/\{(\d)/g)].map(match => match[1]))].sort().join();
const forms = (text: string) => [...text.matchAll(/\{\d\|([^{}]*)\}/g)].map(match => match[1]!.split('|').length);

it('finds the phrase books', () => expect(books.length).toBeGreaterThan(1));

it.each(books)('%s says the same in every language', (_file, book) => {
  const broken = Object.entries(book).flatMap(([german, [en, fr, zh, ru]]) => [
    ...[en, fr, zh, ru].filter(text => values(text) !== values(german) || !text.trim() || text !== text.trim()).map(text => `${german} → ${text}`),
    ...[en, fr].filter(text => forms(text).some(count => count !== 2)),
    ...forms(ru).some(count => count !== 3) ? [ru] : [],
    // German letters or quotes show that a wording was left behind.
    ...[en, fr, zh, ru].filter(text => /[äöüßÄÖÜ„]/.test(text.replace(/\{\d\|[^{}]*\}/g, ''))),
    ...[zh].filter(text => /\p{L}{4,}/u.test(german) && !/\p{Script=Han}/u.test(text) && !/^[\p{Lu}\d\s{}.:·×-]*$/u.test(text) && text !== german),
    ...[ru].filter(text => /\p{L}{4,}/u.test(german) && !/\p{Script=Cyrillic}/u.test(text) && text !== german),
  ]);
  expect(broken).toEqual([]);
});

const views = import.meta.glob<string>('../../src/renderer/**/*.tsx', { eager: true, query: '?raw', import: 'default' });

// JSX drops the line break in front of the point, and the point then sticks to the word before it.
it('keeps the space in front of a separating point', () => {
  const translated = Object.entries(views).filter(([, source]) => source.includes('-phrases-language'));
  expect(translated.length).toBeGreaterThan(1);
  expect(translated.filter(([, source]) => /^[ \t]*·/m.test(source)).map(([file]) => file)).toEqual([]);
});
