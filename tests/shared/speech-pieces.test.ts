import { describe, expect, it } from 'vitest';
import { SpeechPieces, speechLevel, type SpeechPiece } from '../../src/shared/speech-pieces';
import { SPEECH_RATE } from '../../src/shared/speech-wav';

/** Seconds of sound with this volume. A voice rises and falls four times a second. */
const sound = (seconds: number, volume: number, voice = true) => Float32Array.from({ length: Math.round(seconds * SPEECH_RATE) }, (_, index) =>
  Math.sin(index / 7) * volume * (voice ? 0.6 + 0.4 * Math.sin(index / SPEECH_RATE * Math.PI * 8) : 1));
function cut(parts: Float32Array[], chunk = 1_600) {
  const found: SpeechPiece[] = [], pieces = new SpeechPieces(piece => found.push(piece));
  for (const part of parts) for (let at = 0; at < part.length; at += chunk) pieces.push(part.subarray(at, at + chunk));
  const during = found.length;
  pieces.end();
  return { found, during, seconds: found.map(({ from, until }) => [from / SPEECH_RATE, until / SPEECH_RATE]) };
}
const room = 0.0005;

describe('speech cut into pieces', () => {
  it('ends a piece in a pause and keeps its place in the round', () => {
    const { seconds, during } = cut([sound(2, room), sound(3, 0.1), sound(4, room), sound(2, 0.1), sound(1.5, room)]);
    expect(during).toBe(2);
    expect(seconds).toHaveLength(2);
    expect(seconds[0]![0]).toBeCloseTo(1.7, 0); expect(seconds[0]![1]).toBeCloseTo(5.4, 0);
    expect(seconds[1]![0]).toBeCloseTo(8.7, 0); expect(seconds[1]![1]).toBeCloseTo(11.4, 0);
  });

  it('finds the same pieces, however the sound arrives', () => {
    const parts = [sound(2, room), sound(3, 0.1), sound(2, room)];
    expect(cut(parts, 128).seconds).toEqual(cut(parts, 5_000).seconds);
  });

  it('does not end a sentence at a short breath', () => {
    expect(cut([sound(1, room), sound(1.5, 0.1), sound(0.5, room), sound(1.5, 0.1), sound(2, room)]).found).toHaveLength(1);
  });

  it('hears nothing in silence, in a single click and in an even hum', () => {
    expect(cut([sound(20, room)]).found).toHaveLength(0);
    expect(cut([sound(3, room), sound(0.1, 0.2), sound(3, room)]).found).toHaveLength(0);
    expect(cut([sound(2, room), sound(30, 0.01, false)]).found.length).toBeLessThanOrEqual(1);
  });

  it('hears a voice over the sound of a game', () => {
    const game = (seconds: number) => sound(seconds, 0.01, false), voice = sound(3, 0.1), behind = game(3);
    const { seconds } = cut([game(9), voice.map((sample, index) => sample + behind[index]!), game(5)]);
    expect(seconds).toHaveLength(1);
    expect(seconds[0]![0]).toBeGreaterThan(8); expect(seconds[0]![1]).toBeLessThan(13.5);
  });

  it('cuts somebody who never pauses at a quiet moment and loses nothing', () => {
    const { found } = cut([sound(20, 0.1), sound(0.3, 0.02), sound(20, 0.1), sound(2, room)]);
    expect(found).toHaveLength(2);
    expect(found[0]!.until).toBe(found[1]!.from);
    expect(found[0]!.until / SPEECH_RATE).toBeCloseTo(20, 0);
    expect(found.every(piece => piece.samples.length <= 25 * SPEECH_RATE && piece.samples.length === piece.until - piece.from)).toBe(true);
  });

  it('keeps the words that were just being said when the microphone goes off', () => {
    const { found, during } = cut([sound(1, room), sound(1.25, 0.1)]);
    expect(during).toBe(0);
    expect(found).toHaveLength(1);
    expect(found[0]!.until).toBe(2.25 * SPEECH_RATE);
  });

  it('turns volume into a level for the dots', () => {
    expect(speechLevel(0)).toBe(0); expect(speechLevel(1)).toBe(1);
    expect(speechLevel(0.03)).toBeGreaterThan(0.4); expect(speechLevel(0.03)).toBeLessThan(speechLevel(0.1));
  });
});
