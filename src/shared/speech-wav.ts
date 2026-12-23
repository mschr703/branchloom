/** What every local speech model listens to: one channel with 16,000 samples a second. */
export const SPEECH_RATE = 16_000;
export const MAX_SPEECH_SECONDS = 60;
const HEADER = 44;

/** Plain 16-bit WAV. The native engine and the earlier Python setup both read it. */
export function encodeWav(samples: Float32Array): Uint8Array {
  const bytes = new Uint8Array(HEADER + samples.length * 2), view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => { for (let index = 0; index < value.length; index++) bytes[at + index] = value.charCodeAt(index); };
  text(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, SPEECH_RATE, true); view.setUint32(28, SPEECH_RATE * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, index) => view.setInt16(HEADER + index * 2, Math.max(-1, Math.min(1, sample)) * 32_767, true));
  return bytes;
}

/** Null for anything but the format above. */
export function decodeWav(bytes: Uint8Array): Float32Array | null {
  const known = encodeWav(new Float32Array(0)), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const length = bytes.length - HEADER;
  if (length < 0 || length % 2 || view.getUint32(4, true) !== bytes.length - 8 || view.getUint32(40, true) !== length) return null;
  for (let index = 0; index < 40; index++) if ((index < 4 || index > 7) && bytes[index] !== known[index]) return null;
  return Float32Array.from({ length: length / 2 }, (_, index) => view.getInt16(HEADER + index * 2, true) / 32_768);
}
