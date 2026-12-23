import { fork } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpeechEngine } from '../../src/main/voice/speech-engine';
import type { SpeechReply } from '../../src/main/voice/speech-process';
import { decodeWav } from '../../src/shared/speech-wav';
import { FakeSpeechProcess } from './fake-speech-process';

const sound = Float32Array.from({ length: 16_000 }, (_, index) => index < 4_000 ? 0 : 0.3 * Math.sin(index / 6));
const german = { model: 'whisper-base', folder: '/models/whisper-base', language: 'de', detect: false } as const;
const running = () => FakeSpeechProcess.made.at(-1)!;
let engine: SpeechEngine;
beforeEach(() => { vi.useFakeTimers(); FakeSpeechProcess.reset(); engine = new SpeechEngine(FakeSpeechProcess.start); });
afterEach(() => { engine.stop(); vi.useRealTimers(); });

describe('speech engine', () => {
  it('opens the model once and uses it again for the next recording', async () => {
    const first = engine.recognize(sound, german);
    running().answer({ kind: 'text', text: 'Hallo' });
    await expect(first).resolves.toBe('Hallo');
    const second = engine.recognize(sound, german);
    running().answer({ kind: 'text', text: 'Karte' });
    await expect(second).resolves.toBe('Karte');
    expect(FakeSpeechProcess.made).toHaveLength(1);
    expect(running().kinds()).toEqual(['open', 'recognize', 'recognize']);
    expect(running().requests[0]).toMatchObject({ kind: 'open', model: german.model, folder: german.folder });
  });

  it('gets ready while the person is still speaking', async () => {
    engine.prepare(german);
    expect(running().kinds()).toEqual(['open']);
    const words = engine.recognize(sound, german);
    expect(FakeSpeechProcess.made).toHaveLength(1);
    running().answer({ kind: 'text', text: 'Hallo' });
    await expect(words).resolves.toBe('Hallo');
  });

  it('frees the memory after two minutes without dictation', async () => {
    const words = engine.recognize(sound, german);
    running().answer({ kind: 'text', text: 'Hallo' });
    await words;
    vi.advanceTimersByTime(119_000);
    expect(running().ended).toBe(false);
    vi.advanceTimersByTime(2_000);
    expect(running().ended).toBe(true);
    engine.prepare(german);
    vi.advanceTimersByTime(121_000);
    expect(running().ended).toBe(true);
  });

  it('starts over for another model, but not for another language', async () => {
    engine.prepare(german);
    const old = running(), words = engine.recognize(sound, { ...german, language: 'fr', detect: true });
    expect(running()).toBe(old);
    expect(old.requests.at(-1)).toMatchObject({ kind: 'recognize', language: 'fr', detect: true });
    old.answer({ kind: 'text', text: 'Bonjour' });
    await words;
    engine.prepare({ ...german, model: 'parakeet-v3', folder: '/models/parakeet-v3' });
    expect(old.ended).toBe(true);
    expect(running().requests[0]).toMatchObject({ model: 'parakeet-v3' });
  });

  it('ends at once when the person cancels, and works again afterwards', async () => {
    const stop = new AbortController(), words = engine.recognize(sound, german, stop.signal), old = running();
    stop.abort();
    await expect(words).rejects.toThrow('abgebrochen');
    expect(old.ended).toBe(true);
    old.answer({ kind: 'text', text: 'zu spät' });
    const next = engine.recognize(sound, german);
    expect(running()).not.toBe(old);
    running().answer({ kind: 'text', text: 'Neu' });
    await expect(next).resolves.toBe('Neu');
    await expect(engine.recognize(sound, german, stop.signal)).rejects.toThrow('abgebrochen');
  });

  it('says what went wrong after a crash, an error, silence, no words and a hang', async () => {
    const crashed = engine.recognize(sound, german); running().crash();
    await expect(crashed).rejects.toThrow('unerwartet beendet');
    const failed = engine.recognize(sound, german); running().answer({ kind: 'failed', problem: 'failed', detail: 'bad file' });
    await expect(failed).rejects.toThrow('lade es neu');
    expect(running().ended).toBe(true);
    await expect(engine.recognize(new Float32Array(16_000), german)).rejects.toThrow('Keine verständliche Sprache');
    const empty = engine.recognize(sound, german); running().answer({ kind: 'text', text: ' ' });
    await expect(empty).rejects.toThrow('Keine verständliche Sprache');
    const hanging = engine.recognize(sound, german); vi.advanceTimersByTime(120_000);
    await expect(hanging).rejects.toThrow('zwei Minuten');
    expect(running().ended).toBe(true);
  });

  it('does one recognition at a time', async () => {
    const words = engine.recognize(sound, german);
    await expect(engine.recognize(sound, german)).rejects.toThrow('läuft schon');
    running().answer({ kind: 'text', text: 'Hallo' });
    await expect(words).resolves.toBe('Hallo');
  });

  it('shows words while the person speaks, and the finished recording waits for that instead of failing', async () => {
    const early = engine.preview(sound, german), final = engine.recognize(sound, german);
    expect(running().kinds()).toEqual(['open', 'recognize']);
    running().answer({ kind: 'text', text: ' Hallo ' });
    await expect(early).resolves.toBe('Hallo');
    await vi.waitFor(() => expect(running().kinds()).toEqual(['open', 'recognize', 'recognize']));
    running().answer({ kind: 'text', text: 'Hallo Karte' });
    await expect(final).resolves.toBe('Hallo Karte');
    expect(FakeSpeechProcess.made).toHaveLength(1);
  });

  it('gives no words early while a finished recording is being recognized', async () => {
    const final = engine.recognize(sound, german);
    await expect(engine.preview(sound, german)).resolves.toBeNull();
    expect(running().kinds()).toEqual(['open', 'recognize']);
    running().answer({ kind: 'text', text: 'Hallo' });
    await expect(final).resolves.toBe('Hallo');
  });

  it('leaves a second look out while the first one runs, and the finished recording still waits for the first one', async () => {
    const early = engine.preview(sound, german);
    await expect(engine.preview(sound, german)).resolves.toBeNull();
    const final = engine.recognize(sound, german);
    running().answer({ kind: 'text', text: 'Hallo' });
    await expect(early).resolves.toBe('Hallo');
    await vi.waitFor(() => expect(running().kinds()).toEqual(['open', 'recognize', 'recognize']));
    running().answer({ kind: 'text', text: 'Hallo Karte' });
    await expect(final).resolves.toBe('Hallo Karte');
  });

  it('has nothing to show for silence and does not ask the model about it', async () => {
    await expect(engine.preview(new Float32Array(16_000), german)).resolves.toBe('');
    expect(FakeSpeechProcess.made).toHaveLength(0);
  });

  it('keeps a failed look at the words to itself, and the finished recording opens the model again', async () => {
    const early = engine.preview(sound, german); running().crash();
    await expect(early).resolves.toBeNull();
    const final = engine.recognize(sound, german);
    expect(FakeSpeechProcess.made).toHaveLength(2);
    running().answer({ kind: 'text', text: 'Hallo' });
    await expect(final).resolves.toBe('Hallo');
  });

  it('ends at once when the person cancels while the recording still waits for the early words', async () => {
    const stop = new AbortController(), early = engine.preview(sound, german), final = engine.recognize(sound, german, stop.signal);
    stop.abort();
    await expect(final).rejects.toThrow('abgebrochen');
    await expect(early).resolves.toBeNull();
    expect(running().ended).toBe(true);
    expect(FakeSpeechProcess.made).toHaveLength(1);
  });
});

