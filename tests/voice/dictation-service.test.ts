import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';
import { DictationService } from '../../src/main/voice/dictation-service';
import type { SpeechEngine } from '../../src/main/voice/speech-engine';
import type { SpeechModels } from '../../src/main/voice/speech-models';
import type { SpeechModelId } from '../../src/shared/speech-models';
import { encodeWav } from '../../src/shared/speech-wav';

const id = '3f0c7e0a-6a0e-4c1c-9c55-0d5f0f4a1b2c';
function worker() {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() });
  child.kill.mockImplementation(() => { child.emit('close', null); return true; });
  return child;
}
const native = { ready: [] as SpeechModelId[], recognize: vi.fn(), preview: vi.fn(), prepare: vi.fn(), stop: vi.fn() };
let python = true;
function service() {
  const children: ReturnType<typeof worker>[] = [];
  const spawnProcess = vi.fn(() => { const child = worker(); children.push(child); return child; });
  const power = new EventEmitter(); const announce = vi.fn();
  return { children, power, announce, spawnProcess, dictation: new DictationService({ power, announce, pythonReady: () => python,
    models: { ready: () => native.ready, path: (id: SpeechModelId) => '/models/' + id } as SpeechModels, engine: native as unknown as SpeechEngine,
    options: { modelDirectory: join(tmpdir(), 'models'), spawnProcess: spawnProcess as never } }) };
}
const clip = new Uint8Array(200), wav = encodeWav(new Float32Array(16_000));
afterEach(() => { native.ready = []; native.recognize.mockReset(); native.preview.mockReset(); native.prepare.mockReset(); native.stop.mockReset(); python = true; });

it('ends the speech model when the person cancels', async () => {
  const { dictation, children } = service();
  const text = dictation.transcribe(clip, 'de', id);
  dictation.cancel(id);
  await expect(text).rejects.toThrow('abgebrochen');
  expect(children[0]!.kill).toHaveBeenCalledTimes(1);
});

it('does not touch another recognition, and forgets a finished one', async () => {
  const { dictation, children } = service();
  const text = dictation.transcribe(clip, 'de', id);
  dictation.cancel('another');
  expect(children[0]!.kill).not.toHaveBeenCalled();
  children[0]!.stdout.write(JSON.stringify({ text: 'Hallo' })); await new Promise(done => setTimeout(done, 0)); children[0]!.emit('close', 0);
  await expect(text).resolves.toBe('Hallo');
  dictation.cancel(id);
  expect(children[0]!.kill).not.toHaveBeenCalled();
});

it('still works without an id, as the older buttons call it', async () => {
  const { dictation, children } = service();
  const text = dictation.transcribe(clip, undefined, undefined);
  children[0]!.stdout.write(JSON.stringify({ text: 'Hallo' })); await new Promise(done => setTimeout(done, 0)); children[0]!.emit('close', 0);
  await expect(text).resolves.toBe('Hallo');
});

it('refuses an id that is no id, and one that is already in use', async () => {
  const { dictation, spawnProcess } = service();
  await expect(dictation.transcribe(clip, 'de', 'x')).rejects.toThrow('Kennung');
  await expect(dictation.transcribe(clip, 'de', { toString: () => id } as never)).rejects.toThrow('Kennung');
  expect(spawnProcess).not.toHaveBeenCalled();
  const first = dictation.transcribe(clip, 'de', id);
  await expect(dictation.transcribe(clip, 'de', id)).rejects.toThrow('Kennung');
  expect(spawnProcess).toHaveBeenCalledTimes(1);
  dictation.cancel(id); await expect(first).rejects.toThrow();
});

it('ends every recognition and tells the window when the computer is locked or goes to sleep', async () => {
  for (const event of ['lock-screen', 'suspend']) {
    const { dictation, children, power, announce } = service();
    const text = dictation.transcribe(clip, 'de', id);
    power.emit(event);
    await expect(text).rejects.toThrow('abgebrochen');
    expect(children[0]!.kill).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledTimes(1);
  }
});

it('leaves no speech model behind when the app closes', async () => {
  const { dictation, children, power, announce } = service();
  const text = dictation.transcribe(clip, 'de', id);
  dictation.dispose();
  await expect(text).rejects.toThrow('abgebrochen');
  expect(children[0]!.kill).toHaveBeenCalledTimes(1);
  power.emit('lock-screen');
  expect(announce).not.toHaveBeenCalled();
});

it('uses a downloaded model, the chosen one first, and hands over the language', async () => {
  const { dictation, spawnProcess } = service();
  native.ready = ['whisper-base', 'parakeet-v3'];
  native.recognize.mockResolvedValue('Hallo');
  await expect(dictation.transcribe(wav, 'ru', id, 'parakeet-v3')).resolves.toBe('Hallo');
  await dictation.transcribe(wav, 'ru', id);
  await dictation.transcribe(wav, 'zh-CN', id, 'parakeet-v3', true);
  expect(native.recognize.mock.calls.map(call => call[1])).toEqual([
    { model: 'parakeet-v3', folder: '/models/parakeet-v3', language: 'ru', detect: false },
    { model: 'whisper-base', folder: '/models/whisper-base', language: 'ru', detect: false },
    { model: 'whisper-base', folder: '/models/whisper-base', language: 'zh', detect: true }]);
  expect(native.recognize.mock.calls[0]![0]).toHaveLength(16_000);
  expect(spawnProcess).not.toHaveBeenCalled();
});

