import { deflateRawSync, inflateRawSync } from 'node:zlib';

export const LIVE_SIDE = 1024;
const MAX_ENCODED = 576_000;
export const LIVE_BODY_LIMIT = MAX_ENCODED + 4096;
const invalid = 'Invalid request body';

/** The wire format has exactly three channels, bounded dimensions and no image parser or metadata. */
export function packPixels(width: number, height: number, rgb: Buffer): string | null {
  if (!dimensions(width, height) || rgb.length !== width * height * 3) throw Error(invalid);
  const body = deflateRawSync(rgb, { level: 1 }).toString('base64');
  return body.length <= MAX_ENCODED ? width + 'x' + height + ':' + body : null;
}

function dimensions(width: number, height: number) {
  return [width, height].every(v => Number.isSafeInteger(v) && v > 0 && v <= LIVE_SIDE);
}

export function unpackPixels(picture: unknown) {
  if (typeof picture !== 'string' || picture.length > MAX_ENCODED + 10) throw Error(invalid);
  const match = /^([1-9]\d{0,3})x([1-9]\d{0,3}):/.exec(picture);
  if (!match) throw Error(invalid);
  const width = Number(match[1]), height = Number(match[2]);
  const body = picture.slice(match[0].length);
  if (!dimensions(width, height) || !body || body.length > MAX_ENCODED) throw Error(invalid);
  const compressed = Buffer.from(body, 'base64');
  if (compressed.toString('base64') !== body) throw Error(invalid);
  const size = width * height * 3;
  try {
    // Node's info option returns the engine as well as the bytes. Reject any trailing payload.
    const inflated = inflateRawSync(compressed, { maxOutputLength: size, info: true }) as unknown as
      { buffer: Buffer; engine: { bytesWritten: number } };
    if (inflated.engine.bytesWritten !== compressed.length || inflated.buffer.length !== size) throw Error(invalid);
    return { width, height, rgb: inflated.buffer };
  } catch { throw Error(invalid); }
}
