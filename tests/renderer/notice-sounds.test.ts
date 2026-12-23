import { describe, expect, it } from 'vitest';
import { playNoticeSound } from '../../src/renderer/notice-sounds';
import { NOTICE_SOUNDS } from '../../src/shared/event-notices';

function speaker() {
  const tones: Array<{ frequency: number; start: number; stop: number }> = [], peaks: number[] = [];
  const nodes: Array<{ onended: (() => void) | null; stop(at: number): void }> = [];
  let state: 'running' | 'closed' = 'running';
  class Context {
    currentTime = 5; destination = {};
    createGain() { return { gain: { setValueAtTime: () => undefined, exponentialRampToValueAtTime: () => undefined,
      linearRampToValueAtTime: (value: number) => { peaks.push(value); } }, connect: (next: unknown) => next }; }
    createOscillator() {
      const tone = { frequency: 0, start: 0, stop: 0 }; tones.push(tone);
      const node = { onended: null, frequency: { set value(next: number) { tone.frequency = next; } }, connect: (next: unknown) => next,
        start: (at: number) => { tone.start = at; }, stop: (at: number) => { tone.stop = at; } };
      nodes.push(node);
      return node;
    }
    close() { state = 'closed'; return Promise.resolve(); }
  }
  return { Context: Context as unknown as typeof AudioContext, tones, peaks, state: () => state,
    /** The output may only close after the tone that ends last. */
    end: () => { for (const index of tones.map((_, at) => at).sort((a, b) => tones[a]!.stop - tones[b]!.stop)) { expect(state).toBe('running'); nodes[index]!.onended?.(); } } };
}

describe('notice sounds', () => {
  it('are short, differ from each other and release the sound output afterwards', () => {
    const heard = NOTICE_SOUNDS.filter((sound) => sound !== 'off').map((sound) => {
      const { Context, tones, state, end } = speaker();
      playNoticeSound({ sound, volume: 60 }, Context);
      expect(tones.length).toBeGreaterThan(0);
      expect(Math.max(...tones.map((tone) => tone.stop)) - 5).toBeLessThanOrEqual(1.2);
      expect(state()).toBe('running'); end(); expect(state()).toBe('closed');
      return tones.map((tone) => `${tone.frequency}@${tone.start}`).join();
    });
    expect(new Set(heard).size).toBe(heard.length);
  });

  it('follow the volume and never get loud', () => {
    const quiet = speaker(), loud = speaker();
    playNoticeSound({ sound: 'bell', volume: 10 }, quiet.Context);
    playNoticeSound({ sound: 'bell', volume: 100 }, loud.Context);
    expect(Math.max(...quiet.peaks)).toBeLessThan(Math.max(...loud.peaks));
    expect(loud.peaks.reduce((sum, value) => sum + value, 0)).toBeLessThanOrEqual(0.5);
  });

  it('stay silent when they are off, muted or not available', () => {
    const { Context, tones } = speaker();
    playNoticeSound({ sound: 'off', volume: 60 }, Context);
    playNoticeSound({ sound: 'bell', volume: 0 }, Context);
    expect(tones).toHaveLength(0);
    expect(() => playNoticeSound({ sound: 'bell', volume: 60 }, undefined)).not.toThrow();
    expect(() => playNoticeSound({ sound: 'bell', volume: 60 }, class { constructor() { throw new Error('no device'); } } as never)).not.toThrow();
  });
});
