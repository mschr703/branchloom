import { nativeImage } from 'electron';
import { LIVE_SIDE, packPixels, unpackPixels } from './team-live-pixels';
import { checkedWhiteboardPng } from './whiteboard-images';

/** Accept a trusted local project capture. Preserve tall mobile layouts without stretching or letterboxing. */
export function livePicture(png: Buffer): string {
  const source = checkedWhiteboardPng(png);
  const image = nativeImage.createFromBuffer(png);
  const size = image.getSize();
  if (!image.isEmpty() && source.width === size.width && source.height === size.height) {
    // A highly detailed page may exceed the wire budget. Even incompressible pixels fit at the last size.
    for (const longest of [LIVE_SIDE, 768, 512, 376]) {
      const ratio = Math.min(1, longest / Math.max(size.width, size.height));
      const width = Math.max(1, Math.round(size.width * ratio)), height = Math.max(1, Math.round(size.height * ratio));
      const bgra = (ratio < 1 ? image.resize({ width, height }) : image).toBitmap();
      if (bgra.length !== width * height * 4) break;
      const rgb = Buffer.alloc(width * height * 3);
      for (let src = 0, dest = 0; src < bgra.length; src += 4) {
        // Electron provides premultiplied BGRA. Composite transparent areas on white.
        const white = 255 - bgra[src + 3]!;
        rgb[dest++] = Math.min(255, white + bgra[src + 2]!);
        rgb[dest++] = Math.min(255, white + bgra[src + 1]!);
        rgb[dest++] = Math.min(255, white + bgra[src]!);
      }
      const picture = packPixels(width, height, rgb);
      if (picture) return picture;
    }
  }
  throw Error('Die lokale Vorschau konnte nicht für das Team aufbereitet werden.');
}

/** Only pixels of the verified size enter Electron. Never ask it to decode an image file from a peer. */
export function livePng(picture: string): string {
  const { width, height, rgb } = unpackPixels(picture);
  const bgra = Buffer.alloc(width * height * 4, 255);
  for (let src = 0, dest = 0; src < rgb.length; src += 3, dest += 4) {
    bgra[dest] = rgb[src + 2]!;
    bgra[dest + 1] = rgb[src + 1]!;
    bgra[dest + 2] = rgb[src]!;
  }
  return 'data:image/png;base64,' + nativeImage.createFromBitmap(bgra, { width, height }).toPNG().toString('base64');
}
