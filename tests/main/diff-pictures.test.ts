import { expect, it } from 'vitest';
import { pictureHead } from '../../src/main/diff-pictures';

const bytes = (start: string | number[], fill: Record<number, number[]> = {}, length = 64) => {
  const all = Buffer.alloc(length); (typeof start === 'string' ? Buffer.from(start, 'latin1') : Buffer.from(start)).copy(all);
  for (const [at, value] of Object.entries(fill)) Buffer.from(value).copy(all, Number(at));
  return all;
};

it('reads kind and size of a picture from its first bytes', () => {
  expect(pictureHead(bytes('\x89PNG\r\n\x1a\n\0\0\0\rIHDR', { 16: [0, 0, 1, 44, 0, 0, 0, 200] }))).toEqual({ type: 'image/png', width: 300, height: 200 });
  expect(pictureHead(bytes('GIF89a', { 6: [44, 1, 200, 0] }))).toEqual({ type: 'image/gif', width: 300, height: 200 });
  // A negative height only says that the lines start at the top.
  expect(pictureHead(bytes('BM', { 18: [44, 1, 0, 0, 56, 255, 255, 255] }))).toEqual({ type: 'image/bmp', width: 300, height: 200 });
  expect(pictureHead(bytes('RIFF\0\0\0\0WEBPVP8X', { 24: [43, 1, 0, 199, 0, 0] }))).toEqual({ type: 'image/webp', width: 300, height: 200 });
  expect(pictureHead(bytes('RIFF\0\0\0\0WEBPVP8 ', { 26: [44, 1, 200, 0] }))).toEqual({ type: 'image/webp', width: 300, height: 200 });
  const packed = 299 | 199 << 14;
  expect(pictureHead(bytes('RIFF\0\0\0\0WEBPVP8L', { 21: [packed & 255, packed >> 8 & 255, packed >> 16 & 255, packed >>> 24] }))).toEqual({ type: 'image/webp', width: 300, height: 200 });
  // Camera notes come before the size and may contain anything.
  expect(pictureHead(bytes([0xff, 0xd8, 0xff, 0xe1, 0, 10, 0xff, 0xc0, 0, 17, 8, 0, 1, 0, 0xff, 0xff, 0xc2, 0, 17, 8, 0, 200, 1, 44]))).toEqual({ type: 'image/jpeg', width: 300, height: 200 });
});

it('knows nothing about other files, and about broken ones', () => {
  for (const other of [bytes('OggS'), bytes('<svg xmlns="http://www.w3.org/2000/svg">'), bytes('MZ'), bytes('RIFF\0\0\0\0WAVEfmt '), Buffer.alloc(0), bytes('GIF89a', {}, 8),
    bytes([0xff, 0xd8, 0xff, 0xda, 0, 4]), bytes([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff]), bytes([0xff, 0xd8, 0, 0])]) expect(pictureHead(other)).toBeNull();
});
