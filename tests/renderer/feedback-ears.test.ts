// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getUserMedia, installMicrophone, named, removeMicrophone, stream, track } from './fake-microphone';
import { FeedbackEars } from '../../src/renderer/feedback-ears';
import { decodeWav, SPEECH_RATE } from '../../src/shared/speech-wav';

/** Stands in for the part of the browser that listens. jsdom has none, and no real microphone is involved. */
class FakeSound {
  static made: FakeSound[] = [];
  static volume = 0;
  closed = false; audioWorklet = { addModule: vi.fn(async () => undefined) };
  constructor(readonly options: { sampleRate: number }) { FakeSound.made.push(this); }
  async resume() {} async close() { this.closed = true; }
  createMediaStreamSource() { return { connect() {} }; }
  createAnalyser() { return { fftSize: 0, getFloatTimeDomainData: (wave: Float32Array) => wave.fill(FakeSound.volume) }; }
}
class FakeEars {
  static last: FakeEars;
  static rest: Float32Array | null = null;
  port = { onmessage: null as null | ((event: { data: Float32Array | null }) => void), postMessage: () => { if (FakeEars.rest) this.port.onmessage?.({ data: FakeEars.rest }); this.port.onmessage?.({ data: null }); } };
  constructor() { FakeEars.last = this; }
  hear(samples: Float32Array) { for (let at = 0; at < samples.length; at += SPEECH_RATE / 10) this.port.onmessage!({ data: samples.slice(at, at + SPEECH_RATE / 10) }); }
}
const voice = (seconds: number, volume = 0.1) => Float32Array.from({ length: seconds * SPEECH_RATE }, (_, index) => Math.sin(index / 7) * volume * (0.6 + 0.4 * Math.sin(index / SPEECH_RATE * Math.PI * 8)));
const calls: string[] = [], pieces: { from: number; until: number; wav: Uint8Array }[] = [];
const api = { microphone: vi.fn(async (state: string) => { calls.push(state); }), piece: vi.fn(async (from: number, until: number, wav: Uint8Array) => { calls.push('piece'); pieces.push({ from, until, wav }); }) };
const now = () => vi.waitFor(() => expect(calls.length).toBeGreaterThan(0));

beforeEach(() => {
  installMicrophone(); FakeSound.made = []; FakeSound.volume = 0; FakeEars.rest = null; calls.length = 0; pieces.length = 0;
  vi.stubGlobal('AudioContext', FakeSound); vi.stubGlobal('AudioWorkletNode', FakeEars);
  Object.assign(URL, { createObjectURL: () => 'blob:ears', revokeObjectURL: () => undefined });
});
afterEach(() => { removeMicrophone(); Reflect.deleteProperty(URL, 'createObjectURL'); Reflect.deleteProperty(URL, 'revokeObjectURL'); });

describe('the microphone of a feedback round', () => {
  it('hands over what was said with its place in the round', async () => {
    const ears = new FeedbackEars(api, '');
    ears.listen(true); await now();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(FakeSound.made[0]!.options.sampleRate).toBe(SPEECH_RATE);
    FakeEars.last.hear(new Float32Array(SPEECH_RATE)); FakeEars.last.hear(voice(2)); FakeEars.last.hear(new Float32Array(2 * SPEECH_RATE));
    expect(calls).toEqual(['open', 'piece']);
    const [{ from, until, wav }] = pieces as [typeof pieces[number]];
    expect(from).toBeGreaterThanOrEqual(600); expect(from).toBeLessThan(1_100); expect(until).toBeGreaterThan(2_900); expect(until).toBeLessThan(3_600);
    expect(decodeWav(wav).length / SPEECH_RATE * 1_000).toBeCloseTo(until - from, 0);
  });

  it('hands over the last words before it says that the microphone is off', async () => {
    const ears = new FeedbackEars(api, '');
    ears.listen(true); await now();
    FakeEars.last.hear(voice(1)); FakeEars.rest = voice(0.05);
    ears.listen(false);
    await vi.waitFor(() => expect(calls).toEqual(['open', 'piece', 'closed']));
    expect(track.stop).toHaveBeenCalledOnce(); expect(FakeSound.made[0]!.closed).toBe(true); expect(ears.level()).toBe(0);
  });

  it('shows how loud it really is', async () => {
    const ears = new FeedbackEars(api, '');
    expect(ears.level()).toBe(0);
    ears.listen(true); await now();
    expect(ears.level()).toBe(0);
    FakeSound.volume = 0.05; const quiet = ears.level();
    FakeSound.volume = 0.2; expect(ears.level()).toBeGreaterThan(quiet); expect(quiet).toBeGreaterThan(0);
  });

  it('leaves nothing open when somebody pauses while the microphone still opens', async () => {
    let open!: (value: unknown) => void;
    getUserMedia.mockReturnValue(new Promise(done => { open = done; }));
    const ears = new FeedbackEars(api, '');
    ears.listen(true); ears.listen(false); open(stream);
    await vi.waitFor(() => expect(calls).toEqual(['closed']));
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it.each([['NotAllowedError', '', 'denied'], ['NotFoundError', '', 'none'], ['OverconstrainedError', 'usb', 'missing'], ['NotReadableError', '', 'inUse'], ['Whatever', '', 'failed']])('names %s with the microphone "%s" as %s', async (name, microphone, problem) => {
    getUserMedia.mockRejectedValue(named(name));
    new FeedbackEars(api, microphone).listen(true); await now();
    expect(calls).toEqual([problem]);
    expect(getUserMedia).toHaveBeenCalledWith({ audio: microphone ? { deviceId: { exact: microphone } } : true });
  });

  it('turns the microphone off when the rest of it cannot start', async () => {
    vi.stubGlobal('AudioWorkletNode', class { constructor() { throw new Error('raw browser text'); } });
    new FeedbackEars(api, '').listen(true); await now();
    expect(calls).toEqual(['failed']); expect(track.stop).toHaveBeenCalledOnce();
  });

  it('keeps the words and says so when somebody pulls the plug, and can go on', async () => {
    const ears = new FeedbackEars(api, '');
    ears.listen(true); await now();
    FakeEars.last.hear(voice(1)); track.onended!();
    await vi.waitFor(() => expect(calls).toEqual(['open', 'piece', 'lost']));
    ears.listen(true);
    await vi.waitFor(() => expect(calls.at(-1)).toBe('open'));
  });
});
