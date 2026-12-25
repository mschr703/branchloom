import { nativeImage } from 'electron';
import { PROOF_HEIGHT, PROOF_WIDTH, PROOF_UNAVAILABLE } from '../shared/team-design-proofs';
import { checkedWhiteboardPng, MAX_WHITEBOARD_IMAGE_BYTES } from './whiteboard-images';

/** Decode and re-encode trusted dimensions only. No original file metadata is retained. */
export function boundedPng(bytes: Buffer): Buffer {
  const dimensions = checkedWhiteboardPng(bytes);
  const decoded = nativeImage.createFromBuffer(bytes);
  if (decoded.isEmpty()) throw new Error('The selected PNG could not be decoded.');
  const decodedSize = decoded.getSize();
  if (decodedSize.width !== dimensions.width || decodedSize.height !== dimensions.height)
    throw new Error('The selected PNG dimensions are inconsistent.');
  let longestSide = Math.min(1400, Math.max(dimensions.width, dimensions.height));
  for (let attempt = 0; attempt < 6; attempt++) {
    const scale = longestSide / Math.max(dimensions.width, dimensions.height);
    const image = scale < 1 ? decoded.resize({ width: Math.max(1, Math.round(dimensions.width * scale)),
      height: Math.max(1, Math.round(dimensions.height * scale)) }) : decoded;
    const png = image.toPNG();
    if (png.length <= MAX_WHITEBOARD_IMAGE_BYTES) {
      checkedWhiteboardPng(png, MAX_WHITEBOARD_IMAGE_BYTES);
      return png;
    }
    longestSide = Math.max(100, Math.floor(longestSide * 0.72));
  }
  throw new Error('The image remains too large after resizing. Choose a smaller PNG.');
}

/** Any saved picture as a JPEG that is at most this wide. */
export function smallerPicture(bytes: Buffer, width: number): Buffer {
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) throw new Error('This picture cannot be read.');
  return (image.getSize().width > width ? image.resize({ width, quality: 'good' }) : image).toJPEG(82);
}

/** Match the local preview and the network payload byte for byte. Never send the PNG. */
export function proofRgb(png: Buffer): string {
  const source = checkedWhiteboardPng(png, MAX_WHITEBOARD_IMAGE_BYTES);
  const image = nativeImage.createFromBuffer(png);
  if (image.isEmpty() || image.getSize().width !== source.width || image.getSize().height !== source.height)
    throw new Error(PROOF_UNAVAILABLE);
  const scale = Math.min(1, PROOF_WIDTH / source.width, PROOF_HEIGHT / source.height);
  const width = Math.max(1, Math.round(source.width * scale)), height = Math.max(1, Math.round(source.height * scale));
  const bgra = image.resize({ width, height }).toBitmap();
  if (bgra.length !== width * height * 4) throw new Error(PROOF_UNAVAILABLE);
  const rgb = Buffer.alloc(PROOF_WIDTH * PROOF_HEIGHT * 3, 245);
  const x = Math.floor((PROOF_WIDTH - width) / 2), y = Math.floor((PROOF_HEIGHT - height) / 2);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const sourceIndex = (row * width + col) * 4;
      const target = ((row + y) * PROOF_WIDTH + col + x) * 3;
      // Electron bitmaps on the supported desktops use premultiplied BGRA.
      const background = Math.round(245 * (1 - bgra[sourceIndex + 3]! / 255));
      for (let channel = 0; channel < 3; channel++)
        rgb[target + channel] = Math.min(255, bgra[sourceIndex + 2 - channel]! + background);
    }
  }
  return rgb.toString('base64');
}
