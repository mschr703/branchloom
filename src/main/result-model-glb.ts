import { crc32 } from 'node:zlib';
import { check, checkScene, integer, item, list, object, type ModelView } from './result-model-schema';

export const MAX_MODEL_BYTES = 24 * 1024 * 1024;
export const MAX_JSON_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_PIXELS = 4096 * 4096;
const MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
type ReadResource = (path: string, limit: number) => Promise<Buffer>;

function parse(source: Buffer, binary: boolean) {
  let json = source;
  let bin: Buffer | undefined;
  if (binary) {
    check(source.readUInt32LE(0) === MAGIC && source.readUInt32LE(4) === 2);
    check(source.readUInt32LE(8) === source.length && source.readUInt32LE(16) === JSON_CHUNK);
    const end = 20 + source.readUInt32LE(12);
    check(end % 4 === 0 && end <= source.length);
    json = source.subarray(20, end);
    if (end < source.length) {
      check(source.readUInt32LE(end + 4) === BIN_CHUNK && source.length % 4 === 0);
      bin = source.subarray(end + 8);
      check(source.readUInt32LE(end) === bin.length);
    }
  }
  check(json.length <= MAX_JSON_BYTES);
  const doc = object(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json)));
  const asset = object(doc.asset);
  check(asset.version === '2.0' && (asset.minVersion === undefined || asset.minVersion === '2.0'));
  return { doc, bin };
}

