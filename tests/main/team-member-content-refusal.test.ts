import { expect, it } from 'vitest';
import { contentRefusal } from '../../src/main/team-member-content-refusal';
import type { MemberContentBlocker, MemberContentBlockerCategory } from '../../src/main/team-member-content-scan';
import { coreFailure } from '../../src/renderer/phrase-book';

const found = (category: MemberContentBlockerCategory, ...paths: string[]): MemberContentBlocker[] => paths.map(path => ({ path, category }));

it('names the files and says what is wrong with them, in every language', () => {
  const text = contentRefusal(found('binary', 'assets/train.png', 'sounds/bell.ogg')).message;
  expect(coreFailure('de', text)).toBe('Bilder, Töne, Modelle und andere Binärdateien lassen sich noch nicht senden: assets/train.png, sounds/bell.ogg');
  for (const category of ['credential', 'sensitive-path', 'symlink', 'submodule', 'lfs-pointer', 'binary', 'oversize'] as const) {
    const message = contentRefusal(found(category, 'src/a, b (1).txt')).message;
    for (const language of ['de', 'fr', 'zh-CN', 'ru'] as const) {
      expect(coreFailure(language, message), `${category} ${language}`).toContain('src/a, b (1).txt');
      expect(coreFailure(language, message)).not.toBe(message);
    }
  }
  for (const category of ['unsafe-path', 'inspection-limit', 'invalid-history'] as const) {
    const message = contentRefusal(found(category, '[content]')).message;
    expect(message).not.toContain('[content]');
    expect(coreFailure('de', message)).not.toBe(message);
  }
});

it('starts with what matters most and stays short', () => {
  const many = Array.from({ length: 9 }, (_, index) => `images/${index}.png`);
  expect(contentRefusal([...found('binary', ...many), ...found('credential', 'settings.json')]).message).toContain('settings.json');
  expect(contentRefusal(found('binary', ...many)).message).toMatch(/: images\/0\.png, images\/1\.png, images\/2\.png \(\+6\)$/);
});
