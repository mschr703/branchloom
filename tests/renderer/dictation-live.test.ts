// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDictation } from '../../src/renderer/dictation';
import { resetAllShortcuts, saveShortcut } from '../../src/renderer/shortcuts';
import { saveVoiceSettings } from '../../src/renderer/voice-settings';
import { decodeWav } from '../../src/shared/speech-wav';
import { FakeRecorder, installMicrophone, prepareTranscription, removeMicrophone, setup, sound, speechSetup } from './fake-microphone';

let dictation: ReturnType<typeof createDictation>;
let detach: () => void;
let lock: () => void;
const transcribe = vi.fn();
const previewTranscription = vi.fn();
const settle = () => vi.advanceTimersByTimeAsync(0);
const key = (type: string) => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent(type, { key: 'F8', code: 'F8', bubbles: true, cancelable: true })); };
const field = () => document.querySelector('textarea')!;
const live = () => dictation.view().live;
const seconds = (...calls: number[]) => calls.map(call => decodeWav(previewTranscription.mock.calls[call]![0])!.length / 16_000);
async function begin() { key('keydown'); await settle(); FakeRecorder.made.at(-1)?.hear(); }
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers(); localStorage.clear(); resetAllShortcuts(); installMicrophone(); saveShortcut('dictate', ['F8']);
  saveVoiceSettings({ model: 'parakeet-v3' }); speechSetup.mockResolvedValue(setup(['whisper-base', 'parakeet-v3']));
  sound.channels = [new Float32Array(5 * 16_000)];
  transcribe.mockReset().mockResolvedValue('Heute testen.'); previewTranscription.mockReset().mockResolvedValue({ text: 'heute', until: 0 });
  vi.stubGlobal('studio', { speechSetup, prepareTranscription, transcribe, previewTranscription, cancelTranscription: async () => undefined,
    onDeviceLocked: (callback: () => void) => { lock = callback; return () => undefined; } });
  document.body.innerHTML = '<label>Nachricht<textarea></textarea></label>';
  dictation = createDictation(); detach = dictation.attach(); field().focus();
});
afterEach(() => { detach(); document.body.innerHTML = ''; resetAllShortcuts(); vi.useRealTimers(); removeMicrophone(); });

it('shows the words while the key is held, and puts only the finished text into the field', async () => {
  await begin();
  expect(live()).toEqual({ text: '', late: false });
  await wait(1000);
  expect(live()).toEqual({ text: 'heute', late: false });
  expect(previewTranscription.mock.calls[0]!.slice(1)).toEqual(['de', 'parakeet-v3', false]);
  previewTranscription.mockResolvedValue({ text: 'heute testen', until: 0 });
  await wait(1000);
  expect(live()!.text).toBe('heute testen');
  expect(field().value).toBe('');
  let answer!: (text: string) => void;
  transcribe.mockReturnValue(new Promise(done => { answer = done; }));
  key('keyup'); await wait(250);
  expect(dictation.view().phase.kind).toBe('working');
  expect(live()!.text).toBe('heute testen');
  answer('Heute testen.'); await settle();
  expect(field().value).toBe('Heute testen.');
  expect(live()).toBeNull();
  const asked = previewTranscription.mock.calls.length;
  await wait(5000);
  expect(previewTranscription).toHaveBeenCalledTimes(asked);
});

it('does not look again before the last look is finished', async () => {
  let answer!: (words: unknown) => void;
  previewTranscription.mockReturnValue(new Promise(done => { answer = done; }));
  await begin(); await wait(2500);
  expect(previewTranscription).toHaveBeenCalledTimes(1);
  answer({ text: 'heute', until: 0 }); await settle();
  expect(live()!.text).toBe('heute');
});

it('keeps settled words and asks only for the sound after them', async () => {
  previewTranscription.mockResolvedValueOnce({ text: 'Erster Satz.', until: 32_000 }).mockResolvedValueOnce({ text: 'zweiter', until: 0 });
  await begin(); await wait(1000);
  expect(seconds(0, 1)).toEqual([5, 3]);
  expect(live()!.text).toBe('Erster Satz. zweiter');
  previewTranscription.mockResolvedValue({ text: '第二句', until: 0 });
  await wait(1000);
  expect(live()!.text).toBe('Erster Satz. 第二句'.replace('. 第', '.第'));
});

it('waits for enough sound', async () => {
  sound.channels = [new Float32Array(4_000)];
  await begin(); await wait(3000);
  expect(previewTranscription).not.toHaveBeenCalled();
  sound.channels = [new Float32Array(16_000)];
  await wait(1000);
  expect(live()!.text).toBe('heute');
});

it.each([
  ['the model gives none', () => previewTranscription.mockResolvedValue(null)],
  ['the look fails', () => previewTranscription.mockRejectedValue(new Error('broken'))],
] as const)('says that the text comes later when %s, and still brings it', async (_, prepare) => {
  prepare();
  await begin(); await wait(5000);
  expect(previewTranscription).toHaveBeenCalledTimes(1);
  expect(live()).toEqual({ text: '', late: true });
  key('keyup'); await wait(250);
  expect(field().value).toBe('Heute testen.');
});

it('gives up on a slow device, but allows the first look the time to open the model', async () => {
  const after = (ms: number) => () => new Promise(done => setTimeout(() => done({ text: 'heute', until: 0 }), ms));
  previewTranscription.mockImplementation(after(8000));
  await begin(); await wait(9000);
  expect(live()).toEqual({ text: 'heute', late: false });
  await wait(9000);
  expect(live()).toEqual({ text: '', late: true });
  expect(previewTranscription).toHaveBeenCalledTimes(2);
});

it('has no early words with a model that is too slow for them', async () => {
  saveVoiceSettings({ model: 'whisper-base' });
  await begin(); await wait(3000);
  expect(live()).toBeNull();
  expect(previewTranscription).not.toHaveBeenCalled();
});

it('forgets the words when the recording is cancelled or the computer is locked, also when they come late', async () => {
  for (const end of [() => dictation.cancel(), () => lock()]) {
    let answer!: (words: unknown) => void;
    previewTranscription.mockReturnValue(new Promise(done => { answer = done; }));
    await begin(); await wait(1000);
    end();
    expect(live()).toBeNull();
    answer({ text: 'heute', until: 0 }); await wait(3000);
    expect(live()).toBeNull();
    key('keyup'); await wait(5000);
  }
  expect(field().value).toBe('');
});

it('does not mix up two recordings', async () => {
  let answer!: (words: unknown) => void;
  previewTranscription.mockReturnValueOnce(new Promise(done => { answer = done; }));
  await begin(); await wait(1000); dictation.cancel(); key('keyup');
  previewTranscription.mockResolvedValue({ text: 'neu', until: 0 });
  await begin(); await wait(1000);
  answer({ text: 'alt', until: 0 }); await settle();
  expect(live()!.text).toBe('neu');
});
