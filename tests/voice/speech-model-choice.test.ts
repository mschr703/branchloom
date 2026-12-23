import { expect, it } from 'vitest';
import { chineseSpacing } from '../../src/main/voice/speech-language';
import { speechModelFor, speechModelIds, speechModels } from '../../src/shared/speech-models';

it('takes the Chinese model for Chinese as soon as it is there, whatever is chosen for the other languages', () => {
  const all = [...speechModelIds];
  for (const chosen of ['whisper-base', 'parakeet-v3', undefined] as const) expect(speechModelFor('zh-CN', chosen, all)).toBe('x-asr-zh-en');
  expect(speechModelFor('zh-CN', 'parakeet-v3', ['whisper-base', 'parakeet-v3'])).toBe('whisper-base');
  expect(speechModelFor('zh-CN', 'parakeet-v3', ['parakeet-v3'])).toBeNull();
});

it('leaves every other language to the chosen model, and steps in for English only when nothing else is there', () => {
  const all = [...speechModelIds];
  for (const language of ['de', 'en', 'fr', 'ru'] as const) for (const chosen of ['whisper-base', 'parakeet-v3'] as const) expect(speechModelFor(language, chosen, all)).toBe(chosen);
  expect(speechModelFor('en', 'parakeet-v3', ['whisper-base', 'x-asr-zh-en'])).toBe('whisper-base');
  expect(speechModelFor('en', 'whisper-base', ['x-asr-zh-en'])).toBe('x-asr-zh-en');
  expect(speechModelFor('de', 'whisper-base', ['x-asr-zh-en'])).toBeNull();
});

it('names size, checksum and license of every model, and loads each from the same place', () => {
  for (const id of speechModelIds) {
    const { archive, files, license, languages } = speechModels[id];
    expect(archive.url).toMatch(/^https:\/\/github\.com\/k2-fsa\/sherpa-onnx\/releases\/download\/asr-models\/[\w.-]+\.tar\.bz2$/);
    for (const { bytes, sha256 } of [archive, ...Object.values(files)]) { expect(bytes).toBeGreaterThan(1000); expect(sha256).toMatch(/^[0-9a-f]{64}$/); }
    expect(license.url).toMatch(/^https:/); expect(languages.length).toBeGreaterThan(0);
  }
});

it('takes the spaces out that the Chinese model leaves between characters, but not those around other words', () => {
  expect(chineseSpacing('在修改之前， 请先 测试。 好')).toBe('在修改之前，请先测试。好');
  expect(chineseSpacing('昨天是 Monday, today is 礼拜二， the day after')).toBe('昨天是 Monday, today is 礼拜二，the day after');
  expect(chineseSpacing('Move the card.')).toBe('Move the card.');
});
