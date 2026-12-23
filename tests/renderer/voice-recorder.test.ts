// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FakeRecorder, installMicrophone, named, prepareTranscription, removeMicrophone, setup, sound, speechSetup, stream, track, getUserMedia } from './fake-microphone';
import { MAX_RECORDING_MS, openMicrophone, recognize, VoiceError } from '../../src/renderer/voice-recorder';
import { saveDictationLanguage } from '../../src/renderer/dictation-language';
import { voiceSettings, saveVoiceSettings } from '../../src/renderer/voice-settings';
import { decodeWav } from '../../src/shared/speech-wav';

beforeEach(() => { localStorage.clear(); installMicrophone(); vi.stubGlobal('studio', { speechSetup, prepareTranscription }); });
afterEach(() => { vi.useRealTimers(); removeMicrophone(); });

it('names the microphone and turns it off before the clip is handed over', async () => {
  const recording = await openMicrophone({ onEnd: vi.fn() });
  expect(recording.microphone).toBe('Synthetic microphone');
  expect(track.stop).not.toHaveBeenCalled();
  const clip = await recording.finish();
  expect(decodeWav(clip)).toHaveLength(16_000);
  expect(track.stop).toHaveBeenCalledTimes(1);
});

it('turns the microphone off without a clip when the recording is discarded', async () => {
  const recording = await openMicrophone({ onEnd: vi.fn() });
  recording.discard();
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(FakeRecorder.made[0]!.state).toBe('inactive');
});

it('closes a microphone that opens after the person has already let go', async () => {
  let open!: (value: unknown) => void;
  getUserMedia.mockReturnValue(new Promise(done => { open = done; }));
  const stop = new AbortController();
  const opening = openMicrophone({ signal: stop.signal, onEnd: vi.fn() });
  await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalled());
  stop.abort();
  open(stream);
  await expect(opening).resolves.toBeNull();
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(FakeRecorder.made).toHaveLength(0);
});

it('never opens the microphone when the person let go during the look at the models', async () => {
  const stop = new AbortController();
  const opening = openMicrophone({ signal: stop.signal, onEnd: vi.fn() });
  stop.abort();
  await expect(opening).resolves.toBeNull();
  expect(getUserMedia).not.toHaveBeenCalled();
});

it('stops by itself at the limit and keeps what was said', async () => {
  vi.useFakeTimers();
  const onEnd = vi.fn();
  const recording = (await openMicrophone({ onEnd }))!;
  vi.advanceTimersByTime(MAX_RECORDING_MS - 1);
  expect(onEnd).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(onEnd).toHaveBeenCalledWith('limit');
  expect(track.stop).toHaveBeenCalled();
  expect(decodeWav(await recording.finish())).toHaveLength(16_000);
});

it('reports a microphone that is unplugged and keeps what was said', async () => {
  const onEnd = vi.fn();
  const recording = (await openMicrophone({ onEnd }))!;
  track.onended!();
  expect(onEnd).toHaveBeenCalledWith('lost');
  expect(decodeWav(await recording.finish())).toHaveLength(16_000);
});

it.each([['NotAllowedError', 'denied'], ['NotFoundError', 'none'],
  ['NotReadableError', 'inUse'], ['TypeError', 'failed']])('turns %s into the reason %s', async (name, problem) => {
  getUserMedia.mockRejectedValue(named(name));
  await expect(openMicrophone({ onEnd: vi.fn() })).rejects.toMatchObject({ problem });
  // A failed attempt must not block the next one.
  getUserMedia.mockResolvedValue(stream);
  (await openMicrophone({ onEnd: vi.fn() }))!.discard();
});

it('tells a chosen microphone that is gone from having none at all', async () => {
  saveVoiceSettings({ microphone: 'headset' });
  getUserMedia.mockRejectedValue(named('OverconstrainedError'));
  await expect(openMicrophone({ onEnd: vi.fn() })).rejects.toMatchObject({ problem: 'missing' });
});

it('says so when this system cannot record at all', async () => {
  Reflect.deleteProperty(navigator, 'mediaDevices');
  await expect(openMicrophone({ onEnd: vi.fn() })).rejects.toMatchObject({ problem: 'unavailable' });
});

it('refuses an empty clip and one that is too large', async () => {
  FakeRecorder.bytes = 0;
  await expect((await openMicrophone({ onEnd: vi.fn() }))!.finish()).rejects.toMatchObject({ problem: 'empty' });
  FakeRecorder.bytes = 8 * 1024 * 1024 + 1;
  await expect((await openMicrophone({ onEnd: vi.fn() }))!.finish()).rejects.toMatchObject({ problem: 'tooLarge' });
});

it('never records twice at the same time', async () => {
  const first = (await openMicrophone({ onEnd: vi.fn() }))!;
  await expect(openMicrophone({ onEnd: vi.fn() })).rejects.toBeInstanceOf(VoiceError);
  expect(getUserMedia).toHaveBeenCalledTimes(1);
  first.discard();
  (await openMicrophone({ onEnd: vi.fn() }))!.discard();
});

