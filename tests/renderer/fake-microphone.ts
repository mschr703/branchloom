import { vi } from 'vitest';
import type { SpeechModelId, SpeechSetup } from '../../src/shared/speech-models';

/** Stands in for the browser recorder. It hands over synthetic bytes, no real microphone is involved. */
export class FakeRecorder {
  static made: FakeRecorder[] = [];
  static bytes = 200;
  static isTypeSupported = () => true;
  state = 'inactive'; mimeType = 'audio/webm';
  ondataavailable?: ((event: { data: Blob }) => void) | null; onstop?: () => void; onerror?: () => void;
  constructor() { FakeRecorder.made.push(this); }
  start() { this.state = 'recording'; }
  /** Sound that arrives while the recording goes on. */
  hear() { this.ondataavailable?.({ data: new Blob(['x']) }); }
  stop() {
    if (this.state === 'inactive') throw new Error('InvalidStateError');
    this.state = 'inactive';
    if (FakeRecorder.bytes) this.ondataavailable?.({ data: new Blob(['x']) });
    this.onstop?.();
  }
}
/** Stands in for the browser decoder. jsdom has none. */
export const sound = { channels: [new Float32Array(16_000)], broken: false };
class FakeDecoder {
  constructor(readonly channels: number, readonly length: number, readonly sampleRate: number) {}
  async decodeAudioData() {
    if (sound.broken || this.sampleRate !== 16_000) throw new Error('raw browser text');
    return { numberOfChannels: sound.channels.length, length: sound.channels[0]!.length, getChannelData: (index: number) => sound.channels[index]! };
  }
}
/** What the app says about the speech models. */
export const setup = (ready: SpeechModelId[], python = false): SpeechSetup => ({ python, free: 50e9, folder: '/models',
  models: (['whisper-base', 'parakeet-v3', 'x-asr-zh-en'] as const).map(id => ({ id, status: ready.includes(id) ? 'ready' : 'none', done: 0, total: 100e6, problem: null })) });
export const speechSetup = vi.fn();
export const prepareTranscription = vi.fn();
export const track = { label: 'Synthetic microphone', stop: vi.fn(), onended: null as null | (() => void) };
export const stream = { getTracks: () => [track] };
export const getUserMedia = vi.fn();
export const named = (name: string) => Object.assign(new Error('raw browser text'), { name });

export function installMicrophone() {
  FakeRecorder.made = []; FakeRecorder.bytes = 200;
  sound.channels = [new Float32Array(16_000)]; sound.broken = false;
  speechSetup.mockReset().mockResolvedValue(setup(['whisper-base'])); prepareTranscription.mockReset().mockResolvedValue(undefined);
  track.stop.mockReset(); track.onended = null;
  getUserMedia.mockReset().mockResolvedValue(stream);
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal('OfflineAudioContext', FakeDecoder);
  // jsdom joins blobs without keeping their bytes, and has no way to read them.
  Object.defineProperty(Blob.prototype, 'arrayBuffer', { configurable: true, value: async () => new ArrayBuffer(FakeRecorder.bytes) });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
}
export function removeMicrophone() {
  vi.unstubAllGlobals(); vi.restoreAllMocks();
  Reflect.deleteProperty(Blob.prototype, 'arrayBuffer'); Reflect.deleteProperty(navigator, 'mediaDevices');
}
