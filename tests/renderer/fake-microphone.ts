import { vi } from 'vitest';

/** Stands in for the browser recorder. It hands over synthetic bytes, no real microphone is involved. */
export class FakeRecorder {
  static made: FakeRecorder[] = [];
  static bytes = 200;
  static isTypeSupported = () => true;
  state = 'inactive'; mimeType = 'audio/webm';
  ondataavailable?: ((event: { data: Blob }) => void) | null; onstop?: () => void; onerror?: () => void;
  constructor() { FakeRecorder.made.push(this); }
  start() { this.state = 'recording'; }
  stop() {
    if (this.state === 'inactive') throw new Error('InvalidStateError');
    this.state = 'inactive';
    if (FakeRecorder.bytes) this.ondataavailable?.({ data: new Blob(['x']) });
    this.onstop?.();
  }
}
export const track = { label: 'Synthetic microphone', stop: vi.fn(), onended: null as null | (() => void) };
export const stream = { getTracks: () => [track] };
export const getUserMedia = vi.fn();
export const named = (name: string) => Object.assign(new Error('raw browser text'), { name });

export function installMicrophone() {
  FakeRecorder.made = []; FakeRecorder.bytes = 200;
  track.stop.mockReset(); track.onended = null;
  getUserMedia.mockReset().mockResolvedValue(stream);
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  // jsdom joins blobs without keeping their bytes, and has no way to read them.
  Object.defineProperty(Blob.prototype, 'arrayBuffer', { configurable: true, value: async () => new ArrayBuffer(FakeRecorder.bytes) });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
}
export function removeMicrophone() {
  vi.unstubAllGlobals(); vi.restoreAllMocks();
  Reflect.deleteProperty(Blob.prototype, 'arrayBuffer'); Reflect.deleteProperty(navigator, 'mediaDevices');
}