// Needs downloaded models: BRANCHLOOM_TEST_SPEECH_MODELS=<folder with whisper-base, parakeet-v3 and x-asr-zh-en>, *.wav beside them.
const models = process.env.BRANCHLOOM_TEST_SPEECH_MODELS;
function startReal() {
  vi.useRealTimers();
  return new SpeechEngine(() => {
    const child = fork(resolve('dist-main/main/voice/speech-worker.js'), { serialization: 'advanced' });
    return { send: request => void child.send(request), onReply: listener => void child.on('message', message => listener(message as SpeechReply)), onExit: listener => void child.on('exit', listener), end: () => void child.kill() };
  });
}
describe.skipIf(!models)('speech engine with the real models', () => {
  // With more than about 40 seconds at once the Chinese model takes its whole process down.
  it.each([['x-asr-zh-en', 'zh'], ['parakeet-v3', 'de']] as const)('%s writes down a whole minute of %s up to its end', async (model, language) => {
    const real = startReal(), sentence = decodeWav(readFileSync(join(models!, language + '.wav')))!, minute = new Float32Array(60 * 16_000);
    const times = Math.floor(minute.length / (sentence.length + 8_000));
    for (let index = 0; index < times; index++) minute.set(sentence, index * (sentence.length + 8_000));
    try {
      const text = await real.recognize(minute, { model, folder: join(models!, model), language, detect: false });
      expect(text.match({ zh: /手机/g, de: /Handy/g }[language])!.length).toBeGreaterThanOrEqual(times - 1);
    } finally { real.stop(); }
  }, 90_000);

  it.each([['whisper-base', 'de'], ['parakeet-v3', 'de'], ['parakeet-v3', 'ru'], ['whisper-base', 'zh'], ['x-asr-zh-en', 'zh']] as const)('%s writes down %s, also without being told the language', async (model, language) => {
    const real = startReal();
    try {
      for (const chosen of [{ language, detect: false }, { language: 'en', detect: true }]) {
        const text = await real.recognize(decodeWav(readFileSync(join(models!, language + '.wav')))!, { model, folder: join(models!, model), ...chosen });
        expect(text).toMatch({ de: /Anmeldung.*Handy/, ru: /телефоне/, zh: /手[机機]/ }[language]);
      }
    } finally { real.stop(); }
  }, 60_000);
});
