import { describe, expect, it } from 'vitest';
import { decodeWav, encodeWav } from '../../src/shared/speech-wav';

describe('speech WAV', () => {
  it('keeps the samples and limits what is too loud', () => {
    const back = decodeWav(encodeWav(Float32Array.from([0, 0.5, -0.5, 1, -1, 3])))!;
    [0, 0.5, -0.5, 1, -1, 1].forEach((value, index) => expect(back[index]).toBeCloseTo(value, 3));
  });

  it('refuses every other format', () => {
    const wav = encodeWav(new Float32Array(100));
    expect(decodeWav(wav.subarray(0, 100))).toBeNull();
    expect(decodeWav(new Uint8Array(10))).toBeNull();
    for (const [at, value] of [[0, 0], [22, 2], [24, 1], [34, 8], [40, 1]] as const) { const other = wav.slice(); other[at] = value; expect(decodeWav(other)).toBeNull(); }
  });
});