it('keeps a second recording alone when the clip of the first one is picked up late', async () => {
  vi.useFakeTimers();
  const first = (await openMicrophone({ onEnd: vi.fn() }))!;
  vi.advanceTimersByTime(MAX_RECORDING_MS);
  const second = (await openMicrophone({ onEnd: vi.fn() }))!;
  await first.finish();
  await expect(openMicrophone({ onEnd: vi.fn() })).rejects.toMatchObject({ problem: 'busy' });
  second.discard();
});

it('uses exactly the chosen microphone and never falls back to another one', async () => {
  saveVoiceSettings({ microphone: 'headset' });
  (await openMicrophone({ onEnd: vi.fn() }))!.discard();
  expect(getUserMedia).toHaveBeenLastCalledWith({ audio: { deviceId: { exact: 'headset' } } });
  getUserMedia.mockRejectedValue(named('OverconstrainedError'));
  await expect(openMicrophone({ onEnd: vi.fn() })).rejects.toMatchObject({ problem: 'missing' });
  expect(getUserMedia).toHaveBeenCalledTimes(2);
  saveVoiceSettings({ microphone: '' });
  getUserMedia.mockResolvedValue(stream);
  (await openMicrophone({ onEnd: vi.fn() }))!.discard();
  expect(getUserMedia).toHaveBeenLastCalledWith({ audio: true });
});

it('starts with a short run-on, and ignores damaged settings', () => {
  expect(voiceSettings()).toEqual({ tail: 250, microphone: '', model: 'whisper-base', detect: false, send: [] });
  localStorage.setItem('branchloom:voice', '{"tail":99999,"microphone":7,"model":"../other"}');
  expect(voiceSettings()).toEqual({ tail: 250, microphone: '', model: 'whisper-base', detect: false, send: [] });
  localStorage.setItem('branchloom:voice', 'null');
  expect(voiceSettings()).toEqual({ tail: 250, microphone: '', model: 'whisper-base', detect: false, send: [] });
  saveVoiceSettings({ tail: 0 });
  expect(voiceSettings()).toEqual({ tail: 0, microphone: '', model: 'whisper-base', detect: false, send: [] });
});

it('mixes both channels of a headset and cuts what goes past the limit', async () => {
  sound.channels = [new Float32Array(16_000 * 60 + 90).fill(0.5), new Float32Array(16_000 * 60 + 90)];
  const samples = decodeWav(await (await openMicrophone({ onEnd: vi.fn() }))!.finish())!;
  expect(samples).toHaveLength(16_000 * 60);
  expect(samples[7]).toBeCloseTo(0.25, 3);
});

it('says that a recording failed when its sound cannot be read, and that it is empty when nothing is in it', async () => {
  sound.broken = true;
  await expect((await openMicrophone({ onEnd: vi.fn() }))!.finish()).rejects.toMatchObject({ problem: 'failed' });
  sound.broken = false; sound.channels = [new Float32Array(0)];
  await expect((await openMicrophone({ onEnd: vi.fn() }))!.finish()).rejects.toMatchObject({ problem: 'empty' });
});

it('leaves the microphone off while nothing could recognize this language', async () => {
  speechSetup.mockResolvedValue(setup([]));
  await expect(openMicrophone({ onEnd: vi.fn() })).rejects.toMatchObject({ problem: 'noModel' });
  saveDictationLanguage('zh-CN');
  speechSetup.mockResolvedValue(setup(['parakeet-v3']));
  await expect(openMicrophone({ onEnd: vi.fn() })).rejects.toMatchObject({ problem: 'noModel' });
  expect(getUserMedia).not.toHaveBeenCalled();
  speechSetup.mockResolvedValue(setup([], true));
  (await openMicrophone({ onEnd: vi.fn() }))!.discard();
});

it('records when the app cannot tell what is set up, because the recognition says it later', async () => {
  speechSetup.mockRejectedValue(new Error('raw'));
  (await openMicrophone({ onEnd: vi.fn() }))!.discard();
});

it('opens the chosen model while the person speaks, and recognizes with it', async () => {
  saveVoiceSettings({ model: 'parakeet-v3', detect: true });
  const transcribe = vi.fn().mockResolvedValue('Hallo');
  vi.stubGlobal('studio', { speechSetup, prepareTranscription, transcribe });
  prepareTranscription.mockRejectedValue(new Error('raw'));
  const recording = (await openMicrophone({ onEnd: vi.fn() }))!;
  expect(prepareTranscription).toHaveBeenCalledWith('de', 'parakeet-v3');
  const clip = await recording.finish();
  await expect(recognize(clip, 'one')).resolves.toBe('Hallo');
  expect(transcribe).toHaveBeenCalledWith(clip, 'de', 'one', 'parakeet-v3', true);
});