it('keeps an earlier Python setup working, also for a language the downloaded model does not know', async () => {
  const { dictation, children } = service();
  native.ready = ['parakeet-v3'];
  const text = dictation.transcribe(wav, 'zh-CN', id, 'parakeet-v3');
  children[0]!.stdout.write(JSON.stringify({ text: '你好' })); await new Promise(done => setTimeout(done, 0)); children[0]!.emit('close', 0);
  await expect(text).resolves.toBe('你好');
  expect(native.recognize).not.toHaveBeenCalled();
});

it('says where to get a model when there is none', async () => {
  python = false;
  const { dictation, spawnProcess } = service();
  await expect(dictation.transcribe(wav, 'de', id)).rejects.toThrow('Einstellungen > Spracheingabe');
  expect(spawnProcess).not.toHaveBeenCalled();
});

it('refuses sound in another format or length, a foreign language and an unknown model', async () => {
  const { dictation } = service();
  native.ready = ['whisper-base'];
  await expect(dictation.transcribe(clip, 'de', id)).rejects.toThrow('Format');
  for (const seconds of [0.1, 61]) await expect(dictation.transcribe(encodeWav(new Float32Array(seconds * 16_000)), 'de', id)).rejects.toThrow('0,2 und 60 Sekunden');
  await expect(dictation.transcribe(wav, 'es' as never, id)).rejects.toThrow('Diktatsprache');
  await expect(dictation.transcribe(wav, 'de', id, '../x' as never)).rejects.toThrow('Sprachmodell');
  expect(native.recognize).not.toHaveBeenCalled();
});

it('opens the model early, but never for Python', () => {
  const { dictation } = service();
  dictation.prepare('de', 'parakeet-v3');
  expect(native.prepare).not.toHaveBeenCalled();
  native.ready = ['parakeet-v3'];
  dictation.prepare('de', 'parakeet-v3');
  expect(native.prepare).toHaveBeenCalledWith({ model: 'parakeet-v3', folder: '/models/parakeet-v3', language: 'de', detect: false });
  dictation.dispose();
  expect(native.stop).toHaveBeenCalled();
});

/** Loud and quiet in turn, with a pause at the given second. */
const speech = (seconds: number, pause = -1) => encodeWav(Float32Array.from({ length: seconds * 16_000 }, (_, index) =>
  Math.abs(index / 16_000 - pause) < 0.2 ? 0 : (0.2 + 0.1 * Math.sin(index / 1500)) * Math.sin(index / 6)));

it('gives the words so far of a short recording, and none of them is settled', async () => {
  const { dictation } = service();
  native.ready = ['parakeet-v3'];
  native.preview.mockResolvedValue('Hallo');
  await expect(dictation.preview(speech(5), 'de', 'parakeet-v3')).resolves.toEqual({ text: 'Hallo', until: 0 });
  expect(native.preview.mock.calls[0]![0]).toHaveLength(5 * 16_000);
  expect(native.preview.mock.calls[0]![1]).toEqual({ model: 'parakeet-v3', folder: '/models/parakeet-v3', language: 'de', detect: false });
});

it('settles a longer recording up to its pause, so that the next look stays short', async () => {
  const { dictation } = service();
  native.ready = ['parakeet-v3'];
  native.preview.mockResolvedValue('Hallo');
  const settled = (await dictation.preview(speech(14, 7), 'de', 'parakeet-v3'))!;
  expect(Math.abs(settled.until / 16_000 - 7)).toBeLessThan(0.3);
  expect(native.preview.mock.calls[0]![0]).toHaveLength(settled.until);
});

it('gives no early words with a model that is too slow for that, with Python, for foreign sound and when the engine has none', async () => {
  const { dictation, spawnProcess } = service();
  native.ready = ['whisper-base'];
  await expect(dictation.preview(speech(5), 'de', 'whisper-base')).resolves.toBeNull();
  native.ready = [];
  await expect(dictation.preview(speech(5), 'de')).resolves.toBeNull();
  native.ready = ['parakeet-v3'];
  await expect(dictation.preview(clip, 'de')).resolves.toBeNull();
  await expect(dictation.preview(speech(61), 'de')).resolves.toBeNull();
  expect(native.preview).not.toHaveBeenCalled();
  expect(spawnProcess).not.toHaveBeenCalled();
  native.preview.mockResolvedValue(null);
  await expect(dictation.preview(speech(5), 'de')).resolves.toBeNull();
});

it('ends a look at the words when the computer is locked', async () => {
  const { dictation, power } = service();
  native.ready = ['parakeet-v3'];
  let signal!: AbortSignal;
  native.preview.mockImplementation((_, __, given: AbortSignal) => { signal = given; return new Promise(done => given.addEventListener('abort', () => done(null))); });
  const words = dictation.preview(speech(5), 'de');
  power.emit('lock-screen');
  await expect(words).resolves.toBeNull();
  expect(signal.aborted).toBe(true);
});
