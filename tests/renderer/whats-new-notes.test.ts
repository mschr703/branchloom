import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { notes } from '../../src/renderer/whats-new/notes';
import { newsPicture } from '../../src/renderer/whats-new/pictures';

const folder = join(__dirname, '../../src/renderer/whats-new/pictures');
const languages = ['de', 'en', 'fr', 'zh-CN', 'ru'] as const;

it('keeps the news short and complete in every language', () => {
  expect(notes.version).toMatch(/^\d+\.\d+\.\d+$/);
  expect(notes.items.length).toBeGreaterThan(0);
  expect(notes.items.length).toBeLessThanOrEqual(5);
  for (const { id, title, text } of notes.items) for (const language of languages) {
    expect(title[language].trim(), `${id} ${language}`).not.toBe('');
    expect(text[language].trim(), `${id} ${language}`).not.toBe('');
    expect(title[language].length, `${id} ${language}`).toBeLessThanOrEqual(45);
    expect(text[language].length, `${id} ${language}`).toBeLessThanOrEqual(190);
  }
});

it('has every picture in German and English, light and dark, and none left over', () => {
  const wanted = notes.items.flatMap(({ id }) => ['de', 'en'].flatMap(language => ['light', 'dark'].map(scheme => `${id}-${language}-${scheme}.webp`)));
  expect(readdirSync(folder).sort()).toEqual(wanted.sort());
  for (const { id } of notes.items) for (const language of languages) for (const scheme of ['light', 'dark'] as const) {
    expect(newsPicture(id, language, scheme)).toContain(`${id}-${language === 'de' ? 'de' : 'en'}-${scheme}`);
  }
});

it('ships only small WebP pictures of one size', () => {
  for (const name of readdirSync(folder)) {
    const file = readFileSync(join(folder, name));
    expect(file.toString('latin1', 0, 4) + file.toString('latin1', 8, 16), name).toBe('RIFFWEBPVP8 ');
    expect([file.readUInt16LE(26) & 0x3fff, file.readUInt16LE(28) & 0x3fff], name).toEqual([1320, 825]);
    expect(file.length, name).toBeLessThan(80_000);
  }
});
