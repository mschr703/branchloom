import { describe, expect, it, vi } from 'vitest';
import { hearSpeech } from '../../src/main/voice/speech-language';

const speech = (seconds: number, pause = 0) => Float32Array.from({ length: (seconds + 2 * pause) * 16_000 }, (_, index) =>
  index < pause * 16_000 || index >= (seconds + pause) * 16_000 ? 0 : 0.3 * Math.sin(index / 6));
/** Answers like Whisper: in the language it was told, or in the one it believes to hear. */
const model = (believes: string) => vi.fn((_: Float32Array, language: string) => ({ text: 'text in ' + (language || believes), lang: language || believes }));

describe('language of a recording', () => {
  it('uses the chosen language when detection is off', () => {
    const decode = model('en');
    expect(hearSpeech(speech(3), { language: 'de', detect: false }, decode)).toBe('text in de');
    expect(decode).toHaveBeenCalledTimes(1);
  });

  it('writes down another offered language when detection is on', () => {
    const decode = model('ru');
    expect(hearSpeech(speech(3), { language: 'de', detect: true }, decode)).toBe('text in ru');
    expect(decode).toHaveBeenCalledTimes(1);
  });

  it('does not guess from less than a second of speech, however long the key was held', () => {
    for (const sound of [speech(0.7), speech(0.7, 2)]) expect(hearSpeech(sound, { language: 'de', detect: true }, model('en'))).toBe('text in de');
    expect(hearSpeech(speech(1.3, 2), { language: 'de', detect: true }, model('en'))).toBe('text in en');
  });

  it('listens again in the chosen language when it believes to hear one that is not offered', () => {
    const decode = model('pl');
    expect(hearSpeech(speech(3), { language: 'fr', detect: true }, decode)).toBe('text in fr');
    expect(decode.mock.calls.map(call => call[1])).toEqual(['', 'fr']);
  });
});