async function resource(uri: unknown, image: boolean, read: ReadResource) {
  check(typeof uri === 'string');
  const limit = image ? MAX_IMAGE_BYTES : MAX_MODEL_BYTES;
  if (uri.startsWith('data:')) {
    const prefix = /^data:(image\/(?:png|jpeg)|application\/(?:octet-stream|gltf-buffer));base64,/.exec(uri);
    check(prefix && prefix[1]!.startsWith('image/') === image);
    const payload = uri.slice(prefix[0].length);
    const bytes = Buffer.from(payload, 'base64');
    check(bytes.length <= limit && bytes.toString('base64') === payload);
    return { bytes, mime: prefix[1] };
  }
  check(uri.length <= 1024 && !/[?#]/.test(uri));
  const path = decodeURIComponent(uri).replace(/^\.\//, '');
  // The reader also checks every path component on disk. Never resolve a URL.
  check(!/[:%\\?#\x00-\x1f]/.test(path) && path.split('/').every(part => part && !part.startsWith('.')));
  check(image ? /\.(png|jpe?g)$/i.test(path) : /\.bin$/i.test(path));
  return { bytes: await read(path, limit), mime: /\.png$/i.test(path) ? 'image/png' : 'image/jpeg' };
}

function pixels(data: Buffer, mime: unknown) {
  check(data.length >= 24 && data.length <= MAX_IMAGE_BYTES);
  function area(width: number, height: number) {
    check(width > 0 && height > 0 && width <= 4096 && height <= 4096);
    return width * height;
  }
  if (mime === 'image/png') {
    // Signature, 13-byte IHDR and a single, static image.
    check(data.subarray(0, 16).toString('hex') === '89504e470d0a1a0a0000000d49484452');
    check(data.readUInt32BE(29) === crc32(data.subarray(12, 29)));
    let hasImage = false;
    for (let i = 33, chunks = 0; i + 12 <= data.length && chunks < 4096; chunks++) {
      const type = data.toString('latin1', i + 4, i + 8);
      check(type !== 'acTL' && type !== 'IHDR');
      const size = data.readUInt32BE(i);
      const end = i + 8 + size;
      check(end + 4 <= data.length && data.readUInt32BE(end) === crc32(data.subarray(i + 4, end)));
      i = end + 4;
      if (type === 'IDAT' && size) hasImage = true;
      if (type === 'IEND') {
        check(hasImage && size === 0 && i === data.length);
        return area(data.readUInt32BE(16), data.readUInt32BE(20));
      }
    }
  } else {
    check(mime === 'image/jpeg' && data.readUInt16BE() === 0xffd8 && data.readUInt16BE(data.length - 2) === 0xffd9);
    // Walk marker lengths. Never search inside EXIF data for a frame header.
    let framePixels = 0;
    for (let i = 2, segments = 0; i + 4 <= data.length && segments < 1024; segments++) {
      check(data[i++] === 0xff);
      while (data[i] === 0xff) i++;
      const marker = data[i++]!;
      const size = data.readUInt16BE(i);
      check(size >= 2 && i + size <= data.length);
      if (marker === 0xda) {
        check(framePixels && size >= 8 && i + size < data.length - 2);
        return framePixels;
      } else if (marker >= 0xc0 && marker <= 0xc2) {
        check(!framePixels && size >= 11 && data[i + 2] === 8 && size === 8 + data[i + 7]! * 3);
        framePixels = area(data.readUInt16BE(i + 5), data.readUInt16BE(i + 3));
      } else check(marker === 0xc4 || marker === 0xdb || marker === 0xdd || marker >= 0xe0);
      i += size;
    }
  }
  throw new Error('Unsupported texture');
}

const padded = (length: number) => Math.ceil(length / 4) * 4;

/** Merge local glTF resources into one GLB. Only a single, URI-free buffer and
 * image bufferViews reach the renderer, even for an original multi-file model. */
export async function packProjectGlb(source: Buffer, binary: boolean, read: ReadResource): Promise<Uint8Array> {
  const { doc, bin } = parse(source, binary);
  const chunks: Buffer[] = [];
  let length = 0;
  function append(data: Buffer) {
    const offset = length;
    length += padded(data.length);
    check(length <= MAX_MODEL_BYTES);
    chunks.push(data);
    return offset;
  }

  const buffers: { data: Buffer; offset: number }[] = [];
  for (const [i, buffer] of list(doc.buffers, 16).map(object).entries()) {
    const size = integer(buffer.byteLength, MAX_MODEL_BYTES, 1);
    let data: Buffer;
    if (i === 0 && bin) {
      check(buffer.uri === undefined && bin.length === padded(size));
      data = bin.subarray(0, size);
    } else {
      data = (await resource(buffer.uri, false, read)).bytes;
      check(data.length === size);
    }
    buffers.push({ data, offset: append(data) });
  }
  const definitions = list(doc.bufferViews, 4096).map(object);
  let viewBytes = 0;
  const views: ModelView[] = definitions.map(view => {
    const buffer = item(buffers, view.buffer);
    const offset = view.byteOffset === undefined ? 0 : integer(view.byteOffset, buffer.data.length);
    const size = integer(view.byteLength, buffer.data.length - offset, 1);
    const stride = view.byteStride === undefined ? 0 : integer(view.byteStride, 252, 4);
    viewBytes += size;
    check(viewBytes <= 32 * 1024 * 1024 && stride % 4 === 0);
    view.buffer = 0;
    view.byteOffset = buffer.offset + offset;
    return { data: buffer.data.subarray(offset, offset + size), stride };
  });

  const images = list(doc.images, 16).map(object);
  const areas: number[] = [];
  let imagePixels = 0;
  for (const image of images) {
    let data: Buffer;
    if (image.uri !== undefined) {
      check(image.bufferView === undefined);
      const { bytes, mime } = await resource(image.uri, true, read);
      check(image.mimeType === undefined || image.mimeType === mime);
      data = bytes;
      image.mimeType = mime;
      delete image.uri;
      image.bufferView = definitions.length;
      definitions.push({ buffer: 0, byteOffset: append(data), byteLength: data.length });
    } else {
      const view = item(views, image.bufferView);
      check(!view.stride);
      data = view.data;
    }
    const area = pixels(data, image.mimeType);
    imagePixels += area;
    check(imagePixels <= MAX_PIXELS);
    areas.push(area);
  }
  const textures = list(doc.textures, 16).map(object);
  const samplers = list(doc.samplers, 16).map(object);
  let texturePixels = 0;
  for (const texture of textures) {
    if (texture.sampler !== undefined) item(samplers, texture.sampler);
    texturePixels += item(areas, texture.source);
    check(texturePixels <= MAX_PIXELS);
  }
  doc.buffers = [{ byteLength: length }];
  doc.bufferViews = definitions;
  checkScene(doc, views, textures.length);

  const json = Buffer.from(JSON.stringify(doc));
  const start = 20 + padded(json.length);
  const total = start + 8 + length;
  check(json.length <= MAX_JSON_BYTES && total <= MAX_MODEL_BYTES);
  const glb = Buffer.alloc(total);
  glb.writeUInt32LE(MAGIC, 0);
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(total, 8);
  glb.writeUInt32LE(start - 20, 12);
  glb.writeUInt32LE(JSON_CHUNK, 16);
  json.copy(glb, 20);
  glb.fill(0x20, 20 + json.length, start);
  glb.writeUInt32LE(length, start);
  glb.writeUInt32LE(BIN_CHUNK, start + 4);
  let offset = start + 8;
  for (const data of chunks) {
    data.copy(glb, offset);
    offset += padded(data.length);
  }
  return new Uint8Array(glb.buffer, glb.byteOffset, glb.byteLength);
}
