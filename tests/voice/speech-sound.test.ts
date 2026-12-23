import { describe, expect, it } from 'vitest';
import { hasSound, splitSpeech, spokenSeconds } from '../../src/main/voice/speech-sound';

const second = 16_000;
const tone = (seconds: number, volume = 0.3) => Float32Array.from({ length: seconds * second }, (_, index) => volume * Math.sin(index / 6));
const join = (...parts: Float32Array[]) => { const all = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0)); let at = 0; for (const part of parts) { all.set(part, at); at += part.length; } return all; };

describe('recorded sound', () => {
  it('tells silence and even noise from speech', () => {
    expect(hasSound(new Float32Array(3 * second))).toBe(false);
    expect(hasSound(tone(3, 0.0008))).toBe(false);
    const noise = Float32Array.from({ length: 3 * second }, () => 0.2 * (Math.random() - 0.5));
    expect(hasSound(noise)).toBe(false);
    expect(hasSound(join(new Float32Array(2 * second), tone(0.4, 0.05)))).toBe(true);
    expect(hasSound(new Float32Array(0))).toBe(false);
  });

  it('measures how long someone spoke, without the silence before and after', () => {
    expect(spokenSeconds(tone(2))).toBeCloseTo(2, 1);
    expect(spokenSeconds(join(new Float32Array(3 * second), tone(0.8), new Float32Array(second)))).toBeCloseTo(0.8, 0);
    expect(spokenSeconds(join(tone(0.5), new Float32Array(second), tone(0.5)))).toBeCloseTo(2, 1);
    expect(spokenSeconds(new Float32Array(second))).toBe(0);
  });

  it('cuts a long recording where it is quiet and loses nothing', () => {
    const all = join(tone(19), new Float32Array(second), tone(20), new Float32Array(second), tone(10));
    const parts = splitSpeech(all, 28);
    expect(parts.map(part => part.length / second)).toEqual([expect.closeTo(19.5, 0), expect.closeTo(21, 0), expect.closeTo(10.5, 0)]);
    expect(join(...parts)).toEqual(all);
  });

  it('keeps a short recording whole and never exceeds the limit without a pause', () => {
    expect(splitSpeech(tone(28), 28)).toHaveLength(1);
    const parts = splitSpeech(tone(60), 28);
    expect(Math.max(...parts.map(part => part.length))).toBeLessThanOrEqual(28 * second);
    expect(parts.reduce((sum, part) => sum + part.length, 0)).toBe(60 * second);
  });
});
